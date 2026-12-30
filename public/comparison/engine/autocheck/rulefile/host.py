"""What the main program gives the rule file engine about itself, and the three things of a rule file that act on the BUILT-IN
rules (v0.6.0 stage C): tune, exceptions, replaces. Called by bridge only, and only for a compare that was given a rule file.

env()         the loader's Env: every built-in rule with its semantic version, whether it can be an ERROR with this config and
              whether it is protected; the whitelist of setting keys a tune may touch with the list BUILT INTO the program.
tuned()       a copy of the config with the tune entries that load applied (add / remove on a list), and what each one did. A word taken out
              of a list makes a check look at less: it stays until somebody has said yes to it (coordinator 2026-12-24, rulepool.usr_asks).
excepted()    contract 3.4 / design v1.5 section 4: which built-in findings an exception covers. Covered = the finding hangs on one
              part (or one pin of it), the part's value text AND the BOM main item AND every alternate match `part`, the finding is
              not an ERROR. No BOM row = not covered.
superseded()  design v1.5 section 4: a built-in finding of a replaced rule is superseded only when the new rule ran and CAUGHT every
              object the old finding hangs on; old caught / new fine = both stay and the difference is said.
excepted() and superseded() change no finding. The caller (bridge.settle) lists a covered finding as INFO with a mark that keeps
its severity (coordinator 2026-12-23: nothing the tool found is hidden by an exception; like a power part), and takes a superseded
finding out of the list, counted on the first page (the new rule's own result stands in its place).
What is never taken out (coordinator 2026-12-23 after the QA of this stage, owner 2026-12-23 「判成短路就是 ERROR」):
  * an old finding that is an ERROR: it stays at ERROR with the mark 「已有規則檔規則 … 取代」 (note_replaced);
  * anything, when the Rule pool profile of this compare turns the NEW rule off (nobody would report the object then);
  * a finding of a rule that speaks about the DIFFERENCE between the two revisions (DIFF_GROUPS): a rule of the file looks at the
    new revision only, the two do not say the same thing (design v1.5 section 4: the same revision, RefDes, pin and net);
  * a finding on a pin whose net is not the one the old finding names.
A finding that is INFO already is not touched by an exception (its text is its reply fingerprint), only counted."""
from __future__ import annotations

import copy
import hashlib
import json

from . import hashes
from .engine import HIT, OK
from .glob import Spec
from .loader import Env, Loaded

# Setting keys a tune may add to / remove from (contract U02: a key that is not here = that entry is not applied, N10), each with the built-in
# rule that reads the list. First version: the one list the contract's own example names. A key that can change a protected rule must never
# be added here, nor one whose list can make a check look at less when a word is ADDED: only what a tune removes is asked about.
TUNE_KEYS = {"netrules.ctrl_pull.tokens": "CTRL_PULL_NONE"}
# Semantic version of a built-in rule (exceptions are bound to it, spec 3.4): 1 for every rule as of v0.6.0. A rule whose meaning
# changes gets its number raised HERE, in the same commit; an exception written for the old number is then not applied (N11).
BUILTIN_REV: dict[str, int] = {}
# Rules whose findings the main program merges into one row per page / per value AFTER this point (grouping.group_findings): the
# merged row is built anew, a mark on one part would be lost or spread to the others. An exception on one of them is not applied
# and the first page says so. (MLCC_DERATING can be an ERROR, the loader refuses an exception on it anyway.)
GROUPED = ("STUFF_CHANGED", "PART_SYMBOL_CHANGED", "MLCC_DERATING", "NON_MLCC_RATIO")
EXC_KEY = "rulefile_exception"          # Finding.evidence[...] = {"id", "was": severity before, "detail": detail before, "reason"}
SUP_KEY = "rulefile_superseded"         # Finding.evidence[...] = {"by": the rule of the file}: not listed, kept for the review page
REP_KEY = "rulefile_replaced"           # Finding.evidence[...] = {"by": the rule of the file, "detail": detail before}
# Groups of built-in rules (rulepool.RULES[rule][0]) that report what CHANGED between the two revisions. `replaces` never takes
# one of their findings out.
DIFF_GROUPS = ("CONN", "PART", "BOM")
MARK_RX = r"^〔(?:規則檔例外 [^〕]*|已有規則檔規則 [^〕]*取代[^〕]*)〕"      # the two marks below, in front of a detail


