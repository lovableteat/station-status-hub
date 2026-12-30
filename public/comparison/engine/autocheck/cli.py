"""Command line entry points.

  autocheck compare --a <EVT folder> --b <DVT folder> [--a-label EVT --b-label DVT]
                    [--config cfg.yaml] [--rail-map rail_map.csv] [--out out_dir]
                    [--pdf <B schematic.pdf>] [--base-url http://host/app/static] [--no-publish]
                    [--rail-domain rail_domain.csv] [--i2c-declared i2c_map_declared.csv]
  autocheck selftest --src <one revision folder> [--n 28 --seeds 5]
  autocheck diagram --src <one revision folder> [--label CRB] [--out out_dir] [--no-publish]
                    [--config cfg.yaml] [--rail-map rail_map.csv] [--i2c-declared ...] [--datasheets ...]
"""
from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path

from .loader import classify, classify_report, files_in


ROOT = Path(__file__).resolve().parent.parent      # the AutoCheck folder (app.py, static/)


def write_outputs(res, out: Path, schematic_pdf: Path | None = None, base_url: str | None = None,
                  publish: bool = True, final_out: Path | None = None, rerun_of: str = "",
                  static_stage: Path | None = None, job=None) -> dict[str, Path]:
    """Write every artefact. schematic_pdf: B-side OrCAD PDF to annotate (default: the .pdf found in B's
    folder). publish: copy the annotated PDF under <ROOT>/static/<run>/ so the Excel links work over http.
    final_out / rerun_of (「儲存並重跑」, rerun.execute): the files are written into a staging folder `out` and moved into final_out
    only when all of them are there; the run records final_out as its output folder and the run it re-ran. static_stage (the same
    re-run, Codex round 2): the tool pages' copies of the power tree / I2C files go there instead of static/<tag>/ and are swapped in
    together with the output folder (the annotated drawings under static/_review/<run id>/ are a new folder of their own).
    v0.5.0: the main page's compare is written the same way (final_out without rerun_of, rerun.compare). job (compare_job): told
    each step with job.step(n), and job.draw(tasks) annotates both drawings at once in child processes; None = in this process."""
    import shutil

    from .report.circuit_text import circuit_text
    from .report.data_out import write_csv, write_json
    from .report.pdf_report import build_pdf
    from .report.xlsx_tracker import write_tracker
    from .tracking import expand_rows, link_root_causes

    out.mkdir(parents=True, exist_ok=True)
    tag = f"{res.a.label}_vs_{res.b.label}"
    # Every compare is a run of its own (2026-12-09, QA audit F1 / F2): its annotated drawings go to static/_review/<run id>/, a
    # folder no later compare writes to, so a review page that is open keeps the drawings its rows were made with. The power tree /
    # I2C files stay under static/<tag>/ (pages 2 to 4 list those folders one level deep and never see _review/).
    import uuid
    from . import lookup, review, review_store
    run_id = uuid.uuid4().hex
    pubtag = f"{review_store.REVIEW_DIR}/{run_id}"
    paths = {
        "pdf": out / f"AutoCheck_{tag}.pdf",
        "xlsx": out / f"AutoCheck_tracker_{tag}.xlsx",
        "json": out / f"findings_{tag}.json",
        "caps": out / f"cap_table_{res.b.label}.csv",
        "todo": out / "rail_map_todo.csv",
        "volt_src": out / f"volt_source_{res.b.label}.csv",
        "domains": out / f"rail_domain_{res.b.label}.csv",
        "circuit_b": out / f"circuit_{res.b.label}.txt",
        "circuit_a": out / f"circuit_{res.a.label}.txt",
    }
    ext_pdf = None
    if schematic_pdf and Path(schematic_pdf).is_file() and (getattr(res, "compare_params", None) or {}).get("a_files"):
        # v0.5.0: --pdf names a drawing that is in neither input folder: a re-run needs the path, and the same bytes
        fp = dict(res.compare_params.get("inputs_fp") or {})
        if "schematic_pdf" not in fp:                   # a re-run brings the one of the compare it repeats (rerun.execute)
            fp["schematic_pdf"] = review_store.file_entry(Path(schematic_pdf))
        res.compare_params.update(schematic_pdf=str(Path(schematic_pdf).resolve()), inputs_fp=fp)
        ext_pdf = (Path(schematic_pdf), fp["schematic_pdf"])
    schematic_pdf = schematic_pdf or res.files.get("b", {}).get("pdf")
    if schematic_pdf:
        paths["schematic"] = out / f"AutoCheck_{tag}_schematic_{res.b.label}.pdf"
    for k, p in list(paths.items()):
        paths[k] = _writable(p)
    rows = expand_rows(res.findings, res.cap_rows, res.b)
    # B-full (2026-10-27): mark consequence rows of a root cause (NET_SHORTED / CAP_ONLY_NET) as children; rows keep their
    # key / severity / title, the Excel gets a 父項 column, the web page folds them, the PDF boxes only the parent
    n_child = link_root_causes(rows, res.cfg, _is_power(res))
    res.rootcause = {"children": n_child, "parents": sum(1 for r in rows if r.children)}
    _seen = {r.key for r in rows}
    rows_h = [r for r in expand_rows(getattr(res, "held", None) or [], [], res.b) if r.key not in _seen]
    for r in rows_h:
        r.held = True                   # owner 2026-12-10: stored for the live filter, not in the Excel / PDF of this compare
    other = _other_rows(res, expand_rows)
    # owner 2026-12-11 TP / Coupon switches: judged per review row AFTER the rows are expanded (keys and groups never depend on a
    # switch), BEFORE every output (summary report, Excel, annotated PDFs, viewer data, review DB), so they all show one result.
    dg_snap = _downgrade(res, rows, rows_h, run_id)
    if dg_snap and not all(dg_snap["switches"].values()):        # owner 2026-12-23: stored for the live filter, in no output file
        from .downgrade import HIDE, hide_rows
        res.findings, held_f, rows, held_r = hide_rows(res.findings, rows)
        res.held, rows_h = [*(getattr(res, "held", None) or []), *held_f], [*rows_h, *held_r]
        off = zip(HIDE, (dg_snap["switches"][k] for k in ("tp_review", "coupon_review")))
        dg_snap["not_listed"] = {why: sum(1 for r in held_r if r.dg_reason == why) for why, on in off if not on}
        res.rootcause = {"children": sum(1 for r in rows if r.parent), "parents": sum(1 for r in rows if r.children)}
    _build_report(res, paths["pdf"], build_pdf)
    write_json(res, paths["json"])
    if getattr(res, "bom_compare", None):       # 2026-12-09 rule fix D04 4.7: per-part BOM comparison data, written once
        import json as _json
        paths["bom_compare"] = out / f"bom_compare_{tag}.json"
        _writable(paths["bom_compare"]).write_text(_json.dumps(res.bom_compare, ensure_ascii=False, indent=1),
                                                   encoding="utf-8")
    write_csv(res.cap_rows, paths["caps"])
    write_csv(res.rail_todo, paths["todo"], ["net", "voltage", "note", "candidate", "unknown_reason"])
    from .checks.voltsrc import SOURCE_FIELDS
    write_csv(getattr(res, "volt_rows", None) or [], paths["volt_src"], SOURCE_FIELDS)
    from .checks.netrules import DOMAIN_FIELDS
    write_csv(res.rail_domain, paths["domains"], DOMAIN_FIELDS)
    paths["circuit_b"].write_text(circuit_text(res.b, res.cfg), encoding="utf-8")
    paths["circuit_a"].write_text(circuit_text(res.a, res.cfg), encoding="utf-8")

    sidecar, url, pdf_name = None, "", ""
    a_pdf = res.files.get("a", {}).get("pdf")
    drawn: dict = {}
    if job:
        job.step(3)
        tasks = {}
        if schematic_pdf:
            tasks["b"] = _draw_b(res, rows, schematic_pdf, paths["schematic"])
        if a_pdf and res.a.label != res.b.label:
            paths["schematic_a"] = _writable(out / f"AutoCheck_{tag}_schematic_{res.a.label}.pdf")
            tasks["a"] = _draw_a(res, rows, a_pdf, paths["schematic_a"])
        drawn = job.draw(tasks) if tasks else {}         # both or an error: one side failing fails the compare (design P4)
    if schematic_pdf:
        from .report.pdf_annotate import annotate_pdf
        sidecar = drawn["b"]["sidecar"] if drawn else annotate_pdf(**_draw_b(res, rows, schematic_pdf, paths["schematic"]))
        res.warnings += [f"annotate: {w}" for w in sidecar.get("warnings", [])]
        res.rootcause["annotate"] = sidecar.get("summary", {})
        pdf_name = paths["schematic"].name
        pub = res.cfg.get("publish", {}) or {}
        base = (base_url or pub.get("base_url") or "").rstrip("/")
        if publish and base:
            dest = ROOT / pub.get("static_dir", "static") / pubtag
            dest.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(paths["schematic"], dest / pdf_name)
            paths["published"] = dest / pdf_name
            url = f"{base}/{pubtag}/{pdf_name}"
        elif base:
            url = f"{base}/{pubtag}/{pdf_name}"
    # A-side annotated PDF (2026-10-20, 0p9 並排瀏覽): the SAME tracking rows boxed on A's schematic PDF, so the viewer
    # can show the A and B drawings of one key side by side. Page mapping uses A's DSN page titles (sch_pages of A);
    # a RefDes not on the mapped page is accepted on exactly one other page (pdf_annotate.locate), which is all
    # a CRB without DSN can offer. Parts that do not exist in A (NEW) end up unplaced -> "A 無此件" in the UI.
    # Optional: no A PDF, or any annotate error, only drops the A side (warning), never the run.
    sidecar_a, url_a = None, ""
    if a_pdf and res.a.label == res.b.label:
        res.warnings.append(f"annotate {res.a.label}: A and B have the same label, A-side schematic skipped "
                            "(the two annotated PDFs would share one file name)")
        a_pdf = None
    if a_pdf:
        from .report.pdf_annotate import annotate_pdf
        if not drawn:
            paths["schematic_a"] = _writable(out / f"AutoCheck_{tag}_schematic_{res.a.label}.pdf")
        try:
            sidecar_a = drawn["a"]["sidecar"] if drawn else annotate_pdf(**_draw_a(res, rows, a_pdf, paths["schematic_a"]))
            res.warnings += [f"annotate {res.a.label}: {w}" for w in sidecar_a.get("warnings", [])]
            pub = res.cfg.get("publish", {}) or {}
            base = (base_url or pub.get("base_url") or "").rstrip("/")
            if base:
                if publish:
                    dest = ROOT / pub.get("static_dir", "static") / pubtag
                    dest.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(paths["schematic_a"], dest / paths["schematic_a"].name)
                    paths["published_a"] = dest / paths["schematic_a"].name
                url_a = f"{base}/{pubtag}/{paths['schematic_a'].name}"
        except Exception as e:  # noqa: BLE001
            if final_out is not None and (Path(final_out) / paths["schematic_a"].name).is_file():
                # Codex round 6 P2 (re-run only, design T45): the output folder holds A's drawing of the compare being re-run; going on
                # would swap in a set without it and delete it as stale. The re-run fails instead: rerun.execute drops the staging
                # folders and keeps every file of the output folder; this run is never recorded, so its published drawings go too.
                if "published" in paths:
                    shutil.rmtree(paths["published"].parent, ignore_errors=True)
                raise RuntimeError(f"A 版標註 PDF 畫不出來（{type(e).__name__}: {e}）") from e
            res.warnings.append(f"annotate {res.a.label}: A-side schematic not annotated ({type(e).__name__}: {e})")
            paths.pop("schematic_a", None)
            sidecar_a = None
    # files of the review page's dual viewer (2026-12-09): clean drawings + one data file, into the SAME folders as the annotated
    # PDF (out and the published one). Display only; any error costs the new viewer, never the run (the page then uses Chrome's).
    if job:
        job.step(4)
    if sidecar and schematic_pdf:
        try:
            from .report import viewer_data
            srcs = {"b": (res.b.label, Path(schematic_pdf), sidecar)}
            if sidecar_a and a_pdf:
                srcs["a"] = (res.a.label, Path(a_pdf), sidecar_a)
            pub_dir = paths["published"].parent if "published" in paths else None       # where the annotated PDF was published
            got = viewer_data.write(out, paths["schematic"], rows, srcs, tag, res.cfg, pub_dir, {"a": res.a, "b": res.b},
                                    norm={s: d.get("norm") for s, d in drawn.items()})
            drawn = {}                                  # two drawings' bytes: not needed any more
            if got:
                paths["viewer"] = got
        except Exception as e:  # noqa: BLE001
            res.warnings.append(f"viewer: files of the dual viewer not written ({type(e).__name__}: {e}); "
                                "the review page shows the drawings with the browser's own PDF viewer")
    pmap = (sidecar or {}).get("page_map", {})

    def page_url(page):
        n = pmap.get(str(page))
        return f"{url}#page={n}" if (url and n) else None
    paths.update(write_diagrams(getattr(res, "power_tree", None) or {}, getattr(res, "power_tree_a", None) or None,
                                getattr(res, "i2c_map", None) or {}, res.a.label, res.b.label, res.generated, res.cfg,
                                res.warnings, out, tag, page_url, publish,
                                source={"a": source_folder((getattr(res, "files", None) or {}).get("a")),
                                        "b": source_folder((getattr(res, "files", None) or {}).get("b"))}, static_tag=static_stage))
    # RD replies: this compare becomes a new run in the review DB. Which review it continues is decided there: identical input
    # files -> the same review and its replies; anything else waits for the reader on the review page. The input files are hashed
    # again here: one that changed while the compare ran makes the run invalid (no replies, compare again).
    if job:
        job.step(5)
    db, rep, up, early = review_db(res.cfg), {}, {}, {}
    side = lambda sc, f: {k: v.get(f) for k, v in (sc or {}).get("rows", {}).items()}  # noqa: E731
    files = getattr(res, "files", None) or {}
    man0, moved = getattr(res, "manifest", None) or {}, []
    try:
        if man0:
            moved = review_store.changed(man0, review_store.manifest(files.get("a"), files.get("b"), source_folder(files.get("a")),
                                                                    source_folder(files.get("b"))))
        if ext_pdf and review_store.file_entry(ext_pdf[0]) != ext_pdf[1]:      # Codex v0.5.0 P2: in neither folder = not in the manifest
            moved = [*moved, f"{ext_pdf[0].name} (--pdf)"]
    except OSError as e:
        moved = [f"unreadable ({type(e).__name__})"]
    if moved:
        res.warnings.append("review: input files changed while the compare was running (" + ", ".join(moved) + "): this result takes "
                            "no replies, run the compare again / 比對進行中輸入檔被換過，這次結果不能填回覆，請重新比對")
    registered = False
    try:
        review.sync_run(db, tag, res.a.label, res.b.label, rows + rows_h, side(sidecar, "pdf_page"), url, side(sidecar_a, "pdf_page"), url_a,
                        side(sidecar, "centre_top"), side(sidecar_a, "centre_top"), side(sidecar, "boxed"),
                        review.sheet_pages(sidecar), review.sheet_pages(sidecar_a), manifest=man0, input_changed=moved,
                        refdes_a=list(res.a.parts), refdes_b=list(res.b.parts), run_id=run_id, finish=False, other=other,
                        lookup=(lookup.FORMAT, lookup.LEVEL) if publish else None,
                        snapshot=dict({k: v for k, v in (("rule_pool", (res.coverage or {}).get("RULE_POOL")),
                                                           ("gp_suffix", _gp_snap(res.coverage)),
                                                           ("input_notes", (res.coverage or {}).get("INPUT_NOTES")),
                                                           ("live_state", getattr(res, "live_state", None)),
                                                           ("rulefile", _rulefile_snap(res))) if v}, live_filter=1,
                                      **dg_snap, **_compare_params(res, final_out or out), outputs_locked=_locked_names(out),
                                      **({"rerun_of": rerun_of} if rerun_of else {"staged": 1} if final_out else {})))
        registered = True
        got = review.load(db, run_id)
        rep, up = review.replies_of(got), review.raised(got)
        early = review.earlier_of(got)          # v0.6.0: rule-file rows only, {} for any other compare
        if getattr(res, "rulefile", None):      # v0.6.0: replies made under another SKU column / BOM source are shown as earlier replies
            from .rulefile import replies as _rr
            _n = sum(map(review.condition_moved, got))
            if _n:
                res.warnings.append(_rr.COND_LINE.format(n=_n))
                # the summary report was written before the replies were read: written again so that its first page has the line
                # too (spec 5.5; QA 2026-12-23 P2-5). Only a compare with a rule file and such a reply comes here.
                _build_report(res, paths["pdf"], build_pdf)
    except Exception as e:  # noqa: BLE001  (DB problems must not block the reports)
        res.warnings.append(f"review: database not updated ({type(e).__name__}: {e})")
    if registered and publish:
        _store_lookup(res, rows, rows_h, db, run_id, tag, ROOT / (res.cfg.get("publish") or {}).get("static_dir", "static") / pubtag)
    write_tracker(res, rows, paths["xlsx"], base_url=url, pdf_name=pdf_name, sidecar=sidecar, replies=rep, raised=up, earlier=early)
    if registered:
        try:                                             # last step: only a run whose files are all there counts as complete
            shas = {paths[k].name: review_store.file_entry(paths[k])["sha256"] for k in ("published", "published_a") if k in paths}
            review.finish(db, run_id, url, url_a, shas, paths["xlsx"])
        except Exception as e:  # noqa: BLE001
            res.warnings.append(f"review: run not completed in the database ({type(e).__name__}: {e})")
    res.publish_url = url
    res.publish_url_a = url_a
    res.run_tag = tag
    res.run_id = run_id
    return paths



