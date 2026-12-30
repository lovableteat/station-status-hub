"""The one joint between the main program and the rule file engine (v0.6.0, second batch, stage A).

pipeline.run() calls run() when it was given a rule file, and only then: without one nothing of this package is executed and
nothing is added to the Result. What comes back:
  findings   one Finding per caught result (severity = the rule's, read from the file) and one per undetermined result (verdict
             UNKNOWN, severity.RULEFILE_UNDETERMINED), both under the result's own key; only the results that are undetermined
             because the board has no BOM are gathered into one row per rule that asks for no reply. Fine / not applicable / not
             checked / listed results are counted, never listed. Tagged NEW / EXISTING against the same rules on the old revision.
  summary    what the run snapshot keeps: the file, the settings hash, per rule the row of contract 2.1a, the counts and the
             record of every result (replies.record: what spec 5.5 compares an old reply with; nothing compares yet)
  lines      the sentences of the first page (spec section 7), each "" left out

Stage C: pipeline.run() calls prepare() first (the file is read ONCE, the loader is told the built-in rules and the tune
whitelist, host.env), runs the built-in rules on the config prepare() gives back (tune applied), calls run(), and at the end
settle(), which takes the built-in findings an exception covers or a rule of the file supersedes out of the list and says so.
run() without prepare() is the second batch as it was: an empty Env, tune / exceptions / replaces only named as not applied.
Old replies: every finding carries the record of spec 5.5; the review data keeps a reply exactly when the four steps say so
(review_store.fingerprint), an earlier reply stays visible beside the row. applies: only `sku` is known to the main program; board / board_type / tag are "not given" (row 0b).
A part whose install marks contradict each other is unknown to the engine (dictionary G5), so stuffing.worst is not used."""
from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from pathlib import Path

from .. import severity
from ..checks.drc import _prefix
from ..findings import ABOUT, PLACE, Finding
from ..model import natkey
from ..wording_zh import _pin
from . import ENGINE_VERSION, host, jcs, replies, settings, trial
from .board import Board
from .dictionary import DICT_VERSION
from .engine import HIT, LISTED, NA, OK, UNCHECKED, UNDET, Engine
from .loader import Env, Loaded, load
from .parse import LoadError

CATEGORY = "USR"
STATES = (HIT, UNDET, OK, NA, UNCHECKED, LISTED)
NOT_LOADED = "這次比對不帶規則檔，內建規則照常執行。"
NOT_APPLIED = "這一版還不會套用規則檔的微調、例外與取代：內建規則照原設定執行，原本的結果照原等級列出"
SHOWN = 5                       # reasons written out in the one row of a rule's no-BOM undetermined results; the rest is a count
NOT_JOINED = ("N10", "N11", "I03")      # what the loader says of tune / exceptions / replaces with an empty Env
NO_BOM_ROW = "這一列不必回覆，上傳 BOM 之後會逐筆判定。"
ROW_WHY = {"1": "板上沒有符合的零件或 net", "2": "有零件，但找不到要看的腳", "3": "有符合的零件，但全部不上件"}
PLACE_PARTS = 12                # parts of a net kept to find its name on the drawing
PLACE_PINS = 12                 # their pins on the net kept, to be listed when the name is not on the drawing


@dataclass
class Side:
    """One design through the engine."""
    board: Board
    runs: list = field(default_factory=list)            # RuleRun, file order
    failed: dict = field(default_factory=dict)          # rule id -> "Type: message"; the rule has no result this time


@dataclass
class Opened:
    """A rule file read for one compare: prepare() makes it, run() and settle() use it."""
    loaded: Loaded | None
    info: dict
    lines: list
    cfg: dict                                           # the config the built-in rules run with (tune applied)
    tune: list = field(default_factory=list)            # host.tuned: what each tune entry did
    side: Side | None = None                            # the new revision through the engine (run() sets it)
    aside: list = field(default_factory=list)           # settle(): the superseded findings, for the review page only
    summary: dict | None = None


def prepare(path, cfg: dict, shipped: dict, hold=()) -> Opened:
    """Read and load the file knowing the built-in rules, and give the config with the tune entries applied. A file that is not
    loaded leaves the config as it is. hold = the words it takes out of a list that nobody has confirmed yet: they stay (host.tuned)."""
    loaded, info, lines = open_file(path, host.env(cfg, shipped))
    if loaded is None:
        return Opened(None, info, lines, cfg)
    cfg2, did = host.tuned(loaded, cfg, hold)
    return Opened(loaded, info, lines, cfg2, did)


