"""Where a pin of a multi-section part is drawn (dual viewer step 3, owner 2026-12-10).    2026-12
A big IC is drawn as several symbols (U3601A, U3601B ...). The netlist knows one package only, so the drawing itself is the
evidence, and the rule is strict on purpose (agreed with the reviewer: a wrong "confirmed" is worse than "not confirmed"):
- BODY of a section = the ONE rectangle whose outline carries this section label and no other RefDes-like word. A label on two
  rectangles, a rectangle with two labels, or two owned rectangles that overlap or nest = no body.
- "pin" (confirmed): the netlist pin NAME is printed inside that body next to an edge, and the pin NUMBER, as a whole word, right
  outside the SAME edge, on the same line across the edge. Exactly one such place on all pages that show a section of the part, and
  no other name + number pair of this pin on those pages outside the bodies that are proven to belong to someone.
- "sec" (section confirmed): no such pair, but the name is printed once inside one owned body and only one pin of the part has it.
- "cand": text of the pin was found but ownership is not proven.  "none": nothing found.
- Name = the netlist name without its backslash quoting, case ignored. No other normalisation, no nearest-label guessing.
- REACH / ALIGN are PDF points and are never widened to make something fit.
Display only: the viewer draws from this; findings, keys, replies, Excel and the annotated PDF never see it.
"""
from __future__ import annotations

import io
import re
from collections import Counter, defaultdict
from pathlib import Path

import pdfplumber

from ..wording_zh import unquote
from .pdf_annotate import _SECTION, PageIndex

REACH = 14.0        # pin number at most this far outside the body edge; pin name at most this far inside it
ALIGN = 3.0         # name and number on the same line across the edge
EDGE_TOL = 4.0      # a section label "on the outline" of a rectangle
BODY_MIN = 10.0     # smaller rectangles are not symbol bodies
_REF = re.compile(r"[A-Z]{1,5}\d+[A-H]?")
PIN_KEY = re.compile(r"[^|]+\|([A-Za-z]+\d+)\.([^,|\s]+)$")     # tracking key of a row about ONE pin

WHY = {"sec": "只找到腳位名稱，旁邊沒有對得上的腳位編號", "many": "圖上有不只一個可能的位置，無法確定是哪一個",
       "loose": "找到腳位文字，但無法證明它屬於哪一段", "none": "圖上找不到這支腳的名稱與編號",
       "nobody": "這顆零件的外框不是單純的矩形，無法確認各段的範圍"}


def norm(name: str) -> str:
    return unquote(name or "").strip("\\").strip().upper()


def _mid(b):
    return (b[0] + b[2]) / 2, (b[1] + b[3]) / 2


def _inside(b, body, m=1.0) -> bool:
    cx, cy = _mid(b)
    return body[0] - m <= cx <= body[2] + m and body[1] - m <= cy <= body[3] + m


def _on_edge(lab, body) -> bool:
    """The label touches the outline from outside or straddles it (it is not printed well inside the rectangle)."""
    cx, cy = _mid(lab)
    deep = body[0] + EDGE_TOL < cx < body[2] - EDGE_TOL and body[1] + EDGE_TOL < cy < body[3] - EDGE_TOL
    near = body[0] - EDGE_TOL <= lab[2] and lab[0] <= body[2] + EDGE_TOL and body[1] - EDGE_TOL <= lab[3] and lab[1] <= body[3] + EDGE_TOL
    return near and not deep


def _overlap(a, b) -> bool:
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def _num_edge(b, body):
    """(edge, position along it) when the box sits right outside one edge of the body, else None."""
    cx, cy = _mid(b)
    if _inside(b, body, 0):
        return None
    if body[1] <= cy <= body[3]:
        if 0 <= body[0] - cx <= REACH:
            return "L", cy
        if 0 <= cx - body[2] <= REACH:
            return "R", cy
    if body[0] <= cx <= body[2]:
        if 0 <= body[1] - cy <= REACH:
            return "B", cx
        if 0 <= cy - body[3] <= REACH:
            return "T", cx
    return None


