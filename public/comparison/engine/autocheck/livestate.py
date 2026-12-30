"""The -GP and PC capacitor switches on the review page (v0.5.2, author 2026-12-16: a switch that needs a new compare is a bug).

These two switches change what a check WRITES, so the review page cannot work the other state out of a stored row. The compare therefore
runs the few checks concerned a second time with the switch the other way round (seconds), through the same path as the first time, and
stores both states of every review row:
  同一列、內容不同      row["另一狀態"] = {"sw", "on", "row": the fields that differ, "指紋"}: the stored fields are the state of the compare itself
  只在一種狀態有        row["開關狀態"] = {"sw", "on"}; a row that exists only in the other state comes after all others, has no box on the drawing
"on" is the value of the Rule pool option the state belongs to (OPTION). The run snapshot carries "live_state" = per switch {"on": the
state of the compare, "ok", "why"}: ok False = the second run failed or touched a rule outside RULES, that switch is not live for this
run and the page says so. A run without "live_state" is from an earlier version: nothing of it is guessed (gone_line).
Power, TP, Coupon and the rule switches act AFTER a state has been chosen (rulepool.live_hidden, downgrade.LiveJudge): LiveView below is
the one way the review page, the BOM pages and the downloaded Excel come to the rows of today's settings.

Replies: each state has its own fingerprint. For a -GP row it is the same one in both (checks/gp_suffix.original), so the reply stays; a
row whose content really differs shows the reply of the state on screen, the other one under 歷史 (review_store.load)."""
from __future__ import annotations

from copy import copy

RULES = {"gp": ("PART_SYMBOL_CHANGED",), "pc": ("DECOUPLE_MISSING", "DECOUPLE_NO_SMALL")}      # disjoint: tests/test_livestate.py
OPTION = {"gp": "gp_keep_warn", "pc": "pc_decouple"}
NAME = {"gp": "-GP 符號名變更", "pc": "PC 電容"}
TEXT = {"gp": {True: "維持 WARN", False: "分級，多數列為 INFO"}, "pc": {True: "算去耦證據", False: "不算去耦證據"}}
BOTH, ONE, OFF = "另一狀態", "開關狀態", "不適用"          # row fields; OFF is set by LiveView: why the row is not part of today's list ("" = it is)
TWO = "兩種內容"                                            # set by LiveView: the other state of the row is another content with a reply of its own
NEW = "文字不同"                                            # set by LiveView: the notes of the drawings (written by the compare) say something else
UP = "級別已升"                                             # set by LiveView: the lower severity of the time of the last reply (raised())
HID = "隱藏原因"                                            # set by LiveView: code of rulepool.live_hidden ("" = the rule switches list the row)
# what a state of a row says. Where it sits on the drawing, its number and its relations belong to the compare and stay
CONTENT = ("群組 ID", "嚴重度", "狀態", "頁", "頁名", "RefDes", "Pin", "Net", "說明 (工具)", "細節 (工具)", "說明原文", "細節原文", "比對時降級", "判定位置號")


# ------------------------------------------------------------------ compare time
def states(cfg: dict) -> dict[str, bool]:
    """The state each switch has in this compare's config, also without a profile (command line)."""
    from .checks import gp_suffix
    return {"gp": not gp_suffix.enabled(cfg), "pc": bool((cfg.get("netrules") or {}).get("decouple_pc", True))}


def other_cfg(cfg: dict, sw: str) -> dict:
    """The same config with one switch the other way round."""
    on = not states(cfg)[sw]
    if sw == "gp":
        return dict(cfg, gp_suffix=dict(cfg.get("gp_suffix") or {}, enabled=not on))
    return dict(cfg, netrules=dict(cfg.get("netrules") or {}, decouple_pc=on))


def _sig(f) -> tuple:
    return f.rule, f.key, f.severity, f.status, f.title, f.detail, tuple(f.refdes or ()), tuple(f.pins or ()), tuple(f.nets or ())


class Strayed(Exception):
    """The switch changed a rule that RULES does not name: its other state cannot be shown by exchanging those rows alone."""


def pick(sw: str, base: list, other: list) -> list:
    """The findings of the switch's own rules out of a second run; Strayed when anything else differs from the first one."""
    mine = RULES[sw]
    a, b = (sorted(_sig(f) for f in fs if f.rule not in mine) for fs in (base, other))
    if a != b:
        odd = sorted({x[0] for x in set(a) ^ set(b)}) or ["同一筆出現的次數"]
        raise Strayed("連帶改變了 " + "、".join(odd[:5]))
    return [f for f in other if f.rule in mine]