def _other_rows(res, expand) -> dict:
    """Review rows of the other -GP / PC capacitor state (livestate.py), for the review database only: no output file shows them."""
    from . import livestate
    out = {}
    for sw, o in (getattr(res, "other", None) or {}).items():
        try:
            out[sw] = {"on": o["on"], "rows": expand(o["findings"], [], res.b)}
        except Exception as e:  # noqa: BLE001
            res.live_state[sw].update(ok=False, why=f"{type(e).__name__}: {e}")
            res.warnings.append(f"{livestate.NAME[sw]} 的另一種設定沒有存下來（{type(e).__name__}: {e}）：審查頁切這個開關要重新比對才會生效。")
    return out


def _store_lookup(res, rows: list, rows_h: list, db, run_id: str, tag: str, dest: Path) -> None:
    """BOM page data of this run (v0.5.0, lookup.py), after the run is in the database and before it counts as complete. Display only:
    any error leaves no half-written folder, marks the run as "no BOM page data" and costs nothing else of the compare."""
    from . import lookup, review, review_store
    try:
        lookup.write(dest, lookup.build(res, rows, rows_h, run_id, tag))
        review_store.set_lookup_state(review.store(db), run_id, "ok")
    except Exception as e:  # noqa: BLE001
        lookup.drop(dest)
        res.warnings.append(f"BOM page: data not stored ({type(e).__name__}: {e}) / BOM 對照頁這次沒有資料，其他結果不受影響")
        try:
            review_store.set_lookup_state(review.store(db), run_id, "failed")
        except Exception:  # noqa: BLE001  (stays 'pending': the page treats it the same way)
            pass


