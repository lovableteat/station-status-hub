"""I2C / SMBus rise-time budget: is the pull-up too weak for the pins it has to charge (proposal weak pull v0.3.4 §2,
owner 2026-12-22 "都做吧 預設都400k", 2026-12-23 two rounds).

  allowed capacitance = tr / (k x Rp), never above the bus limit of the specification
  left for the traces  = allowed - sum of the pin capacitances          below i2c.rise.margin_pf (50 pF) = WARN

k is chosen by the RECEIVERS, not by the net name (the rise time is measured between the receiver's thresholds):
  signed VIH = share of the supply (0.7 x VDD)  -> 0.8473 = ln(0.7 / 0.3)                    UM10204 table 10, SLVA689
  signed VIH = fixed voltage (1.35 V)           -> ln((Vpu - 0.65) / (Vpu - VIH - 0.15))     SMBus 3.3.1 table 2 note 7:
                                                   measured from VIL,max - 0.15 V to VIH,min + 0.15 V
  the strictest (largest) k of the line decides. No signed VIH on the line: the net name (i2c.rise.smbus_net) says SMBus.
tr: 1000 / 300 / 120 ns at 100 / 400 / 1000 kHz in both specifications. Bus limit: I2C 400 / 400 / 550 pF; SMBus 400 pF at
400 kHz and 1 MHz, none at 100 kHz.
  https://www.nxp.com/docs/en/user-guide/UM10204.pdf   https://ti.com/lit/SLVA689
  https://smbus.org/specs/SMBus_3_3_1_20241020.pdf

What counts as one line: the segment (nets joined by built 0R / series R up to netrules.series_max_ohm); a mux adds its
upstream segment to ONE channel at a time, every channel is computed and the worst is reported; a buffer keeps its sides
apart; a passive level translator (library kind 'passive', PCA9306) lets the capacitance of both sides through, while each
side is judged with its own pull-ups (conservative: the other side's pull-up is not taken in parallel).
Not judged, listed in the table with the reason: no pull-up, a pull-up of unknown stuffing or value, unknown rail voltage,
SMBus measuring point above the pull-up voltage. The 50 pF margin is an experience value, no specification behind it.
"""
from __future__ import annotations

import math
import re

from ..dslib.runtime import _conditional, param_rows
from ..findings import Finding
from ..model import Design, natkey
from ..severity import level
from . import stuffstate
from .drc import _prefix

RULE = "I2C_RISE_BUDGET"
COEF_I2C = math.log(0.7 / 0.3)                       # 0.8473
TR_NS = {100: 1000.0, 400: 300.0, 1000: 120.0}
CB_I2C = {100: 400.0, 400: 400.0, 1000: 550.0}
CB_SMB = {100: None, 400: 400.0, 1000: 400.0}
SMB_VIL, SMB_VIH, SMB_VIH_V2, SMB_GUARD = 0.8, 1.35, 2.1, 0.15
MUX_PASS_V = 1.5          # a mux passes a HIGH up to its switch output voltage; 1.6 V is the minimum of TCA9548A at VCC 3 V
INT_PU_ON = ("PU 固定", "PU 預設開")
DEFAULTS = {"enabled": True, "speed_khz": 400, "margin_pf": 50.0, "pin_pf": 10.0, "connector_pf": 10.0,
            "mux_upstream_pf": 30.0, "mux_channel_pf": 10.0, "smbus_net": "SMB|PMB", "rail_tol_pct": 5.0}


def settings(cfg: dict) -> dict:
    s = dict(DEFAULTS, **(((cfg.get("i2c") or {}).get("rise")) or {}))
    s["speed_khz"] = int(s["speed_khz"])
    if s["speed_khz"] not in TR_NS:
        raise ValueError(f"i2c.rise.speed_khz 只能是 100、400、1000（現在 {s['speed_khz']}）")
    return s