def _tool(d: dict) -> dict:
    """The content of a row before the TP / Coupon / Power switches of the compare lowered it: what a second run is compared with."""
    from .downgrade import REASONS, base_severity
    dg = d.get("比對時降級")
    out = {k: d.get(k) for k in CONTENT}
    if isinstance(dg, dict) and dg.get("原因") in REASONS:
        out["嚴重度"], out["比對時降級"] = base_severity(d), None
    return out


def merge(data: list[dict], other: dict[str, list[dict]], fingerprint) -> None:
    """Put the other state of every switch into the rows that are about to be stored (review.sync_run), in place. other = switch ->
    {"on": option value, "rows": row dicts of a second run, at tool severity}."""
    for sw, o in other.items():
        mine = {d["追蹤 Key"]: d for d in data if d["規則"] in RULES[sw]}
        there = {d["追蹤 Key"]: d for d in o["rows"]}
        for key, d in mine.items():
            x = there.get(key)
            if x is None:
                d[ONE] = {"sw": sw, "on": not o["on"]}
                continue
            if _tool(d) == _tool(x):
                continue
            new = {k: x.get(k) for k in CONTENT if x.get(k) != d.get(k)}
            d[BOTH] = {"sw": sw, "on": o["on"], "row": new, "指紋": fingerprint({**d, **new})}
        for key, x in there.items():
            if key not in mine:
                data.append(dict(x, **{"項次": len(data) + 1, "比對時隱藏": True, ONE: {"sw": sw, "on": o["on"]}}))


# ------------------------------------------------------------------ the rows of today's settings
def _block(snap, key: str) -> dict:
    """One section of a stored snapshot; {} when it is missing or not a section (a damaged row must not cost the page)."""
    b = snap.get(key) if isinstance(snap, dict) else None
    return b if isinstance(b, dict) else {}


def state_of(snap: dict | None, sw: str) -> dict | None:
    """{"on", "ok", "why"} of one switch in a stored run; None = the run is from before both states were stored."""
    s = _block(snap, "live_state").get(sw)
    return s if isinstance(s, dict) and isinstance(s.get("on"), bool) else None        # a damaged "on" is not known, never the other state


def was(snap: dict | None, sw: str) -> bool | None:
    """The state the output files of a run were written with. A run of an earlier version says it through other fields: gp_suffix is only
    stored when -GP was graded, input_notes.pc_on since v0.5.1. None = not known."""
    if s := state_of(snap, sw):
        return bool(s["on"])
    if sw == "gp":
        return False if _block(snap, "gp_suffix").get("enabled") else True
    v = _block(snap, "input_notes").get("pc_on")
    return None if v is None else bool(v)


def own(snap: dict | None, d: dict) -> bool:
    """Does this stored row belong to the state the compare itself ran with? When that state is not known any more the row says it: merge()
    hides every row of the other state."""
    one = d.get(ONE)
    if not one:
        return True
    then = was(snap, one["sw"]) if snap else None
    return not d.get("比對時隱藏") if then is None else bool(one["on"]) == then


def not_live(snap: dict | None, opts: dict) -> list[tuple[str, str]]:
    """(switch, sentence) for every switch whose setting of today this run cannot show. Only a real difference is listed; a state that
    is not known is said to be unknown."""
    out = []
    for sw, opt in OPTION.items():
        then, now, s = was(snap, sw), bool(opts[opt]), state_of(snap, sw)
        if then == now or (s and s.get("ok")):
            continue
        want = f"目前設定「{TEXT[sw][now]}」"
        if then is None:
            out.append((sw, f"{NAME[sw]}：不確定這次比對用的是哪一種設定，{want}。"))
        else:
            why = (f"這次比對沒有算出另一種結果（{s.get('why') or '原因不明'}）" if s else "這次比對是舊版跑的，沒有另一種結果")
            out.append((sw, f"{NAME[sw]}：這次比對用「{TEXT[sw][then]}」，{want}；{why}，清單還是比對當時的。"))
    return out