def write_diagrams(pt: dict, pt_a: dict | None, im: dict, a_label: str, b_label: str, generated: str, cfg: dict,
                   warnings: list[str], out: Path, tag: str, page_url=None, publish: bool = True,
                   source: dict | None = None, static_tag: Path | None = None) -> dict[str, Path]:
    """Power tree (.html + .drawio) and I2C map (.csv + .html + 陽春版 .html / .drawio) of one design, written under
    out/ and, when publish, under <ROOT>/static/<tag>/ for pages/2 and pages/3. Shared by write_outputs (compare run,
    B side, A only for the change colours) and the single-board run (pt_a = None, im without change marks, 2026-10-19).
    page_url(page) -> http URL of the annotated PDF page or None (no links). Drawing errors go to warnings. static_tag: write the
    published copies there instead of <ROOT>/static/<tag>/ (re-run staging folder, rerun.execute)."""
    # B1 power tree as boxes: standalone .html (SVG). Links open the annotated PDF at the converter's page.
    paths: dict[str, Path] = {}
    static = static_tag or ROOT / (cfg.get("publish", {}) or {}).get("static_dir", "static") / tag
    if pt.get("edges") is None:
        # 2026-12-03: no power tree this time (skipped / failed) -> the previous run's drawing of the same tag must go
        _drop([out / f"power_tree_{b_label}.html", out / f"power_tree_{b_label}.drawio"]
              + ([static / f"power_tree_{b_label}.html", static / f"power_tree_{b_label}.drawio"] if publish else []), b_label)
    if pt.get("edges") is not None:
        from .report.power_tree_diagram import layout, render_html
        pt_a = pt_a or None
        diff = "edges" in (pt_a or {})
        boxes = layout(pt, pt_a, a_label, b_label, show_internal=False)     # internal nets hidden
        boxes_all = layout(pt, pt_a, a_label, b_label, show_internal=True)  # toggle on the page
        html = render_html(boxes, f"Power tree 方框圖 {b_label}"
                           + (f" (顏色 = {a_label} -> {b_label} 變更)" if diff else "")
                           + f"　產生 {generated}", page_url, a_label, b_label, diff=diff,
                           boxes_all=boxes_all, banner=(pt.get("bom_check") or {}).get("banner", ""))
        paths["ptree_html"] = _writable(out / f"power_tree_{b_label}.html")
        paths["ptree_html"].write_text(html, encoding="utf-8")
        if publish:
            # the UI page reads this copy from disk (Streamlit static serving sends .html as text/plain)
            dest = static
            dest.mkdir(parents=True, exist_ok=True)
            (dest / f"power_tree_{b_label}.html").write_text(html, encoding="utf-8")
        # editable draw.io copy (2026-10-15, owner): same boxes, owner restyles in diagrams.net; static copy feeds the
        # download button on pages/2. A drawing bug never costs a report, and never leaves the previous run's file.
        dio_name = f"power_tree_{b_label}.drawio"
        dio_dest = static
        try:
            from .report.power_tree_drawio import render_drawio
            dio = render_drawio(boxes, f"Power tree 方框圖 {b_label}"
                                + (f" (顏色 = {a_label} -> {b_label} 變更)" if diff else "")
                                + f"　產生 {generated}", page_url, a_label, b_label, diff=diff,
                                boxes_all=boxes_all, banner=(pt.get("bom_check") or {}).get("banner", ""))
            paths["ptree_drawio"] = _writable(out / dio_name)
            paths["ptree_drawio"].write_text(dio, encoding="utf-8")
            if publish:
                dio_dest.mkdir(parents=True, exist_ok=True)
                (dio_dest / dio_name).write_text(dio, encoding="utf-8")
        except Exception as e:  # noqa: BLE001
            warnings.append(f"Power tree .drawio not written ({type(e).__name__}: {e})")
            for old in (out / dio_name,) + ((dio_dest / dio_name,) if publish else ()):
                try:
                    old.unlink(missing_ok=True)
                except OSError:
                    pass
    # I2C map (2026-10-12, test state): table csv + boxes .html (+ static copy for pages/3_I2C_map.py)
    if im.get("buses"):
        from .checks.i2c_map import table_rows
        from .report.data_out import write_csv
        from .report.i2c_map_diagram import render_html as i2c_html
        page_url2 = page_url
        paths["i2c_csv"] = _writable(out / f"i2c_map_{b_label}.csv")
        write_csv(table_rows(im, a_label), paths["i2c_csv"])
        if publish:             # 2026-12-03 (Codex N1): pages/4 lists static/*/i2c_map_*.csv, the csv was never copied there
            static.mkdir(parents=True, exist_ok=True)
            write_csv(table_rows(im, a_label), static / f"i2c_map_{b_label}.csv")
        decl = im.get("declared_file") or ""
        note = (f"I2C Block Diagram 對照檔：{Path(decl).name}，{sum(1 for r in im.get('declared', []) if r['verdict'] == '不符')} 列不符"
                if decl else "沒有 I2C Block Diagram 對照檔 (i2c_map_declared*.csv)，只顯示 netlist 推出的 map。")
        html = i2c_html(im, f"I2C map {b_label}　產生 {generated}", page_url2, a_label, note)
        paths["i2c_html"] = _writable(out / f"i2c_map_{b_label}.html")
        paths["i2c_html"].write_text(html, encoding="utf-8")
        if publish:
            dest = static
            dest.mkdir(parents=True, exist_ok=True)
            (dest / f"i2c_map_{b_label}.html").write_text(html, encoding="utf-8")
        # 陽春版 block diagram (2026-10-13): same map, owner-sample layout; shown under the detailed map on pages/3.
        # File name must NOT match i2c_map_*.html (pages/3 lists runs with that glob). A drawing bug never costs a report.
        try:
            from .report.i2c_block_diagram import render_html as i2c_block_html
            html_b = i2c_block_html(im, f"I2C map 陽春版 {b_label}　產生 {generated}", page_url2)
            paths["i2c_block_html"] = _writable(out / f"i2c_block_{b_label}.html")
            paths["i2c_block_html"].write_text(html_b, encoding="utf-8")
            if publish:
                dest = static
                dest.mkdir(parents=True, exist_ok=True)
                (dest / f"i2c_block_{b_label}.html").write_text(html_b, encoding="utf-8")
        except Exception as e:  # noqa: BLE001
            warnings.append(f"I2C map 陽春版 not drawn ({type(e).__name__}: {e})")
            # never leave the previous run's drawing next to this run's map (same run folder name every time)
            for old in (out / f"i2c_block_{b_label}.html",
                        static
                        / f"i2c_block_{b_label}.html"):
                try:
                    old.unlink(missing_ok=True)
                except OSError:
                    pass
        # editable draw.io copy of the 陽春版 (2026-10-15, owner): same layout(), wires glued to the parts, dark
        # canvas; static copy feeds the download button on pages/3. Own try: never costs the report or the .html,
        # never leaves the previous run's file behind.
        bdio_name = f"i2c_block_{b_label}.drawio"
        bdio_dest = static
        try:
            from .report.i2c_block_drawio import render_drawio as i2c_block_drawio
            bdio = i2c_block_drawio(im, f"I2C map 陽春版 {b_label}　產生 {generated}", page_url2)
            paths["i2c_block_drawio"] = _writable(out / bdio_name)
            paths["i2c_block_drawio"].write_text(bdio, encoding="utf-8")
            if publish:
                bdio_dest.mkdir(parents=True, exist_ok=True)
                (bdio_dest / bdio_name).write_text(bdio, encoding="utf-8")
        except Exception as e:  # noqa: BLE001
            warnings.append(f"I2C map 陽春版 .drawio not written ({type(e).__name__}: {e})")
            # QA 2026-10-15: drop the path from the printed list, and also remove a _writable() fallback name
            written = paths.pop("i2c_block_drawio", None)
            for old in (out / bdio_name,) + ((written,) if written else ()) + ((bdio_dest / bdio_name,) if publish else ()):
                try:
                    old.unlink(missing_ok=True)
                except OSError:
                    pass
    else:
        # 2026-12-03 (owner: 單板 EVT showed another board's map): this design has no I2C bus, or the map was skipped /
        # failed. The tag folder is reused by every run with the same label, so say so on the page and remove the
        # previous run's csv / 陽春版 / .drawio instead of leaving another board's drawing under this label.
        why = ("這塊板的 netlist 裡沒有找到 I2C bus (沒有符合 config i2c.sda_pin / scl_pin 或位址庫 mux / buffer 的 IC 腳位)。"
               if "buses" in im else "這次沒有產生 I2C map (I2C 檢查停用或執行失敗，見執行時的警告)。")
        html = no_i2c_page(f"I2C map {b_label}　產生 {generated}", why)
        paths["i2c_html"] = _writable(out / f"i2c_map_{b_label}.html")
        paths["i2c_html"].write_text(html, encoding="utf-8")
        stale = [out / f"i2c_map_{b_label}.csv", out / f"i2c_block_{b_label}.html", out / f"i2c_block_{b_label}.drawio"]
        if publish:
            static.mkdir(parents=True, exist_ok=True)
            (static / f"i2c_map_{b_label}.html").write_text(html, encoding="utf-8")
            stale += [static / f"i2c_map_{b_label}.csv", static / f"i2c_block_{b_label}.html",
                      static / f"i2c_block_{b_label}.drawio"]
        _drop(stale, b_label)
    # Codex 2026-12-03 (P0): record the source only after every drawing of this run is in place. A drawing error
    # above raises out of this function, so the folder keeps the old board's files AND the old board's source.
    if publish and source:
        note_source(static, source, generated, warnings,
                    ROOT / (cfg.get("publish", {}) or {}).get("static_dir", "static") / tag if static_tag else None)
    return paths