def settle(opened: Opened | None, findings: list, b, off=(), quiet: bool = False, hold=()) -> tuple[list, list[str]]:
    """Exceptions and replaces on the finished list of built-in findings: (findings kept, first-page lines). A WARN an
    exception covers STAYS in the list, as INFO with a mark that says what it was (host.lower); a finding a rule of the file
    supersedes is not listed, only counted, except an ERROR, which stays an ERROR with a mark (host.note_replaced). off = ids
    of rule-file rules the Rule pool profile of this compare turns off, hold = those whose replacing is not confirmed yet: such a rule
    supersedes nothing. Both are in the summary under "builtin". quiet = a second list of the same compare (the other position of a
    live switch): the same treatment, nothing said or summed twice."""
    if opened is None or opened.loaded is None or opened.side is None:
        return findings, []
    builtin = [f for f in findings if f.category != CATEGORY]
    cov, exc = host.excepted(opened.loaded, builtin, b, opened.side.board)
    gone, noted, rep = host.superseded(opened.loaded, opened.side, [f for f in builtin if id(f) not in cov], off, hold)
    for f in builtin:
        if id(f) in cov:
            host.lower(f, cov[id(f)])
        elif id(f) in noted:
            host.note_replaced(f, noted[id(f)])
    left = [f for f in findings if id(f) not in gone]
    if quiet:
        return left, []
    opened.aside = [f for f in findings if id(f) in gone]
    for f in opened.aside:
        host.set_aside(f, gone[id(f)])
    if opened.summary is not None:
        opened.summary["builtin"] = {"tune": opened.tune, "exceptions": exc, "replaces": rep}
    return left, host.exception_lines(exc) + host.replace_lines(rep)


def open_file(path, env: Env | None = None) -> tuple[Loaded | None, dict, list[str]]:
    """(loaded or None, what the snapshot keeps about the file, first-page lines). A file that is written wrong is refused as a
    whole (contract 1.1); the line says the compare goes without a rule file (the caller that keeps versions, store.py, falls
    back to an earlier one before it comes here)."""
    info = {"path": str(path), "loaded": False, "engine": ENGINE_VERSION, "dict": DICT_VERSION}
    try:
        data = Path(path).read_bytes()
    except OSError as e:
        info["error"] = {"code": "", "where": "", "reason": f"{type(e).__name__}: {e}"}
        return None, info, [f"規則檔讀不到（{type(e).__name__}: {e}）。{NOT_LOADED}"]
    info["file_sha256"] = hashlib.sha256(data).hexdigest()
    try:
        loaded = load(data, env or Env())
    except LoadError as e:
        info["error"] = {"code": e.code, "where": e.where, "reason": e.reason}
        return None, info, [f"規則檔沒有載入。{e.what} {NOT_LOADED}"]
    doc = loaded.doc
    info.update(loaded=True, version=doc["version"], sha256=doc["sha256"], rules=len(doc["rules"]),
                tune=len(doc.get("tune") or []), exceptions=len(doc.get("exceptions") or []),
                replaces=sum(1 for r in doc["rules"] if r.get("replaces")))
    return loaded, info, []


def applies_of(d) -> dict:
    """What the main program knows of this compare for a rule's `applies`: the SKU column, nothing else yet."""
    return {"sku": d.sku} if getattr(d, "sku", "") else {}


def run_side(loaded: Loaded, d, cfg: dict, rail_map: dict | None) -> Side:
    side = Side(Board(d, cfg, rail_map))
    eng = Engine(loaded, side.board, applies_of(d))
    for r, which in loaded.running():
        try:
            side.runs.append(eng.run_rule(r, which))
        except Exception as e:  # noqa: BLE001  (one rule that breaks costs that rule only)
            side.failed[r["id"]] = f"{type(e).__name__}: {e}"
    return side


def result_key(res) -> str:
    """Identity of one result for NEW / EXISTING and for replies: the rule and the key inside the rule (its kind is part of it)."""
    return "|".join([res.rule, *map(str, res.key)])


def _where(res, board: Board) -> tuple[list, list, list]:
    """(refdes, nets, pins) of a result, for the columns of the list and the boxes on the drawing."""
    kind, *rest = res.key
    if kind == "net":
        return [], [rest[0], *res.nets], []
    ref = rest[0]
    if kind == "pin":
        net = board.net_of(ref, rest[1])
        return [ref], [net] if net else [], [f"{ref}.{rest[1]}"]
    return [ref], [], []