def raised(d: dict) -> str:
    """v0.5.5 (proposal section 10): the severity a finding had when its last reply was typed, when it is higher now and nobody has answered
    since; "" = no such thing. The old reply stays under 先前回覆 and the row counts as open, as every row without a reply of its own.
    d = a row as LiveView.rows makes it."""
    from .downgrade import SEV_RANK, base_severity
    h = (d.get("歷史") or [{}])[0]
    if d.get("版次") or d["嚴重度"] not in ("ERROR", "WARN") or not (h.get("處置") and isinstance(h.get("當時"), dict)):
        return ""
    was_ = base_severity(h["當時"])
    return was_ if SEV_RANK.get(was_, 9) < SEV_RANK.get(d["工具嚴重度"], 0) else ""


class LiveView:
    """The rows of ONE stored run as today's settings show them. profile = the Rule pool profile in use (None = built-in), cfg = the config."""

    def __init__(self, snap: dict | None, profile: dict | None, cfg: dict):
        from . import downgrade as dg, rulepool as rp
        snap = snap if isinstance(snap, dict) else {}
        self.snap, self.profile, self.cfg, self.opts = snap, profile, cfg, rp.options_of(profile)
        self.power = dg.power_switches(self.opts)
        self.judge = dg.LiveJudge(snap, self.opts["tp_review"], self.opts["coupon_review"], cfg, rp.PROTECTED_RULES, self.power,
                                  self.opts["protected_power_scope"])
        self.then = dg.LiveJudge(snap, *dg.output_switches(snap), cfg, rp.PROTECTED_RULES)        # as the output files were written
        self.flip, self.on = set(), {}
        for sw, opt in OPTION.items():
            s = state_of(snap, sw)
            if s:
                turn = bool(s.get("ok")) and bool(self.opts[opt]) != bool(s["on"])
                self.on[sw] = bool(s["on"]) != turn
                if turn:
                    self.flip.add(sw)

    def __call__(self, d: dict) -> tuple[str, str]:
        return self.judge(d)

    def state(self, d: dict) -> dict:
        """The row in the state of today's -GP / PC switch, with that state's own reply; OFF = the reason when it does not exist in it."""
        one, o = d.get(ONE), d.get(BOTH)
        if one:
            sw = one["sw"]
            on = self.on.get(sw)
            why = (f"不確定這次比對的「{NAME[sw]}」是哪一種設定，只列出比對當時的結果" if on is None else
                   f"「{NAME[sw]}」目前設定為「{TEXT[sw][bool(on)]}」，沒有這一筆")
            return dict(d, **{OFF: "" if self.has(d) else why})
        if o and o["sw"] in self.flip:
            alt = d.get("另一回覆") or {}
            if not o.get("指紋"):              # no fingerprint of its own: shown without a reply, and nothing can be stored on it
                from .review_store import DATE_FIELD, REPLY_FIELDS
                alt = {**dict.fromkeys((*REPLY_FIELDS, DATE_FIELD, "舊回覆", "回覆來源", "批次編號"), ""), "指紋": "", "版次": 0, "歷史": []}
            return {**d, **o["row"], **alt, OFF: ""}
        return dict(d, **{OFF: ""})

    def has(self, d: dict) -> bool:
        """Does the row exist in today's -GP / PC state? A run that does not say its state any more shows the rows of its compare only, never
        both of two findings that exclude each other."""
        one = d.get(ONE)
        on = self.on.get(one["sw"]) if one else None
        return own(self.snap, d) if on is None else bool(one["on"]) == on

    def rows(self, stored: list[dict]) -> list[dict]:
        """Every stored row, in its order: state chosen, then hidden or not (OFF), then severity and mark. 比對嚴重度 = the one of the
        output files; 說明 / 細節 (工具) without any mark of this page = 說明 (無標記)."""
        from . import downgrade as dg, rulepool as rp
        out = []
        for raw in stored:
            d = self.state(raw)
            d[HID] = rp.live_hidden(d, self.profile, self.cfg, self.snap)
            if not d[OFF] and d[HID]:
                d[OFF] = HIDDEN.get(d[HID], HIDDEN["rule"])
            sev, why = self.judge(d)
            if why in BY_SWITCH and not d[OFF]:         # v0.5.5, owner 2026-12-23: not listed at all, whatever version ran the compare
                d[HID] = BY_SWITCH[why]
                d[OFF] = HIDDEN[d[HID]]
            d["工具嚴重度"], d["降級"], d["比對嚴重度"], d["嚴重度"] = dg.base_severity(d), why, raw["嚴重度"], sev
            d[TWO] = bool(raw.get(BOTH) and raw.get("指紋") and raw[BOTH].get("指紋") not in (None, raw["指紋"]))
            d[NEW] = sev != raw["嚴重度"] or why != self.then(raw)[1] or bool(raw.get(BOTH) and raw[BOTH]["sw"] in self.flip)
            d["說明 (無標記)"] = d.get("說明 (工具)") or ""
            if why:
                d["說明 (工具)"] = dg.live_mark(why, d["工具嚴重度"]) + d["說明 (無標記)"]
            d[UP] = raised(d)
            if d[UP]:
                d["說明 (工具)"] = f"〔級別已升，回覆當時是 {d[UP]}，請重新確認〕" + d["說明 (工具)"]
            out.append(d)
        # a root cause, or a row under one, that the TP / Coupon switch does not list: the rows that are listed stand without it; the
        # stored rows keep the link, so it is back when the switch is on (downgrade.hide_rows)
        gone = {d["項次"] for d in out if d[HID] in BY_SWITCH.values()}
        for d in out if gone else ():
            if d.get("父項") in gone and d[HID] not in BY_SWITCH.values():
                d["父項"], d["父項 Key"] = None, ""
            if d.get("子項") and not gone.isdisjoint(d["子項"]):
                d["子項"] = [n for n in d["子項"] if n not in gone]
        return out

    @staticmethod
    def hidden(rows: list[dict]) -> dict[str, int]:
        """How many rows are not listed because the TP / the Coupon switch is off."""
        return {why: sum(1 for d in rows if d[HID] == h) for why, h in BY_SWITCH.items()}

    def total(self, rows: list[dict]) -> int:
        """How many rows today's -GP / PC state has, listed or hidden by a rule switch."""
        return sum(1 for d in rows if self.has(d))

    def switch_line(self) -> str:
        """-GP and PC capacitor state of the rows this view gives (a run that cannot follow a switch: the state of its compare)."""
        return switch_text({sw: self.on.get(sw, was(self.snap, sw)) for sw in OPTION})

    def lines(self) -> list[str]:
        """What this run cannot show as today's settings have it: a compare again is needed for each."""
        from .rulefile import host
        out = [x for _sw, x in not_live(self.snap, self.opts)] + ([SCOPE_GONE] if self._scope_gone() else [])
        for (key, gone), ws in self._words().items():
            said = "、".join(ws[:WORDS_SHOWN]) + (f" 等 {len(ws)} 個字" if len(ws) > WORDS_SHOWN else "")
            out.append(f"規則檔微調：這次比對已經拿掉 {said}，名稱含這些字的 net 沒有檢查{host.looks_at(key)}；現在用的設定組還沒確認過拿掉，要重新比對才會列出。" if gone else
                       f"規則檔微調：這次比對跑的時候還沒確認，沒有拿掉 {said}，清單裡還有它們的結果；要重新比對才會拿掉。")
        return out

    def _words(self) -> dict[tuple[str, bool], list[str]]:
        """{(tune key, taken out then): words} the rule file of this run takes out of a built-in list, where the profile of today says otherwise
        than the run did: taken out then and not confirmed for this profile, or left in then and confirmed now. The profile is the one
        judged with the rule file of this run (ui_rulefile.rules_then)."""
        from .rulefile import host
        from .rulepool import held_words
        wait, out = held_words(self.profile), {}
        did = _block(_block(self.snap, "rulefile"), "builtin").get("tune")
        for t in did if isinstance(did, list) else []:
            if isinstance(t, dict) and t.get("key") in host.TUNE_KEYS:
                for k, gone in (("removed", True), ("held", False)):
                    if ws := [w for w in t.get(k) or [] if ((t["key"], w) in wait) is gone]:
                        out[t["key"], gone] = ws
        return out

    def _scope_gone(self) -> bool:
        """The advanced Power scope of today needs a pattern this run did not store (a compare before 2026-12-16). While every Power part is
        listed for review the pattern decides nothing."""
        from . import downgrade as dg
        return self.power != (True, True) and dg.scope_gone(self.snap, self.opts["protected_power_scope"], self.cfg)

    def behind(self, rows: list[dict]) -> list[str]:
        """The settings of today the output files of this run (Excel, annotated PDF) were NOT written with, by name; [] = in step.
        rows = self.rows(stored)."""
        from . import downgrade as dg
        out, n = [], self.hidden(rows)
        for why, then, opt in zip(dg.HIDE, dg.output_switches(self.snap), ("tp_review", "coupon_review")):
            listed = not then and not dg.output_hides(self.snap, why) and n[why]           # INFO in the files of an earlier version
            if bool(then or listed) != bool(self.opts[opt]):
                out.append(why)
        if dg.output_power(self.snap) not in (None, self.power):
            out.append("Power 件")
        if dg.output_scope(self.snap, self.opts["protected_power_scope"]) or self._scope_gone():
            out.append("進階 Power 範圍")
        out += [NAME[sw] for sw, opt in OPTION.items() if was(self.snap, sw) not in (None, bool(self.opts[opt]))]
        if self._words():
            out.append("規則檔微調")
        # a row that exists in the other state only was never in the files: its switch is named above
        # (test points and coupons: the two switches named above)
        if any((d[HID] not in ("", *BY_SWITCH.values())) != bool(d.get("比對時隱藏") and d.get("比對時隱藏原因") not in dg.HIDE) for d in rows if own(self.snap, d)):
            out.append("列入審查的規則")
        return out

    def gp_line(self, rows: list[dict]) -> str:
        """The -GP line above the list, counted from the rows on screen; "" while the switch keeps them WARN."""
        from .checks import gp_suffix
        if not state_of(self.snap, "gp"):
            return (_block(self.snap, "gp_suffix").get("line") or "")           # an earlier version: as its compare counted
        return "" if self.on["gp"] else gp_suffix.summary_line(*gp_counts(rows))

    def note_lines(self, rows: list[dict]) -> list[str]:
        """The lines of 輸入辨識摘要. They say what the compare read from the input files, which no switch changes; the two that do depend on
        today's settings are worked out again: the PC capacitor switch, and the pins that float for SKU option parts (from the rows)."""
        from .checks import input_notes as inp
        n = _block(self.snap, "input_notes")
        lines = list(n.get("lines") or [])
        if "pc" in self.on:
            lines = [inp.pc_line(self.on["pc"]) if x == inp.pc_line(bool(n.get("pc_on"))) else x for x in lines]
        if n.get("option") is not None and n.get("B"):
            old, opt = inp.option_line(n), {"connector": [], "ic": []}
            for d in rows:
                if not d[OFF] and d["降級"] != "Power" and d.get("規則") == "FLOATING_AFTER_DNP" and inp.OPTION_MARK in (d.get("細節原文") or ""):
                    opt["connector" if d["工具嚴重度"] == "INFO" else "ic"] += [p.strip() for p in str(d.get("Pin") or "").split(",") if p.strip()]
            new = inp.option_line({**n, "option": {k: sorted(v, key=inp.natkey) for k, v in opt.items()}})
            at = lines.index(old) if old in lines else len(n.get("alerts") or [])
            lines = [x for x in lines if not old or x != old]
            if new:
                lines.insert(at, new)
        return lines