NO_I2C_MARK = "autocheck-no-i2c"        # pages/3 looks for this to skip the 陽春版 block


def no_i2c_page(title: str, why: str) -> str:
    """Stand-in for i2c_map_<label>.html when there is nothing to draw: the page says so in plain words."""
    from html import escape
    return ("<!doctype html><html lang='zh-Hant'><head><meta charset='utf-8'><title>" + escape(title) + "</title>"
            "<style>:root{color-scheme:light}html,body{background:#fff}body{font-family:'Microsoft JhengHei',sans-serif;margin:0;padding:16px;color:#222}"
            "h3{margin:0 0 8px}p{margin:4px 0}</style></head>"
            f"<body data-{NO_I2C_MARK}='1'><h3>" + escape(title) + "</h3><p><b>沒有 I2C map 可以畫。</b></p><p>"
            + escape(why) + "</p></body></html>")


def _drop(files, label: str = "") -> None:
    """Remove files and, when label is given, their _writable() fallbacks (<stem>_HHMMSS<suffix>, written when the
    standard name was open in another program): a stale drawing under the fallback name is as misleading as one under
    the standard name. Codex 2026-12-03: i2c_map_X_123456.csv may also be the real file of a label "X_123456" in the
    same output folder; every run writes circuit_<label>.txt there, so a match is left alone when
    circuit_<label>_<digits>.txt exists (fail-safe: at worst a stale fallback stays)."""
    import re
    for old in files:
        old = Path(old)
        more = []
        if label:
            fb = re.compile(re.escape(old.stem) + r"_(\d{6})" + re.escape(old.suffix))
            try:
                for q in old.parent.glob(f"{old.stem}_*{old.suffix}"):
                    m = fb.fullmatch(q.name)
                    if m and not (old.parent / f"circuit_{label}_{m.group(1)}.txt").exists():
                        more.append(q)
            except OSError:
                more = []
        for q in [old] + more:
            try:
                q.unlink(missing_ok=True)
            except OSError:
                pass


SOURCE_FILE = "source.json"             # static/<tag>/source.json: which folders the published files came from


def note_source(static_tag: Path, source: dict, generated: str, warnings: list[str], last: Path | None = None) -> None:
    """Record the input folders of this run next to its published files (2026-12-03). A tag is only the labels
    (EVT_vs_DVT, 單板_EVT), so two different boards run with the same labels overwrite each other: when the recorded
    folder differs from this run's, warn. source = {"a": folder or "", "b": folder}; never raises. last = where the last run's record
    is when static_tag is only a staging folder (v0.5.0)."""
    import json
    f = static_tag / SOURCE_FILE
    try:
        p = (last or static_tag) / SOURCE_FILE
        prev = json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {}
    except Exception:  # noqa: BLE001
        prev = {}
    now = {k: str(v or "") for k, v in source.items()}
    for side in ("a", "b"):
        was, cur = str(prev.get(side) or ""), now.get(side, "")
        if was and cur and Path(was) != Path(cur):
            warnings.append(f"{(last or static_tag).name}：這個標籤上次用的是另一個資料夾 ({was})，這次是 {cur}；"
                            "舊的圖已被這次覆蓋。不同板子建議用不同的版本名稱。")
    try:
        static_tag.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps({**now, "generated": generated}, ensure_ascii=False, indent=1), encoding="utf-8")
    except OSError as e:
        warnings.append(f"source record not written ({type(e).__name__}: {e})")


def source_folder(files: dict | None) -> str:
    """Folder of a design's netlist (pstxnet, else any input file)."""
    files = files or {}
    p = files.get("pstxnet") or next(iter(files.values()), None)
    return str(Path(p).parent) if p else ""

