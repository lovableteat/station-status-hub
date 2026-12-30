"""Row signatures (design v0.2 DR07, §11 DR07, §13 P1-2).

A row counts as signed only when 簽核狀態 = 已簽核, 簽核人 and 簽核日 are filled AND 簽核雜湊 equals the hash of
    the row's own content (every schema column except 簽核狀態 / 簽核雜湊)
  + the content of what it depends on:
      every row of a part   -> PART MPN scope (原廠, 完整MPN, mpn_regex)
      PIN / POWER_DOMAIN / STRAP -> the PACKAGE row of THAT package only (腳號集合, 腳數, 封裝代碼)
      PIN with a domain_id  -> that POWER_DOMAIN row (PWR 腳號, 電壓範圍)
      PARAM                 -> its DICT row (per param_id, dict版本 included); a row written for a domain (VCCA) also
                               every POWER_DOMAIN row of that name in the part
Typing 已簽核 is not enough: the hash is written by `autocheck ds sign`, which only fills EMPTY hashes. A changed row
or dependency leaves a stale hash -> 失效待重簽 until an RD re-signs it on purpose (clears the hash or --resign).
Hash text: "h1:<content 12 hex>.<dependencies 12 hex>" so a stale row tells whether it or a dependency changed.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import re

from . import parse
from .convert import sheet
from .schema import (
    APPLY,
    SEED_OK,
    SEED_UNVERIFIED,
    SHEETS,
    SIG_COLS,
    SIGNED,
    SIGNED_SHEETS,
    STALE,
)

PART_SCOPE = ("原廠", "完整MPN", "mpn_regex(已簽核才用)")
PACKAGE_DEP = ("原廠封裝代碼", "物理腳號集合", "腳數")
DOMAIN_DEP = ("PWR 腳號", "電壓範圍")
DATE_RX = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def valid_day(s: str) -> bool:
    """A real calendar day written YYYY-MM-DD."""
    if not DATE_RX.match(s or ""):
        return False
    try:
        dt.date.fromisoformat(s)
    except ValueError:
        return False
    return True


def _h(obj) -> str:
    return hashlib.sha256(json.dumps(obj, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()[:12]


class Index:
    """Lookups the hash needs (built once per document)."""

    def __init__(self, doc: dict):
        g = lambda r, c: (r.get(c) or "").strip()
        self.part = {g(r, "part_id"): r for r in sheet(doc, "PART") if r}
        self.package = {(g(r, "part_id"), g(r, "package_id")): r for r in sheet(doc, "PACKAGE") if r}
        self.domain = {(g(r, "part_id"), g(r, "package_id"), g(r, "domain_id")): r for r in sheet(doc, "POWER_DOMAIN") if r}
        self.dict = {g(r, "param_id"): r for r in sheet(doc, "DICT") if r}


def _pick(row: dict | None, cols) -> list[str] | str:
    return "MISSING" if row is None else [row.get(c, "") for c in cols]


def content(sheet_name: str, row: dict) -> list[str]:
    return [row.get(c, "") for c in SHEETS[sheet_name]["cols"] if c not in SIG_COLS]


def deps(sheet_name: str, row: dict, ix: Index) -> dict:
    pid = (row.get("part_id") or "").strip()
    out = {"part": _pick(ix.part.get(pid), PART_SCOPE)} if sheet_name != "PART" else {}
    pkg = (row.get("package_id") or "").strip()
    if sheet_name in ("PIN", "POWER_DOMAIN", "STRAP"):
        out["package"] = _pick(ix.package.get((pid, pkg)), PACKAGE_DEP)
    if sheet_name == "PIN" and (row.get("domain_id") or "").strip():
        out["domain"] = _pick(ix.domain.get((pid, pkg, row["domain_id"].strip())), DOMAIN_DEP)
    if sheet_name == "PARAM":
        d = ix.dict.get((row.get("param_id") or "").strip())
        out["dict"] = "MISSING" if d is None else [d.get(c, "") for c in SHEETS["DICT"]["cols"]]
        on = set(parse.names(row.get("適用腳/domain", "")))
        doms = [[p, x, *_pick(r, DOMAIN_DEP)] for (i, p, x), r in sorted(ix.domain.items()) if i == pid and x in on]
        if doms:
            out["domains"] = doms
    return out


def row_hash(sheet_name: str, row: dict, ix: Index) -> str:
    return f"h1:{_h([sheet_name, content(sheet_name, row)])}.{_h(deps(sheet_name, row, ix))}"


def state(sheet_name: str, row: dict, ix: Index) -> str:
    """Effective signature state: 已簽核 (valid) | 失效待重簽 | 內建沿用 | 內建未驗證 | 未簽."""
    s = (row.get("簽核狀態") or "").strip()
    if s in (SEED_OK, SEED_UNVERIFIED):
        return s if (row.get("簽核雜湊") or "") == row_hash(sheet_name, row, ix) else STALE
    if s == STALE:
        return STALE                                   # written down as stale: only --resign brings it back
    if s != SIGNED:
        return "未簽"
    if not (row.get("簽核人") or "").strip() or not valid_day((row.get("簽核日") or "").strip()):
        return "未簽"
    return SIGNED if (row.get("簽核雜湊") or "") == row_hash(sheet_name, row, ix) else STALE


def stale_reason(sheet_name: str, row: dict, ix: Index) -> str:
    old = (row.get("簽核雜湊") or "").strip()
    new = row_hash(sheet_name, row, ix)
    if not old.startswith("h1:") or "." not in old:
        return "雜湊格式不認得"
    oc, od = old[3:].split(".", 1)
    nc, nd = new[3:].split(".", 1)
    why = []
    if oc != nc:
        why.append("本列內容改了")
    if od != nd:
        why.append("依賴改了（" + "、".join(k for k in deps(sheet_name, row, ix)) + " 其中之一）")
    return "；".join(why) or "相同"


def usable(sheet_name: str, row: dict, ix: Index) -> bool:
    """Design §5: only signed + applicable rows with a value are adopted (seeds: built-in library as it was)."""
    if (row.get("取得狀態") or "").strip() not in ("AI草稿", "人工填"):
        return False
    if (row.get("適用性") or "").strip() != APPLY[0]:
        return False
    return state(sheet_name, row, ix) in (SIGNED, SEED_OK, SEED_UNVERIFIED)


def sign(doc: dict, resign_parts: set[str] | None = None, mark_stale: bool = False,
         skip: set[tuple[str, int]] | None = None) -> dict:
    """Fill the hash of rows an RD marked 已簽核 (簽核人 + 簽核日 filled, hash empty).
    resign_parts: part_ids whose 已簽核 / 失效待重簽 rows are re-hashed even with a stale hash (the RD re-checked them).
    mark_stale: write 失效待重簽 into rows whose hash no longer matches.
    skip: (sheet, Excel row) the validator rejects: never hashed (a bad value must not get a signature)."""
    ix = Index(doc)
    res = {"signed": [], "stale": [], "problems": []}
    resign_parts = resign_parts or set()
    for name in SIGNED_SHEETS:
        for i, row in enumerate(sheet(doc, name), 2):
            if not row:
                continue
            s = (row.get("簽核狀態") or "").strip()
            pid = (row.get("part_id") or "").strip()
            where = f"{name} 第 {i} 列 {pid}"
            if s != SIGNED and not (s == STALE and pid in resign_parts):
                continue
            if (name, i) in (skip or set()):
                res["problems"].append(f"{where}: 驗證器有錯，先修再簽")
                continue
            who, day = (row.get("簽核人") or "").strip(), (row.get("簽核日") or "").strip()
            if not who or not day:
                res["problems"].append(f"{where}: 標了已簽核但簽核人或簽核日空白，不算簽")
                continue
            if not valid_day(day):
                res["problems"].append(f"{where}: 簽核日要寫 YYYY-MM-DD（現在是 {day!r}）")
                continue
            h = row_hash(name, row, ix)
            old = (row.get("簽核雜湊") or "").strip()
            if not old or pid in resign_parts:
                if old != h or s == STALE:
                    row["簽核雜湊"], row["簽核狀態"] = h, SIGNED
                    res["signed"].append(where)
            elif old != h:
                res["stale"].append(f"{where}: {stale_reason(name, row, ix)}")
                if mark_stale:
                    row["簽核狀態"] = STALE
    return res


def seed_hash(doc: dict) -> None:
    """Seed rows (內建沿用 / 內建未驗證) get their hash at import so a later edit shows as 失效待重簽."""
    ix = Index(doc)
    for name in SIGNED_SHEETS:
        for row in sheet(doc, name):
            if row and (row.get("簽核狀態") or "").strip() in (SEED_OK, SEED_UNVERIFIED):
                row["簽核雜湊"] = row_hash(name, row, ix)