def _name_at(nb, body, edge, pos) -> bool:
    """The name box is inside the body, next to that edge, on the line of the number."""
    if not _inside(nb, body):
        return False
    cx, cy = _mid(nb)
    gap = {"L": nb[0] - body[0], "R": body[2] - nb[2], "B": nb[1] - body[1], "T": body[3] - nb[3]}[edge]
    return -1.0 <= gap <= REACH and abs((cy if edge in "LR" else cx) - pos) <= ALIGN


def _loose(nb, qb) -> bool:
    """Name and number printed like a pin (same line, close), whatever is around them."""
    (nx, ny), (qx, qy) = _mid(nb), _mid(qb)
    if abs(ny - qy) <= ALIGN and 0 <= max(nb[0] - qb[2], qb[0] - nb[2]) <= 2 * REACH:
        return True
    return abs(nx - qx) <= ALIGN and 0 <= max(nb[1] - qb[3], qb[1] - nb[3]) <= 2 * REACH


def page_bodies(pdf, pages) -> dict[int, list[tuple]]:
    """{page index (0-based): rectangles that can be a symbol body}, in PageIndex coordinates (points, origin bottom-left).
    Only the pages asked for are read (reading a page is the slow part)."""
    if isinstance(pdf, io.BytesIO):
        pdf.seek(0)
    out = {}
    with pdfplumber.open(pdf if isinstance(pdf, io.BytesIO) else str(pdf)) as doc:
        for i in sorted(set(pages)):
            p = doc.pages[i]
            h, seen = float(p.height), set()
            for r in p.rects:
                b = (round(r["x0"], 1), round(h - r["bottom"], 1), round(r["x1"], 1), round(h - r["top"], 1))
                if b[2] - b[0] >= BODY_MIN and b[3] - b[1] >= BODY_MIN and b[2] - b[0] < float(p.width) * 0.8:
                    seen.add(b)
            out[i] = sorted(seen)
    return out