def review_db(cfg: dict) -> Path:
    """Path of the replies database: env AUTOCHECK_REVIEW_DB, else config review.db (relative to ROOT)."""
    import os
    env = os.environ.get("AUTOCHECK_REVIEW_DB")
    if env:
        return Path(env)
    p = Path((cfg.get("review", {}) or {}).get("db") or "review/review.db")
    return p if p.is_absolute() else ROOT / p


REPORT_ERROR_LOG = "pdf_report_error.log"


def local_base_url(base: str | None, port) -> str | None:
    """publish.base_url with the port of the Streamlit server that is actually running (2026-12-07: the UI on 8503 wrote
    links to localhost:8501, where another AutoCheck answered 404, so the review page showed no drawing). Only a
    localhost / 127.0.0.1 URL is touched; a real host name or an unknown port is returned as written."""
    import re as _re
    try:
        port = int(port)
    except (TypeError, ValueError):
        return base
    if not base or port <= 0:
        return base
    return _re.sub(r"^(https?://(?:localhost|127\.0\.0\.1))(?::\d+)?(?=/|$)", rf"\g<1>:{port}", base.strip())


def _build_report(res, pdf: Path, build) -> bool:
    """The PDF report must never take the other outputs down with it (2026-12-07, sample: a LayoutError in the first step
    left the folder empty). On failure: traceback -> pdf_report_error.log next to the report, a one-page notice PDF in
    its place (never a stale or half-written report), a warning for the CLI / UI. The error is not hidden: it is in the
    warning, the notice page and the log. True = the real report was written."""
    import traceback
    log = pdf.with_name(REPORT_ERROR_LOG)
    try:
        build(res, pdf)
        log.unlink(missing_ok=True)                  # an old run's log in the same folder would point at nothing
        return True
    except Exception as e:  # noqa: BLE001
        err = f"{type(e).__name__}: {str(e)[:300]}"
        try:
            log.write_text(traceback.format_exc(), encoding="utf-8")
        except OSError:
            pass
        try:
            from .report.pdf_report import build_fallback_pdf
            build_fallback_pdf(res, pdf, err)
            what = f"{pdf.name} 只有一頁說明"
        except Exception as e2:  # noqa: BLE001
            try:
                pdf.unlink(missing_ok=True)
            except OSError:
                pass
            what = f"{pdf.name} 沒有寫出（說明頁也失敗：{type(e2).__name__}）"
        res.warnings.append(f"PDF 報告產生失敗，{what}；其他輸出（Excel 追蹤表、findings json、框選線路圖）不受影響。"
                            f"請把 {REPORT_ERROR_LOG} 交給工具維護者。錯誤：{err}")
        return False


def _is_power(res):
    """row -> is it about power parts only, by the power-part test of this compare (pipeline.run, coverage DOWNGRADE.power)."""
    from .downgrade import Power, kept
    from .findings import scope_refs
    from .rulepool import PROTECTED_RULES
    pw = Power(((getattr(res, "coverage", None) or {}).get("DOWNGRADE") or {}).get("power"), PROTECTED_RULES)
    return lambda r: pw.only(r.rule, scope_refs(r)) and not kept(r)


def _downgrade(res, rows, rows_h, run_id: str) -> dict:
    """TP / Coupon / Power switches (owner 2026-12-11, design v2 r10; Power 2026-12-16): judge the review rows in place, lift the grouped
    findings to the highest effective severity of their rows, add the run lines; returns the snapshot blocks ("tp", "coupon", "power",
    "downgrade_version").
    A failure leaves every row at its tool severity and says so (the snapshot then has no downgrade_version: the review page treats
    the run like an old one)."""
    from . import downgrade as _dg
    from .rulepool import PROTECTED_RULES
    dgc = (res.coverage or {}).get("DOWNGRADE") or {}
    tp_on, cp_on = bool(dgc.get("tp_review", True)), bool(dgc.get("coupon_review", True))
    pwb = dgc.get("power")
    res.downgrade = {"tp_review": tp_on, "coupon_review": cp_on, "run_id": run_id, "rows": {"TP": 0, "Coupon": 0, "Power": 0}}
    if isinstance(pwb, dict):
        res.downgrade["power"] = [pwb["part_review"], pwb["net_review"]]
    try:
        tpb = _dg.tp_block(res.cfg, res.a, res.b, [r for x in list(rows) + list(rows_h) for r in (x.refdes or [])])
        cpb = dgc.get("coupon")
        e_t = frozenset() if tp_on else frozenset(tpb["refdes"])
        e_c = frozenset() if (cp_on or not isinstance(cpb, dict)) else frozenset(cpb.get("excludable") or [])
        n = _dg.apply_rows(rows, e_t, e_c, PROTECTED_RULES, _dg.Power(pwb, PROTECTED_RULES) if isinstance(pwb, dict) else None)
        _dg.apply_findings(res.findings, rows)
        res.warnings.extend(_dg.run_lines(n, tp_on, cp_on))
        res.downgrade["rows"] = n
        snap = {"tp": tpb, "downgrade_version": _dg.DOWNGRADE_VERSION,
                "switches": {"tp_review": tp_on, "coupon_review": cp_on}}       # the state the output files were written with
        if isinstance(cpb, dict):
            snap["coupon"] = cpb
        if isinstance(pwb, dict):
            snap["power"] = pwb
        return snap
    except Exception as e:  # noqa: BLE001
        for r in rows:
            if getattr(r, "dg_reason", "") and getattr(r, "tool_severity", ""):
                r.severity, r.dg_reason = r.tool_severity, ""
        res.warnings.append(f"TP / Coupon / Power switch not applied ({type(e).__name__}: {e}): every row keeps its tool severity")
        return {}


def _draw_b(res, rows, pdf, out_pdf: Path) -> dict:
    """annotate_pdf's arguments for B's drawing (also what a child process gets, annotate_jobs)."""
    return {"schematic_pdf": Path(pdf), "rows": rows, "sch_pages": res.b.pages, "out_pdf": out_pdf, "cfg": res.cfg,
            "a_label": res.a.label, "b_label": res.b.label, "state": _state(res)}


def _draw_a(res, rows, pdf, out_pdf: Path) -> dict:
    """The same for A's drawing. TrackRow.page is B's schematic page number; A's pages are matched by TITLE (page numbers may shift
    between revisions). No title match (or A without DSN) -> page None -> pdf_annotate.locate falls back to the unique-page search by
    RefDes; net-only rows then stay unplaced ("A 無此件") instead of landing on a wrong page."""
    a_num = {t: n for n, t in res.a.pages.items() if t}
    return {"schematic_pdf": Path(pdf), "rows": _a_rows(rows, a_num), "sch_pages": res.a.pages, "out_pdf": out_pdf, "cfg": res.cfg,
            "a_label": res.a.label, "b_label": res.b.label, "side": "A", "state": _state(res)}


def _a_rows(rows, a_num: dict) -> list:
    """Rows for A's drawing: B's schematic page number swapped for A's (matched by page title). The TP / Coupon / Power switch marks
    (dg_reason / tool_severity, plain attributes that downgrade.apply_rows sets) go along with each row: dataclasses.replace
    copies fields only, and without them A's drawing dropped the box of every downgraded row (design v2 3.4 point 2: drawn
    the INFO way on both drawings; found on board X 2026-12-12)."""
    import dataclasses
    out = []
    for r in rows:
        ra = dataclasses.replace(r, page=a_num.get(r.page_title))
        for at in ("dg_reason", "tool_severity"):
            if hasattr(r, at):
                setattr(ra, at, getattr(r, at))
        out.append(ra)
    return out


def _state(res) -> str:
    """The TP / Coupon state line every output file carries ("" when the switches were not judged)."""
    d = getattr(res, "downgrade", None) or {}
    if not d:
        return ""
    from .downgrade import state_line
    return state_line(d.get("tp_review", True), d.get("coupon_review", True), d.get("run_id", ""), res.generated, d.get("power"),
                      hidden=d.get("rows"))


def _sku_arg(args, name: str) -> str:
    """--sku-a / --sku-b, else --sku, else "auto"; "none" = not specified."""
    v = next((x for x in (getattr(args, name, None), getattr(args, "sku", None)) if x is not None), "auto")
    return "" if v.strip().lower() in ("", "none") else v.strip()


