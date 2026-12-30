"""Files of the dual schematic viewer on the review page (owner 2026-12-09).    2026-12
One SET per compare: for each side a CLEAN drawing (the normalised PDF the boxes were measured on: no index pages, no boxes, no
labels) and ONE data file that names them. The viewer draws boxes, tags and notes itself, from the data file.
- The data file is written LAST and carries the full sha256 + size of each PDF: a viewer that finds it has the whole set, and checks
  the very bytes it hands to PDF.js. No data file (old compare, a write error) = the page uses Chrome's viewer as before.
- Display only: nothing here feeds a finding, a key, the Excel or the reply database. Row numbers = annotate_pdf's (position + 1).
- Coordinates are PDF points of the normalised page, origin bottom-left, exactly the sidecar's bbox; clean page n = annotated page
  n + index_pages. The sheet number of a page is taken from that side's own page map, only where one schematic page claims it
  (review.sheet_pages has the same rule).
- Step 3 (2026-12-10): a row about ONE pin of a part drawn in several sections (U3601A / B / C) gets, per side, "pin" = where that
  pin is drawn and how sure that is (report/pin_place.py: "pin" confirmed, "sec" section only, "cand" / "none" not confirmed), and
  the side gets "sections" = {RefDes: [[page, box, section, proven body 1 / 0]]}. Needs that side's Design; without it, or when the
  reading fails ("pin_error"), the rows simply stay on the RefDes as before.
"""
from __future__ import annotations

import hashlib
import io
import json
from pathlib import Path

from .. import wording_zh
from ..downgrade import power_mark
from ..findings import PLACE
from .pdf_annotate import normalize_pdf

VERSION = 2                                        # 2 = pin placement per section (step 3)
READABLE = (1, 2)                                  # versions the page accepts: 1 has no pin placement, the rows stay on the RefDes
DATA_SUFFIX = ".viewer.json"                       # next to the B-side annotated PDF: <that name without .pdf> + this
CLEAN_SUFFIX = "_clean.pdf"


def data_name(annotated_b: str) -> str:
    """File name (or URL) of the data file that belongs to this B-side annotated PDF."""
    return annotated_b[:-4] + DATA_SUFFIX if annotated_b.lower().endswith(".pdf") else annotated_b + DATA_SUFFIX


def _sheets(sidecar: dict) -> dict[str, int]:
    """clean page (1-based, as text) -> schematic page number: review.sheet_of_page (printed sheet number first, else a
    proven page map entry), so the viewer and the reply form always show the same number."""
    from ..review import sheet_of_page
    n_index = int(sidecar.get("index_pages") or 0)
    return {str(p - n_index): n for p, n in sorted(sheet_of_page(sidecar).items()) if p > n_index}


def no_name(row, label: str, new: str = "") -> str:
    """What the reader is told where a rule-file result about a net (v0.6.0) has a page and no box: the name of the net is not
    printed there (a tool-named net, or lettering the drawing does not give as text), and which pins the net is on ON THAT PAGE (the
    evidence holds the parts of the page that shows most of the net, not the whole net: QA 2026-12-25 P3-2), so they can be looked
    for by hand. label = the drawing; new = the label of the revision the pins were read from, when it is another one (the
    old drawing shows the findings of the new revision). "" for any other row."""
    at = (getattr(row, "evidence", None) or {}).get(PLACE) if not getattr(row, "refdes", None) else None
    if not at:
        return ""
    pins = list(at.get("pins") or at.get("parts") or [])
    more = int(at.get("pins_n") or 0) - len(pins)
    on = "、".join(pins) + (f" 等 {more + len(pins)} 支腳" if more > 0 else "")
    src = f"在 {new} 的 netlist 上" if new and new != label else ""
    return (f"{label} 的圖上找不到 net 名稱 {at.get('net', '')} 的字，沒有畫框，只到這一頁。"
            + (f"這一頁上這條 net {src}接的零件與腳：{on}" if on else ""))


