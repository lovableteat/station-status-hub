"""The BOM file's own rows, kept next to the parsed items (v0.5.0, BOM page). Display / export only: no rule reads this.

A parser works on cells and keeps what the rules need; the BOM page shows the rows as the file has them, also the ones the engine
passed over. So while parse_bom() runs inside collect():

  * table(header, get, names) hands over the header cells, a function row number -> cells, and which column is which;
  * each parser writes the numbers of the rows an item was read from into BomItem.src (main row first, then its substitute /
    manufacturer / continued rows, each with a role);
  * spare(no, refs, why) names a row that carries RefDes but is not used at all (an unselected variant).

Row numbers are the ones of BomItem.row. None of the four parsers sorts, merges across the file or expands rows (checked
2026-12-14): an item keeps the file order, so "the engine uses the last row of a repeated RefDes" is design.bom as built."""
from __future__ import annotations

import contextlib
import contextvars

_CUR: contextvars.ContextVar = contextvars.ContextVar("bom_raw", default=None)
MAIN, ALT, MAKER, CONT, SPARE = "main", "alt", "maker", "cont", "spare"


def table(header, get, names: dict[str, int]) -> None:
    d = _CUR.get()
    if d is not None:
        d["header"], d["get"], d["names"] = [str(x).strip() for x in header], get, dict(names)


def source(read) -> None:
    """read() -> every row of the file with nothing taken as "no value". Excel and html tables reach the parsers through pandas, which
    turns a cell that says N/A (or NA, NULL, None ...) into a blank; the rules want it that way, the reader of the BOM page does not."""
    d = _CUR.get()
    if d is not None:
        d["file"] = read


def spare(no: int, refs: list[str], why: str) -> None:
    d = _CUR.get()
    if d is not None:
        d["spare"].append((no, list(refs), why))


@contextlib.contextmanager
def collect():
    d = {"header": [], "get": None, "names": {}, "spare": [], "file": None}
    tok = _CUR.set(d)
    try:
        yield d
    finally:
        _CUR.reset(tok)


def _file_rows(d: dict) -> tuple[list[list[str]], int]:
    try:
        rows = [["" if c is None else str(c) for c in r] for r in d["file"]()] if d.get("file") else []
    except Exception:  # noqa: BLE001  (display only: the cells as parsed are shown then)
        return [], 0
    return rows, next((i for i, r in enumerate(rows) if [x.strip() for x in r] == d["header"]), 0)


def _as_in_file(cells: list[str], rows: list[list[str]], at: tuple[int, ...]) -> list[str]:
    """The row of the file these parsed cells came from: it must agree in every cell that is not blank here, else nothing changes."""
    for i in at:
        if 0 <= i < len(rows) and len(rows[i]) == len(cells) and all(c == f or not c.strip() for c, f in zip(cells, rows[i])):
            return rows[i]
    return cells


def kept(d: dict, items) -> dict:
    """{"header": [...], "names": {meaning: column}, "rows": {row number: [cells as read]}, "spare": [(row, [RefDes], why)]}: only
    the rows an item (or a spare row) points at, so a title block or a document list is not carried around."""
    get = d.get("get")
    if get is None:
        return {}
    want = {no for it in items for no, _ in it.src} | {no for no, _, _ in d["spare"]}
    n = len(d["header"])
    rows = {}
    full, head = _file_rows(d)
    for no in sorted(want):         # the ERP parser counts from its header row, the others from the top of the file
        cells = _as_in_file(["" if c is None else str(c) for c in get(no)], full, (no - 1, no - 1 + head))
        rows[no] = cells + [""] * (n - len(cells))
    return {"header": d["header"], "names": d["names"], "rows": rows, "spare": list(d["spare"])}
