"""Compiler (design v0.2 §1, DR04, DR08): adopted rows only -> one compiled YAML the engine reads.

Adopted = usable() in sign.py: 取得狀態 AI草稿/人工填 + 適用 + valid signature (or a built-in seed). A PIN / domain /
param counts only when its PART is adopted too; a pin / domain only when its PACKAGE is adopted.
Output is deterministic (no time stamp inside): compiling the same library twice gives the same bytes. lib_version is
the first 12 hex of the SHA-256 of the canonical source JSON; the publish log (next to the file) has the time.
Publish = write a candidate, re-read and check it, move the old file to <name>.<old version>.bak, rename the
candidate into place (os.replace is atomic on one volume). A failed compile leaves the published file untouched.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
from pathlib import Path

import yaml

from . import compiled, parse
from .compiled import COMPILED_FORMAT, COMPILED_VERSION
from .convert import sheet
from .mpn import package_codes
from .schema import SEED_OK, SEED_UNVERIFIED
from .sign import Index, state, usable
from .validate import blocking, validate


def source_sha(doc: dict) -> str:
    return hashlib.sha256(json.dumps(doc, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()


def _g(r: dict, c: str) -> str:
    return (r.get(c) or "").strip()


def mpn_regex(part: dict) -> str:
    """Full MPN first (whole token), then the signed regex (DR01)."""
    alts = []
    full = _g(part, "完整MPN")
    if full:
        alts.append(r"(?<![A-Z0-9])" + re.escape(full) + r"(?![A-Z0-9])")
    rx = _g(part, "mpn_regex(已簽核才用)")
    if rx:
        alts.append(rx)
    return alts[0] if len(alts) == 1 else "(?:" + "|".join(alts) + ")"


def _i2c_entry(r: dict, part: dict, seed: bool, sig: str) -> dict:
    mode = _g(r, "模式")
    pins, _ = parse.addr_pins(_g(r, "位址腳(MSB先)")) if _g(r, "位址腳(MSB先)") else ([], "")
    kp, _ = parse.kind_port(_g(r, "kind/port"))
    e: dict = {"name": _g(r, "名稱") or f"{_g(part, '完整MPN') or _g(part, 'mpn_regex(已簽核才用)')} [{_g(r, 'part_id')}]",
               "mpn": _g(part, "mpn_regex(已簽核才用)") if seed else mpn_regex(part)}
    if kp.get("kind", "device") != "device":
        e["kind"] = kp["kind"]
    e["addr_pins"] = [x[0] if len(x) == 1 else x for x in pins]
    if _g(r, "可否懸空"):
        e["float_ok"] = _g(r, "可否懸空") == "是"
    if _g(r, "懸空視為"):
        e["float_as"] = _g(r, "懸空視為")
    if mode == "PIN_DECODE":
        m, err = parse.addr_map(_g(r, "狀態→7-bit位址"), len(pins))
        if "base" in m:
            e["base"] = m["base"]
        else:
            e["table"] = m.get("table", {}) if not err else {}
    elif mode == "FIXED_SINGLE":
        e["fixed"] = parse.addr7(_g(r, "狀態→7-bit位址") or _g(r, "同時占用集合"))[0]
    elif mode == "FIXED_SET":
        occ, _ = parse.addr_set(_g(r, "同時占用集合"))
        e["fixed"], e["occupies"] = occ[0], occ
    f, _ = parse.fmax(_g(r, "fmax_kHz(條件)"))
    if f:
        e["fmax_khz"] = f
    for k in ("channel_sda", "channel_scl", "side_sda", "side_scl"):
        if k in kp:
            e[k] = kp[k]
    src = _g(part, "URL或檔案SHA")
    if _g(r, "頁碼/證據"):
        src = (src + " " + _g(r, "頁碼/證據")).strip()
    e["src"] = src
    if seed:
        if sig == SEED_UNVERIFIED:
            e["verified"] = False
    else:
        e.update(part_id=_g(r, "part_id"), signed_by=_g(r, "簽核人"), signed_date=_g(r, "簽核日"), origin="datasheet")
    return e


def compile_doc(doc: dict) -> dict:
    ix = Index(doc)
    parts_ok = {pid: r for pid, r in ix.part.items() if usable("PART", r, ix)}
    out_parts: dict[str, dict] = {}
    for pid, r in parts_ok.items():
        if pid.startswith("S"):
            continue                                   # seeds carry the I2C library only
        out_parts[pid] = {"part_id": pid, "mpn_full": _g(r, "完整MPN"), "mpn_regex": _g(r, "mpn_regex(已簽核才用)"),
                          "category": _g(r, "類別"), "datasheet": _g(r, "URL或檔案SHA"), "packages": {}, "params": []}
    # signed + applicable pin rows first: a domain counts only when its supply pins do (Codex round 1 #30)
    pin_ok = {(_g(r, "part_id"), _g(r, "package_id"), _g(r, "腳號")): _g(r, "電氣型態")
              for r in sheet(doc, "PIN") if r and usable("PIN", r, ix)}
    pk_ok = set()
    for r in sheet(doc, "PACKAGE"):
        pid, pkg = _g(r, "part_id"), _g(r, "package_id")
        if pid in out_parts and usable("PACKAGE", r, ix):
            pins, _ = parse.pin_set(_g(r, "物理腳號集合"))
            out_parts[pid]["packages"][pkg] = {
                "codes": package_codes(pkg, _g(r, "原廠封裝代碼")), "pin_set": pins, "pins": {}, "domains": {}}
            pk_ok.add((pid, pkg))
    for r in sheet(doc, "POWER_DOMAIN"):
        pid, pkg = _g(r, "part_id"), _g(r, "package_id")
        if (pid, pkg) in pk_ok and usable("POWER_DOMAIN", r, ix):
            rng = parse.volt_range(_g(r, "電壓範圍"))[0] if _g(r, "電壓範圍") else None
            pw = parse.names(_g(r, "PWR 腳號"))
            if pw and all(pin_ok.get((pid, pkg, n)) == "PWR" for n in pw):
                out_parts[pid]["packages"][pkg]["domains"][_g(r, "domain_id")] = {
                    "pins": pw, "range": list(rng) if rng else None}
    for r in sheet(doc, "PIN"):
        pid, pkg = _g(r, "part_id"), _g(r, "package_id")
        if (pid, pkg) not in pk_ok or not usable("PIN", r, ix):
            continue
        dom = _g(r, "domain_id")
        p = {"name": _g(r, "datasheet腳名"), "etype": _g(r, "電氣型態")}
        if _g(r, "功能角色"):
            p["role"] = _g(r, "功能角色")
        if dom and dom in out_parts[pid]["packages"][pkg]["domains"]:
            p["domain"] = dom                         # a domain that is not adopted is left out (not guessed)
        for c, k in (("NC處理", "nc"), ("未用時處理", "unused"), ("內建上下拉", "internal_pull"), ("適用模式", "mode")):
            if _g(r, c):
                p[k] = _g(r, c)                       # 收錄未生效 (CONSUMER): carried, no rule reads it in phase 1
        out_parts[pid]["packages"][pkg]["pins"][_g(r, "腳號")] = p
    for r in sheet(doc, "PARAM"):
        pid = _g(r, "part_id")
        if pid not in out_parts or not usable("PARAM", r, ix):
            continue
        vcc, _ = parse.vcc_cond(_g(r, "VCC條件"))
        cur, _ = parse.current(_g(r, "電流/其他條件"))
        row = {"param": _g(r, "param_id"), "pins": parse.names(_g(r, "適用腳/domain")),
               "vcc": list(vcc) if vcc else None, "cond": {cur[0]: cur[1]} if cur else {},
               "cond_text": _g(r, "電流/其他條件"), "mode": _g(r, "溫度/模式"),
               "min": parse.number(_g(r, "min"))[0], "typ": parse.number(_g(r, "typ"))[0],
               "max": parse.number(_g(r, "max"))[0], "unit": _g(r, "單位"), "ref": _g(r, "表名/欄/列/原文")}
        if row["param"] == "VIL" and parse.vcc_ratio(_g(r, "max")) is not None:
            row["max_ratio"] = parse.vcc_ratio(_g(r, "max"))        # share of the pin's own supply
        if row["param"] == "VIH" and parse.vcc_ratio(_g(r, "min")) is not None:
            row["min_ratio"] = parse.vcc_ratio(_g(r, "min"))
        out_parts[pid]["params"].append(row)
    ds_i2c, seed_i2c = [], []
    for r in sheet(doc, "I2C"):
        pid = _g(r, "part_id")
        if pid not in parts_ok or not usable("I2C", r, ix) or _g(r, "模式") == "DYNAMIC":
            continue
        sig = state("I2C", r, ix)
        seed = sig in (SEED_OK, SEED_UNVERIFIED)
        (seed_i2c if seed else ds_i2c).append(_i2c_entry(r, parts_ok[pid], seed, sig))
    return {"format": COMPILED_FORMAT, "format_version": COMPILED_VERSION, "lib_version": source_sha(doc)[:12],
            "source_sha256": source_sha(doc),
            "parts": [out_parts[k] for k in sorted(out_parts)],
            "i2c": ds_i2c, "i2c_seed": seed_i2c}


def dump(compiled: dict) -> str:
    return yaml.safe_dump(compiled, allow_unicode=True, sort_keys=False, width=200)


def check_compiled(text: str) -> dict:
    """Re-read a compiled file the way the engine will; raises on anything the engine could not take."""
    return compiled.check(yaml.safe_load(text))


BUILTIN_I2C = Path(__file__).resolve().parents[2] / "config" / "i2c_devices.yaml"


def _against_builtin(comp: dict, builtin: Path) -> tuple[list[str], list[str]]:
    """(blocking, notes): seeds against the built-in I2C file the engine uses; new entries that cover a built-in part,
    seen from both sides (the new match takes a built-in name, a built-in regex takes the new full MPN)."""
    from .seed import seed_drift
    if not builtin.is_file():
        return ([f"找不到內建 I2C 庫 {builtin}，種子沒辦法核對"] if comp["i2c_seed"] else []), []
    base = (yaml.safe_load(builtin.read_text(encoding="utf-8")) or {}).get("devices") or []
    blocking_, notes = [], []
    if comp["i2c_seed"]:
        diffs, stale = seed_drift(comp["i2c_seed"], builtin)
        blocking_ = [f"內建沿用跟內建檔不同：{x}" for x in diffs]
        if stale:
            notes.append(f"內建 {len(stale)} 筆沒有有效的內建沿用列（改過待簽，或已由 RD 改簽），引擎的內建值照留：{', '.join(stale[:8])}")
    full = {p["part_id"]: p["mpn_full"] for p in comp["parts"]}
    for e in comp["i2c"]:
        pid = e["part_id"]
        hit = [str(b["name"]) for b in base if re.search(e["mpn"], str(b["name"]), re.IGNORECASE)
               or (full.get(pid) and re.search(str(b["mpn"]), full[pid], re.IGNORECASE))]
        if hit:
            who = f"（{e.get('signed_by')} {e.get('signed_date')} 簽）"
            notes.append(f"{pid} {full.get(pid) or e['name']}{who} 會蓋過內建 {', '.join(hit[:8])}，確認是同一顆")
    return blocking_, notes


def _not_read(doc: dict, ix: Index) -> list[str]:
    """Signed rows no rule of this phase reads (design CONSUMER: 已收錄未生效)."""
    n = sum(1 for r in sheet(doc, "STRAP") if r and usable("STRAP", r, ix))
    dyn = sum(1 for r in sheet(doc, "I2C") if r and _g(r, "模式") == "DYNAMIC" and usable("I2C", r, ix))
    from collections import Counter
    par = Counter(_g(r, "param_id") for r in sheet(doc, "PARAM") if r and usable("PARAM", r, ix))
    pull = sum(1 for r in sheet(doc, "PIN") if r and _g(r, "內建上下拉") and usable("PIN", r, ix))
    out = [f"STRAP {n} 列"] * bool(n) + [f"I2C DYNAMIC {dyn} 列"] * bool(dyn) + [f"PIN 內建上下拉 {pull} 腳"] * bool(pull)
    out += [f"PARAM {k} {v} 列" for k, v in sorted(par.items()) if k not in ("VOL", "VIL")]
    return [f"已收錄未生效（這一期沒有規則讀）：{'、'.join(out)}"] if out else []


class _Lock:
    """One publisher at a time for one target file (lock file next to it, removed at the end)."""

    def __init__(self, out: Path):
        self.p = out.with_name(out.name + ".lock")

    def __enter__(self):
        os.close(os.open(self.p, os.O_CREAT | os.O_EXCL | os.O_WRONLY))

    def __exit__(self, *a):
        self.p.unlink(missing_ok=True)


def publish(doc: dict, out: str | Path, builtin: str | Path = BUILTIN_I2C) -> tuple[bool, list[str]]:
    """Validate -> compile -> compare the seeds with the built-in file -> candidate -> check -> atomic replace.
    (published?, messages)."""
    msgs = []
    bad = blocking(validate(doc))
    if bad:
        return False, [x.text() for x in bad] + ["驗證沒過：正式檔沒動"]
    comp = compile_doc(doc)
    drift, notes = _against_builtin(comp, Path(builtin))
    if drift:
        return False, drift + ["內建檔與主檔的種子要先對齊（重跑 ds seed，或把改動簽核）：正式檔沒動"]
    msgs += notes + _not_read(doc, Index(doc))
    raw = dump(comp).encode("utf-8")                         # bytes from here on: Windows must not turn LF into CRLF
    out = Path(out)
    try:
        with _Lock(out):
            return _swap(comp, raw, out, msgs)
    except FileExistsError:
        return False, [f"另一個發布正在跑（{out.name}.lock）；確定沒有的話刪掉這個檔再試。正式檔沒動"]


def _swap(comp: dict, raw: bytes, out: Path, msgs: list[str]) -> tuple[bool, list[str]]:
    cand = out.with_name(f"{out.name}.{os.getpid()}.candidate")
    cand.write_bytes(raw)
    try:
        check_compiled(cand.read_bytes().decode("utf-8"))
    except Exception as x:                                  # noqa: BLE001
        return False, [f"候選檔檢查失敗：{x}；正式檔沒動（候選檔留在 {cand.name}）"]
    sha = hashlib.sha256(raw).hexdigest()
    if out.exists():
        old = out.read_bytes()
        if old == raw:
            cand.unlink()
            return True, msgs + [f"內容相同，沒換檔（lib_version {comp['lib_version']}）"]
        try:
            ov = (yaml.safe_load(old.decode("utf-8")) or {}).get("lib_version") or "old"
        except (yaml.YAMLError, UnicodeDecodeError, AttributeError):
            ov = "broken"
        bak = out.with_name(f"{out.name}.{ov}.bak")
        bak.write_bytes(old)
        msgs.append(f"舊檔備份 {bak.name}（回退：把它改回 {out.name}）")
    os.replace(cand, out)
    out.with_name(out.name + ".sha256").write_bytes(f"{sha}  {out.name}\n".encode())
    with open(out.with_name(out.name + ".log"), "a", encoding="utf-8") as f:
        f.write(f"{dt.datetime.now().astimezone().isoformat(timespec='seconds')} lib_version={comp['lib_version']} sha256={sha} "
                f"parts={len(comp['parts'])} i2c={len(comp['i2c'])} seed={len(comp['i2c_seed'])}\n")
    msgs.append(f"已發布 {out.name} lib_version {comp['lib_version']} SHA-256 {sha[:16]}…")
    return True, msgs