def mark(exc_id: str, was: str) -> str:
    """In front of the detail of a covered finding; the same shape as the power-part mark."""
    return f"〔規則檔例外 {exc_id}，原 {was}〕"


def replaced_mark(by: str, was: str) -> str:
    return f"〔已有規則檔規則 {by} 取代，原 {was} 照列〕"


def unmarked(detail: str) -> str:
    """A detail without the mark of this module in front: what the reply fingerprint is made of (review._dg_original)."""
    import re
    return re.sub(MARK_RX, "", detail or "", count=1)


def lower(f, exc: dict) -> None:
    """A covered WARN finding stays in the list as INFO. What it was is kept in its evidence: the review data stores that as a
    compare-time downgrade (review._dg_original), so the row's fingerprint is the one it had before and a reply stays with it.
    Never called for an ERROR (not covered) or an INFO (nothing to lower; its text must not move, QA 2026-12-23 P1-4)."""
    was = f.severity
    if was != "WARN":
        return
    f.evidence = {**(f.evidence or {}), EXC_KEY: {"id": exc["id"], "was": was, "detail": f.detail, "reason": exc.get("reason", "")}}
    f.detail = mark(exc["id"], was) + (f.detail or "")
    f.severity = "INFO"


def set_aside(f, by: str) -> None:
    """A superseded finding is in no output file. It is kept for the review page (pipeline: the held list), which hides it while
    the new rule is listed and shows it again when the profile chosen THERE turns the new rule off (re-check 2026-12-23 N-1)."""
    f.evidence = {**(f.evidence or {}), SUP_KEY: {"by": by}}


def note_replaced(f, by: str) -> None:
    """An ERROR a rule of the file also caught: it stays an ERROR, the detail says a new rule stands for it. The text before is
    kept the same way as in lower(), so a reply stays with the row."""
    f.evidence = {**(f.evidence or {}), REP_KEY: {"by": by, "was": f.severity, "detail": f.detail}}
    f.detail = replaced_mark(by, f.severity) + (f.detail or "")


def errors(cfg: dict) -> set[str]:
    """Built-in rules that can be an ERROR with this config, for the loader: it refuses an exception on every one of them. Read from the Rule
    pool's own list, the severity table (autocheck/severity.py; QA 2026-12-23 P2-2: PINS_SWAPPED, OD_NO_PULLUP) and the settings that hold one
    level. A level set per rule or per case (i2c.severity, netrules.ctrl_pull.severity) is not seen here, only by rulepool.can_error(), the
    list the pages ask by: this one decides which rule files are accepted, and that was not to change with the questions (coordinator
    2026-12-24). An ERROR is never lowered whatever is accepted, see lower()."""
    from .. import rulepool as rp
    from .. import severity as sv
    out = set(rp.CAN_ERROR)
    out.update(r for r, cases in sv.LOOKUP.items() if "ERROR" in cases.values())
    out.update(r for r, levels in sv.WRITTEN.items() if "ERROR" in levels)
    for r, keys in sv.CONFIG.items():
        first = keys.split(" / ")[0].strip()
        sec = first.rsplit(".", 1)[0]
        for k in keys.split(" / "):
            k = k.strip()
            if str(_get(cfg or {}, k if "." in k else f"{sec}.{k}") or "").upper() == "ERROR":
                out.add(r)
    return out & set(rp.RULES)


def quieter(r: dict, cfg: dict | None) -> list[str]:
    """The built-in rules whose WARN results this rule of the file (an entry of catalog_of) takes out of the list although it is only an INFO
    itself: the default list shows ERROR and WARN, so neither of the two is seen there (QA 2026-12-23 S-12; coordinator: allowed, but
    somebody confirms it first). The ones it does not really replace (is_diff, GROUPED) are left out; a level that is not known counts."""
    from .. import rulepool as rp
    from .. import severity as sv
    if r.get("severity") != "INFO" or not r.get("runs"):
        return []
    return [x for x in dict.fromkeys(r.get("replaces") or []) if x in rp.RULES and not is_diff(x) and x not in GROUPED and sv.reports(x, cfg) & {"WARN", ""}]