def _place(refs: list, nets: list, board: Board) -> tuple[int | None, dict]:
    """(schematic page, evidence) that take the reader to the drawing. A result about a part: the page of that part, no evidence.
    A result about a net names no part: the page that shows the most of the net it hangs on (nets[0], the one its text names) and,
    under findings.PLACE, that net and its parts there; pdf_annotate.locate boxes the net's name next to them. Not put into RefDes,
    the key or the record (see PLACE). The netlist does not say in which section of a big IC a pin is drawn: a part on n pages counts
    1/n on each of them. Among equal pages one with an IC of the net, then the lower number.
    "pins" (2026-12-25) = the pins of those parts on the net, "RefDes.pin", the first PLACE_PINS of "pins_n": a name that is not
    printed on the drawing gets no box, and the reader is told which pins to look for instead (report/viewer_data.py)."""
    if refs:
        return board.d.page_of(refs[0]), {}
    pages, on = {}, {}
    for r in board.parts_on(nets[0]):
        part = board.d.parts.get(r)
        pages[r] = (part.pages if part else None) or [None]
        for p in pages[r]:
            on.setdefault(p, []).append(r)
    if not on:
        return None, {}

    def ic(r):
        return _prefix(r) in board.g.ic_px
    page = min(on, key=lambda p: (p is None, -round(sum(1 / len(pages[r]) for r in on[p]), 6), not any(map(ic, on[p])), p or 0))
    parts = sorted(on[page], key=lambda r: (len(pages[r]) > 1, not ic(r), natkey(r)))     # the nearest name to any of them is boxed
    pins = [f"{r}.{p}" for r in parts for p in board.pins(r) if board.net_of(r, p) == nets[0]]
    return page, {PLACE: {"net": nets[0], "parts": parts[:PLACE_PARTS], "pins": pins[:PLACE_PINS], "pins_n": len(pins)}}


def _about(got: list, board: Board, pin_map: dict) -> dict:
    """(evidence) findings.ABOUT of the one result, or of the results gathered into one row: every row of a rule has the same title, so
    the net, or the pin when a part has several, stands in front of it in the list. Nothing for a part: RefDes names it.
    pin_map: of the rule's table; its rows go by the pin numbers of the data sheet, the drawing by those of the symbol."""
    kind, *rest = got[0].key
    if kind == "net":
        return {ABOUT: f"{rest[0]} 等 {len(got)} 條 net" if len(got) > 1 else rest[0]}
    if kind in ("pin", "row") and len(got) == 1:
        ref, num = rest[0], pin_map.get(rest[1], rest[1]) if kind == "row" else rest[1]
        return {ABOUT: _pin(f"{ref}.{num}", board.pin_name(ref, num) or "")}
    return {}


def _named(res, board: Board) -> str:
    """The object of a result in words; a pin by its name with the number beside it (the key itself keeps the number)."""
    kind, *rest = res.key
    if kind == "pin":
        name = board.pin_name(rest[0], rest[1])
        return f"{rest[0]} {name}（腳 {rest[1]}）" if name else f"{rest[0]} 腳 {rest[1]}"
    return " ".join(map(str, rest))


def _rail_volts(rail_map: dict | None) -> dict:
    return {k: (v[0] if isinstance(v, tuple | list) else v) for k, v in (rail_map or {}).items()}


def _together(rule: str, und: list, recs: list) -> dict:
    """The record of the one row that stands for the results of a rule that are undetermined ONLY because the board has no BOM
    (row 6a counted as installed gives them another state). Nobody is asked to reply to that row; any member that comes, goes or
    changes makes another hash, so a note somebody did write is not carried over to another set of results."""
    one = recs[0]
    members = sorted(([*r["key"]], r["hash"], r["reason"], r["sub"]) for r in recs)
    return {"rule": rule, "key": ["no_bom"], "dict": one["dict"], "settings": one["settings"], "cond": one["cond"],
            "hash": hashlib.sha256(jcs.dumps(members).encode("utf-8")).hexdigest(), "state": UNDET, "reason": "", "sub": "",
            "digest": [{"key": r["key"], "digest": r["digest"]} for r in sorted(recs, key=lambda r: jcs.dumps(r["key"]))],
            "text": "；".join(f"{' '.join(map(str, res.key[1:]))}：{res.text}" for res in und)}