def build(rows: list, sides: dict[str, tuple[str, str, dict]], run: str, run_id: str, cfg: dict | None = None,
          pins: dict[str, tuple[dict, dict]] | None = None) -> dict:
    """rows = the TrackRows in tracker order; sides = {"a" | "b": (label, clean PDF file name, sidecar of annotate_pdf)};
    pins = {"a" | "b": pin_place.place_rows(...) of that side's clean drawing}.
    Returns the data without the PDF hashes (write() adds them)."""
    data = {"version": VERSION, "run": run, "run_id": run_id, "sides": {}, "rows": []}
    pins = pins or {}
    for s, (label, name, sc) in sides.items():
        data["sides"][s] = {"label": label, "pdf": name, "index_pages": int(sc.get("index_pages") or 0), "sheet": _sheets(sc),
                            "sections": (pins.get(s) or ({}, {}))[0]}
    for n, r in enumerate(rows, 1):
        try:
            tag, zt, _zd = wording_zh.display(r, cfg)
        except Exception:  # noqa: BLE001  (display text only)
            tag, zt = "", r.title
        first = (zt.splitlines() or [""])[0]
        d = {"k": r.key, "n": n, "sev": r.severity, "rd": ", ".join(r.refdes), "t": power_mark(r) + (f"【{tag}】" if tag else "") + first}
        for s, (_label, _name, sc) in sides.items():
            i = (sc.get("rows") or {}).get(r.key) or {}
            if i.get("pdf_page"):
                d[s] = {"p": i["pdf_page"] - int(sc.get("index_pages") or 0), "box": i.get("bbox"), "boxed": bool(i.get("boxed"))}
                why = "" if i.get("bbox") else no_name(r, _label, (sides.get("b") or ("",))[0])
                if why:                                            # 2026-12-25: a net whose name is not on this drawing
                    d[s]["why"] = why
                e = (pins.get(s) or ({}, {}))[1].get(r.key)
                if e:
                    d[s]["pin"] = e
        data["rows"].append(d)
    return data


def write(out: Path, annotated_b: Path, rows: list, sources: dict[str, tuple[str, Path, dict]], run: str,
          cfg: dict | None = None, publish_to: Path | None = None, designs: dict | None = None, norm: dict | None = None) -> Path | None:
    """sources = {"a" | "b": (label, that side's ORIGINAL schematic PDF, its sidecar)}. Writes <annotated>_clean.pdf per side and the
    data file into `out`, and the same set into publish_to; None (nothing written) unless both sides are given. Raises on any problem, after removing a data file of an earlier run from
    both places (a stale one would point the viewer at old drawings); the caller turns the error into a warning.
    norm = {"a" | "b": bytes} = the normalised drawing annotate_pdf already made (v0.5.0: read in a child process), same bytes as
    normalize_pdf gives here."""
    name = data_name(annotated_b.name)
    places = [out] + ([publish_to] if publish_to else [])
    for p in places:
        (p / name).unlink(missing_ok=True)
    if set(sources) != {"a", "b"}:                                 # the viewer shows two drawings; one side only = Chrome's viewer
        return None
    sides, blobs = {}, {}
    for s, (label, src, sc) in sources.items():
        blob = (norm or {}).get(s) or normalize_pdf(Path(src))[0].getvalue()
        clean = f"{annotated_b.stem.rsplit('_schematic_', 1)[0]}_schematic_{label}{CLEAN_SUFFIX}"
        blobs[clean] = blob
        sides[s] = (label, clean, sc)
    pins, pin_error = {}, ""
    for s, (_label, clean, _sc) in sides.items():                  # step 3; display only, so an error costs the pin boxes, not the set
        if (designs or {}).get(s) is None:
            continue
        try:
            from . import pin_place
            from .pdf_annotate import recall_index
            pins[s] = pin_place.place_rows(io.BytesIO(blobs[clean]), designs[s], [r.key for r in rows], recall_index(blobs[clean]))
        except Exception as e:  # noqa: BLE001
            pin_error = f"{type(e).__name__}: {e}"
    data = build(rows, sides, run, (sources.get("b") or next(iter(sources.values())))[2].get("run_id", ""), cfg, pins)
    if pin_error:
        data["pin_error"] = pin_error
    for s, (_label, clean, _sc) in sides.items():
        data["sides"][s].update(sha256=hashlib.sha256(blobs[clean]).hexdigest(), bytes=len(blobs[clean]))
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    for p in places:
        p.mkdir(parents=True, exist_ok=True)
        for clean, blob in blobs.items():
            (p / clean).write_bytes(blob)
        (p / name).write_text(text, encoding="utf-8")              # last: its presence means the set is complete
    return out / name
