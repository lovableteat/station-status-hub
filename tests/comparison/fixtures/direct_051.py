"""Independent desktop run. No website imports or browser compatibility patches."""
import dataclasses
import json
import os
from pathlib import Path
import sys
import uuid
from unittest.mock import patch

sys.path.insert(0, sys.argv[1])
from autocheck import cli, lookup, review, review_store, rulepool, wording_zh
from autocheck.loader import classify, files_in
from autocheck.pipeline import run

out = Path("direct")
os.environ["AUTOCHECK_REVIEW_DB"] = str(out.resolve() / "review.db")
datasheets = Path("datasheets").resolve()
a, b = [classify(files_in(Path(s))) for s in "ab"]
# Optional 4th / 5th argument: the SKU column chosen for A / B, as the desktop's picker passes it ("auto" = the tool picks).
sku_a, sku_b = (sys.argv[4:6] + ["auto", "auto"][len(sys.argv[4:6]):])
# Optional 6th argument: a JSON file with the Rule pool set the compare runs with (none = the built-in set).
profile = rulepool.validate(json.loads(Path(sys.argv[6]).read_text(encoding="utf8"))) if len(sys.argv) > 6 else None
res = run(a, b, "EVT", "DVT", datasheets_dir=datasheets, sku_a=sku_a, sku_b=sku_b,
          include_power=rulepool.options_of(profile)["include_power"], rule_profile=profile)     # as app.py passes the set in use
res.generated = sys.argv[2]
for f in [*res.findings, *res.held]:
    f.detail = f.detail.replace(str(datasheets), "datasheets")
for side in (res.bom_compare or {}).get("sides", {}).values():
    side["bom_file"] = Path(side["bom_file"]).name
real_uuid = uuid.uuid4
ids = [uuid.UUID(sys.argv[3])]


def identity():
    return ids.pop() if ids else real_uuid()


with patch.object(uuid, "uuid4", identity), patch.object(cli, "_downgrade", wraps=cli._downgrade) as capture:
    cli.write_outputs(res, out, publish=False)
_, rows, held, run_id = capture.call_args.args


def track(row):
    data = dataclasses.asdict(row)
    data["refdesAll"] = data.pop("refdes_all")
    tag, title, detail = wording_zh.display(row, res.cfg)
    return dict(data, dest=row.dest, toolSeverity=getattr(row, "tool_severity", "") or row.severity,
                dgReason=getattr(row, "dg_reason", ""), fingerprint=review_store.fingerprint(review.row_dict(row, 0, None)),
                wording=dict(tag=tag, title=f"【{tag}】{title}" if tag else title, detail=detail))


# The findings are read from the file the desktop wrote: it carries the Power mark and the tool severity of a lowered finding.
written = json.loads((out / "findings_EVT_vs_DVT.json").read_text(encoding="utf-8"))["findings"]
expected = dict(findings=written, rows=list(map(track, rows)), heldRows=list(map(track, held)),
                bomLookup=lookup.build(res, rows, held, run_id, "EVT_vs_DVT"), bom_compare=res.bom_compare)
(out / "expected.json").write_text(json.dumps(expected, ensure_ascii=False), encoding="utf-8")