def smb_coef(vpu: float, vih: float = SMB_VIH, vil: float = SMB_VIL) -> float | None:
    """k of a receiver with fixed thresholds; None = the upper measuring point is not below the pull-up voltage."""
    lo, hi = vil - SMB_GUARD, vih + SMB_GUARD
    return None if vpu <= hi + 1e-9 else math.log((vpu - lo) / (vpu - hi))


def allowed_pf(tr_ns: float, k: float, rp: float) -> float:
    return tr_ns * 1000.0 / (k * rp)


def _ohm_txt(x: float) -> str:
    return f"{x / 1000:.3g} kΩ" if x >= 1000 else f"{x:.3g} Ω"


class _UF:
    def __init__(self):
        self.p: dict[str, str] = {}

    def find(self, x: str) -> str:
        self.p.setdefault(x, x)
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a: str, b: str) -> None:
        self.p[self.find(a)] = self.find(b)


def _pin_ci(g, k, est: float) -> tuple[float, str]:
    """(pF, how) of one IC pin: signed max, else signed typ, else the estimate. Of the BOM candidates the largest."""
    best = None
    for _pid, rows in param_rows(g.ds, k, "CI"):
        vals = [(r["max"], "簽核最大值") if r.get("max") is not None else (r.get("typ"), "簽核典型值") for r in rows]
        vals = [v for v in vals if v[0] is not None]
        if not vals:
            return est, "估計"                         # one candidate without a number: nothing signed for the pin
        top = max(vals)
        best = top if best is None or top[0] > best[0] else best
    return best if best is not None else (est, "估計")


def _internal_pu(g, k) -> tuple[float | None, str]:
    """(ohm, problem) of a signed internal pull-up that is on after power-up; (None, '') = none."""
    f = g.ds.pins.get(k)
    if not f:
        return None, ""
    said = {c[2].get("internal_pull", "") for c in f["built"]}
    if not said & set(INT_PU_ON):
        return None, ""
    if len(said) > 1:
        return None, "替代料的內建上拉寫法不同"
    worst = None
    for _pid, rows in param_rows(g.ds, k, "RPU_INTERNAL"):
        vals = [next((r[c] for c in ("typ", "max", "min") if r.get(c) is not None), None) for r in rows]
        vals = [v for v in vals if v]
        if not vals:
            return None, "內建上拉沒有簽核阻值"
        worst = max(vals + ([worst] if worst else []))
    return (worst * 1000.0, "") if worst else (None, "內建上拉沒有簽核阻值")


def _vih_coefs(g, k, vpu: float) -> tuple[list[tuple[float, str, str, float]], str, str]:
    """([(k, 'i2c' | 'smbus', basis, upper measuring point)], blocked, note) of one receiver pin, one entry per signed VIH
    row that holds without a condition. A fixed VIH is taken as signed (QA P1-W1: UCD90120 VIH 2.1 V, not the 1.35 V of
    SMBus 3.x), with the pin's signed fixed VIL when there is one (the highest), else 0.8 V.
    A fixed row whose measuring point is not below the pull-up voltage is a row for another supply when the pin has other
    rows that fit: left out and said (QA B-P2-4). When no row fits, `blocked` says so and the line is not judged."""
    out, high = [], []
    vils = [r["max"] for _pid, rows in param_rows(g.ds, k, "VIL") for r in rows
            if r.get("max") is not None and r.get("max_ratio") is None and not _conditional(r)]
    vil = max(vils) if vils else SMB_VIL
    who = f"{k[0]}.{k[1]}"
    for pid, rows in param_rows(g.ds, k, "VIH"):
        for r in rows:
            if _conditional(r):
                continue
            if r.get("min_ratio") is not None:
                out.append((COEF_I2C, "i2c", f"{who}（{pid}）簽核的 VIH 是電源的 {r['min_ratio']:g} 倍", 0.7 * vpu))
            elif r.get("min") is not None:
                c = smb_coef(vpu, r["min"], vil)
                if c is None:
                    high.append(r["min"])
                else:
                    out.append((c, "smbus", f"{who}（{pid}）簽核的 VIH 是固定 {r['min']:g} V" + (f"、VIL {vil:g} V" if vils else ""),
                                r["min"] + SMB_GUARD))
    if high and not out:
        return [], f"{who} 簽核的 VIH 是固定 {min(high):g} V", ""
    note = f"{who}：VIH {'、'.join(f'{x:g} V' for x in sorted(set(high)))} 那一列高過上拉電壓，當成別的供電條件略過" if high else ""
    return out, "", note