def findings_of(loaded: Loaded, side: Side, d, cfg: dict | None = None, rail_map: dict | None = None,
                no_bom: dict | None = None) -> list[Finding]:
    """One row per caught result and one per undetermined result, both under the result's own key: a result that goes from
    undetermined to caught stays the same row, and the reply given before stands beside it as an earlier reply (spec 5.5,
    example (a)). An undetermined row is INFO whatever the rule's severity (severity.RULEFILE_UNDETERMINED).
    no_bom: {rule id: [result key, ...]}, the results that are undetermined only because there is no BOM (trial.tally): those are
    gathered into ONE row per rule, key "<rule>|no_bom", that asks for no reply and says a BOM clears it.
    cfg given: every finding carries the record an old reply is compared with (evidence["rulefile"], spec 5.5)."""
    out = []
    sh = settings.settings_hash(cfg, _rail_volts(rail_map)) if cfg is not None else ""
    cond = replies.condition(getattr(d, "sku", ""), side.board.source)

    def rec(res):
        return replies.record(res, sh, cond=cond)
    for run in side.runs:
        rule = loaded.rule(run.rule)
        name = rule.get("name") or run.rule
        via = "（用簡化版）" if run.run == "fallback" else ""
        gathered = {tuple(k) for k in (no_bom or {}).get(run.rule, ())}
        table = (rule if run.run == "main" else rule["fallback"])["target"].get("table")
        pin_map = (loaded.doc["tables"][table].get("pin_map") or {}) if table else {}
        helped = f"規則說明：{rule['help']}" if rule.get("help") else ""
        und = []
        for res in run.results:
            if res.state not in (HIT, UNDET):
                continue
            if res.state == UNDET and tuple(res.key) in gathered:
                und.append(res)
                continue
            refs, nets, pins = _where(res, side.board)
            page, place = _place(refs, nets, side.board)
            common = dict(category=CATEGORY, rule=run.rule, refdes=refs, nets=nets, pins=pins, page=page, page_title=d.page_title(page),
                          key=result_key(res),
                          evidence={**({"rulefile": rec(res)} if cfg is not None else {}), **place, **_about([res], side.board, pin_map)})
            note = f"（{res.note}）" if res.note else ""
            if res.state == HIT:
                out.append(Finding(severity=rule["severity"], title=name + via, detail=res.text + note, **common).finalize())
            else:
                out.append(Finding(severity=severity.RULEFILE_UNDETERMINED, title=f"{name}{via}：無法判定", verdict="UNKNOWN",
                                   detail=f"無法判定，不算抓到也不算沒問題（規則等級 {rule['severity']}）。{res.text}{note}"
                                          + (f"。{helped}" if helped else ""),
                                   verdict_reasons=[{"code": "RULEFILE_UNDETERMINED", "side": "B", "note": res.reason or ""}],
                                   **common).finalize())
        if und:
            refs = list(dict.fromkeys(r for res in und for r in _where(res, side.board)[0]))
            nets = list(dict.fromkeys(n for res in und if res.key[0] == "net" for n in _where(res, side.board)[1]))
            said = [f"{_named(res, side.board)}：{res.text}" for res in und[:SHOWN]]
            more = f"；其餘 {len(und) - SHOWN} 筆見這次比對的規則檔紀錄" if len(und) > SHOWN else ""
            page, place = _place(refs, nets, side.board)
            detail = (f"這條規則有 {len(und)} 筆結果只因為沒有 BOM 而無法判定（規則等級 {rule['severity']}）。{NO_BOM_ROW}" + "；".join(said) + more
                      + (f"。{helped}" if helped else ""))
            out.append(Finding(category=CATEGORY, rule=run.rule, severity=severity.RULEFILE_UNDETERMINED,
                               title=f"{name}{via}：沒有 BOM 而無法判定", detail=detail, refdes=refs, nets=nets, page=page,
                               page_title=d.page_title(page), key=f"{run.rule}|no_bom", verdict="UNKNOWN",
                               evidence={**({"rulefile": _together(run.rule, und, [rec(x) for x in und])} if cfg is not None else {}), **place,
                                         **_about(und, side.board, pin_map)},
                               verdict_reasons=[{"code": "RULEFILE_UNDETERMINED", "side": "B", "note": f"沒有 BOM，{len(und)} 筆"}]).finalize())
    return out


