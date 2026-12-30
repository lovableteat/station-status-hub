"""The Excel the desktop's review page hands to its download button, for the run direct_051.py stored. No website imports.

argv: engine folder, a JSON file {case: Rule pool set in use, or null for the built-in one}. Writes direct/download_<case>.xlsx
and direct/downloads.json = {case: was the copy rewritten by the set}."""
import json
import os
from pathlib import Path
import sys

sys.path.insert(0, sys.argv[1])
out = Path("direct")
os.environ["AUTOCHECK_REVIEW_DB"] = str(out.resolve() / "review.db")
from autocheck import downgrade, livestate, review, rulepool
from autocheck.cli import review_db
from autocheck.config import load_config

cfg = load_config()
db = review_db(cfg)
info = review.runs(db)[0]
run, snap = info["run"], info.get("snapshot") or {}
stored = review.load(db, run)
rewritten = {}
for case, raw in json.loads(Path(sys.argv[2]).read_text(encoding="utf8")).items():
    # As the review page does: the view of the set in use; the stored copy is rewritten only when its settings are behind that set.
    view = livestate.LiveView(snap, rulepool.validate(raw) if raw else None, cfg)
    every = view.rows(stored)
    follow = view if view.behind(every) else None
    state = downgrade.state_line(view.opts["tp_review"], view.opts["coupon_review"], info.get("run") or "", info.get("updated") or "",
                                 view.power if downgrade.output_power(snap) else None, view.switch_line(), hidden=view.hidden(every))
    (out / f"download_{case}.xlsx").write_bytes(review.export_xlsx(db, run, follow, state)[1])
    rewritten[case] = follow is not None
(out / "downloads.json").write_text(json.dumps(rewritten), encoding="utf8")