WORDS_SHOWN = 20
SCOPE_GONE = "進階 Power 範圍：這次比對是舊版跑的，沒有存另一種範圍，受保護規則的 Power 件判定還是比對當時的。"
BY_SWITCH = {"TP": "tp", "Coupon": "coupon"}         # downgrade.HIDE: reason -> HID of a row that a switch does not list
HIDDEN = {"replaced": "規則檔的新規則在同一個對象也抓到，這一筆已被取代；把那條新規則關掉，這一筆就會回來", "tp": "測試點（TP）目前不列出", "coupon": "Coupon 目前不列出", "rule": "目前的設定組把這條規則關掉了", "power": "Power 料目前不列入", "yaml_off": "設定檔關掉了這條規則，目前的設定組沒有強制開啟"}


def switch_text(on: dict) -> str:
    """on = switch -> state (LiveView.on, or was() per switch); a switch whose state is not known is left out."""
    return "；".join(f"{NAME[sw]}：{TEXT[sw][bool(v)]}" for sw, v in on.items() if v is not None)


def gp_counts(rows: list[dict]) -> tuple[int, int, int]:
    """(甲級, 乙級, hidden by a rule switch) among rows of LiveView.rows: what the -GP line above the list says."""
    n = [0, 0, 0]
    for d in rows:
        why = (d.get("比對時降級") or {}).get("原因") if isinstance(d.get("比對時降級"), dict) else ""
        if why in ("-GP 甲級", "-GP 乙級"):
            n[2 if d[OFF] else why == "-GP 乙級"] += 1
    return n[0], n[1], n[2]


def strip(d: dict) -> dict:
    """A copy without the two state fields (what goes into an export or a hash of one state)."""
    d = copy(d)
    for k in (BOTH, ONE):
        d.pop(k, None)
    return d
