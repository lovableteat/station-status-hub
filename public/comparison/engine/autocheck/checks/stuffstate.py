"""Is this part installed? ONE answer with an "unknown" in it (v0.5.5, proposal section 3.2).

  CONFIRMED  the BOM lists the part (or it is copper: net-tie, test pad)                                    確認上件
  ASSUMED    there is no BOM and nothing says otherwise: counted as installed, as always                    視為上件（無 BOM）
  OFF        there is a BOM without the part (company rule), or the schematic marks it not installed        確認不上件
  NO_BOM     there is no BOM and the value starts with NI_ or NC/                                           不明（疑似不上件）
  CONFLICT   the BOM lists a part that the schematic marks not installed                                    不明（資料衝突）
  OTHER      the BOM lists it, with another value or another kind of part than the netlist                  上件（規格資料衝突）

OTHER is installed: the part is on the board, only which value it has is open (review 2026-12-23 F2: counted as unknown, the only
pull-up of a net was "not there" and a 0 ohm part from a supply to ground was no short). Nothing is lowered for it; a re-wired pin
says 〔規格資料衝突〕 and a path of ties through it is not taken as certain (rewire.py). BOM_NETLIST_MISMATCH reports the difference itself.

How the rules that use it treat the two unknown states:
  a finding that needs the part INSTALLED (strap both ways, double pull-up, pull-up too strong, short, tie): unknown is not installed;
  a finding that needs it NOT installed (no pull-up, control pin without a pull, open): the position exists, installed or not is open,
  so at most WARN with why(). No finding becomes an ERROR because of an unknown part.

Marks of the drawing that contradict EACH OTHER without a company BOM to settle it stay with stuffing.worst (v0.5.2): every rule is run
with the part installed and not installed, the worst case is kept and says what it rests on. state() answers for the view of the moment.

Used by: re-wired pins (rewire.py), NetGraph and every rule on it (pull-ups, strap, open-drain, control pins, I2C), short / open.
Everything else still asks Design.stuffed() / drc.present() (to v0.6.0)."""
from __future__ import annotations

from ..model import Design
from . import bom_consistency
from .drc import always_built, is_nettie, pcb_conductor
from .voltsrc import ni_value

CONFIRMED, ASSUMED, OFF, NO_BOM, CONFLICT, OTHER = "confirmed", "assumed", "off", "no_bom", "conflict", "other_value"
INSTALLED, UNKNOWN = (CONFIRMED, ASSUMED, OTHER), (NO_BOM, CONFLICT)
AS_DRAWN = (CONFIRMED, ASSUMED)             # installed, and nothing says it is another part than the drawing shows
WHY = {NO_BOM: "缺 BOM", CONFLICT: "資料衝突"}


def has_bom(d: Design) -> bool:
    """Is there a BOM that says what is installed? An OrCAD Capture parts list holds every part placed on the drawing: without any
    not-installed mark to read next to it, it says nothing."""
    return d.bom is not None and not (d.bom_format == "OrCAD" and d.ni_applies and not d.ni)


def _other_value(d: Design, cfg: dict) -> frozenset:
    """Parts whose BOM line names another value or another kind of part than the netlist (bom_consistency, the shared comparison)."""
    if d.bom is None:
        return frozenset()
    got = getattr(d, "_other_value", None)
    if got is None or got[0] is not cfg.get("bomchk") or got[1] is not d.bom:
        rows = bom_consistency.classify(d, cfg)["rows"]
        got = (cfg.get("bomchk"), d.bom, frozenset(x["refdes"] for x in rows if x["status"] in ("VALUE_DIFF", "TYPE_DIFF")))
        d._other_value = got
    return got[2]


def state(d: Design, r: str, cfg: dict) -> str:
    if is_nettie(d, r, cfg) or always_built(d, r, cfg):
        return CONFIRMED
    if d.bom is None:
        return OFF if not d.stuffed(r) else NO_BOM if ni_value(d, r, cfg) else ASSUMED
    if not d.stuffed(r):
        return OFF
    if not d.ni_applies and r in d.ni:      # company BOM lists what the schematic marks not installed
        return CONFLICT
    if r in _other_value(d, cfg):
        return OTHER
    return CONFIRMED if has_bom(d) else ASSUMED


def installed(d: Design, r: str, cfg: dict) -> bool:
    return state(d, r, cfg) in INSTALLED


def on_board(d: Design, r: str, cfg: dict) -> bool:
    """installed(), or PCB copper (gold finger) whatever its marks say (drc.on_board)."""
    return installed(d, r, cfg) or pcb_conductor(d, r, cfg) is not None


def why(states) -> str:
    """The mark behind a title whose verdict rests on parts of unknown state; '' without one."""
    s = [WHY[x] for x in UNKNOWN if x in set(states)]
    return f"〔證據不足：{'、'.join(s)}〕" if s else ""
