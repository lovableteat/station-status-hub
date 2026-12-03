"""Run the source engine without the website adapters, using only the supplied synthetic inputs."""
import dataclasses
import json
import os
from pathlib import Path
import sys

sys.path.insert(0, sys.argv[1])
from autocheck import ui_results, wording_zh
from autocheck.checks.netrules import NetGraph
from autocheck.cli import write_outputs, write_single
from autocheck.loader import classify, files_in
from autocheck.pipeline import run, run_single
from autocheck.tracking import expand_rows, link_root_causes


def main():
    a_files = classify(files_in(Path("Paper") / "Before"))
    b_files = classify(files_in(Path("Paper") / "After"))
    generated_compare, generated_single = sys.argv[2:]
    out = Path("direct")
    os.environ["AUTOCHECK_REVIEW_DB"] = str(out / "review.db")
    datasheets = Path("datasheets").resolve()
    engine_parent = Path(sys.argv[1]).parent
    displayed_folder = datasheets.relative_to(engine_parent) if datasheets.is_relative_to(engine_parent) else datasheets
    compared = run(a_files, b_files, "A1", "B1", datasheets_dir=datasheets)
    compared.generated = generated_compare
    # Both paths use the same selected inputs. The web adapter only exposes the local folder's relative name.
    for finding in compared.findings:
        finding.detail = finding.detail.replace(str(displayed_folder), datasheets.name)
    write_outputs(compared, out / "compare", publish=False)
    single = run_single(b_files, "B1", datasheets_dir=datasheets)
    single.generated = generated_single
    for finding in single.findings:
        finding.detail = finding.detail.replace(str(displayed_folder), datasheets.name)
    write_single(single, out / "single", publish=False)

    def content(result, design, caps=None):
        rows = expand_rows(result.findings, caps, design)
        if caps is not None:
            link_root_causes(rows, result.cfg)
        tracking = []
        for row in rows:
            tag, _, _ = wording_zh.display(row, result.cfg)
            text, detail = wording_zh.render(row)
            tracking.append({**dataclasses.asdict(row), "dest": row.dest, "wording": {
                "tag": tag, "title": text, "detail": detail,
            }})
        indexes = {id(finding): i for i, finding in enumerate(result.findings)}
        display = [{"index": indexes[id(row["_f"])], "tag": row["標籤"], "title": row["說明"], "detail": row["_detail"]}
                   for row in ui_results.result_rows(result.findings, result.cfg)]
        return {"findings": [f.to_dict() for f in result.findings], "rows": tracking, "findingWording": display}

    expected = {
        "compare": content(compared, compared.b, compared.cap_rows),
        "single": content(single, single.design),
        "supply": NetGraph(single.design, single.cfg).supplies_of("U2"),
    }
    (out / "expected.json").write_text(json.dumps(expected, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