def _get(cfg: dict, key: str):
    cur = cfg
    for part in key.split("."):
        cur = (cur or {}).get(part) if isinstance(cur, dict) else None
    return cur


def words_in(cfg: dict, key: str) -> list[str]:
    """The list behind a tune key as its check reads it: with an empty one netrules._ctrl_pull goes by its built-in words."""
    from ..checks.netrules import CTRL_TOKENS
    return [str(x) for x in _get(cfg, key) or CTRL_TOKENS]


def tunes(loaded: Loaded) -> list[dict]:
    """The tune entries of the file that load: [{id, key, add, remove}], a word written twice once."""
    return [{"id": t["id"], "key": t["key"], **{k: list(dict.fromkeys(t.get(k) or [])) for k in ("add", "remove")}}
            for t in loaded.doc.get("tune") or [] if t["id"] not in loaded.tune_off]


def empties(t: dict) -> bool:
    """An entry of tunes() that takes out every word the program has in that list and adds none: the way to turn a rule off, which only a
    profile does. An empty list is none to the check (words_in), so nothing goes, and there is nothing to ask about (rulepool.usr_asks)."""
    return not t["add"] and set(words_in({}, t["key"])) <= set(t["remove"])


def env(cfg: dict, shipped: dict) -> Env:
    """cfg: the config of this compare (decides which rules can be an ERROR); shipped: config/default.yaml alone (the built-in lists)."""
    from .. import rulepool as rp
    err = errors(cfg)
    rules = {r: {"rev": BUILTIN_REV.get(r, 1), "severity": "ERROR" if r in err else "WARN", "protected": r in rp.PROTECTED_RULES}
             for r in rp.RULES}
    lists = {k: [str(x) for x in v] for k in TUNE_KEYS if isinstance(v := _get(shipped, k), list)}
    return Env(builtin_rules=rules, tune_builtin=lists)


def tuned(loaded: Loaded, cfg: dict, hold=()) -> tuple[dict, list[dict]]:
    """(config for this compare, what each entry did, see effect()). The entries act on the list the compare would use (a custom config file
    included); `base` was checked against the built-in list when the file was loaded. hold = the (key, word) nobody has confirmed yet
    (rulepool.held_words). cfg itself is not touched."""
    todo = tunes(loaded)
    if not todo:
        return cfg, []
    out, did = copy.deepcopy(cfg), []
    for t in todo:
        *path, last = t["key"].split(".")
        node = out
        for part in path:
            node = node.setdefault(part, {})
        node[last], done = effect(t, cfg, hold)
        did.append(done)
    return out, did


def effect(t: dict, cfg: dict, hold=()) -> tuple[list[str], dict]:
    """(the list after one entry of tunes(), {id, key, added, removed, present, absent}). A word to add that is there already, or one to remove
    that is not, changes nothing and is said (present / absent). Only when there are any: "held" = words of `hold`, which stay for now;
    "last" = words that stay because nothing would be left (empties(), or this config has no other word)."""
    cur = words_in(cfg, t["key"])
    held = [x for x in t["remove"] if x in cur and (t["key"], x) in hold]
    gone = [x for x in t["remove"] if x in cur and x not in held]
    more, last = [x for x in t["add"] if x not in cur], []
    if empties(t) or not more and set(gone) == set(cur):
        gone, last = [], gone
    return [x for x in cur if x not in gone] + more, {
        "id": t["id"], "key": t["key"], "added": more, "removed": gone, "present": [x for x in t["add"] if x in cur],
        "absent": [x for x in t["remove"] if x not in cur], **({"held": held} if held else {}), **({"last": last} if last else {})}


def on_net(rule: str) -> bool:
    """A built-in rule whose results are keyed by the net: an exception (a part, a pin of it) never covers one."""
    from ..tracking import RULE_LEVEL
    return RULE_LEVEL.get(rule) == "net"


