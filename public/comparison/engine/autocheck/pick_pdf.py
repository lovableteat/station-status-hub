"""Which PDF of a folder is the schematic (v0.5.5; until then the name decided and, for two names that say nothing, the alphabet).

Asked only when more than one PDF is left after the names (loader.classify_report):
  1. a PDF with fewer pages than the netlist has schematic pages is not it (unless none has enough); one that cannot be read has none.
     The page count is a hint, not proof: a hierarchical design prints a sheet once that the netlist counts once per use, so before
     such a PDF is put aside its text is compared with the others (step 3) and it is taken if it clearly reads as the schematic
     (review 2026-12-23 F10);
  2. a name with "sch", then the folder closest to the netlist, as always;
  3. still more than one: the text of a few pages of each. A schematic page prints parts that the netlist has on ONE page; an artwork or
     assembly drawing prints parts of many pages side by side, so counting RefDes alone would prefer the drawing;
  4. still not clear, or no text in any of them: the first by name, and the caller asks the user.
Every PDF is read once per file version (path, size, time)."""
from __future__ import annotations

import re
from collections import Counter
from functools import lru_cache
from pathlib import Path

SAMPLE = 8                      # pages read per PDF
MIN_REFS, SAME_PAGE = 4, 0.6    # a page counts as a schematic page with this many known parts, this share of them on one netlist page
LEAD = 2                        # so many schematic pages more than the next one
_WORD = re.compile(r"(?<![A-Za-z0-9_])[A-Z]{1,4}\d[A-Z0-9_]*(?![A-Za-z0-9_])")


def _stamp(p: Path) -> tuple:
    s = p.stat()
    return str(p), s.st_size, s.st_mtime_ns


@lru_cache(maxsize=64)
def _pages(name: str, _size: int, _time: int) -> int:
    from pypdf import PdfReader
    try:
        # A path makes pypdf copy the entire candidate into RAM. WORKERFS
        # supports seeking directly in the user's File, including large PDFs.
        with open(name, "rb") as source:
            return len(PdfReader(source).pages)
    except Exception:  # noqa: BLE001  (unreadable)
        return 0


@lru_cache(maxsize=64)
def _words(name: str, _size: int, _time: int) -> tuple[frozenset, ...]:
    """The RefDes-like words of up to SAMPLE pages, spread over the drawing (the first pages are cover and block diagram)."""
    from pypdf import PdfReader
    out = []
    try:
        with open(name, "rb") as source:
            pages = PdfReader(source).pages
            n = len(pages)
            for i in sorted({int((k + 0.5) * n / min(n, SAMPLE)) for k in range(min(n, SAMPLE))}):
                try:
                    out.append(frozenset(_WORD.findall(pages[i].extract_text() or "")))
                except Exception:  # noqa: BLE001  (one odd page)
                    out.append(frozenset())
    except Exception:  # noqa: BLE001
        return ()
    return tuple(out)


def schematic_pages(p: Path, page_of: dict[str, int]) -> int:
    n = 0
    for words in _words(*_stamp(p)):
        refs = [w for w in words if w in page_of]
        if len(refs) >= MIN_REFS and Counter(page_of[r] for r in refs).most_common(1)[0][1] >= SAME_PAGE * len(refs):
            n += 1
    return n


def choose(cands: list[Path], page_of: dict[str, int], rank) -> tuple[Path, str, list[Path]]:
    """(the schematic, why in Chinese, [] or the candidates the user has to choose from). cands: two or more; page_of: RefDes -> schematic page of
    the netlist ({} = not known); rank(path) = the order by name and folder, best first."""
    need, note = len(set(page_of.values())), ""
    n = {p: _pages(*_stamp(p)) for p in cands} if need else {}
    short = [p for p in cands if n and n[p] < need]                # a PDF that cannot be read has 0
    if short and len(short) < len(cands):
        if page_of:                                                # a short one whose text reads as the schematic is the schematic
            got = sorted(((schematic_pages(p, page_of), p) for p in cands), key=lambda t: (-t[0], str(t[1])))
            if got[0][1] in short and got[0][0] >= got[1][0] + LEAD:
                return got[0][1], (f"看內容選的：抽 {SAMPLE} 頁，{got[0][0]} 頁的零件跟 netlist 同一頁對得上，另一個 {got[1][0]} 頁"
                                   f"（頁數 {n[got[0][1]]} 頁比 netlist 的 {need} 頁少，可能是階層圖重複使用的子圖只印一次）"), []
        cands = [p for p in cands if p not in short]
        note = f"，排除頁數不到 netlist {need} 頁的 {len(short)} 個"
    cands = sorted(cands, key=lambda p: (rank(p), str(p)))
    best = [p for p in cands if rank(p) == rank(cands[0])]
    if len(best) == 1:
        return best[0], "取檔名含 sch、離 netlist 最近的" + note, []
    if page_of:
        got = sorted(((schematic_pages(p, page_of), p) for p in best), key=lambda t: (-t[0], str(t[1])))
        if got[0][0] >= got[1][0] + LEAD:
            return got[0][1], f"看內容選的：抽 {SAMPLE} 頁，{got[0][0]} 頁的零件跟 netlist 同一頁對得上，另一個 {got[1][0]} 頁" + note, []
    return best[0], f"{len(best)} 個 PDF 分不出哪個是線路圖，先取檔名排前面的" + note, best