def _calc(d: Design, g, m: dict, s: dict, own: list[str], cap: list[str], via: str, smb_rx: re.Pattern,
          pull_of: list[str] | None = None) -> dict:
    """own: the segments of the line (a mux path: upstream, channel ...); cap: own + the far sides of passive translators;
    pull_of: the segments whose pull-ups count (None = all of own)."""
    segs, devs, line_pins = m["segments"], m["devices"], m.get("line_pins") or {}
    speed, line = s["speed_khz"], segs[own[0]].line
    nets = [n for sid in own for n in segs[sid].nets]
    row = {"sid": own[0], "line": line, "net": own[0].split(":", 1)[1], "via": via, "segments": list(own), "nets": nets,
           "judged": False, "why": "", "speed": speed, "passive": sorted(set(cap) - set(own), key=natkey)}
    pull_of = own if pull_of is None else pull_of
    row["pull_side"] = "" if pull_of == own else pull_of[0].split(":", 1)[1]
    pulls = [p for sid in pull_of for p in segs[sid]._node.pulls if p.v is None or p.v > 0]
    built = [p for p in pulls if p.built]
    unknown = [p for p in pulls if not p.built and p.state in stuffstate.UNKNOWN]
    row["pullups"] = [p.text(d) for p in built]
    row["refdes"] = sorted({p.r for p in built}, key=natkey)
    internal, notes = [], []
    for sid in pull_of:
        for k in segs[sid]._node.pins:
            if _prefix(k[0]) in g.ic_px and g.on(k[0]):
                ohm, bad = _internal_pu(g, k)
                if ohm:
                    internal.append((f"{k[0]}.{k[1]} 內建 {_ohm_txt(ohm)}", ohm))
                elif bad:
                    notes.append(f"{k[0]}.{k[1]}：{bad}，沒算進上拉")
    row["internal"] = [t for t, _ in internal]
    if not built:
        row["why"] = "沒有上件的上拉" if not unknown else "上拉的上件狀態不明：" + "、".join(p.r for p in unknown)
        return row
    if unknown:
        row["why"] = "另有上件狀態不明的上拉：" + "、".join(p.r for p in unknown)
        return row
    if any(not p.ohm or p.ohm <= 0 for p in built):
        row["why"] = "上拉阻值讀不出：" + "、".join(p.r for p in built if not p.ohm or p.ohm <= 0)
        return row
    if any(p.v is None for p in built):
        row["why"] = "上拉電源的電壓不明：" + "、".join(sorted({p.net for p in built if p.v is None}, key=natkey))
        return row
    vpu = min(p.v for p in built)
    v_lo = vpu * (1 - s["rail_tol_pct"] / 100.0)      # the fixed-threshold figure is judged at the rail's lower bound (QA P2-W3)
    rp = 1.0 / sum(1.0 / x for x in [p.ohm for p in built] + [o for _, o in internal])
    row.update(rp=rp, vpu=vpu, v_lo=v_lo)
    # capacitance of every pin on the line (both sides of a passive translator)
    # thresholds only of the receivers on this line's own segments: behind a passive translator a receiver sees the
    # waveform of its own side, at its own pull-up voltage (QA B-P1-1, PCA9306 SCPS113 9.1); the far side adds capacitance
    total, how_n, conn, coefs, slow, blocked, unsigned = 0.0, {}, [], [], [], [], 0
    for sid in cap:
        for k in segs[sid]._node.pins:
            r = k[0]
            if g.is_offboard(r):
                total += s["connector_pf"]
                conn.append(f"{r}.{k[1]}")
            elif _prefix(r) in g.ic_px and g.on(r):
                dv = devs.get(r)
                est = s["pin_pf"]
                if dv is not None and dv.kind == "mux" and k in line_pins:
                    est = s["mux_channel_pf"] if line_pins[k][1].startswith("ch") else s["mux_upstream_pf"]
                pf, how = _pin_ci(g, k, est)
                total += pf
                how_n[how] = how_n.get(how, 0) + 1
                if sid in own:
                    got, bad, note = _vih_coefs(g, k, v_lo)
                    coefs += got
                    blocked += [bad] if bad else []
                    notes += [note] if note else []
                    unsigned += not got and not bad
                if dv is not None and dv.built and dv.fmax and dv.fmax < speed and r not in slow:
                    slow.append(r)
    row.update(pins_pf=total, pin_how=how_n, connectors=conn, slow=[f"{r} 最高 {devs[r].fmax} kHz" for r in slow])
    if not how_n:
        row["why"] = "線上沒有確定上件的 IC 腳"         # nothing installed to drive or listen: no bus to judge
        return row
    if blocked:
        row["why"] = f"{blocked[0]}，加 0.15 V 後不低於上拉電壓下限 {v_lo:.3g} V，上升時間量不到"
        return row
    # receivers without a signed VIH are judged by the net name, together with the signed ones: the strictest decides
    # (QA B-P1-2, coordinator 12-23: one signed part must not hide the unsigned ones)
    named = None
    if unsigned or not coefs:
        rest = "線上沒有簽核的 VIH" if not coefs else f"線上還有 {unsigned} 支 IC 腳沒有簽核 VIH"
        if smb_rx.search(" ".join(nets)):
            c = smb_coef(v_lo)
            if c is not None:
                named = (c, "smbus", f"網名（{rest}），照 SMBus 3.x 的 VIH 1.35 V", SMB_VIH + SMB_GUARD)
            elif not coefs:
                row["why"] = f"照網名用 SMBus 算，量測點 1.5 V 不低於上拉電壓下限 {v_lo:.3g} V，上升時間量不到"
                return row
            else:
                notes.append(f"沒簽核 VIH 的 {unsigned} 支腳照網名是 SMBus，量測點 1.5 V 不低於上拉電壓下限，沒算進去")
        else:
            named = (COEF_I2C, "i2c", f"網名（{rest}），照 I2C 的 0.3／0.7 VDD", 0.7 * vpu)
    cands = coefs + ([named] if named else [])
    k_use, kind, basis, _up = max(cands, key=lambda t: t[0])
    kinds = {t[1] for t in cands}
    by_name = named is not None and (k_use, kind, basis, _up) == named
    row["upper"] = max(t[3] for t in cands)             # highest measuring point of the line (a mux passes up to Vpass only)
    # a ratio threshold follows the supply, and so does the pass voltage of the mux: never taken as passed (as v0.3.3)
    row["split"] = "i2c" in kinds or row["upper"] > MUX_PASS_V + 1e-9

    def room(khz: int, k: float, which: set[str]) -> tuple[float, float | None]:
        lim = [x for x in ([CB_I2C[khz]] if "i2c" in which else []) + ([CB_SMB[khz]] if "smbus" in which else []) if x]
        raw = allowed_pf(TR_NS[khz], k, rp)
        return (min([raw] + lim), min(lim) if lim and min(lim) < raw else None)

    allowed, capped = room(speed, k_use, kinds)
    row.update(judged=True, coef=k_use, kind=kind, basis=basis, by_name=by_name, allowed=allowed, capped=capped,
               remaining=allowed - total, margin=s["margin_pf"], notes=notes)
    row["fail"] = row["remaining"] < s["margin_pf"]
    if speed != 100:
        row["rem_100"] = room(100, k_use, kinds)[0] - total
    if named and named[1] == "smbus":
        if by_name:
            k2 = smb_coef(v_lo, SMB_VIH_V2)
            row["smb_v2"] = None if k2 is None else allowed_pf(TR_NS[speed], k2, rp)
        if kind == "smbus":                             # the unsigned pins may be 0.3 / 0.7 VDD parts on an SMB net name
            row["rem_i2c"] = room(speed, COEF_I2C, {"i2c"})[0] - total
    return row