def hangs_on(f) -> tuple[str, str, str] | None:
    """(kind, RefDes, pin number) of the ONE object a built-in finding hangs on, spec 3.4: a pin (one part, one pin of it), a part
    (one part, no pin, no net). None = a net (every rule whose tracking key is the net, tracking.RULE_LEVEL), several parts, or
    not told apart: no exception covers it. Rather cover too little than too much."""
    if on_net(f.rule):                      # coordinator 2026-12-23 (QA P2-3), spec 3.4 as written: a rule whose results are
        return None                         # keyed by the net speaks about the net, also when it names one part and one pin
    refs = list(dict.fromkeys(getattr(f, "refdes_all", None) or f.refdes or []))
    if len(refs) != 1:
        return None
    pins = list(dict.fromkeys(f.pins or []))
    if pins:
        ref, _, num = pins[0].partition(".")
        return ("pin", ref, num) if len(pins) == 1 and ref == refs[0] and num else None
    return None if f.nets else ("part", refs[0], "")


def _part_matches(spec: Spec, d, ref: str) -> bool:
    """The value text of the drawing, the BOM main item and every alternate all match; no BOM row = no (design v1.5: one missing
    keeps the original severity)."""
    item = d.bom.get(ref) if getattr(d, "bom", None) is not None else None
    if item is None or not spec.match(d.value(ref)):
        return False
    names = [item.desc] + [alt[1] for alt in (item.alternates or [])]
    return all(isinstance(n, str) and n and spec.match(n) for n in names)


def excepted(loaded: Loaded, findings: list, d, board) -> tuple[dict, list[dict]]:
    """({id(finding): the exception that covers it}, one entry per exception that loads: {id, rule, reason, covered: [{key,
    severity, refdes}], info: [key of a finding that matches and is INFO already]}; "skipped": why, for a rule whose rows are
    merged, GROUPED).
    An ERROR finding is never covered (the loader already refuses an exception on a rule that can be an ERROR)."""
    out, gone = [], {}
    for e in loaded.doc.get("exceptions") or []:
        if e["id"] in loaded.exceptions_off:
            continue
        if e["rule"] in GROUPED:
            out.append({"id": e["id"], "rule": e["rule"], "reason": e.get("reason", ""), "covered": [],
                        "skipped": "這條內建規則的結果是整組合併成一列的，這一版的例外不套用在它上面"})
            continue
        if on_net(e["rule"]):
            out.append({"id": e["id"], "rule": e["rule"], "reason": e.get("reason", ""), "covered": [],
                        "skipped": "這條內建規則的結果是掛在 net 上的（以 net 為追蹤 Key），料號例外不涵蓋掛在 net 上的結果"})
            continue
        part = Spec(e["part"])
        pin = Spec(e["pin"]) if e.get("pin") is not None else None
        hit, info = [], []
        for f in findings:
            if f.rule != e["rule"] or f.severity == "ERROR" or id(f) in gone:
                continue
            on = hangs_on(f)
            if on is None:
                continue
            kind, ref, num = on
            if (pin is not None or e.get("pin_no") is not None) and kind != "pin":
                continue
            if e.get("pin_no") is not None and num != e["pin_no"]:
                continue
            if pin is not None:
                name = board.pin_name(ref, num)
                if name is None or not pin.match(name):
                    continue
            if not _part_matches(part, d, ref):
                continue
            if f.severity != "WARN":            # INFO already: listed as it is, only counted
                info.append(f.key)
                continue
            gone[id(f)] = e
            hit.append({"key": f.key, "severity": f.severity, "refdes": ref})
        out.append({"id": e["id"], "rule": e["rule"], "reason": e.get("reason", ""), "covered": hit, "info": info})
    return gone, out


def _objects(f) -> tuple[str, set] | None:
    """What an old finding hangs on, for replaces: every pin, else every part, else every net."""
    if f.pins:
        return "pin", {tuple(p.partition(".")[::2]) for p in f.pins}
    refs = set(getattr(f, "refdes_all", None) or f.refdes or [])
    if refs and not f.nets:
        return "part", refs
    if f.nets and not refs:
        return "net", set(f.nets)
    return None


