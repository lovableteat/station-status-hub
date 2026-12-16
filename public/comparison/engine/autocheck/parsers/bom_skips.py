"""Coupon switch v2 (owner 2026-12-11, design 3.1 point 2): rows and tokens a BOM parser passes over although they may carry a
RefDes. Kept apart from Design.bom_problems on purpose: those become review findings, these only decide whether the BOM is good
enough to confirm a coupon. Kinds:
  a = part-number cell empty but the RefDes cell has text (ERP / Agile / NVIDIA skip the whole row), or (Codex round 7) Level cell
      empty and the RefDes cell reads as a RefDes (Agile: a manufacturer row naming a RefDes its item did not list; NVIDIA:
      any such row; neither is read as a part);
  b = RefDes text that does not read as a RefDes (not the "FOR <socket>" form bom_socket.py resolves);
  c = the parser stopped at a non-numeric level (Agile / NVIDIA) and that row itself (Codex round 7 P2-d) or a later row still
      carries a RefDes.
A parser calls note(); load_bom() wraps the parse in collect() and stores the counts on the design. Outside collect() note() does
nothing, so a parser called on its own behaves exactly as before."""
from __future__ import annotations

import contextlib
import contextvars
import re

_CUR: contextvars.ContextVar = contextvars.ContextVar("bom_skips", default=None)
KINDS = ("a", "b", "c")
SOCKET_RX = re.compile(r"^(?:FOR|ON|IN|AT)\s+\S+$", re.I)    # the socket wording (bom_socket.DEFAULTS), never a skip
EXAMPLES = 5


def note(kind: str, example: str) -> None:
    d = _CUR.get()
    if d is not None and kind in d:
        d[kind].append(str(example)[:80])


@contextlib.contextmanager
def collect():
    d = {k: [] for k in KINDS}
    tok = _CUR.set(d)
    try:
        yield d
    finally:
        _CUR.reset(tok)


def summary(d: dict | None) -> dict:
    """{kind: {"n": count, "examples": first few}} for every kind (n 0 when none)."""
    d = d or {}
    return {k: {"n": len(d.get(k) or []), "examples": list((d.get(k) or [])[:EXAMPLES])} for k in KINDS}
