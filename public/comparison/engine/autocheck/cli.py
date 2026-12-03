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

from .loader import classify, files_in


ROOT = Path(__file__).resolve().parent.parent      # the AutoCheck folder (app.py, static/)


def write_outputs(res, out: Path, schematic_pdf: Path | None = None, base_url: str | None = None,
                  publish: bool = True) -> dict[str, Path]:
    """Write every artefact. schematic_pdf: B-side OrCAD PDF to annotate (default: the .pdf found in B's
    folder). publish: copy the annotated PDF under <ROOT>/static/<run>/ so the Excel links work over http."""
    import shutil

    from .report.circuit_text import circuit_text
    from .report.data_out import write_csv, write_json
    from .report.pdf_report import build_pdf
    from .report.xlsx_tracker import write_tracker
    from .tracking import expand_rows, link_root_causes

    out.mkdir(parents=True, exist_ok=True)
    tag = f"{res.a.label}_vs_{res.b.label}"
    paths = {
        "pdf": out / f"AutoCheck_{tag}.pdf",
        "xlsx": out / f"AutoCheck_tracker_{tag}.xlsx",
        "json": out / f"findings_{tag}.json",
        "caps": out / f"cap_table_{res.b.label}.csv",
        "todo": out / "rail_map_todo.csv",
        "domains": out / f"rail_domain_{res.b.label}.csv",
        "circuit_b": out / f"circuit_{res.b.label}.txt",
        "circuit_a": out / f"circuit_{res.a.label}.txt",
    }
    schematic_pdf = schematic_pdf or res.files.get("b", {}).get("pdf")
    if schematic_pdf:
        paths["schematic"] = out / f"AutoCheck_{tag}_schematic_{res.b.label}.pdf"
    for k, p in list(paths.items()):
        paths[k] = _writable(p)
    build_pdf(res, paths["pdf"])
    write_json(res, paths["json"])
    write_csv(res.cap_rows, paths["caps"])
    write_csv(res.rail_todo, paths["todo"], ["net", "voltage", "note"])
    from .checks.netrules import DOMAIN_FIELDS
    write_csv(res.rail_domain, paths["domains"], DOMAIN_FIELDS)
    paths["circuit_b"].write_text(circuit_text(res.b, res.cfg), encoding="utf-8")
    paths["circuit_a"].write_text(circuit_text(res.a, res.cfg), encoding="utf-8")

    rows = expand_rows(res.findings, res.cap_rows, res.b)
    # B-full (2026-10-27): mark consequence rows of a root cause (NET_SHORTED / CAP_ONLY_NET) as children; rows keep their
    # key / severity / title, the Excel gets a 父項 column, the web page folds them, the PDF boxes only the parent
    n_child = link_root_causes(rows, res.cfg)
    res.rootcause = {"children": n_child, "parents": sum(1 for r in rows if r.children)}
    sidecar, url, pdf_name = None, "", ""
    if schematic_pdf:
        from .report.pdf_annotate import annotate_pdf
        sidecar = annotate_pdf(Path(schematic_pdf), rows, res.b.pages, paths["schematic"], res.cfg,
                               res.a.label, res.b.label)
        res.warnings += [f"annotate: {w}" for w in sidecar.get("warnings", [])]
        res.rootcause["annotate"] = sidecar.get("summary", {})
        pdf_name = paths["schematic"].name
        pub = res.cfg.get("publish", {}) or {}
        base = (base_url or pub.get("base_url") or "").rstrip("/")
        if publish and base:
            dest = ROOT / pub.get("static_dir", "static") / tag
            dest.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(paths["schematic"], dest / pdf_name)
            paths["published"] = dest / pdf_name
            url = f"{base}/{tag}/{pdf_name}"
        elif base:
            url = f"{base}/{tag}/{pdf_name}"
    # A-side annotated PDF (2026-10-20, 0p9 並排瀏覽): the SAME tracking rows boxed on A's schematic PDF, so the viewer
    # can show the A and B drawings of one key side by side. Page mapping uses A's DSN page titles (sch_pages of A);
    # a RefDes not on the mapped page is accepted on exactly one other page (pdf_annotate.locate), which is all
    # a CRB without DSN can offer. Parts that do not exist in A (NEW) end up unplaced -> "A 無此件" in the UI.
    # Optional: no A PDF, or any annotate error, only drops the A side (warning), never the run.
    sidecar_a, url_a = None, ""
    a_pdf = res.files.get("a", {}).get("pdf")
    if a_pdf and res.a.label == res.b.label:
        res.warnings.append(f"annotate {res.a.label}: A and B have the same label, A-side schematic skipped "
                            "(the two annotated PDFs would share one file name)")
        a_pdf = None
    if a_pdf:
        import dataclasses
        from .report.pdf_annotate import annotate_pdf
        paths["schematic_a"] = _writable(out / f"AutoCheck_{tag}_schematic_{res.a.label}.pdf")
        try:
            # TrackRow.page is B's schematic page number; A's pages are matched by TITLE (page numbers may shift
            # between revisions). No title match (or A without DSN) -> page None -> pdf_annotate.locate falls back
            # to the unique-page search by RefDes; net-only rows then stay unplaced ("A 無此件") instead of landing
            # on a wrong page.
            a_num = {t: n for n, t in res.a.pages.items() if t}
            rows_a = [dataclasses.replace(r, page=a_num.get(r.page_title)) for r in rows]
            sidecar_a = annotate_pdf(Path(a_pdf), rows_a, res.a.pages, paths["schematic_a"], res.cfg,
                                     res.a.label, res.b.label, side="A")
            res.warnings += [f"annotate {res.a.label}: {w}" for w in sidecar_a.get("warnings", [])]
            pub = res.cfg.get("publish", {}) or {}
            base = (base_url or pub.get("base_url") or "").rstrip("/")
            if base:
                if publish:
                    dest = ROOT / pub.get("static_dir", "static") / tag
                    dest.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(paths["schematic_a"], dest / paths["schematic_a"].name)
                    paths["published_a"] = dest / paths["schematic_a"].name
                url_a = f"{base}/{tag}/{paths['schematic_a'].name}"
        except Exception as e:  # noqa: BLE001
            res.warnings.append(f"annotate {res.a.label}: A-side schematic not annotated ({type(e).__name__}: {e})")
            paths.pop("schematic_a", None)
            sidecar_a = None
    pmap = (sidecar or {}).get("page_map", {})

    def page_url(page):
        n = pmap.get(str(page))
        return f"{url}#page={n}" if (url and n) else None
    paths.update(write_diagrams(getattr(res, "power_tree", None) or {}, getattr(res, "power_tree_a", None) or None,
                                getattr(res, "i2c_map", None) or {}, res.a.label, res.b.label, res.generated, res.cfg,
                                res.warnings, out, tag, page_url, publish,
                                source={"a": source_folder((getattr(res, "files", None) or {}).get("a")),
                                        "b": source_folder((getattr(res, "files", None) or {}).get("b"))}))
    # RD replies: sync this run's rows into the review DB, pre-fill the Excel with replies already given
    from . import review
    db, rep = review_db(res.cfg), {}
    pdf_pages = {k: v.get("pdf_page") for k, v in (sidecar or {}).get("rows", {}).items()}
    pdf_pages_a = {k: v.get("pdf_page") for k, v in (sidecar_a or {}).get("rows", {}).items()}
    centres = {k: v.get("centre_top") for k, v in (sidecar or {}).get("rows", {}).items()}
    centres_a = {k: v.get("centre_top") for k, v in (sidecar_a or {}).get("rows", {}).items()}
    boxed = {k: v.get("boxed") for k, v in (sidecar or {}).get("rows", {}).items()}
    try:
        review.sync_run(db, tag, res.a.label, res.b.label, rows, pdf_pages, url, pdf_pages_a, url_a, centres, centres_a,
                        boxed)
        rep = review.replies(db, tag)
    except Exception as e:  # noqa: BLE001  (DB problems must not block the reports)
        res.warnings.append(f"review: database not updated ({type(e).__name__}: {e})")
    write_tracker(res, rows, paths["xlsx"], base_url=url, pdf_name=pdf_name, sidecar=sidecar, replies=rep)
    try:
        review.store_xlsx(db, tag, paths["xlsx"])
    except Exception as e:  # noqa: BLE001
        res.warnings.append(f"review: Excel template not stored ({type(e).__name__}: {e})")
    res.publish_url = url
    res.publish_url_a = url_a
    res.run_tag = tag
    return paths