def rise_rows(d: Design, cfg: dict, g, m: dict) -> list[dict]:
    """One row per line that is judged on its own (a mux channel goes with its upstream line: the worst channel is the row)."""
    s = settings(cfg)
    segs, devs, line_pins = m.get("segments") or {}, m.get("devices") or {}, m.get("line_pins") or {}
    if not s["enabled"] or not segs:
        return []
    smb_rx = re.compile(s["smbus_net"], re.IGNORECASE)
    seg_of = {n: sid for sid, sg in segs.items() for n in sg.nets}
    down: dict[str, list[tuple[str, str]]] = {}       # upstream segment -> [(mux channel text, channel segment)]
    channel, passive = set(), _UF()
    for k, (line, port) in sorted(line_pins.items(), key=lambda t: (natkey(t[0][0]), natkey(t[0][1]))):
        dv = devs.get(k[0])
        sid = seg_of.get(d.pin_net[k])
        if dv is None or not dv.built or not sid:
            continue
        if dv.kind == "mux" and port.startswith("ch"):
            ups = [seg_of.get(d.pin_net[k2]) for k2, (l2, p2) in line_pins.items() if k2[0] == k[0] and l2 == line and not p2]
            for up in sorted({u for u in ups if u and u != sid}, key=natkey):
                down.setdefault(up, []).append((f"{k[0]} {port}", sid))
                channel.add(sid)
        elif dv.kind == "passive" and port.startswith("side"):
            for k2, (l2, p2) in line_pins.items():
                other = seg_of.get(d.pin_net[k2])
                if k2[0] == k[0] and l2 == line and p2.startswith("side") and other:
                    passive.union(sid, other)
    members: dict[str, list[str]] = {}
    for sid in segs:
        members.setdefault(passive.find(sid), []).append(sid)

    def paths(sid: str, seen: tuple[str, ...]) -> list[tuple[list[str], list[str]]]:
        nxt = [(t, c) for t, c in down.get(sid, []) if c not in seen and c != sid]
        if not nxt:
            return [([sid], [])]
        return [([sid] + p, [t] + v) for t, c in nxt for p, v in paths(c, seen + (sid,))]

    rows, done = [], set()
    roots = sorted((x for x in segs if x not in channel), key=natkey)
    for root in roots + sorted(channel, key=natkey):
        if root in done:
            continue                                   # a channel no upstream line led to is judged alone
        got = []
        for own, via in paths(root, ()):
            done.update(own)
            cap = sorted({x for sid in own for x in members[passive.find(sid)]} | set(own), key=lambda x: (x not in own, natkey(x)))
            cap = own + [x for x in cap if x not in own]
            one = _calc(d, g, m, s, own, cap, "、".join(via), smb_rx)
            if one["judged"] and one["split"] and len(own) > 1:
                # QA P2-W4 / B-P2-3: a mux channel is a pass FET; above its switch output voltage (TCA9548A SCPS207: 1.6..2.8 V
                # at VCC 3..3.6 V) each side rises on its own pull-up. A line with a measuring point above 1.5 V (0.7 x VDD,
                # a fixed VIH above 1.35 V) is judged side by side: own pull-ups against the whole capacitance. The parallel
                # value holds up to 1.5 V only, and only for a mux supplied with 3 V or more (said in the finding).
                sides = [_calc(d, g, m, s, own, cap, "、".join(via), smb_rx, pull_of=[sid]) for sid in own]
                sides = [x for x in sides if x["judged"]]
                one = min(sides, key=lambda r: r["remaining"]) if sides else one
            got.append(one)
        judged = [r for r in got if r["judged"]]
        best = min(judged, key=lambda r: r["remaining"]) if judged else got[0]
        best["paths"] = len(got)
        best["others"] = [r for r in got if r is not best]        # the other channels: listed in the finding and the table
        rows.append(best)
    return rows


