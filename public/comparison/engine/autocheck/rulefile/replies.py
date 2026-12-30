"""Old review replies against the results of this run: the data layer of spec 5.5 (contract D24a). No UI here.

A reply carries what was stored with the result it answered: rule id, the key of the result inside the rule (its kind is part
of the key, so a per-pin or per-row result never pairs with a whole-part result), dictionary version, settings hash, and the
five things of a row of result (object hash, state, reason kind, digest, text). The four steps, in this order and no other:

  1  find the result of the same rule and the same key        none: NOT_RUN (the rule did not run) or NO_MATCH
  2  dictionary version, settings hash, judging condition      one differs: METHOD   「判定方式已變」
  3  object hash                                               differs: HISTORY
  4  state; for a whole-part result the reason kind and, when
     it is "install state unknown", which row of G5 said so    one differs: VERDICT  歷史，「判定已變」
  Judging condition (contract v0.8.7 D24a, spec v0.17 5.5): the SKU column chosen for the compare and where the install states
  came from (company BOM / exported BOM / the drawing's marks only). A reply stored without one never equals this run's.
  A reply that is not kept is never thrown away: Match.old is shown as "先前回覆" beside the result of this run.
  all the same: KEPT. Only then the digests are compared (RFC 8785 text of each): different = `changed`, both texts are shown,
  the reply stays. A reply without a stored digest (older data) is never `changed`."""
from __future__ import annotations

from dataclasses import dataclass

from . import jcs
from .dictionary import DICT_VERSION

NOT_RUN, NO_MATCH, METHOD, HISTORY, VERDICT, KEPT = "not_run", "no_match", "method_changed", "history", "verdict_changed", "kept"
ZH = {NOT_RUN: "規則這次沒有執行", NO_MATCH: "這次沒有對應結果", METHOD: "判定方式已變", HISTORY: "歷史", VERDICT: "歷史（判定已變）",
      KEPT: "沿用"}
CHANGED_ZH = "數值或原因已變，回覆沿用"
NO_BOM_MEMBERS = "沒有 BOM 而無法判定的成員已變"
COND_LINE = "因為 SKU 欄或 BOM 來源跟回覆當時不同而沒有沿用的回覆 {n} 筆：回覆沒有刪，在各筆結果旁邊顯示成「先前回覆（判定方式已變）」，請對照後重填。"


def condition(sku: str, source: str) -> dict:
    """The judging condition of one compare. source: Board.source (company / export / marks_only)."""
    return {"sku": sku or "", "source": source}


def record(res, settings_hash: str, dict_version: int = DICT_VERSION, cond: dict | None = None) -> dict:
    """What is stored with a row of result, and copied onto a reply when the reviewer saves it."""
    return {"rule": res.rule, "key": list(res.key), "dict": dict_version, "settings": settings_hash, "cond": cond, "hash": res.hash,
            "state": res.state, "reason": res.reason, "sub": res.sub, "digest": res.digest, "text": res.text}


@dataclass
class Match:
    how: str                    # one of the six above
    old: dict
    new: dict | None = None     # this run's record; None for NOT_RUN / NO_MATCH
    changed: bool = False       # KEPT only: the digest differs, show both texts
    why: str = ""               # NOT_RUN: why the rule did not run
    cond: bool = False          # METHOD only: the judging condition differs (the SKU column or the source of the install states)

    def texts(self):
        """(line of the reply's time, line of this run) to show side by side, or None."""
        if not self.changed:
            return None
        return f"回覆當時：{self.old.get('text', '')}", f"這次：{self.new['text']}"


def why(m: "Match") -> str:
    """The words beside an earlier reply that was not kept."""
    if m.how == METHOD and m.cond:
        return "判定方式已變：SKU 欄或 BOM 來源跟回覆當時不同"
    if m.how == HISTORY:
        # the one row that stands for a rule's no-BOM undetermined results: its hash is the set of its members (QA 2026-12-23 N-1)
        return NO_BOM_MEMBERS if (m.old.get("key") or [None])[0] == "no_bom" else "規則或它看的對象已變"
    if m.how == VERDICT:
        return "判定已變"
    return ZH[m.how] + (f"：{m.why}" if m.why else "")


def compare(old: dict, new: dict[tuple, dict], not_run: dict[str, str] | None = None) -> Match:
    """old: one reply's record. new: {(rule, *key): record} of this run. not_run: {rule id: reason} of the rules of the file
    that did not run this time (too new)."""
    if old["rule"] in (not_run or {}):
        return Match(NOT_RUN, old, why=not_run[old["rule"]])
    cur = new.get((old["rule"], *old["key"]))
    if cur is None:
        return Match(NO_MATCH, old)
    same_cond = old.get("cond") is not None and cur.get("cond") is not None and jcs.dumps(old["cond"]) == jcs.dumps(cur["cond"])
    if old.get("dict") != cur["dict"] or old.get("settings") != cur["settings"] or not same_cond:
        return Match(METHOD, old, cur, cond=not same_cond)
    if old["hash"] != cur["hash"]:
        return Match(HISTORY, old, cur)
    whole = old["key"][0] == "whole"
    if old["state"] != cur["state"] or (whole and (old.get("reason") != cur["reason"] or (old.get("sub") or "") != (cur.get("sub") or ""))):
        return Match(VERDICT, old, cur)
    changed = old.get("digest") is not None and jcs.dumps(old["digest"]) != jcs.dumps(cur["digest"])
    return Match(KEPT, old, cur, changed)


def compare_all(olds: list[dict], runs: list, settings_hash: str, not_run: dict[str, str] | None = None, cond: dict | None = None) -> dict:
    """runs: the RuleRun list of Engine.run(). Returns {"matches": [Match], "counts": {how: n}, "changed": n, "cond": n} (cond = not
    kept because the judging condition differs: the first page says so in a line of its own, COND_LINE)."""
    new = {(r.rule, *r.key): record(r, settings_hash, cond=cond) for run in runs for r in run.results}
    ms = [compare(o, new, not_run) for o in olds]
    counts: dict = {}
    for m in ms:
        counts[m.how] = counts.get(m.how, 0) + 1
    return {"matches": ms, "counts": counts, "changed": sum(m.changed for m in ms), "cond": sum(m.cond for m in ms)}