def write_diagrams(pt: dict, pt_a: dict | None, im: dict, a_label: str, b_label: str, generated: str, cfg: dict,
                   warnings: list[str], out: Path, tag: str, page_url=None, publish: bool = True,
                   source: dict | None = None) -> dict[str, Path]:
    """Power tree (.html + .drawio) and I2C map (.csv + .html + 陽春版 .html / .drawio) of one design, written under
    out/ and, when publish, under <ROOT>/static/<tag>/ for pages/2 and pages/3. Shared by write_outputs (compare run,
    B side, A only for the change colours) and the single-board run (pt_a = None, im without change marks, 2026-10-19).
    page_url(page) -> http URL of the annotated PDF page or None (no links). Drawing errors go to warnings."""
    # B1 power tree as boxes: standalone .html (SVG). Links open the annotated PDF at the converter's page.
    paths: dict[str, Path] = {}
    static = ROOT / (cfg.get("publish", {}) or {}).get("static_dir", "static") / tag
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
        note_source(static, source, generated, warnings)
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


def note_source(static_tag: Path, source: dict, generated: str, warnings: list[str]) -> None:
    """Record the input folders of this run next to its published files (2026-12-03). A tag is only the labels
    (EVT_vs_DVT, 單板_EVT), so two different boards run with the same labels overwrite each other: when the recorded
    folder differs from this run's, warn. source = {"a": folder or "", "b": folder}; never raises."""
    import json
    f = static_tag / SOURCE_FILE
    try:
        prev = json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {}
    except Exception:  # noqa: BLE001
        prev = {}
    now = {k: str(v or "") for k, v in source.items()}
    for side in ("a", "b"):
        was, cur = str(prev.get(side) or ""), now.get(side, "")
        if was and cur and Path(was) != Path(cur):
            warnings.append(f"{static_tag.name}：這個標籤上次用的是另一個資料夾 ({was})，這次是 {cur}；"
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


def _writable(p: Path) -> Path:
    """Windows locks files that are open in a viewer (e.g. the previous PDF report). Instead of failing,
    fall back to a time-stamped name and tell the caller via res-independent print/UI message."""
    import datetime as _dt
    if not p.exists():
        return p
    try:
        with open(p, "r+b"):
            return p
    except PermissionError:
        alt = p.with_name(f"{p.stem}_{_dt.datetime.now().strftime('%H%M%S')}{p.suffix}")
        LOCKED.append((p, alt))
        return alt


LOCKED: list[tuple[Path, Path]] = []


def _compare(args) -> int:
    from .pipeline import run

    a = classify(files_in(args.a))
    b = classify(files_in(args.b))
    res = run(a, b, args.a_label, args.b_label, args.config, args.rail_map, args.rail_domain,
              getattr(args, "i2c_declared", None), getattr(args, "datasheets", None))
    paths = write_outputs(res, Path(args.out), Path(args.pdf) if args.pdf else None, args.base_url,
                          publish=not args.no_publish)
    c = Counter((f.severity, f.status) for f in res.findings)
    print(f"{len(res.findings)} findings | NEW ERROR {c[('ERROR', 'NEW')]} | NEW WARN {c[('WARN', 'NEW')]} | "
          f"changes {sum(v for (s, st), v in c.items() if st == 'CHANGE')}")
    rc = getattr(res, "rootcause", None) or {}
    if rc:
        an = rc.get("annotate") or {}
        print(f"root cause: {rc.get('parents', 0)} parent rows / {rc.get('children', 0)} child rows"
              + (f" | annotated rows {an.get('rows')} located {an.get('located')} boxed {an.get('boxed')}" if an else ""))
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

    res = run_single(classify(files_in(args.src)), args.label, args.config, args.rail_map,
                     getattr(args, "i2c_declared", None), getattr(args, "datasheets", None))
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
    args = ap.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