def _detail(row: dict) -> str:
    sp, lines = row["speed"], []
    lines.append("上拉：" + "；".join(row["pullups"] + row["internal"]) + f"，合計 {_ohm_txt(row['rp'])}，上拉電壓 {row['vpu']:g} V"
                 + (f"（係數照下限 {row['v_lo']:.3g} V 算）" if row["kind"] == "smbus" else ""))
    lines.append(f"速度：{sp} kHz（上升時間上限 {TR_NS[sp]:g} ns；速度在 Rule pool 頁的比對選項改）")
    lines.append(f"係數：{row['coef']:.3f}（{'I2C' if row['kind'] == 'i2c' else 'SMBus'}），依據：{row['basis']}")
    lines.append(f"容許電容：{_down(row['allowed'])} pF" + (f"（公式算出來更高，規格每段上限 {row['capped']:g} pF）" if row["capped"] else ""))
    how = "、".join(f"{k} {n} 支" for k, n in sorted(row["pin_how"].items()))
    lines.append(f"各腳電容總和：{_pins(row)} pF（IC 腳：{how or '無'}"
                 + (f"；接頭 {len(row['connectors'])} 腳" if row["connectors"] else "") + "）")
    lines.append(f"剩餘預算（留給走線、接頭、線材）：{_down(row['remaining'])} pF，門檻 {row['margin']:g} pF（經驗值，沒有規格出處）")
    if row.get("via"):
        lines.append(f"經 mux：{row['via']}（{row['paths']} 個通道各算一次、假設一次只開一個通道，這是剩最少的）"
                     + (f"。量測上緣 {row['upper']:.3g} V，mux 開關傳不到這麼高（固定門檻以 1.5 V 為界，電源比例的門檻一律這樣算），兩側各靠自己的上拉，這裡只算 {row['pull_side']} 這一側的上拉、電容算整條"
                        if row["pull_side"] else "。上拉取上游與通道並聯：量測上緣不高於 1.5 V，前提是 mux 供電 3 V 以上"))
        for o in row.get("others") or []:
            lines.append(f"其他通道 {o['via']}：" + (f"剩 {_down(o['remaining'])} pF" + ("，也不過" if o["fail"] else "") if o["judged"]
                                                    else "不判，" + o["why"]))
    if row["passive"]:
        lines.append("被動式電位轉換：兩側電容都算，上拉只算這一側。另一側：" + "、".join(x.split(":", 1)[1] for x in row["passive"]))
    if row["fail"] and "rem_100" in row:
        r100 = row["rem_100"]
        lines.append(f"改跑 100 kHz：剩餘 {_down(r100)} pF，" + ("過" if r100 >= row["margin"] else "也不過"))
    if "smb_v2" in row:
        v2 = row.get("smb_v2")
        lines.append("SMBus 2.0 舊準位（VIH 2.1 V）的料：" + (f"容許電容只有 {v2:.0f} pF" if v2 is not None
                     else f"在 {row['vpu']:g} V 上拉認不出高準位"))
    if row["slow"]:
        lines.append(f"選的速度高於這些料的最高速度：{'；'.join(row['slow'])}")
    lines += row.get("notes") or []
    lines.append("segment nets: " + ", ".join(row["nets"]))
    return "\n".join(lines)