def summary_of(loaded: Loaded, side: Side, cfg: dict, rail_map: dict | None) -> dict:
    sh = settings.settings_hash(cfg, _rail_volts(rail_map))
    cond = replies.condition(getattr(side.board.d, "sku", ""), side.board.source)
    rules = []
    for run in side.runs:
        rules.append({"id": run.rule, "name": loaded.rule(run.rule).get("name") or "", "severity": loaded.rule(run.rule)["severity"],
                      "run": run.run, "row": run.row, "summary": run.summary, "counts": run.counts(), "objects": run.objects,
                      "checked": run.checked, "skipped": run.skipped, "notes": list(run.notes), "extra_pins": len(run.extra_pins),
                      "records": [replies.record(res, sh, cond=cond) for res in run.results]})
    total = {s: sum(r["counts"].get(s, 0) for r in rules) for s in STATES}
    return {"settings_hash": sh, "condition": cond, "rules": rules, "total": total, "failed": dict(side.failed), "catalog": host.catalog_of(loaded),
            "not_run": [r["id"] for r in loaded.doc["rules"] if not loaded.plan.get(r["id"])],
            "too_new": [{"item": t.item, "code": t.code, "what": t.what, "applied": t.applied} for t in loaded.too_new],
            "notes": [list(n) for n in loaded.notes]}


def lines_of(loaded: Loaded, info: dict, summ: dict, label: str) -> list[str]:
    """The sentences of the first page about the rule file, on the new revision. One thing per line; a rule is counted in one place."""
    t, rules = summ["total"], summ["rules"]
    out = [f"規則檔 {info['version']}（sha256 {info['sha256'][:8]}，引擎 v{ENGINE_VERSION}，字典 v{DICT_VERSION}）：檔內 {info['rules']} 條規則，"
           f"{label} 執行 {len(rules)} 條；" + "、".join(f"{s} {t[s]} 筆" for s in STATES) + "。"]
    # tune / exceptions / replaces: this stage hands the loader an empty Env, so ITS sentences would say "needs a newer engine" or
    # "this engine has not got that rule" about rules the main program does have (QA 2026-12-23 P2-2). The true reason is said
    # once, first, and each entry is only named. When the built-in rules are joined the loader's own sentences come back.
    joined = bool(loaded.env.builtin_rules)     # stage C: the loader was told the built-in rules, its own sentences are true
    held = [x for x in loaded.too_new if x.code in NOT_JOINED and not joined]
    out += [x.message(loaded.env.engine_version) for x in loaded.too_new if joined or x.code not in NOT_JOINED]
    out += [n[2] for n in loaded.notes if joined or n[0] not in NOT_JOINED]
    if not joined and (info["tune"] or info["exceptions"] or info["replaces"]):
        out.append(f"{NOT_APPLIED}（檔內微調 {info['tune']} 筆、例外 {info['exceptions']} 筆、寫了取代的規則 {info['replaces']} 條）。"
                   "寫了例外的結果這次照原等級列出；寫了取代的規則會跟被取代的內建規則各報一次。")
        named = [x.item for x in held] + [f"{n[1]} 的取代" for n in loaded.notes if n[0] in NOT_JOINED]
        if named:
            out.append("沒有套用的項目（原因同上，不是代號寫錯，也不需要換新版引擎）：" + "、".join(named) + "。")
    for rid, err in summ["failed"].items():
        out.append(f"規則 {rid} 執行失敗（{err}），這條這次沒有結果；其他規則不受影響。")
    by = {k: [r for r in rules if r["row"] == k] for k in ("0a", "0b", "1", "2", "3", "4")}
    if by["0a"]:
        out.append(f"這次不適用的規則 {len(by['0a'])} 條：" + "；".join(f"{r['id']}（{r['summary']}）" for r in by["0a"]) + "。")
    if by["0b"]:
        out.append(f"無法判定：不知道適不適用 {len(by['0b'])} 條：" + "；".join(f"{r['id']}（{r['summary']}）" for r in by["0b"]) + "。")
    lost = by["1"] + by["2"] + by["3"]
    if lost:
        out.append(f"無法判定：找不到對象 {len(lost)} 條（" + "、".join(f"{ROW_WHY[k]} {len(by[k])} 條" for k in ("2", "1", "3")) + "）："
                   + "、".join(r["id"] for k in ("2", "1", "3") for r in by[k]) + "。")
    if by["4"]:
        out.append(f"沒有任何有效檢查的規則 {len(by['4'])} 條：" + "；".join(f"{r['id']}（{r['summary']}）" for r in by["4"]) + "。")
    for r in rules:
        notes = [n for n in r["notes"] if n != "用簡化版"]
        if r["skipped"]:
            notes.append(f"沒有這支腳而略過 {r['skipped']} 顆")
        if r["extra_pins"]:
            notes.append(f"符號有而表沒列的腳 {r['extra_pins']} 支")
        if notes:
            out.append(f"{r['id']}：" + "；".join(notes) + "。")
    return out