class Drawing:
    """One schematic PDF read for pin placement: sections of every multi-section part and the bodies that are proven."""

    def __init__(self, pdf, parts, index=None, words=None, bodies=None):
        """pdf = path or BytesIO of the NORMALISED drawing; parts = container of the design's RefDes; index = its PageIndex
        when the caller has one. words / bodies are for tests: per page {token: [box]} and {page index: [rectangle]}."""
        if words is None:
            words = (index or PageIndex(pdf)).words
        self.up: list[dict[str, list]] = []                       # per page: UPPER token -> boxes
        self.labels: list[list[tuple]] = []                       # per page: every RefDes-like word (token, box)
        for w in words:
            up = defaultdict(list)
            for t, bs in w.items():
                up[t.upper()] += list(bs)
            self.up.append(up)
            self.labels.append([(t, b) for t, bs in w.items() if _REF.fullmatch(t) for b in bs])
        secs = defaultdict(list)
        for pg, labs in enumerate(self.labels):
            for t, b in labs:
                m = _SECTION.match(t)
                if m and m.group(1) in parts:
                    secs[m.group(1)].append((pg, t, b))
        self.sections = {rd: v for rd, v in secs.items() if len({t for _, t, _ in v}) > 1}
        need = {pg for v in self.sections.values() for pg, _t, _b in v}
        self.bodies = bodies if bodies is not None else (page_bodies(pdf, need) if need else {})
        own = {}                                                   # (page, body) -> (RefDes, section token)
        claims = Counter()
        for rd, v in self.sections.items():
            for pg, t, b in v:
                c = [body for body in self.bodies.get(pg, []) if _on_edge(b, body)]      # on ONE outline, which carries ONE label
                if len(c) == 1 and sum(1 for _u, ub in self.labels[pg] if _on_edge(ub, c[0])) == 1:
                    own[(pg, c[0])] = (rd, t)
                    claims[(pg, c[0])] += 1
        bad = {k for k, n in claims.items() if n > 1}
        for (pg, a) in own:                                         # two owned rectangles that overlap or nest prove nothing
            if any(q == pg and b != a and _overlap(a, b) for (q, b) in own):
                bad.add((pg, a))
        self.own = {k: v for k, v in own.items() if k not in bad}

    def part_sections(self, rd: str) -> list[list]:
        """[clean page (1-based), box, section token, 1 when the box is a proven body else 0 (then it is the label)]."""
        out = []
        for pg, t, b in self.sections.get(rd, []):
            body = next((bd for (q, bd), (r, tok) in self.own.items() if q == pg and r == rd and tok == t), None)
            box = body or (b[0] - 6, b[1] - 6, b[2] + 6, b[3] + 6)
            out.append([pg + 1, [round(v, 1) for v in box], t, 1 if body else 0])
        return sorted(out, key=lambda s: (s[2], s[0]))

    def place(self, rd: str, num: str, name: str, same_name: int = 1) -> dict | None:
        """Entry for one pin, or None when the part is not drawn in several sections here. same_name = how many pins of the
        part carry this name in the netlist."""
        if rd not in self.sections:
            return None
        nm, q = norm(name), str(num).upper()
        named = bool(nm) and nm != q
        pages = sorted({pg for pg, _t, _b in self.sections[rd]})
        mine = [(pg, body, tok) for (pg, body), (r, tok) in self.own.items() if r == rd]
        strict = []                                                # (page, body, token, name box, number box)
        for pg, body, tok in mine:
            for qb in self.up[pg].get(q, []):
                e = _num_edge(qb, body)
                if e and named:
                    strict += [(pg, body, tok, nb, qb) for nb in self.up[pg].get(nm, []) if _name_at(nb, body, *e)]
        proven = {(pg, nb, qb) for pg, _b, _t, nb, qb in strict}
        comp = 0                                                   # pin-like pairs that are not one of the proven places
        if named:
            for pg in pages:
                for nb in self.up[pg].get(nm, []):
                    if any(p2 == pg and r != rd and _inside(nb, bd) for (p2, bd), (r, _t) in self.own.items()):
                        continue                                   # inside a body proven to be another part's
                    comp += sum(1 for qb in self.up[pg].get(q, []) if _loose(nb, qb) and (pg, nb, qb) not in proven)
        inside = [(pg, body, tok, nb) for pg, body, tok in mine for nb in self.up[pg].get(nm, []) if _inside(nb, body)] if named else []
        seen = sum(len(self.up[pg].get(nm, [])) for pg in pages) if named else 0
        e = {"rd": rd, "pin": str(num), "name": nm, "n": len(strict) + comp}
        if len(strict) == 1 and comp == 0:
            pg, _body, tok, nb, qb = strict[0]
            box = (min(nb[0], qb[0]) - 2, min(nb[1], qb[1]) - 2, max(nb[2], qb[2]) + 2, max(nb[3], qb[3]) + 2)
            return {**e, "st": "pin", "sec": tok, "p": pg + 1, "box": [round(v, 1) for v in box], "why": ""}
        if not strict and comp == 0 and len(inside) == 1 and same_name == 1:
            pg, body, tok, _nb = inside[0]
            return {**e, "st": "sec", "sec": tok, "p": pg + 1, "box": [round(v, 1) for v in body], "why": WHY["sec"]}
        if strict or comp or seen:
            return {**e, "st": "cand", "why": WHY["many"] if len(strict) + comp > 1 else WHY["loose"] if mine else WHY["nobody"]}
        return {**e, "st": "none", "why": WHY["none"] if mine else WHY["nobody"]}


def place_rows(pdf: Path | io.BytesIO, design, keys, index=None) -> tuple[dict, dict]:
    """keys = tracking keys. Returns ({RefDes: sections}, {key: entry}) for the rows about ONE pin of a part that this drawing
    shows in several sections. `design` = that side's Design (parts, pin_name)."""
    want = {}
    for k in keys:
        m = PIN_KEY.match(k)
        if m and (m.group(1), m.group(2)) in design.pin_name:
            want[k] = (m.group(1), m.group(2))
    if not want:
        return {}, {}
    dr = Drawing(pdf, design.parts, index)
    rds = {rd for rd, _n in want.values() if rd in dr.sections}
    if not rds:
        return {}, {}
    names = Counter((rd, norm(nm)) for (rd, _n), nm in design.pin_name.items() if rd in rds)
    out = {}
    for k, (rd, num) in want.items():
        if rd in rds:
            nm = design.pin_name[(rd, num)]
            out[k] = dr.place(rd, num, nm, names[(rd, norm(nm))])
    return {rd: dr.part_sections(rd) for rd in sorted(rds)}, out