def rise_findings(d: Design, cfg: dict, rows: list[dict], mk) -> list[Finding]:
    """mk = i2c_map._f. WARN (i2c.severity) when the budget is short; INFO when it holds only because nobody knows the other
    board, or only because the net name chose the SMBus figure."""
    out = []
    for row in rows:
        if not row["judged"]:
            continue
        head = f"{row['net']} ({row['line']})"
        refs = row["refdes"] + [r for o in row.get("others") or [] if o["judged"] and o["fail"] for r in o["refdes"]
                                if r not in row["refdes"]]
        kw = {"detail": _detail(row), "refdes": refs, "nets": [row["net"]] + [n for n in row["nets"] if n != row["net"]]}
        if row["fail"]:
            rem = row["remaining"]
            out.append(mk(d, cfg, RULE, title=f"{head}: 上拉 {_ohm_txt(row['rp'])} 在 {row['speed']} kHz 容許 {_down(row['allowed'])} pF，"
                          f"各腳已占 {_pins(row)} pF，" + (f"剩 {_down(rem)} pF" if rem >= 0 else f"已超過 {-_down(rem)} pF")
                          + "，上拉太弱", **kw))
            continue
        why = []
        if row["connectors"]:
            why.append("線段經接頭出板，沒有算對面板子與線材的電容")
        if row.get("rem_i2c") is not None and row["rem_i2c"] < row["margin"]:
            why.append(f"照 I2C 係數算只剩 {_down(row['rem_i2c'])} pF：線上若有 0.3／0.7 VDD 準位的料就不過；簽核該料的 VIH 後會自動改用")
        if why:
            out.append(mk(d, cfg, RULE, sev=level(RULE, "note"),
                          title=f"{head}: 上拉 {_ohm_txt(row['rp'])} 剩餘預算 {_down(row['remaining'])} pF，" + "；".join(why), **kw))
    return out