def _compare_params(res, out: Path) -> dict:
    """What a re-run needs (owner 2026-12-11 「儲存並重跑」): both input folders, the output folder, labels, optional inputs. Only
    paths and labels; the inputs themselves are protected by the manifest hashes the snapshot already holds."""
    p = dict(getattr(res, "compare_params", None) or {})
    if not p.get("a_files") or not p.get("b_files"):
        return {}                       # not made by pipeline.run (a test double): nothing a re-run could use
    files = getattr(res, "files", None) or {}
    p["a_dir"] = str(source_folder(files.get("a")) or "")
    p["b_dir"] = str(source_folder(files.get("b")) or "")
    p["out_dir"] = str(Path(out).resolve())
    return {"compare_params": p}


def output_names(a_label: str, b_label: str) -> set[str]:
    """Every file name write_outputs can leave in its output folder for labels A / B (Codex 2026-12-11 P2-2: the re-run swaps exactly
    these, rerun.managed). A new output file of write_outputs / write_diagrams must be added here; tests/test_coupon_switch.py checks a
    real compare against this list."""
    tag = f"{a_label}_vs_{b_label}"
    names = {f"AutoCheck_{tag}.pdf", f"AutoCheck_tracker_{tag}.xlsx", f"findings_{tag}.json", f"bom_compare_{tag}.json",
             f"cap_table_{b_label}.csv", "rail_map_todo.csv", f"volt_source_{b_label}.csv", f"rail_domain_{b_label}.csv",
             f"circuit_{b_label}.txt",
             f"circuit_{a_label}.txt", REPORT_ERROR_LOG, f"power_tree_{b_label}.html", f"power_tree_{b_label}.drawio",
             f"i2c_map_{b_label}.csv", f"i2c_map_{b_label}.html", f"i2c_block_{b_label}.html", f"i2c_block_{b_label}.drawio"}
    for x in (b_label, a_label):                    # annotated drawing, its sidecar, the dual viewer's clean copy
        s = f"AutoCheck_{tag}_schematic_{x}"
        names |= {s + ".pdf", s + ".annotations.json", s + "_clean.pdf"}
    names.add(f"AutoCheck_{tag}_schematic_{b_label}.viewer.json")
    return names


def static_names(b_label: str) -> set[str]:
    """Every file write_diagrams can leave in static/<tag>/ of a compare (the tool pages read them there): rerun swaps exactly these."""
    return {f"power_tree_{b_label}.html", f"power_tree_{b_label}.drawio", f"i2c_map_{b_label}.csv", f"i2c_map_{b_label}.html",
            f"i2c_block_{b_label}.html", f"i2c_block_{b_label}.drawio", SOURCE_FILE}


def _locked_names(out: Path) -> list[list[str]]:
    """Output files that were open in another program and got a time-stamped name instead (design 3.6 point 8, CP56)."""
    return [[a.name, b.name] for a, b in LOCKED]


def _writable(p: Path) -> Path:
    """Windows locks files that are open in a viewer (e.g. the previous PDF report). Instead of failing,
    fall back to a time-stamped name and tell the caller via res-independent print/UI message.
    v0.5.0: a file written into a staging folder is judged by the file it will replace (STAGED): that one is open = the new file gets
    the time-stamped name from the start, exactly as when the main page still wrote straight into the output folder."""
    fin = STAGED.get(str(p.parent))
    q = fin / p.name if fin else p
    if not q.exists() or not _held_open(q, rename=bool(fin)):
        return p
    alt = stamped(q)
    LOCKED.append((q, alt))
    return p.with_name(alt.name)


def stamped(p: Path) -> Path:
    import datetime as _dt
    return p.with_name(f"{p.stem}_{_dt.datetime.now().strftime('%H%M%S')}{p.suffix}")


def _held_open(p: Path, rename: bool = False) -> bool:
    try:
        with open(p, "r+b"):
            pass
    except PermissionError:
        return True
    if not rename:
        return False
    from .rerun import in_use               # the swap moves the old file away: a program may allow writing and still refuse that
    return in_use(p)


LOCKED: list[tuple[Path, Path]] = []
STAGED: dict[str, Path] = {}                # staging folder -> the output folder its files are moved into (rerun.compare)


def _compare(args) -> int:
    from .pipeline import run

    (a, why_a), (b, why_b) = classify_report(files_in(args.a)), classify_report(files_in(args.b))
    prof = None
    if getattr(args, "profile", None):          # Rule pool: no --profile = nothing hidden
        from . import rulepool as _rp
        from .config import load_config as _lc
        try:
            prof = _rp.load(args.profile)
        except _rp.ProfileError as e:
            print(f"[rule pool] STOP: {e}")
            return 2
        if prof.get("_unknown"):
            print("[rule pool] 設定組裡有這一版沒有的規則代號，已略過：" + "、".join(prof["_unknown"]))
        gp = _rp.gaps(_lc(args.config), prof, None)
        if gp and not getattr(args, "confirm_gaps", False):
            print("[rule pool] STOP: 這個設定組隱藏的規則是下列範圍唯一的檢查，確認後請加 --confirm-gaps 再跑：")
            for g in gp:
                print(f"  - {g['gap']}（{'、'.join(g['rules'])}）")
            return 2
    for lab, got, why in ((args.a_label, a, why_a), (args.b_label, b, why_b)):
        if "pdf" in got and "pdf" in why:           # more than one PDF in the folder: say which one is drawn on
            print(f"{lab}: 線路圖 PDF = {got['pdf']}（{why['pdf']}）"
                  + ("。請確認；不是這個的話，把不是線路圖的 PDF 移出資料夾再跑" if "pdf_ask" in why else ""))
    from .stuffing import StuffingError
    try:
        res = run(a, b, args.a_label, args.b_label, args.config, args.rail_map, args.rail_domain,
                  getattr(args, "i2c_declared", None), getattr(args, "datasheets", None),
                  include_power=True if getattr(args, "include_power", False) else None, rule_profile=prof,
                  sku_a=_sku_arg(args, "sku_a"), sku_b=_sku_arg(args, "sku_b"), rulefile=getattr(args, "rulefile", None))
    except StuffingError as e:
        print(f"STOP: {e}")
        return 2
    # v0.5.0 (design P1b): the command line never looks at a port, so it can meet a running AutoCheck on the same output folder. It still
    # writes straight into the folder, but only while nobody else does, and after a swap that was cut off there has been put back.
    from .outlock import FolderBusy, FolderLock
    from .rerun import put_back, static_dir
    lock = FolderLock()
    try:
        lock.add(Path(args.out))
        if not args.no_publish:
            lock.add(static_dir({"a_label": args.a_label, "b_label": args.b_label, "config": args.config}))
        from . import review as _review
        db = _review.store(review_db(res.cfg))
        if db.exists():
            put_back(db, Path(args.out), lock)
        paths = write_outputs(res, Path(args.out), Path(args.pdf) if args.pdf else None, args.base_url, publish=not args.no_publish)
    except FolderBusy as e:
        print(f"STOP: 另一個 AutoCheck 正在使用此資料夾：{e.folder}（另一個比對正在寫這裡，請等它跑完再跑一次；這次沒有動任何檔）")
        return 3
    finally:
        lock.release()
    c = Counter((f.severity, f.status) for f in res.findings if not getattr(f, "verdict", ""))   # D04: UNKNOWN not counted
    print(f"{len(res.findings)} findings | NEW ERROR {c[('ERROR', 'NEW')]} | NEW WARN {c[('WARN', 'NEW')]} | "
          f"changes {sum(v for (s, st), v in c.items() if st == 'CHANGE')}")
    rc = getattr(res, "rootcause", None) or {}
    if rc:
        an = rc.get("annotate") or {}
        print(f"root cause: {rc.get('parents', 0)} parent rows / {rc.get('children', 0)} child rows"
              + (f" | annotated rows {an.get('rows')} located {an.get('located')} boxed {an.get('boxed')}" if an else ""))
    inp = (res.coverage or {}).get("INPUT") or {}
    if inp:     # 2026-12-09 rule fix D04: part coverage per side + how many results cannot be judged
        nu = sum(1 for f in res.findings if getattr(f, "verdict", ""))
        sides = " | ".join(f"{c.get('label')} {c.get('state')}" + (f" missing {len(c.get('missing') or [])}" if c.get("missing") else "")
                           + (f" extra {len(c.get('extra') or [])}" if c.get("extra") else "")
                           for c in (inp.get("A") or {}, inp.get("B") or {}))
        print(f"input coverage: {sides} | cannot judge {nu} finding(s)"
              + ("" if inp.get("applied") else f" (verdict off: {(inp.get('unknown') or {}).get('total', 0)} affected before grouping, still counted above)"))
    for ln in ((res.coverage or {}).get("INPUT_NOTES") or {}).get("lines") or []:
        print("input summary:", ln)
    cov = (res.coverage or {}).get("DECOUPLE")
    if cov:
        print(f"coverage DECOUPLE: {cov['supply_nets']} supply nets / {cov['supply_pins']} IC supply pins / "
              f"{cov['ics_built']} built ICs, {cov['ics_no_supply_pin']} IC(s) with no recognised power pin, "
              f"{cov.get('supply_pins_unnamed_net', 0)} power pin(s) on unnamed nets (skipped)")
    for lab, st in ((res.coverage or {}).get("BOM") or {}).items():
        print(_g0_print(lab, st))
    cov = (res.coverage or {}).get("FET")
    if cov:
        print(f"coverage FET_GATE_LEVEL: {cov['fets_built']} built FET-prefix parts / {cov['transistors_listed']} transistors listed / "
              f"{cov['fets_skipped']} part(s) not split into gate-source groups (BJT, bare-pin dual, odd pin names)")
    cov = (res.coverage or {}).get("CTRL_PULL")
    if cov:                                         # 乙 2026-12-02
        from .checks.netrules import ctrl_pull_summary
        print(ctrl_pull_summary(cov))
    for w in res.warnings:
        print("warning:", w)
    for p, alt in LOCKED:
        print(f"note: {p.name} is open in another program (locked); wrote {alt.name} instead")
    for k, p in paths.items():
        print(f"{k:10s} {p}")
    if getattr(res, "publish_url", ""):
        print(f"links      {res.publish_url}#nameddest=<key>   (needs the Streamlit app running: uv run streamlit run app.py)")
    return 0


