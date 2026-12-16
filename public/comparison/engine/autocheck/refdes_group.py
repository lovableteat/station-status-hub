"""RefDes 父階收合 + 勾選批次回覆 (owner 2026-12-10, GPT 審過無異議): pure logic for the review page list. No Streamlit here.

A parent (父階) is DISPLAY ONLY: it is not a finding, it is never written to the reply store and never exported. Findings, keys, 項次,
severity and content are untouched; a parent only changes where rows are drawn in the list.

Group rule:
- only findings that name exactly ONE RefDes (a finding over several parts is never grouped);
- a finding that already sits in a root-cause group (父項 set, or it has 子項) stays there and never joins a RefDes group;
- a RefDes with >= MIN_GROUP such findings in the rows given (= this run's rows after the live Rule pool filter) becomes a parent.
The parent is drawn at the place of its smallest visible 項次; its children follow it (expanded) whether or not their 項次 are adjacent.
"""
from __future__ import annotations

import re
from collections import Counter

MIN_GROUP = 3
GROUP_PREFIX = "G|"                      # row id of a parent in the list; a finding key never starts with it (keys are RULE|...)
RANK = {"ERROR": 3, "WARN": 2, "INFO": 1}


def gid(rd: str) -> str:
    return GROUP_PREFIX + rd


def is_group(row_id: str | None) -> bool:
    return bool(row_id) and str(row_id).startswith(GROUP_PREFIX)


def rd_of(row_id: str) -> str:
    return str(row_id)[len(GROUP_PREFIX):]


def single_refdes(d: dict) -> str | None:
    parts = [x for x in re.split(r"[\s,;]+", str(d.get("RefDes") or "")) if x]
    return parts[0] if len(parts) == 1 else None


def in_rootcause(d: dict) -> bool:
    return bool(d.get("父項")) or bool(d.get("子項"))


def groups(rows: list[dict], min_n: int = MIN_GROUP) -> dict[str, list[str]]:
    """RefDes -> keys of its children in 項次 order, for every RefDes with >= min_n single-RefDes findings outside root-cause groups."""
    by: dict[str, list[dict]] = {}
    for d in rows:
        if in_rootcause(d):
            continue
        rd = single_refdes(d)
        if rd:
            by.setdefault(rd, []).append(d)
    return {rd: [d["追蹤 Key"] for d in sorted(ds, key=lambda d: d["項次"])] for rd, ds in by.items() if len(ds) >= min_n}


def member_of(grp: dict[str, list[str]]) -> dict[str, str]:
    """finding key -> RefDes of its group."""
    return {k: rd for rd, ks in grp.items() for k in ks}


def top_sev(ds: list[dict]) -> str:
    return max((d["嚴重度"] for d in ds), key=lambda s: RANK.get(s, 0), default="INFO")


def layout(view: list[dict], grp: dict[str, list[str]], expanded: set[str]) -> list[tuple[str, str, int]]:
    """The list as drawn: (row id, kind, depth) with kind 'group' | 'child' | 'row'. view = the findings the filters keep, in 項次 order.
    A group with no visible child is not drawn. A collapsed group draws its parent only."""
    mem = member_of(grp)
    vis: dict[str, list[str]] = {}
    for d in view:
        if (rd := mem.get(d["追蹤 Key"])) is not None:
            vis.setdefault(rd, []).append(d["追蹤 Key"])
    out: list[tuple[str, str, int]] = []
    done: set[str] = set()
    for d in view:
        k = d["追蹤 Key"]
        rd = mem.get(k)
        if rd is None:
            out.append((k, "row", 0))
            continue
        if rd in done:
            continue
        done.add(rd)
        out.append((gid(rd), "group", 0))
        if rd in expanded:
            out += [(c, "child", 1) for c in vis[rd]]
    return out


def parent_info(rd: str, grp: dict[str, list[str]], byk: dict[str, dict], visible: set[str], filled) -> dict:
    """What the parent row shows. byk = all rows of the run by key, visible = keys the filters keep, filled(d) = counts as answered."""
    kids = [byk[k] for k in grp[rd] if k in byk]
    n, m = len(kids), sum(1 for d in kids if d["追蹤 Key"] in visible)
    rules = {d["規則"] for d in kids}
    text = f"{rd} 共 {n} 筆審查項（{len(rules)} 種規則）" + (f"，目前顯示 {m} 筆" if m != n else "")
    return {"rd": rd, "n": n, "m": m, "k": len(rules), "sev": top_sev(kids), "done": sum(1 for d in kids if filled(d)),
            "text": text, "disp": f"已回 {sum(1 for d in kids if filled(d))}/{n}", "first": min(d["項次"] for d in kids)}


def tri(keys: list[str], checked: set[str]) -> str:
    """'all' | 'some' | 'none' of the keys ticked (an empty list is 'none')."""
    n = sum(1 for k in keys if k in checked)
    return "none" if n == 0 else "all" if n == len(keys) else "some"


def toggle_group(visible_kids: list[str], checked: set[str]) -> set[str]:
    """Ticking a parent = all its VISIBLE children on (or all off when they already all are). Hidden children are never touched."""
    out = set(checked)
    if visible_kids and tri(visible_kids, out) == "all":
        out -= set(visible_kids)
    else:
        out |= set(visible_kids)
    return out


def prune(checked: set[str], visible: set[str]) -> set[str]:
    """A filter / search / rule / state filter changed: ticks of findings it hides are dropped (collapse, scroll, sort keep them)."""
    return {k for k in checked if k in visible}


def source_zh(d: dict) -> str:
    """個別 / 批次 / 未填 beside the 處置 of a child."""
    if not d.get("處置"):
        return "未填"
    return "批次" if d.get("回覆來源") == "BATCH" else "個別"


def summary(ds: list[dict], filled) -> dict:
    """Batch header numbers for the ticked findings."""
    parts = Counter(single_refdes(d) or (str(d.get("RefDes") or "").strip() or "(無)") for d in ds)
    return {"n": len(ds), "parts": parts, "rules": Counter(d["規則"] for d in ds), "sevs": Counter(d["嚴重度"] for d in ds),
            "has": sum(1 for d in ds if d.get("處置")), "blank": sum(1 for d in ds if not d.get("處置"))}


def plan(ds: list[dict], fields: dict[str, str], overwrite: bool) -> dict[str, dict[str, str]]:
    """key -> fields a batch would write. Only fields given (non-empty) are applied. Default (overwrite False) = only findings whose 處置 is
    still empty, and inside them only empty fields (a typed 備註 is never replaced). overwrite True = every ticked finding, given fields
    replace what is stored. A finding where nothing would change is left out."""
    want = {f: v.strip() for f, v in fields.items() if (v or "").strip()}
    out: dict[str, dict[str, str]] = {}
    for d in ds:
        if not overwrite and d.get("處置"):
            continue
        ch = {f: v for f, v in want.items() if (overwrite or not (d.get(f) or "")) and v != (d.get(f) or "")}
        if ch:
            out[d["追蹤 Key"]] = ch
    return out