def run(path, a, b, cfg: dict, rail_map: dict | None, opened: Opened | None = None) -> tuple[list[Finding], dict, list[str]]:
    """The rule file on the new revision `b`, tagged against the old revision `a`. Raises nothing the caller has to sort out:
    a file that cannot be read or is refused gives no finding, the reason in the summary and one line.
    opened: what prepare() made for this compare (the file is not read again)."""
    loaded, info, lines = (opened.loaded, opened.info, list(opened.lines)) if opened is not None else open_file(path)
    if loaded is None:
        return [], {"file": info}, lines
    side = run_side(loaded, b, cfg, rail_map)
    if opened is not None:
        opened.side = side
    cls = side.board.classify_all()
    got, tally_err = None, ""
    if cls["no_bom_unknown"] or cls["conservative_parts"] or cls["audit_parts"]:
        # the three separate sentences of spec section 7, their counts, and which undetermined results a BOM alone would clear need
        # the engine twice more (G5 alone, no-BOM parts as installed): only when the board has such a part
        try:
            got = trial.tally(loaded, b, cfg, rail_map, applies_of(b))
        except Exception as e:  # noqa: BLE001  (a rule that breaks: its failure is already listed with the rule)
            tally_err = f"{type(e).__name__}: {e}"
    no_bom = {k: v["no_bom_undetermined"] for k, v in got["rules"].items() if v["no_bom_undetermined"]} if got else {}
    new = findings_of(loaded, side, b, cfg, rail_map, no_bom)
    try:
        old_side = run_side(loaded, a, cfg, rail_map)
        # "existing" = the old revision had the same result in the same state: a result that was undetermined there and is caught
        # here is a new catch. The gathered row is existing when the old revision had any undetermined result of that rule.
        old_keys = {(f.key, f.verdict) for f in findings_of(loaded, old_side, a)} | {
            (f"{r.rule}|no_bom", "UNKNOWN") for r in old_side.runs if any(x.state == UNDET for x in r.results)}
        for f in new:
            f.status = "EXISTING" if (f.key, f.verdict) in old_keys else "NEW"
    except Exception as e:  # noqa: BLE001
        for f in new:
            f.status = "NEW"
        lines.append(f"規則檔在 {a.label} 上沒有跑完，{b.label} 的規則檔結果全部標成新增（{type(e).__name__}: {e}）。")
    summ = summary_of(loaded, side, cfg, rail_map)
    summ["file"] = info
    lines = lines_of(loaded, info, summ, b.label) + lines
    if opened is not None:
        opened.summary = summ
        summ["builtin"] = {"tune": opened.tune, "exceptions": [], "replaces": []}       # settle() adds the other two; the words are in force already
        lines += host.tune_lines(opened.tune)
    if tally_err:
        lines.append(f"沒有 BOM 與保守規則造成的無法判定沒有算出筆數（{tally_err}），所以無法判定的結果這次全部逐筆列出；顆數："
                     f"沒有 BOM 而不明 {len(cls['no_bom_unknown'])}、保守當成不明 {len(cls['conservative_parts'])}、"
                     f"規格判不明而主程式答案不同 {len(cls['audit_parts'])}。")
    if got:
        lines += [got[k] + "。" for k in ("no_bom_line", "conservative_line", "audit_line") if got[k]]
        summ["no_bom"] = {"parts": len(cls["no_bom_unknown"]),
                          "results": {k: [list(x) for x in v["no_bom_undetermined"]] for k, v in got["rules"].items() if v["no_bom_undetermined"]}}
        summ["conservative"] = {"kinds": {k: len(v) for k, v in cls["conservative_kinds"].items()},
                                "results": {k: [list(x) for x in v["extra_undetermined"]] for k, v in got["rules"].items() if v["extra_undetermined"]}}
        summ["audit_parts"] = len(cls["audit_parts"])
    return new, summ, lines