def _g0_print(label: str, st: dict) -> str:
    c = st.get("status") or {}
    return (f"BOM vs netlist {label}: {st.get('compared', 0)} compared | same PN {c.get('OK_PN', 0)} | same value "
            f"{c.get('OK_VALUE', 0)} | 2nd-source same value {c.get('SAME_VALUE', 0)} | mismatch {st.get('mismatch', 0)} "
            f"(value {c.get('VALUE_DIFF', 0)} / type {c.get('TYPE_DIFF', 0)} / PN {c.get('PN_DIFF', 0)}) | "
            f"{'/'.join(st.get('strong_prefixes') or [])} mismatch {len(st.get('strong') or [])} (power tree ⚠)")


SINGLE_PREFIX = "單板_"      # static/<SINGLE_PREFIX><label>/ = diagrams of one board (pages/2 and pages/3 list it too)


def write_single(res, out: Path, publish: bool = True) -> dict[str, Path]:
    """Diagrams of a SingleResult (pipeline.run_single): same files as a compare run's B side, tag 單板_<label>,
    no PDF links (a single board has no annotated schematic), no Excel / PDF report / review DB."""
    out.mkdir(parents=True, exist_ok=True)
    tag = f"{SINGLE_PREFIX}{res.label}"
    paths = write_diagrams(res.power_tree or {}, None, res.i2c_map or {}, "", res.label, res.generated, res.cfg,
                           res.warnings, out, tag, None, publish,
                           source={"a": "", "b": source_folder(getattr(res, "files", None))})
    from .report.circuit_text import circuit_text
    paths["circuit"] = _writable(out / f"circuit_{res.label}.txt")
    paths["circuit"].write_text(circuit_text(res.design, res.cfg), encoding="utf-8")
    cov = (getattr(res, "coverage", None) or {}).get("CTRL_PULL")
    if cov:                     # 乙 2026-12-02: control-signal PU / PD table + WARN list (N1) of this board
        from .report.xlsx_tracker import write_ctrl_pull
        paths["ctrl_pull"] = write_ctrl_pull(res.ctrl_pull, cov, res.label, _writable(out / f"ctrl_pull_{res.label}.xlsx"),
                                             res.cfg, res.generated, res.tool_version)
    # spec v2 §6.2 option A (2026-12-02): the board's schematic PDF with the N1 CTRL_PULL_NONE rows only (net name boxed
    # by annotate.net_label_rules). Index header / title say "single board" (a_label ""). Errors cost this file only.
    pdf = (getattr(res, "files", None) or {}).get("pdf")
    n1 = [f for f in (getattr(res, "findings", None) or []) if (f.evidence or {}).get("grade") == "N1"]
    if pdf and n1:
        from .report.pdf_annotate import annotate_pdf
        from .tracking import expand_rows
        p = _writable(out / f"ctrl_pull_{res.label}_schematic.pdf")
        try:
            sc = annotate_pdf(Path(pdf), expand_rows(n1, None, res.design), res.design.pages, p, res.cfg, "", res.label)
            res.warnings += [f"annotate: {w}" for w in sc.get("warnings", [])]
            res.annotate = sc.get("summary", {})
            paths["schematic"] = p
        except Exception as e:  # noqa: BLE001
            res.warnings.append(f"annotate: single-board schematic not annotated ({type(e).__name__}: {e})")
    return paths


def _diagram(args) -> int:
    from .pipeline import run_single

    from .stuffing import StuffingError
    try:
        res = run_single(classify(files_in(args.src)), args.label, args.config, args.rail_map,
                         getattr(args, "i2c_declared", None), getattr(args, "datasheets", None), sku=_sku_arg(args, "sku"))
    except StuffingError as e:
        print(f"STOP: {e}")
        return 2
    paths = write_single(res, Path(args.out), publish=not args.no_publish)
    pt, im = res.power_tree or {}, res.i2c_map or {}
    print(f"{res.label}: power tree {len(pt.get('rows', []))} converters / {len(pt.get('rails', {}))} rails | "
          f"I2C {len(im.get('buses', []))} buses / {len(im.get('devices', {}))} devices")
    if (res.bom_check or {}).get("rows"):
        print(_g0_print(res.label, res.bom_check["stats"]))
    cov = (res.coverage or {}).get("CTRL_PULL")
    if cov:                     # 乙 2026-12-02: N1 rows = the WARN list of ctrl_pull_<label>.xlsx
        from .checks.netrules import ctrl_pull_summary
        print(f"{ctrl_pull_summary(cov)} | WARN list (N1) {cov.get('N1', 0)} rows -> ctrl_pull_{res.label}.xlsx")
    if "schematic" in paths:
        a = res.annotate or {}
        print(f"annotated schematic (CTRL_PULL_NONE N1 only): rows {a.get('rows', 0)} located {a.get('located', 0)} "
              f"boxed {a.get('boxed', 0)} -> {paths['schematic'].name}")
    for lv, msg in res.input_issues:
        print(f"{lv}:", msg)
    for w in res.warnings:
        print("warning:", w)
    for k, p in paths.items():
        print(f"{k:10s} {p}")
    return 0


def _selftest(args) -> int:
    """Plant faults into a copy of a revision, compare, and report recall."""
    import tempfile

    from .faultinject import inject, score
    from .pipeline import run

    base = classify(files_in(args.src))
    planted = detected = 0
    unexplained: list[str] = []
    with tempfile.TemporaryDirectory() as tmp:
        for seed in range(1, args.seeds + 1):
            dst = Path(tmp) / f"inj{seed}"
            key = inject(args.src, dst, n=args.n, seed=seed)
            res = run(base, classify(files_in(dst)), "ORIG", "INJ", args.config)
            sc = score(key, res.findings)
            planted += sc["planted"]
            detected += sc["detected"]
            unexplained += sc["unexplained"]
            for m in sc["missed"]:
                print(f"  seed {seed} MISSED {m['kind']} {m['refdes']} {m['pins']} {m['nets']}")
    print(f"fault injection: {detected}/{planted} detected ({detected / max(planted, 1):.1%}), "
          f"unexplained findings: {len(unexplained)}")
    for u in unexplained[:20]:
        print("  unexplained:", u)
    # single-design netlist rules (A1 / A2 / A3): faults planted on an in-memory copy, one per copy
    from .config import load_config
    from .loader import build_design
    from .ruleinject import run_injection
    d, _ = build_design("SRC", base)
    ri = run_injection(d, load_config(args.config), n_per_kind=args.rule_n, seed=1)
    if ri.get("skipped"):
        print(f"rule injection: skipped ({ri['skipped']})")
    print(f"rule injection: {ri['detected']}/{ri['planted']} detected, unexplained findings: "
          f"{len(ri['unexplained'])} (fault kinds possible on this board: {', '.join(ri['kinds']) or '-'})")
    for m in ri["missed"][:20]:
        print("  MISSED", m)
    for u in ri["unexplained"][:20]:
        print("  unexplained:", u)
    ok_rules = ri["detected"] == ri["planted"] and not ri["unexplained"]
    return 0 if detected == planted and not unexplained and ok_rules else 1


