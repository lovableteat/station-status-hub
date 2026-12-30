"""Counts for comparing the engine with the expected numbers on real boards (first batch, acceptance of step 1), and the
separate count the dictionary's section 0 asks for: what became "undetermined" only because of the conservative rule.

No board data is read here: the caller loads the Design the way the main program does (netlist, BOM, bom_socket.resolve,
stuffing.apply, the effective settings after stuffing.with_list, the rail map) and hands it in."""
from __future__ import annotations

from .board import Board
from .engine import UNDET, Engine
from .loader import Loaded


def tally(loaded: Loaded, d, cfg: dict, rail_map: dict | None = None, applies: dict | None = None) -> dict:
    """{"rules": {rule id: {"row", "summary", "counts": {state: n}, "skipped", "extra_undetermined": [result keys]}},
    "board": Board.classify_all() of the conservative run}. extra_undetermined = results that are undetermined with the
    conservative rule and are something else (or not there) with G5 alone; no_bom_undetermined = the same for the parts of row 6a
    counted as installed (what uploading a BOM could clear, spec V25). "no_bom_line" and "conservative_line" are the two
    separate sentences of spec section 7 (2) and (3); each is "" when its count of parts is 0."""
    strict = Board(d, cfg, rail_map)
    plain = Board(d, cfg, rail_map, conservative=False)
    # not a pure "what if there were a BOM": only the engine's own classes change; NetGraph's voltages and resistor values
    # still come from the main program, which goes on treating a part of row 6a as not installed (review 2026-12-23)
    with_bom = Board(d, cfg, rail_map, no_bom_as_on=True)

    def extra(a, b):
        other = {x.key[1:]: x.state for x in b.results}       # without the kind: a whole-part result may have been per pin
        return [list(x.key) for x in a.results if x.state == UNDET and other.get(x.key[1:]) != UNDET
                and not any(k[0] == x.key[1] and s == UNDET for k, s in other.items() if x.kind == "whole")]

    out = {}
    runs = [Engine(loaded, x, applies).run() for x in (strict, plain, with_bom)]
    for a, b, c in zip(*runs, strict=True):
        out[a.rule] = {"row": a.row, "summary": a.summary, "counts": a.counts(), "counts_g5_only": b.counts(), "counts_no_bom_as_on": c.counts(),
                       "skipped": a.skipped,
                       "extra_undetermined": extra(a, b), "no_bom_undetermined": extra(a, c)}
    board = strict.classify_all()
    m = sum(len(x["no_bom_undetermined"]) for x in out.values())
    # contract 2.1: the sentence of the first page, not written when N is 0 (row 6a only exists without a BOM of either kind)
    first_page = (f"因為沒有 BOM 而上下件不明 {len(board['no_bom_unknown'])} 顆（料值是不上件字頭）；因此無法判定的結果 {m} 筆。"
                  "上傳 BOM 可以消除" if board["no_bom_unknown"] else "")
    # spec section 7 (3): what the conservative rule alone made undetermined, a line of its own, never mixed with the one above
    kinds = board["conservative_kinds"]
    k = sum(len(x["extra_undetermined"]) for x in out.values())
    cons = (f"契約與主程式上件狀態答案不同、保守當成不明 {len(board['conservative_parts'])} 顆（BOM 沒列的板外零件 "
            f"{len(kinds['connector'])}、板體導體 {len(kinds['conductor'])}、其他 {len(kinds['other'])}）；因此無法判定的結果 {k} 筆"
            if board["conservative_parts"] else "")
    # not a count of the conservative rule: G5 already says unknown, the main program says something else (to be aligned)
    audit = (f"規格判不明、主程式上件狀態答案不同（待主程式對齊，結果不受影響）{len(board['audit_parts'])} 顆"
             if board["audit_parts"] else "")
    return {"rules": out, "board": board, "no_bom_line": first_page, "conservative_line": cons, "audit_line": audit}