def _states(loaded: Loaded, run, board) -> dict:
    """{("pin", (ref, symbol pin)) | ("part", ref) | ("net", net): state} of one rule's results on this board."""
    rule = loaded.rule(run.rule)
    j = rule if run.run == "main" else rule["fallback"]
    table = (loaded.doc.get("tables") or {}).get((j.get("target") or {}).get("table") or "") or {}
    pm = table.get("pin_map") or {}
    out = {}
    for res in run.results:
        kind, *rest = res.key
        if kind == "pin":
            out[("pin", (rest[0], rest[1]))] = res.state
        elif kind == "row":
            out[("pin", (rest[0], pm.get(rest[1], rest[1])))] = res.state
        elif kind == "part":
            out[("part", rest[0])] = res.state
        elif kind == "net":
            for n in (rest[0], *res.nets):
                out.setdefault(("net", n), res.state)
    return out


def is_diff(rule: str) -> bool:
    from .. import rulepool as rp
    return (rp.RULES.get(rule) or ("",))[0] in DIFF_GROUPS


def judged(r: dict, doc: dict) -> str:
    """Hash of what a rule judges (its simpler version, level and `replaces` included), the same for a rename."""
    try:
        return hashes.rule_hash(r, doc) + ("|" + hashes.fallback_hash(r, doc) if "fallback" in r else "")
    except Exception:  # noqa: BLE001  (a rule that is too new may not hash: its text is its identity then)
        return hashlib.sha256(json.dumps(r, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


class Catalog(list):
    """The rules of a file as the pages list them, and in .tune its tunes(): a profile is judged with both (rulepool.usr_asks). Hand the object
    itself on: in a plain copy of the list the words a tune takes away are gone, and nobody is asked about them."""

    def __init__(self, rules=(), tune=()):
        super().__init__(rules)
        self.tune = list(tune)


def catalog_of(loaded: Loaded) -> Catalog:
    """Every rule of the file, run or not, for the lists that explain rules (Excel 規則說明, the Rule pool page). "hash" = judged(), shortened:
    what a confirmation about the rule is bound to (rulepool.usr_asks); no key, fingerprint or record is made of it."""
    return Catalog(({"id": r["id"], "name": r.get("name") or "", "help": r.get("help") or "", "severity": r["severity"],
                     "group": r.get("group") or "", "runs": loaded.plan.get(r["id"]) or "", "replaces": list(r.get("replaces") or []),
                     "hash": hashlib.sha256(judged(r, loaded.doc).encode("utf-8")).hexdigest()[:16]}
                    for r in loaded.doc["rules"]), tunes(loaded))


def words_lost(old, new, env: Env) -> list[tuple[str, list[str]]]:
    """[(tune key, words)] that the file `old` adds to a built-in list and `new` does not, both as catalog_of() gives them: with `new` in its
    place the nets named by them are looked at no more, as with a rule it leaves out."""
    has = {t["key"]: {*t["add"], *env.tune_builtin.get(t["key"], ())} for t in getattr(new, "tune", ())}
    return [(t["key"], ws) for t in getattr(old, "tune", ())
            if (ws := [w for w in t["add"] if w not in has.get(t["key"], env.tune_builtin.get(t["key"], ()))])]


def catalog_then(rf: dict) -> Catalog:
    """catalog_of() of the file a stored compare ran with, from what its snapshot keeps (section "rulefile")."""
    def of(x, key: str) -> list:
        v = x.get(key) if isinstance(x, dict) else None
        return v if isinstance(v, list) else []
    rules = [x for x in of(rf, "catalog") if isinstance(x, dict) and x.get("id") and x.get("severity")]
    return Catalog(rules, [{"id": t.get("id") or "", "key": t["key"], "add": of(t, "added") + of(t, "present"),
                            "remove": of(t, "removed") + of(t, "held") + of(t, "last") + of(t, "absent")}
                           for t in of(rf.get("builtin"), "tune") if isinstance(t, dict) and t.get("key") in TUNE_KEYS])


def merged_only(rules) -> list[str]:
    """The built-in rules of `rules` that are not superseded because their rows are merged (GROUPED), those is_diff() already explains
    left out: a rule of the file that names one is told so, in the preview and on the first page (re-check 2026-12-23 M-1)."""
    return [r for r in rules if r in GROUPED and not is_diff(r)]


def superseded(loaded: Loaded, side, findings: list, off=(), hold=()) -> tuple[set, dict, list[dict]]:
    """({id(finding): the new rule} of the findings taken out, the same of the ERRORs that stay with a mark, one entry per rule that
    writes replaces: {rule, replaces, superseded: [{key, severity}], kept: [{key, severity}] (ERROR, stays), differ: [key],
    diff: [old rule that speaks about the change between revisions], off: the profile turned the new rule off, ran: bool}).
    differ = the old rule caught, the new rule says every object of that finding is fine. off = ids of rule-file rules the Rule
    pool profile of this compare turns off; hold = those whose replacing nobody has confirmed yet (rulepool.usr_asks "replace"): they
    supersede nothing either, their entry has "hold". A finding of a rule whose rows are merged afterwards (GROUPED) is never taken
    out: the merged row would not know which of its parts went."""
    out, gone, noted = [], {}, {}
    for run in side.runs:
        rule = loaded.rule(run.rule)
        olds = [x for x in dict.fromkeys(rule.get("replaces") or []) if x in loaded.env.builtin_rules]
        if not olds:
            continue
        entry = {"rule": run.rule, "replaces": olds, "superseded": [], "kept": [], "differ": [], "diff": [x for x in olds if is_diff(x)],
                 "off": run.rule in off, "ran": not (run.row in ("0a", "0b", "1", "2", "3") or run.rule in side.failed)}
        if run.rule in hold and not entry["off"]:
            entry["hold"] = True
        out.append(entry)
        if entry["off"] or not entry["ran"] or entry.get("hold"):
            continue
        st = _states(loaded, run, side.board)
        for f in findings:
            if f.rule not in olds or id(f) in gone or id(f) in noted or f.rule in entry["diff"] or f.rule in GROUPED:
                continue
            ob = _objects(f)
            if ob is None:
                continue
            kind, things = ob
            if kind == "pin" and f.nets and any(side.board.net_of(r, p) not in f.nets for r, p in things):
                continue                    # not the net the old finding speaks about
            got = [st.get((kind, t)) for t in things]
            if got and all(g == HIT for g in got):
                if f.severity == "ERROR":
                    noted[id(f)] = run.rule
                    entry["kept"].append({"key": f.key, "severity": f.severity})
                else:
                    gone[id(f)] = run.rule
                    entry["superseded"].append({"key": f.key, "severity": f.severity})
            elif got and all(g == OK for g in got):
                entry["differ"].append(f.key)
    return gone, noted, out


def looks_at(key: str) -> str:
    """The built-in rule behind a tune key, as a reader knows it: 「控制訊號沒有上下拉」."""
    from ..rules_zh import RULES
    return f"「{RULES[TUNE_KEYS[key]][2]}」"


REST = "名稱裡還有清單上其他字的照查"         # "PCIE_RST_WAKE_N" without WAKE: RST is still a word of the list
ALL_GONE = "那等於關掉這條規則，要關請到 Rule pool 頁關"


def tune_lines(did: list[dict]) -> list[str]:
    out = []
    for t in did:
        said = ([f"加了 {'、'.join(t['added'])}"] if t["added"] else []) + ([f"拿掉 {'、'.join(t['removed'])}"] if t["removed"] else [])
        skip = ([f"本來就有 {'、'.join(t['present'])}"] if t["present"] else []) + ([f"本來就沒有 {'、'.join(t['absent'])}"] if t["absent"] else [])
        out.append(f"規則檔微調 {t['id']}：設定 {t['key']} " + ("；".join(said) if said else "沒有實際變動") + ("（" + "；".join(skip) + "）" if skip else "")
                   + "。受影響的內建規則照改過的清單執行。"
                   + (f"名稱含 {'、'.join(t['removed'])} 的 net 這次沒有檢查{looks_at(t['key'])}（{REST}）。" if t["removed"] else "")
                   + (f"規則檔還要拿掉 {'、'.join(t['held'])}，還沒有人確認過，這次先不拿掉，名稱含這些字的 net 照常檢查；"
                      "到 Rule pool 頁確認之後，下一次比對才拿掉。" if t.get("held") else "")
                   + (f"規則檔要把清單上的字全部拿掉（{'、'.join(t['last'])}）。{ALL_GONE}，所以一個字都沒有拿掉，照原本的清單檢查。" if t.get("last") else ""))
    return out


def exception_lines(done: list[dict]) -> list[str]:
    out = []
    for e in done:
        n = len(e["covered"])
        if e.get("skipped"):
            out.append(f"規則檔例外 {e['id']}（內建規則 {e['rule']}）沒有套用：{e['skipped']}；結果全部照原等級列出。")
            continue
        if not n:
            out.append(f"規則檔例外 {e['id']}（內建規則 {e['rule']}）：這次沒有符合的結果，沒有任何一筆降級。"
                       + (f"（符合的 {len(e['info'])} 筆本來就是 INFO，照原樣列出。）" if e.get("info") else ""))
            continue
        by = {}
        for c in e["covered"]:
            by[c["severity"]] = by.get(c["severity"], 0) + 1
        parts = list(dict.fromkeys(c["refdes"] for c in e["covered"]))
        more = f"另有 {len(e['info'])} 筆本來就是 INFO，照原樣列出。" if e.get("info") else ""
        out.append(f"規則檔例外 {e['id']}（內建規則 {e['rule']}）：{n} 筆結果照列，降為 INFO 並標「規則檔例外」（原等級 "
                   + "、".join(f"{k} {v} 筆" for k, v in sorted(by.items())) + f"）；零件 {'、'.join(parts[:10])}"
                   + (f" 等 {len(parts)} 顆" if len(parts) > 10 else "") + f"。{more}原因：{e['reason']}")
    return out


def replace_lines(done: list[dict]) -> list[str]:
    out = []
    for r in done:
        olds, head = "、".join(r["replaces"]), f"規則檔規則 {r['rule']} 取代內建規則 {'、'.join(r['replaces'])}："
        if r.get("off"):
            out.append(head + "這條新規則被這次的 Rule pool 設定組關掉，所以不取代任何舊結果，內建規則的結果全部照列。")
            continue
        if not r.get("ran", True):
            out.append(head + "這條新規則這次沒有執行，不取代任何舊結果，內建規則的結果全部照列。")
            continue
        if r.get("hold"):               # QA 2026-12-23 S-12
            out.append(head + "新規則是 INFO，取代之後原本的 WARN 不會再出現在預設清單。還沒有人確認過，這次先不取代，內建規則的結果全部照列；"
                       "到 Rule pool 頁確認之後，下一次比對才取代。")
            continue
        by = {}
        for c in r["superseded"]:
            by[c["severity"]] = by.get(c["severity"], 0) + 1
        was = "（原等級 " + "、".join(f"{k} {v} 筆" for k, v in sorted(by.items())) + "）" if by else ""
        out.append(head + f"{len(r['superseded'])} 筆舊結果已被取代、不列入清單{was}"
                   "（新規則在同一個對象、同一條 net 也抓到）；其餘舊結果照列。")
        if r["kept"]:
            out.append(f"內建規則 {olds} 有 {len(r['kept'])} 筆 ERROR，新規則 {r['rule']} 也抓到：ERROR 不因取代而拿掉，照 ERROR 列出並標"
                       "「已有規則檔規則取代」：" + "、".join(c["key"] for c in r["kept"][:10])
                       + (f" 等 {len(r['kept'])} 筆" if len(r["kept"]) > 10 else "") + "。")
        if r.get("diff"):
            out.append(f"內建規則 {'、'.join(r['diff'])} 報的是兩版之間改了什麼，規則檔的規則只看新版，講的不是同一件事："
                       "這幾條的結果不會被取代，全部照列。")
        if merged := merged_only(r["replaces"]):
            out.append(f"內建規則 {'、'.join(merged)} 的結果是整組合併成一列的，分不出是哪幾筆：這幾條的結果不會被取代，全部照列。")
        if r["differ"]:
            out.append(f"新舊規則結論不同 {len(r['differ'])} 筆（內建規則 {olds} 抓到，{r['rule']} 判定沒問題），兩邊都照列："
                       + "、".join(r["differ"][:10]) + (f" 等 {len(r['differ'])} 筆" if len(r["differ"]) > 10 else "") + "。")
    return out


def base_of(key: str, shipped: dict) -> str | None:
    """The `base` an issuing tool writes for a tune of this key; None = the key is not on the whitelist."""
    v = _get(shipped, key)
    return hashes.base_hash(key, [str(x) for x in v]) if key in TUNE_KEYS and isinstance(v, list) else None