def _i2c_draft(args) -> int:
    """Datasheet PDF -> candidate library entry (yaml) for RD to check against the PDF and sign."""
    from .checks.i2c_map import datasheets_dir
    from .config import load_config
    from .i2c_lib import draft_from_pdf, entry_yaml, validate_entry
    cfg = load_config(args.config)
    r = draft_from_pdf(args.pdf, name=args.name or "", mpn=args.mpn or "")
    out = Path(args.out) if args.out else datasheets_dir(cfg) / "drafts" / (Path(args.pdf).stem + ".yaml")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("# 候選規則 (未簽核)。對照 PDF 第 " + (", ".join(map(str, r["pages"])) or "?") + " 頁核對每一列，\n"
                   "# 腳名改成 symbol 上的名字，填 fmax_khz，再跑: autocheck i2c-accept <這個檔> --by <你的名字>\n"
                   + entry_yaml(r["entry"]), encoding="utf-8")
    err, warn = validate_entry(r["entry"])
    print(f"draft      {out}")
    print(f"pages      {', '.join(map(str, r['pages'])) or '-'}   rows read: {len(r['rows'])}")
    for n in r["notes"] + warn:
        print("  note:", n)
    for e in err:
        print("  待補:", e)
    return 0


def _i2c_accept(args) -> int:
    import yaml as _yaml
    from .checks.i2c_map import lib_paths
    from .config import load_config
    from .i2c_lib import accept_entry, validate_entry
    cfg = load_config(args.config)
    text = Path(args.draft).read_text(encoding="utf-8")
    e = _yaml.safe_load(text) or {}
    _, user = lib_paths(cfg)
    err, warn = validate_entry(e)
    for w in warn:
        print("  note:", w)
    if err:
        for x in err:
            print("  ERROR:", x)
        return 1
    out = accept_entry(e, args.by, user)
    print(f"signed     {out['name']} by {out['signed_by']} {out['signed_date']} -> {user}")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="autocheck")
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("compare", help="compare two revisions")
    c.add_argument("--a", required=True, help="old revision folder (netlist + BOM [+ DSN])")
    c.add_argument("--b", required=True, help="new revision folder")
    c.add_argument("--a-label", default="EVT")
    c.add_argument("--b-label", default="DVT")
    c.add_argument("--config")
    c.add_argument("--rail-map")
    c.add_argument("--rail-domain", help="rail_domain_<rev>.csv reviewed by the owner (confirmed = Y rows -> WARN)")
    c.add_argument("--i2c-declared", help="transcribed I2C block diagram csv (default: i2c_map_declared*.csv in B's folder)")
    c.add_argument("--datasheets", help="I2C datasheet PDF folder (default: config i2c.datasheets_dir = AutoCheck/datasheets)")
    c.add_argument("--include-power", action="store_true",
                   help="power-section parts (RefDes PC / PR / PL / PU / PQ ...) keep their severity; default: listed as INFO, "
                        "config compare.power_parts")
    c.add_argument("--profile", help="Rule pool profile (.json): the rules it lists are left out of this compare; "
                                     "default: nothing hidden")
    c.add_argument("--confirm-gaps", action="store_true",
                   help="with --profile: I have read the coverage gaps this profile leaves and accept them")
    c.add_argument("--sku", help="SKU column of the DSN that says what is installed, both sides, e.g. SKU_A; none = not specified; "
                                 "default: picked only when a single column carries all the marks")
    c.add_argument("--sku-a", help="the same for A only")
    c.add_argument("--sku-b", help="the same for B only")
    c.add_argument("--rulefile", help="v0.6.0 rule file (JSON) to run on top of the built-in rules; default: none, no rule-file rule runs")
    c.add_argument("--out", default="out")
    c.add_argument("--pdf", help="B schematic PDF to annotate (default: the .pdf found in B's folder)")
    c.add_argument("--base-url", help="http base for Excel links (default: config publish.base_url)")
    c.add_argument("--no-publish", action="store_true", help="do not copy the annotated PDF under static/")
    c.set_defaults(func=_compare)
    g = sub.add_parser("diagram", help="power tree + I2C map of ONE revision folder (no compare, no findings)")
    g.add_argument("--src", required=True, help="revision folder (netlist [+ BOM + DSN + i2c_map_declared*.csv])")
    g.add_argument("--label", default="A")
    g.add_argument("--config")
    g.add_argument("--rail-map")
    g.add_argument("--i2c-declared", help="transcribed I2C block diagram csv (default: i2c_map_declared*.csv in the folder)")
    g.add_argument("--datasheets", help="I2C datasheet PDF folder (default: config i2c.datasheets_dir)")
    g.add_argument("--sku", help="SKU column of the DSN that says what is installed, e.g. SKU_A; none = not specified")
    g.add_argument("--out", default="out")
    g.add_argument("--no-publish", action="store_true", help="do not copy the diagrams under static/")
    g.set_defaults(func=_diagram)
    s = sub.add_parser("selftest", help="fault-injection self test on one revision folder")
    s.add_argument("--src", required=True)
    s.add_argument("--n", type=int, default=28, help="faults per run")
    s.add_argument("--seeds", type=int, default=5)
    s.add_argument("--config")
    s.add_argument("--rule-n", type=int, default=6, help="netlist-rule faults per kind")
    s.set_defaults(func=_selftest)
    d = sub.add_parser("i2c-draft", help="datasheet PDF -> candidate I2C address rule (unsigned yaml)")
    d.add_argument("pdf")
    d.add_argument("--name", help="library entry name, e.g. 'MP5926 (MPS hot-swap)'")
    d.add_argument("--mpn", help="regex searched in symbol VALUE / BOM text, e.g. 'MP5926'")
    d.add_argument("--out", help="draft yaml (default: datasheets/drafts/<pdf stem>.yaml)")
    d.add_argument("--config")
    d.set_defaults(func=_i2c_draft)
    k = sub.add_parser("i2c-accept", help="sign a checked draft into config/i2c_devices_user.yaml")
    k.add_argument("draft")
    k.add_argument("--by", required=True, help="RD who checked the draft against the datasheet")
    k.add_argument("--config")
    k.set_defaults(func=_i2c_accept)
    from .dslib.cli import add_parser as _ds_parser
    _ds_parser(sub)
    args = ap.parse_args(argv)
    return args.func(args)


def _rulefile_snap(res) -> dict | None:
    """v0.6.0: what the run snapshot keeps of the rule file of this compare (file, settings hash, per rule its row and counts). The
    per-result records are left out: where they are stored is decided with the comparison of old replies. No rule file = None."""
    rf = getattr(res, "rulefile", None)
    if not rf:
        return None
    return dict(rf, rules=[{k: v for k, v in r.items() if k != "records"} for r in rf.get("rules") or []])


def _gp_snap(coverage: dict | None) -> dict | None:
    """Design D+ (owner 2026-12-11): the -GP setting of THIS run + its run line, stored with the run (settings snapshot).
    Outside the Finding key and the reply fingerprint. None when D+ was off (snapshot unchanged)."""
    g = (coverage or {}).get("GP_SUFFIX")
    if not g:
        return None
    return {"enabled": True, "line": g.get("line", ""), "shown_a": g.get("shown_a", 0), "shown_b": g.get("shown_b", 0),
            "hidden": g.get("hidden", 0)}


if __name__ == "__main__":
    sys.exit(main())