def by_segment(rows: list[dict]) -> dict[str, dict]:
    """Segment id -> the row that covers it (the report tables)."""
    out = {sid: o for r in rows for o in r.get("others") or [] for sid in o["segments"]}
    out.update({sid: r for r in rows for sid in r["segments"]})       # a shared upstream line shows the worst channel
    return out


def _down(pf: float) -> int:
    """A remaining budget is shown rounded down: 49.6 pF fails the 50 pF margin and must not read '50 pF, fails'."""
    return math.floor(pf + 1e-9)


def _pins(row: dict) -> int:
    """The pin capacitance as shown beside the two numbers above: allowed and remaining are rounded DOWN, so the pins are shown
    as their difference and the three add up for the reader (130.2 / 80.4 / 49.8 reads 130, 81, 49; re-check 2026-12-23 W-1: with
    the pins rounded on their own it read 130, 80, 49). Never below the real sum by a whole pF; the judging uses the real values.
    When remaining is not allowed minus the pins (a row that was not judged that way) the sum is rounded as before."""
    rem, allowed = row.get("remaining"), row.get("allowed")
    if rem is None or allowed is None or abs(allowed - row["pins_pf"] - rem) > 1e-6:
        return round(row["pins_pf"])
    return _down(allowed) - _down(rem)


def cell_text(row: dict | None) -> str:
    if row is None:
        return ""
    if not row["judged"]:
        return "不判：" + row["why"]
    return (f"容許 {_down(row['allowed'])} pF，各腳 {_pins(row)} pF，剩 {_down(row['remaining'])} pF"
            + ("，不過" if row["fail"] else "") + (f"（經 {row['via']}）" if row.get("via") else "")
            + ("；線上有連接器，對面的電容沒算進來" if row.get("connectors") and not row["fail"] else "")
            + ("；靠網名用 SMBus 係數才過" if not row["fail"] and row.get("rem_i2c") is not None and row["rem_i2c"] < row["margin"] else ""))
