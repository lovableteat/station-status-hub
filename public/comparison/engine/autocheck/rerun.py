"""「儲存並重跑」(owner 2026-12-11, Coupon switch design v2 r10 3.6 point 8).

When the TP or Coupon switch of the Rule pool profile is saved with another value, the newest compare that stored its compare
parameters is run again through the SAME path as the main page's 開始檢查 (pipeline.run + cli.write_outputs), so the Excel, both
annotated PDFs and the summary report in its output folder follow the new switches. About two minutes on board X.

Rules (design CP44..CP57):
- the target is fixed at the click (run id + the saved profile); after the lock is taken it is checked again: the run still exists,
  every input file has the bytes of that compare, no later compare wrote to the same output folder. Any miss = not run, says why.
- ONE in-process lock shared with the main page's 開始檢查 (COMPARE_LOCK). Taken or not: no queue, no retry.
- all or nothing (coordinator 2026-12-11, Murphy): the new files are written into the staging folder <out>/.autocheck_rerun_new and
  moved into <out> only when every one of them is there. Before the move every file it would replace is moved aside into
  <out>/.autocheck_rerun_old; a file that cannot be moved (open in Excel / Acrobat: Windows refuses to rename it) puts the ones
  already moved back and the output folder keeps EVERY file of the run before. A journal in the old folder lets the next re-run
  repair a swap cut off half way (program killed): before the end mark the old files go back, after it the leftovers are dropped.
  A compare of the main page finished after the cut keeps the file names IT owns (its labels, nothing it could not write: Codex
  round 7 P2-c); every press of 現在重跑 first repairs every cut-off output folder, not only the target's (rerun.recover / cut_folders).
- the swap needs the new run to be complete in the review DB: an input file changed while it ran (invalid_input) or a run that is not
  recorded leaves the folder as it was.
- everything else a compare reads (Codex 2026-12-11 P2-1): the optional files of the main page (own config, rail_map, rail_domain,
  I2C diagram csv), the program's config files and I2C libraries, the names in the datasheet folder and the program version are
  fingerprinted by pipeline.run (inputs_fp, stored with the compare parameters). A re-run is refused when they differ from that
  compare, and its result is thrown away when they changed while it ran: switching TP / Coupon must never quietly change other results.
- the swap covers every output file of this compare in the folder (Codex 2026-12-11 P2-2): the files this round wrote AND the ones it
  no longer writes (an I2C drawing, an old error log, a time-stamped copy of a file that was open), cli.output_names. Those go into
  the old folder with the rest, are deleted only after the end mark and come back on any failure. Other files are never touched.
- the tool pages' copies under static/<tag>/ (power tree / I2C, Codex round 2): written into static/<tag>/.autocheck_rerun_new and
  swapped together with the output folder in ONE all-or-nothing step (cli.static_names, same rules: stale ones go too, everything comes
  back on a failure). The staging and old folders sit inside the folder they serve, so every move stays on one drive. ONE journal, in
  the output folder's old folder, is the commit mark for both. The annotated drawings under static/_review/<run id>/ are a new folder
  of their own and stay as they are.
- ops records rerun_start (before), rerun_fail (compare error, input changed, not recorded, swap refused) and rerun_done (after the swap). A folder
  counts as done when, after its newest rerun_start, rerun_done came, or a compare of the main page (not a re-run) finished there
  with an empty locked-files list.

v0.5.0 (progress bar, design section 1):
- the main page's 開始檢查 goes the same way (compare()): staging folder, then ONE swap. It used to write straight into the output
  folder, so a window closed half way left new and old files mixed. Differences to a re-run: a file that is open in another program
  does not stop it, the new one gets a time-stamped name as before (cli._writable, and once more right before the swap); time-stamped
  copies of earlier compares are not removed; ops compare_start / compare_fail / compare_done; its run carries snapshot "staged".
- both hold the output folder and static/<tag>/ against other AutoChecks on this PC from the recovery to the end (outlock).
- a cut-off swap is also put back when AutoCheck starts and whenever the main page is opened (recover_all). A file that is open keeps
  journal and hidden copies, NOTE in the folder, PENDING for the main page (no buttons, no other swap into that folder).
- job = compare_job's side of it (progress, child processes); without it everything runs in the caller's thread as before.
"""
from __future__ import annotations

import datetime as _dt
import json
import os
import re
import shutil
import threading
from pathlib import Path

from . import review_store as rs
from .outlock import BUSY_LINE, FolderBusy, FolderLock

COMPARE_LOCK = threading.Lock()      # main page 開始檢查 + this re-run: one compare at a time in this process
START, FAIL, DONE = "rerun_start", "rerun_fail", "rerun_done"
MAIN_START, MAIN_FAIL, MAIN_DONE = "compare_start", "compare_fail", "compare_done"      # the same for the main page (v0.5.0)
NEW_DIR, OLD_DIR, JOURNAL = ".autocheck_rerun_new", ".autocheck_rerun_old", "_journal.json"
WORK_DIR = ".draw"                   # inside NEW_DIR: the two child processes write here first (annotate_jobs), never swapped in
CURRENT: dict = {}                   # {"out_dir": normalised folder} while a re-run of this process writes there
PENDING: dict[str, dict] = {}        # normalised folder -> {"dir", "file"}: a cut-off swap that could not be put back yet (file is open)
NOTE = "復原未完成，請先開 AutoCheck.txt"
NOTE_TEXT = ("上次換上新檔的途中 AutoCheck 被關掉，這個資料夾目前新舊混合，舊檔在隱藏資料夾裡。\r\n"
             "請先關掉正在開著這裡檔案的程式（例如 Excel、PDF 閱讀器），再打開 AutoCheck 主頁，它會把舊檔放回並刪掉這個說明檔。\r\n")


def _norm(p: str) -> str:
    return rs.norm_path(p) if p else ""


def target(db: Path) -> dict | None:
    """The newest run that stored its compare parameters (any status), or None."""
    for r in rs.runs_newest(db):
        p = (r["snapshot"] or {}).get("compare_params") or {}
        if p.get("a_files") and p.get("b_files") and p.get("out_dir"):
            return dict(r, params=p)
    return None


def newer_files(db: Path, run_id: str) -> dict | None:
    """The compare made after this one whose files are in their output folder now (review_store.newer_in_folder); None = the files are still
    this run's. A staged compare counts once its swap is done: until then, or when a file was open, the folder keeps the older files."""
    new = rs.newer_in_folder(db, run_id)
    if not new:
        return None
    done = {o["detail"].get("new_run") for o in rs.ops_of(db, (DONE, MAIN_DONE))}
    return next((r for r in new if r["run_id"] in done or not (r["snapshot"].get("staged") or r["snapshot"].get("rerun_of"))), None)


def in_folder(db: Path, t: dict) -> dict | None:
    """The run whose files are in t's output folder now: t or the newest earlier run for that folder whose files got there (a staged
    compare counts once its swap is done, as in newer_files). None = none of them."""
    done = {o["detail"].get("new_run") for o in rs.ops_of(db, (DONE, MAIN_DONE))}
    out, seen = _norm(((t.get("snapshot") or {}).get("compare_params") or {}).get("out_dir", "")), False
    for r in rs.runs_newest(db):
        seen = seen or r["run_id"] == t["run_id"]
        sn = r["snapshot"] or {}
        if seen and _norm((sn.get("compare_params") or {}).get("out_dir", "")) == out and (
                r["run_id"] in done or not (sn.get("staged") or sn.get("rerun_of"))):
            return r
    return None


def describe(t: dict) -> str:
    p = t["params"]
    return f"{p.get('a_label') or t['a_label']} vs {p.get('b_label') or t['b_label']}，{t['created'][:16]}，輸出到 {p['out_dir']}"


def switches_changed(old: dict | None, new: dict | None) -> bool:
    """Did a switch that the output files are written with change between two profiles (None = the built-in one): TP, Coupon, Power, -GP, PC
    capacitors, the advanced Power scope? Power as it acts: a sub switch under a master switch that is off changes nothing."""
    from .downgrade import power_switches
    from .rulepool import options_of
    a, b = options_of(old), options_of(new)
    keys = ("tp_review", "coupon_review", "gp_keep_warn", "pc_decouple", "protected_power_scope", "i2c_speed_khz")
    return [a[k] for k in keys] + [power_switches(a)] != [b[k] for k in keys] + [power_switches(b)]


def _shipped(p: dict) -> tuple[str, ...]:
    """The inputs_fp entries that come with the program itself. A library that the reader's own config file names instead of the one in
    config/ (power_tree.library, i2c.library) is their input like any other (Codex v0.5.0 P2)."""
    from .checks.i2c_map import LIB_DEFAULT, lib_paths
    from .checks.power_tree import power_parts_path
    from .config import DEFAULT, load_config
    try:
        cfg = load_config(p.get("config") or None)
        used = {"power_parts": (power_parts_path(cfg), DEFAULT.parent / "power_parts.yaml"), "i2c_library": (lib_paths(cfg)[0], LIB_DEFAULT)}
    except Exception:  # noqa: BLE001  (inputs_fp meets the same problem and refuses)
        used = {}
    return ("program", "default", *(k for k, (f, own) in used.items() if f is None or _norm(str(f)) == _norm(str(own))))


def _wanted_fp(p: dict, newer: bool) -> dict:
    """The fingerprint the inputs must have now. newer (BOM page, v0.5.0): the reader asks for a compare with THIS version of the
    program because the old one did not store the BOM data, so what ships with the program may differ; their own files may not."""
    then = p.get("inputs_fp") or {}
    if not newer or not then:
        return then
    now, own = inputs_fp(p), _shipped(p)
    return {**{k: v for k, v in then.items() if k not in own}, **{k: now[k] for k in own if k in now}}


def why_not(db: Path, run_id: str, newer: bool = False) -> str:
    """"" = this run may be run again now; else the reason (design CP52 / CP53)."""
    runs = rs.runs_newest(db)
    t = next((r for r in runs if r["run_id"] == run_id), None)
    if t is None:
        return "那一次比對已經不在審查資料庫裡"
    p = (t["snapshot"] or {}).get("compare_params") or {}
    if not (p.get("a_files") and p.get("b_files") and p.get("out_dir")):
        return "那一次比對是舊版本跑的，沒有存比對參數"
    out = _norm(p["out_dir"])
    done = None
    for r in runs:
        if r["run_id"] == run_id:
            break
        sn = r["snapshot"] or {}
        if _norm((sn.get("compare_params") or {}).get("out_dir", "")) == out:
            if sn.get("staged") or sn.get("rerun_of"):        # a staged compare wrote there only once its swap was done (newer_files)
                done = done if done is not None else {o["detail"].get("new_run") for o in rs.ops_of(db, (DONE, MAIN_DONE))}
                if r["run_id"] not in done:
                    continue
            return "之後已經有別的比對寫到同一個輸出資料夾"
    try:
        now = rs.manifest(p["a_files"], p["b_files"])
    except OSError as e:
        return f"輸入檔不見了或打不開（{Path(getattr(e, 'filename', '') or '').name or type(e).__name__}）"
    diff = rs.changed(t["manifest"] or {}, now)
    if diff:
        return "輸入檔跟那次比對時不一樣：" + "、".join(diff)
    ext = p.get("schematic_pdf")
    if ext and not Path(ext).is_file():
        return f"那次比對用命令列 --pdf 指定的線路圖 PDF 不見了（{ext}），請把檔案放回原位，或用命令列重新比對一次"
    then = p.get("inputs_fp")
    if not then:
        return "那一次比對沒有記下設定檔與其他輸入檔的指紋（這一版以前跑的），請回主頁重新比對一次"
    why = rulefile_moved(p)
    if why:
        return why
    moved = fp_diff(_wanted_fp(p, newer), inputs_fp(p))
    if moved:
        return ("設定檔或其他輸入檔跟那次比對時不一樣：" + "、".join(moved)
                + "；重跑會連帶改掉其他規則的結果，請回主頁重新比對")
    return ""


def rulefile_moved(p: dict) -> str:
    """v0.6.0: another rule file was taken into use since (or none, or the first one). A re-run would run the old one again and be taken
    for today's rules, so it goes to the main page (coordinator 2026-12-23: 一律回主頁重新比對). A compare started with 這次不帶規則檔
    asked for none and still gets none; one with a file of the command line keeps that file. The pages ask this before they offer a
    re-run at all (QA 2026-12-23 S-8). p = compare_params."""
    from .rulefile import store
    try:
        m = store.moved(p)
    except Exception as e:  # noqa: BLE001
        return f"規則檔讀取失敗（{type(e).__name__}: {e}），不能確認跟那次比對用的是不是同一份，請回主頁重新比對"
    if not m or m["skip"]:
        return ""
    return (f"規則檔換過了（那次比對：{m['then'] or '沒有規則檔'}；現在使用中：{m['now'] or '沒有規則檔'}）；重跑會連帶改掉其他規則的結果，請回主頁重新比對")


def _many_more(t: dict, p: dict, profile: dict | None) -> str:
    """The profile brings a "not installed" list (v0.5.2) that marks many more parts than the built-in one, and the old compare did not
    run with that list: the main page asks before such a compare, a re-run cannot ask. "" = nothing in the way."""
    from . import stuffing
    from .config import load_config
    from .rulepool import options_of
    own = options_of(profile)["not_populated"]
    if not own:
        return ""
    try:
        cfg = stuffing.with_list(load_config(p.get("config") or None), own)
        notes = (t.get("snapshot") or {}).get("input_notes") or {}
        for s in "AB":
            then = (notes.get(s) or {}).get("growth") or {}
            g = stuffing.to_confirm(p[f"{s.lower()}_files"], cfg, p.get(f"sku_{s.lower()}", "auto"))
            if g and (g["added"], g["removed"]) != (then.get("added"), then.get("removed")):
                return (f"設定組的不上件寫法清單改過，{s} 版標不上件的零件會從 {g['default']} 顆變成 {g['now']} 顆，要先確認；"
                        "請回主頁按開始檢查，那裡會列出是哪幾顆")
    except Exception as e:  # noqa: BLE001  (a list or a config that cannot be used: the run would stop on it)
        return f"上件標記設定不能用（{type(e).__name__}: {e}）"
    return ""


FP_LABEL = {"config": "自訂設定檔", "rail_map": "rail_map 電壓表", "rail_domain": "rail_domain 電源域表",
            "i2c_declared": "I2C Block Diagram 對照檔", "schematic_pdf": "命令列 --pdf 指定的線路圖 PDF", "rulefile": "規則檔", "default": "內建設定檔 default.yaml", "power_parts": "power_parts.yaml",
            "i2c_library": "I2C 位址庫", "i2c_user_library": "I2C 位址庫（使用者簽核的條目）", "datasheets": "datasheet 資料夾裡的檔名",
            "program": "程式版本", "error": "設定檔讀不出來"}


def inputs_fp(p: dict) -> dict:
    """Fingerprint of everything a compare reads besides the A / B input files (those are in the manifest), from the compare
    parameters: the optional files of the main page, default.yaml, power_parts.yaml, both I2C libraries, the PDF names in the datasheet
    folder (the I2C hints quote them) and the program version. Never raises: a problem becomes an "error" entry, which refuses."""
    try:
        from . import __version__
        from .buildinfo import read_version_txt
        from .checks.i2c_map import datasheets_dir, lib_paths
        from .config import DEFAULT, load_config
        fp: dict = {}

        def ent(k, path):
            try:
                fp[k] = rs.file_entry(path)
            except OSError:
                fp[k] = {"missing": str(path)}
        # rulefile (v0.6.0): only a compare that was given one has the key, so every other compare keeps the fingerprint it had
        for k in ("config", "rail_map", "rail_domain", "i2c_declared", "schematic_pdf", "rulefile"):
            if p.get(k):
                ent(k, p[k])
        ent("default", DEFAULT)
        cfg = load_config(p.get("config") or None)
        lib = (cfg.get("power_tree") or {}).get("library")
        if lib:
            ent("power_parts", Path(lib) if Path(lib).is_absolute() else DEFAULT.parent / lib)
        for k, q in zip(("i2c_library", "i2c_user_library"), lib_paths(cfg)):
            ent(k, q)
        if p.get("datasheets_dir"):                 # the same override pipeline.run makes
            cfg["i2c"] = dict(cfg.get("i2c") or {}, datasheets_dir=str(Path(p["datasheets_dir"])))
        ds = datasheets_dir(cfg)
        fp["datasheets"] = sorted(f.name.lower() for f in ds.glob("*.pdf")) if ds.is_dir() else []
        fp["program"] = f"{__version__} {read_version_txt()[1] or 'dev'}"
        return fp
    except Exception as e:  # noqa: BLE001
        return {"error": f"{type(e).__name__}: {e}"}


def fp_diff(then: dict, now: dict) -> list[str]:
    """What differs between two inputs_fp, in words ([] = nothing). An "error" on either side always counts."""
    keys = sorted(set(then) | set(now) | ({"error"} if "error" in then or "error" in now else set()))
    return [FP_LABEL.get(k, k) for k in keys if k == "error" or then.get(k) != now.get(k)]


def static_managed(sdir: Path, b_label: str) -> list[str]:
    """Files of cli.static_names present in static/<tag>/ (the tool pages' copies of this compare's power tree / I2C files)."""
    from .cli import static_names
    names = static_names(b_label)
    return sorted(f.name for f in sdir.iterdir() if f.is_file() and f.name in names) if sdir.is_dir() else []


def managed(out: Path, a_label: str, b_label: str) -> list[str]:
    """Names of the files of compare A vs B in `out`: cli.output_names, plus a time-stamped copy <name>_HHMMSS of one of them that
    cli._writable made when the file was open, unless circuit_<label>_<those digits>.txt says that label really ends in digits
    (cli._drop's rule). Everything else in the folder is the user's and is never moved."""
    from .cli import output_names
    names = {os.path.normcase(x) for x in output_names(a_label, b_label)}
    if not out.is_dir():
        return []
    return [f.name for f in sorted(out.iterdir()) if f.is_file() and _ours(out, f.name, a_label, b_label, names)]


def _ours(out: Path, n: str, a_label: str, b_label: str, names: set[str]) -> bool:
    """managed()'s rule for one file name: one of `names` (cli.output_names, os.path.normcase'd: Windows sees one file for two
    spellings), or a time-stamped copy <name>_HHMMSS of one, unless circuit_<label>_<those digits>.txt says that label really ends in
    digits. recover() asks the same question for the labels of a later compare (Codex round 7 P2-c)."""
    if os.path.normcase(n) in names:
        return True
    for ext in (".annotations.json", ".viewer.json", Path(n).suffix):
        m = re.fullmatch(r"(.+)_(\d{6})" + re.escape(ext), n) if ext and n.endswith(ext) else None
        if m and os.path.normcase(m.group(1) + ext) in names:
            return not any((out / f"circuit_{x}_{m.group(2)}.txt").exists() for x in (a_label, b_label))
    return False


def execute(db: Path, run_id: str, profile: dict | None, port=None, say=lambda text: None, job=None, newer: bool = False) -> dict:
    """Run the compare of run_id again with `profile`. {"ok": True, "run_id", "out_dir", "locked": [], "warnings"} or
    {"ok": False, "why", "started": bool}. Never raises. The output folder gets all new files or keeps all old ones.
    job: compare_job already holds COMPARE_LOCK and gives it back itself. newer: see _wanted_fp."""
    if job is None and not COMPARE_LOCK.acquire(blocking=False):
        return {"ok": False, "why": "另一個比對正在跑（主頁的開始檢查或另一次重跑），請等它跑完再按「現在重跑」", "started": False}
    lock = FolderLock()
    try:
        # Codex round 5 P2: a swap cut off half way is put back FIRST, before anything may refuse this re-run (design 3.6 item 8:
        # 「下一次重跑先依紀錄把舊檔放回再開始」); an input changed or deleted afterwards used to keep the folder half new, half old
        t = next((r for r in rs.runs_newest(db) if r["run_id"] == run_id), None)
        o0 = (((t or {}).get("snapshot") or {}).get("compare_params") or {}).get("out_dir")
        recover_all(db, skip=o0 or "")  # Codex round 7 table: the newest compare (the target) may write to another folder; a folder
        if o0:                          # cut off before it is put back too, as its red line says
            try:
                p = t["snapshot"]["compare_params"]
                lock.add(Path(o0))
                lock.add(static_dir(p))
                put_back(db, Path(o0), lock)
            except FolderBusy as e:
                return {"ok": False, "started": False, "why": f"{BUSY_LINE}（{e.folder}），請等它跑完再按「現在重跑」；這次沒有動任何檔"}
            except OSError as e:
                if _norm(o0) not in PENDING:
                    return {"ok": False, "started": False, "why": f"輸出資料夾不能寫入（{type(e).__name__}: {e}）"}
                return {"ok": False, "started": False, "why": (
                    "上次重跑在換檔途中被關掉，要把重跑前的檔放回輸出資料夾時 "
                    f"{Path(getattr(e, 'filename', '') or '').name or type(e).__name__} 被別的程式開著或移不動，請先關掉再按「現在重跑」")}
        why = why_not(db, run_id, newer)
        if why:
            return {"ok": False, "why": why, "started": False}
        t = next(r for r in rs.runs_newest(db) if r["run_id"] == run_id)
        p = t["snapshot"]["compare_params"]
        why = _many_more(t, p, profile)
        if why:
            return {"ok": False, "why": why, "started": False}
        want_fp = _wanted_fp(p, newer)
        out = Path(p["out_dir"])
        la, lb = p.get("a_label") or "A", p.get("b_label") or "B"
        from . import cli
        sdir = static_dir(p)
        busy = [n for n in managed(out, la, lb) if in_use(out / n)] + [
            f"static/{sdir.name}/{n}" for n in static_managed(sdir, lb) if in_use(sdir / n)]
        if busy:            # before two minutes of work: the swap would refuse anyway
            return {"ok": False, "started": False, "why": "輸出資料夾的 " + "、".join(busy) + " 被別的程式開著（例如 Excel 或 PDF 閱讀器），"
                    "請先關掉再重跑；輸出資料夾的檔案沒有動"}
        t0 = _dt.datetime.now()
        rs.add_op(db, START, {"run": run_id, "out_dir": str(out), "static": str(sdir), "start": t0.strftime("%Y-%m-%d %H:%M:%S")})
        CURRENT["out_dir"] = _norm(str(out))
        new, snew = out / NEW_DIR, sdir / NEW_DIR
        res = None
        try:
            from .pipeline import run
            from .rulepool import options_of
            # Codex round 4 P2: the two options the main page passes explicitly (app.py), also for the built-in profile (None);
            # left out, pipeline.run would take them from the config file and the re-run would review another scope
            o = options_of(profile)
            say("比對中（解析線路圖與 BOM、跑規則）")
            if job:
                job.begin(p.get("a_files"), p.get("b_files"), db, p.get("schematic_pdf"))
            res = run({k: Path(v) for k, v in p["a_files"].items()}, {k: Path(v) for k, v in p["b_files"].items()},
                      p.get("a_label") or "A", p.get("b_label") or "B", p.get("config") or None, p.get("rail_map") or None,
                      p.get("rail_domain") or None, p.get("i2c_declared") or None,
                      datasheets_dir=p.get("datasheets_dir") or None, include_power=o["include_power"], rule_profile=profile,
                      pair_test_points=o["pair_test_points"],
                      # the SKU choice of the old compare, also when the tool made it (v0.5.2). A compare from before that knew no SKU:
                      # recognised now for the first time, as for any new input
                      sku_a=p.get("sku_a", "auto"), sku_b=p.get("sku_b", "auto"), sku_how_a=p.get("sku_how_a", ""),
                      sku_how_b=p.get("sku_how_b", ""),
                      # v0.6.0 (QA 2026-12-23 P1-1): the rule file of that compare runs again; left out, its rows and the replies on
                      # them would vanish from the list without a word
                      rulefile=p.get("rulefile") or None,
                      **{k: p[k] for k in ("rulefile_lines", "rulefile_skip") if p.get(k)})
            ran = {k: v for k, v in want_fp.items() if k != "schematic_pdf"}      # pipeline.run does not read the drawing
            moved = fp_diff(ran, (res.compare_params or {}).get("inputs_fp") or {}) or fp_diff(want_fp, inputs_fp(p))
            if moved:                   # read while the compare ran: its result is not the compare that was asked for
                shutil.rmtree(snew, ignore_errors=True)
                rs.add_op(db, FAIL, {"run": run_id, "out_dir": str(out), "step": "input", "why": "、".join(moved), "written": []})
                return {"ok": False, "started": True, "written": [], "why": (
                    "比對進行中設定檔或其他輸入檔被改過（" + "、".join(moved) + "），這次結果不能用；輸出資料夾的檔案沒有動，"
                    "請回主頁重新比對")}
            say("依新開關重新產生 Excel 與 PDF 中（標註 PDF 兩份，約兩分鐘；先寫到暫存資料夾，全部寫好才一起換上）")
            shutil.rmtree(new, ignore_errors=True)
            new.mkdir(parents=True)
            _hide(new)
            shutil.rmtree(snew, ignore_errors=True)     # write_diagrams makes it when it publishes
            cli.LOCKED.clear()
            ext = {}
            if p.get("schematic_pdf"):              # command line --pdf (v0.5.0); write_outputs checks at its end that it is still
                ext["schematic_pdf"] = Path(p["schematic_pdf"])                                       # the drawing of the old compare
                res.compare_params["inputs_fp"] = dict(res.compare_params.get("inputs_fp") or {}, schematic_pdf=want_fp["schematic_pdf"])
            if job:
                job.step(2)
                job.work = new / WORK_DIR
                ext["job"] = job
            cli.write_outputs(res, new, **ext, base_url=cli.local_base_url((res.cfg.get("publish") or {}).get("base_url"), port),
                              final_out=out, rerun_of=run_id, static_stage=snew)
        except Exception as e:  # noqa: BLE001
            shutil.rmtree(new, ignore_errors=True)
            shutil.rmtree(snew, ignore_errors=True)
            rs.add_op(db, FAIL, {"run": run_id, "out_dir": str(out), "step": "compare", "why": f"{type(e).__name__}: {e}", "written": []})
            return {"ok": False, "started": True, "written": [],
                    "why": f"重跑失敗（{type(e).__name__}: {e}）；輸出資料夾的檔案沒有動，仍是重跑前的版本"}
        status = (rs.run_info(db, res.run_id) or {}).get("status")
        if status != "complete":        # input changed while it ran (invalid_input), or the run never got into the review DB
            shutil.rmtree(new, ignore_errors=True)
            shutil.rmtree(snew, ignore_errors=True)
            step = "input" if status == "invalid_input" else "record"
            rs.add_op(db, FAIL, {"run": run_id, "out_dir": str(out), "step": step, "why": status or "no record", "written": []})
            return {"ok": False, "started": True, "written": [], "why": (
                "比對進行中輸入檔被換過，這次結果不能用（不收回覆）；輸出資料夾的檔案沒有動，請確認輸入檔後再重跑" if step == "input"
                else "這次比對沒有完整記進審查資料庫，新檔沒有換上；輸出資料夾的檔案沒有動，請再重跑一次")}
        say("全部寫好，換上新檔")
        if job:
            job.swapping()
        fresh = set(_files(new))
        stale = [n for n in managed(out, la, lb) if n not in fresh]     # this compare's files that this round no longer writes
        more = []
        if snew.is_dir() and _files(snew):  # nothing there = written without publishing: static/<tag>/ is not part of this round
            _hide(snew)
            sfresh = set(_files(snew))
            more = [(snew, sdir, [n for n in static_managed(sdir, lb) if n not in sfresh])]
        else:
            shutil.rmtree(snew, ignore_errors=True)
        blocked = swap(new, out, stale, more, db, (DONE, {"run": run_id, "out_dir": str(out), "new_run": res.run_id, "removed": stale,
                                                          **(job.pace() if job else {})}))
        if blocked:
            mixed = _still_mixed(db, out, lock)
            rs.add_op(db, FAIL, {"run": run_id, "out_dir": str(out), "step": "swap", "blocked": blocked, "new_run": res.run_id,
                                 "why": f"{blocked} in use", "written": []})
            return {"ok": False, "started": True, "written": [], "run_id": res.run_id,
                    "why": mixed or f"輸出資料夾的 {blocked} 被別的程式開著，新檔沒有換上，輸出資料夾的檔案全部保留重跑前的版本（舊開關）；"
                           "審查頁已經是新開關的結果。請關掉那個檔再按「現在重跑」"}
        return {"ok": True, "run_id": res.run_id, "out_dir": str(out), "warnings": list(res.warnings), "locked": [], "removed": stale,
                "res": res}
    finally:
        CURRENT.clear()
        if job is None:
            lock.release()
            COMPARE_LOCK.release()
        else:
            job.locks.append(lock)      # compare_job gives everything back, in order, when nothing of this compare can still write


def compare(want: dict, port=None, job=None) -> dict:
    """The main page's 開始檢查 (v0.5.0): pipeline.run with `want` (a_files, b_files, a_label, b_label, config, rail_map, rail_domain,
    i2c_declared, datasheets_dir, include_power, rule_profile, pair_test_points, out: all fixed at the click), everything written into
    the staging folder, ONE swap into the output folder. {"ok": True, "res", "paths", "out_dir", "locked", "run_id"} or {"ok": False,
    "why", "started"}. Never raises. The caller (compare_job) holds COMPARE_LOCK; without a job it is taken here."""
    if job is None and not COMPARE_LOCK.acquire(blocking=False):
        return {"ok": False, "why": "另一個比對正在跑（可能是 Rule pool 頁依新開關重跑），請等它跑完再按開始檢查", "started": False}
    lock = FolderLock()
    from . import cli, review
    from .config import load_config
    out, la, lb = Path(want["out"]), want["a_label"], want["b_label"]
    new, db, res, at = out / NEW_DIR, None, None, {}

    def op(kind: str, **d) -> None:     # database problems must not block the reports (as before)
        try:
            if db:
                rs.add_op(db, kind, dict(at, **d))
        except Exception:  # noqa: BLE001
            pass

    def fail(why: str, step: str, **d) -> dict:
        shutil.rmtree(new, ignore_errors=True)
        shutil.rmtree(sdir / NEW_DIR, ignore_errors=True)
        op(MAIN_FAIL, step=step, why=why, **d)
        return {"ok": False, "started": True, "why": why, "run_id": d.get("new_run", "")}

    try:
        sdir = static_dir(want)
        try:
            cfg = load_config(want.get("config") or None)
            db = review.store(cli.review_db(cfg))
        except Exception:  # noqa: BLE001  (pipeline.run / sync_run say what is wrong)
            db = None
        try:
            if db:
                recover_all(db, skip=str(out))
            lock.add(out)               # fixed order: output folder, then static/<tag>/
            lock.add(sdir)
            if db:
                put_back(db, out, lock)
        except FolderBusy as e:
            return {"ok": False, "started": False, "why": f"{BUSY_LINE}（{e.folder}），請等它跑完再按開始檢查；這次沒有動任何檔"}
        except OSError as e:
            if _norm(str(out)) in PENDING:
                return {"ok": False, "started": False, "why": pending_line(str(out))}
            return {"ok": False, "started": False, "why": f"輸出資料夾不能寫入（{type(e).__name__}: {e}）"}
        busy = [n for n in static_managed(sdir, lb) if in_use(sdir / n)]
        if busy:
            return {"ok": False, "started": False, "why": f"static/{sdir.name} 的 " + "、".join(busy) + " 被別的程式開著，請先關掉再按開始檢查"}
        at = {"out_dir": str(out.resolve()), "static": str(sdir), "start": _dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")}
        op(MAIN_START)
        CURRENT["out_dir"] = _norm(at["out_dir"])
        try:
            if job:
                job.begin(want["a_files"], want["b_files"], db)
            from .pipeline import run
            more = {k: want[k] for k in ("pair_test_points", "sku_a", "sku_b", "sku_how_a", "sku_how_b", "rulefile", "rulefile_lines", "rulefile_skip")
                    if k in want}
            res = run(dict(want["a_files"]), dict(want["b_files"]), la, lb, want.get("config") or None, want.get("rail_map") or None,
                      want.get("rail_domain") or None, want.get("i2c_declared") or None, datasheets_dir=want.get("datasheets_dir") or None,
                      include_power=want["include_power"], rule_profile=want.get("rule_profile"), **more)
            for d in (new, sdir / NEW_DIR):
                shutil.rmtree(d, ignore_errors=True)
            new.mkdir(parents=True)
            _hide(new)
            cli.LOCKED.clear()
            cli.STAGED[str(new)] = out
            if job:
                job.step(2)
                job.work = new / WORK_DIR
            paths = cli.write_outputs(res, new, base_url=cli.local_base_url((res.cfg.get("publish") or {}).get("base_url"), port),
                                      final_out=out, static_stage=sdir / NEW_DIR, **({"job": job} if job else {}))
        except Exception as e:  # noqa: BLE001
            text = str(e) if type(e).__name__ in ("AnnotateFailed", "NotStopped") else f"{type(e).__name__}: {e}"
            return fail(f"{text}。輸出資料夾的檔案沒有動，仍是上一次比對的版本", "compare")
        finally:
            cli.STAGED.pop(str(new), None)
        try:
            status = (rs.run_info(db, res.run_id) or {}).get("status") if db else None
        except Exception:  # noqa: BLE001
            status = None
        if status == "invalid_input":
            return fail("比對進行中輸入檔被換過，這次結果不能用；輸出資料夾的檔案沒有動，請確認輸入檔後再按開始檢查", "input", new_run=res.run_id)
        if job:
            job.swapping()
        late, now = {}, _files(new)
        for n in now:                   # opened by another program while the compare ran: the same time-stamped name as at the start
            q = out / n
            if q.is_file() and cli._held_open(q, rename=True):
                alt = cli.stamped(q)
                os.replace(new / n, new / alt.name)
                cli.LOCKED.append((q, alt))
                late[n] = alt.name
        fresh = set(_files(new))
        exact = {os.path.normcase(x) for x in cli.output_names(la, lb)}
        stale = [n for n in managed(out, la, lb) if n not in fresh and (os.path.normcase(n) in exact or _drawing_copy(n, lb))
                 and not cli._held_open(out / n, rename=True)]
        more_dirs, snew = [], sdir / NEW_DIR
        if snew.is_dir() and _files(snew):
            _hide(snew)
            sfresh = set(_files(snew))
            more_dirs = [(snew, sdir, [n for n in static_managed(sdir, lb) if n not in sfresh])]
        else:
            shutil.rmtree(snew, ignore_errors=True)
        blocked = swap(new, out, stale, more_dirs, db, (MAIN_DONE, dict(
            at, new_run=res.run_id, removed=stale, late=[[k, v] for k, v in late.items()], **(job.pace() if job else {}))))
        if blocked:
            return fail(_still_mixed(db, out, lock) or f"比對已經算完（審查頁看得到這次的結果），但輸出資料夾的 {blocked} 被別的程式開著，新檔沒有換上，"
                        "輸出資料夾的檔案全部保留上一次的版本。請關掉那個檔再按開始檢查", "swap", blocked=blocked, new_run=res.run_id)
        for k, p in list(paths.items()):
            paths[k] = _moved(p, late, (new, out), (snew, sdir))
        return {"ok": True, "res": res, "paths": paths, "out_dir": str(out), "run_id": res.run_id,
                "locked": [(a.name, b.name) for a, b in cli.LOCKED]}
    except Exception as e:  # noqa: BLE001  (disk full while swapping, a folder that went away ...)
        mixed = _still_mixed(db, out, lock)
        return {"ok": False, "started": True, "why": mixed or f"{type(e).__name__}: {e}；輸出資料夾的檔案是上一次比對的版本"}
    finally:
        CURRENT.clear()
        if job is None:
            lock.release()
            COMPARE_LOCK.release()
        else:
            job.locks.append(lock)


def _still_mixed(db: Path | None, out: Path, lock: FolderLock) -> str:
    """After a swap that did not go through: "" = the folder holds its old files again; else the red line (a file that went aside
    could not come back; one more try is made here, then PENDING + NOTE)."""
    if _journal(out)[0].get("state") != "moving":
        return ""
    try:
        if db:
            put_back(db, out, lock)
        else:
            repair(out)
        return ""
    except OSError as e:
        return pending_line(str(out)) or f"輸出資料夾新舊混合，{Path(getattr(e, 'filename', '') or '').name} 被別的程式開著"


def _moved(p: Path, late: dict, *pairs) -> Path:
    for a, b in pairs:
        if p.is_relative_to(a):
            r = p.relative_to(a).as_posix()
            return b / late.get(r, r)
    return p


def _drawing_copy(n: str, lb: str) -> bool:
    """A time-stamped copy of a power tree / I2C drawing: write_diagrams has always removed those of an earlier run (cli._drop)."""
    from .cli import static_names
    f = Path(n)
    m = re.fullmatch(r"(.+)_(\d{6})", f.stem)
    return bool(m) and m.group(1) + f.suffix in static_names(lb)


def static_dir(p: dict) -> Path:
    """static/<tag>/ of the compare with these parameters (labels, config)."""
    from . import cli
    from .config import load_config
    tag = f"{p.get('a_label') or 'A'}_vs_{p.get('b_label') or 'B'}"
    try:
        return cli.ROOT / ((load_config(p.get("config") or None).get("publish") or {}).get("static_dir") or "static") / tag
    except Exception:  # noqa: BLE001  (a config that cannot be read stops the compare later, with its own message)
        return cli.ROOT / "static" / tag


def in_use(f: Path) -> bool:
    """Would Windows refuse to rename f (another program holds it without allowing delete / rename: Excel, Acrobat)? False elsewhere."""
    if os.name != "nt":
        return False
    import ctypes
    from ctypes import wintypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.CreateFileW.restype = wintypes.HANDLE
    k32.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD,
                                wintypes.HANDLE]
    h = k32.CreateFileW(str(f), 0x00010000, 0x7, None, 3, 0, None)     # DELETE access, share read / write / delete, open existing
    if h == wintypes.HANDLE(-1).value:
        return ctypes.get_last_error() in (32, 33)                     # sharing / lock violation; any other error = not in use
    k32.CloseHandle(h)
    return False


def _hide(d: Path) -> None:
    if os.name == "nt":
        import ctypes
        ctypes.windll.kernel32.SetFileAttributesW(str(d), 0x2)          # FILE_ATTRIBUTE_HIDDEN: the user sees only the real outputs


def _files(d: Path) -> list[str]:
    names = (f.relative_to(d).as_posix() for f in d.rglob("*") if f.is_file() and f.name != JOURNAL)
    return sorted(n for n in names if not n.startswith(WORK_DIR + "/"))


def _write_journal(old: Path, j: dict) -> None:
    """Written to a side file and renamed over the journal (Codex round 7 table): a kill while writing leaves the previous journal
    or the new one, never cut text, so a journal swap() wrote always reads as "moving" or "done"."""
    tmp = old / (JOURNAL + ".tmp")
    tmp.write_text(json.dumps(j, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, old / JOURNAL)


def swap(new: Path, out: Path, stale=(), more=(), db: Path | None = None, op: tuple[str, dict] | None = None) -> str:
    """Move every file of `new` into `out` and take the `stale` names (files of this compare that the new round did not write) out of
    it; the same for each (new, folder, stale) of `more` (static/<tag>/), all of them or none. "" = done (staging and old copies
    removed); else the file that blocked it, and every folder holds exactly the files it had before (the staging folders are removed
    too: the run is in the review DB, a re-run writes it again). One journal, in out's old folder, is the commit mark for all.
    op = (kind, detail) for db, written right after the commit mark; the journal carries it too, so a kill between the two does not
    leave a finished folder that looks unfinished (_settle, v0.5.0)."""
    plan = []
    for n, d, s in [(new, out, list(stale))] + [(a, b, list(c)) for a, b, c in more]:
        names = _files(n)
        old = d / OLD_DIR
        shutil.rmtree(old, ignore_errors=True)
        old.mkdir(parents=True)
        _hide(old)
        plan.append((n, d, old, names, sorted({r for r in names + s if (d / r).is_file()})))
    j = {"at": _dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:23], "names": plan[0][3], "had_old": plan[0][4], "more": [{"dir": str(d), "names": nm, "had_old": h} for _, d, _, nm, h in plan[1:]]}
    if op:
        j["op"] = list(op)
    _write_journal(plan[0][2], dict(j, state="moving"))
    moved, placed, blocked = [], [], ""
    try:
        for n, d, old, names, had in plan:
            for r in had:
                (old / r).parent.mkdir(parents=True, exist_ok=True)
                blocked = r
                os.replace(d / r, old / r)
                moved.append((d, old, r))
        for n, d, old, names, had in plan:
            for r in names:
                (d / r).parent.mkdir(parents=True, exist_ok=True)
                blocked = r
                os.replace(n / r, d / r)
                placed.append((d, r))
    except OSError:
        for d, r in reversed(placed):   # every new file goes, the old ones come back
            try:
                os.remove(d / r)
            except OSError:
                pass
        for d, old, r in reversed(moved):
            try:
                os.replace(old / r, d / r)
            except OSError:
                return Path(blocked).name   # journal stays: the next re-run's repair() puts the rest back
        for n, d, old, _, _ in reversed(plan):
            shutil.rmtree(old, ignore_errors=True)
            shutil.rmtree(n, ignore_errors=True)
        return Path(blocked).name
    _write_journal(plan[0][2], dict(j, state="done"))
    try:
        _settle(db, dict(j, state="done"))
    except Exception:  # noqa: BLE001  (database not writable now: the journal stays, the next put_back() writes it)
        return ""
    for n, d, old, _, _ in reversed(plan):     # out's old folder (the journal) goes last
        shutil.rmtree(old, ignore_errors=True)
        shutil.rmtree(n, ignore_errors=True)
    return ""


def _settle(db: Path | None, j: dict) -> None:
    """The op of a finished swap, unless it is in the database already."""
    o = j.get("op")
    if db and j.get("state") == "done" and isinstance(o, list) and len(o) == 2 and not any(
            x["detail"].get("new_run") == o[1].get("new_run") for x in rs.ops_of(db, (o[0],))):
        rs.add_op(db, o[0], o[1])


def _journal(out: Path) -> tuple[dict, str]:
    """(journal of the swap in out, its time: "at", else the file's mtime). No journal or one that cannot be read = {"state": "done"}:
    never guess which copy is right, keep what is in the folder (swap() writes it atomically, so only outside damage gets here)."""
    jf = out / OLD_DIR / JOURNAL
    try:
        j = json.loads(jf.read_text(encoding="utf-8")) if jf.is_file() else {"state": "done"}
    except (OSError, ValueError):
        j = {"state": "done"}
    if not isinstance(j, dict):
        j = {"state": "done"}
    at = str(j.get("at") or "")
    if not at and jf.is_file():
        try:
            at = _dt.datetime.fromtimestamp(jf.stat().st_mtime).strftime("%Y-%m-%d %H:%M:%S.%f")[:23]
        except OSError:
            at = ""
    return j, at


def _targets(out: Path, j: dict) -> list[tuple[Path, list[str], list[str]]]:
    """(folder, names placed, names that had an old copy) for out and every folder of the journal's "more" (static/<tag>/)."""
    return [(out, list(j.get("names") or []), list(j.get("had_old") or []))] + [
        (Path(m.get("dir") or ""), list(m.get("names") or []), list(m.get("had_old") or []))
        for m in j.get("more") or [] if isinstance(m, dict) and m.get("dir")]


def _never(d: Path, n: str) -> bool:
    return False


def _taken(db: Path, out: Path, at: str):
    """(folder, name) -> True when a compare finished after the cut (at) owns that name there, so its file stays and the hidden
    old copy goes; False = the old copy comes back (Codex rounds 5, 6, 7; design 3.6 item 8).
    out: a compare of the main page (not a re-run), complete, registered after the cut for the same output folder, owns the names of
    ITS labels (managed()'s rule for them, Codex round 7 P2-c: other labels write other file names, only shared ones such as
    rail_map_todo.csv or power_tree_<B>.html when B is the same), except a name it could not write because the file was open
    (outputs_locked: the old copy comes back there). A compare that is not complete never owns anything.
    static/<tag>/: owned as a whole when its source.json, which cli.note_source writes LAST, carries a compare time after the cut:
    whatever wrote it (a compare of another output folder with the same labels, a re-run, the main page) finished the folder."""
    from .cli import SOURCE_FILE, output_names
    o = _norm(str(out))
    owners = []
    ends = {x["detail"].get("new_run"): x["detail"] for x in rs.ops_of(db, (MAIN_DONE,))}
    for r in rs.runs_newest(db):
        sn = r["snapshot"] or {}
        p = sn.get("compare_params") or {}
        if not (r["created"] > at and r["status"] == "complete" and not sn.get("rerun_of") and _norm(p.get("out_dir", "")) == o):
            continue
        if sn.get("staged") and r["run_id"] not in ends:
            continue                    # v0.5.0: its files were never moved in
        la, lb = p.get("a_label") or r["a_label"] or "A", p.get("b_label") or r["b_label"] or "B"
        owners.append((la, lb, {os.path.normcase(n) for n in output_names(la, lb)},
                       {os.path.normcase(x[0]) for x in (sn.get("outputs_locked") or []) + ((ends.get(r["run_id"]) or {}).get("late") or [])
                        if x}))
    later: dict[str, bool] = {}

    def taken(d: Path, n: str) -> bool:
        k = _norm(str(d))
        if k == o:
            return any(_ours(out, n, la, lb, names) and os.path.normcase(n) not in lk for la, lb, names, lk in owners)
        if k not in later:
            try:
                g = json.loads((d / SOURCE_FILE).read_text(encoding="utf-8")).get("generated") or ""
            except (OSError, ValueError, AttributeError):
                g = ""
            later[k] = str(g) > at
        return later[k]
    return taken


def _plan(out: Path, j: dict, taken) -> list[tuple[str, Path, str]]:
    """What undoing the cut-off swap of journal j does, in order: ("remove", folder, name) for a file the cut-off round placed where
    the folder had none, ("restore", folder, name) for an old copy that goes back; names `taken` owns are left alone. [] unless the
    journal still says "moving"."""
    if j.get("state") != "moving":
        return []
    acts = []
    for d, names, had in _targets(out, j):
        acts += [("remove", d, r) for r in names if r not in had and not taken(d, r) and (d / r).is_file()]
        acts += [("restore", d, r) for r in had if not taken(d, r) and (d / OLD_DIR / r).is_file()]
    return acts


def recover(db: Path, out: Path) -> list[str]:
    """repair(out), keeping what a compare finished after the cut owns (_taken: same output folder, its labels' file names, nothing
    it could not write; a static/<tag>/ it published again). Everything else of the cut-off round goes back to before the swap, also
    after a compare with other labels (Codex round 7 P2-c: it used to drop every hidden copy) or one that failed half way or had a
    file open (round 6). Raises OSError like repair()."""
    j, at = _journal(out)
    return repair(out, _taken(db, out, at) if j.get("state") == "moving" and at else None)


def repair(out: Path, taken=None) -> list[str]:
    """Undo a swap that was cut off (program killed between moving the old files aside and the end mark), in out and in every folder
    its journal names (static/<tag>/); drop leftovers of a finished one. Returns what it did, one line per file put back.
    taken (recover()): (folder, name) -> True for a name a later compare owns: its file stays, its hidden copy goes."""
    j, _ = _journal(out)
    did = []
    for kind, d, r in _plan(out, j, taken or _never):
        if kind == "remove":
            os.remove(d / r)            # a file of the cut-off run that the folder did not have before
        else:
            os.replace(d / OLD_DIR / r, d / r)
            did.append(r if d == out else f"{d.name}/{r}")
    if j.get("state") == "moving":      # v0.5.0: all back; from here on only leftovers (killed, or the folder cannot be removed now)
        _write_journal(out / OLD_DIR, {k: v for k, v in dict(j, state="done").items() if k != "op"})
    for d, _, _ in reversed(_targets(out, j)):   # out's old folder (the journal) goes last
        shutil.rmtree(d / NEW_DIR, ignore_errors=True)
        if d != out:
            shutil.rmtree(d / OLD_DIR, ignore_errors=True)
    shutil.rmtree(out / OLD_DIR, ignore_errors=True)
    return did


def left_over(db: Path, out: Path) -> list[str]:
    """What recover() would put back or take away in out now (names as repair() reports them); [] = no cut-off swap waits there."""
    j, at = _journal(out)
    return [r if d == out else f"{d.name}/{r}" for _, d, r in _plan(out, j, _taken(db, out, at) if at else _never)]


def _unsettled(db: Path) -> dict[str, dict]:
    """Output folders whose newest start (re-run or main page) has no "done" after it: {normalised: start detail}. Only those are looked
    at on the disk: a folder on a share that is gone would cost seconds each time."""
    seen: dict[str, dict] = {}
    for o in rs.ops_of(db, (START, DONE, MAIN_START, MAIN_DONE)):
        d = o["detail"] or {}
        k = _norm(str(d.get("out_dir") or ""))
        if k and o["kind"] in (START, MAIN_START):
            seen[k] = d
        elif k:
            seen.pop(k, None)
    return seen


def cut_folders(db: Path) -> list[Path]:
    """Output folders a compare or re-run started on whose swap was cut off (journal still "moving")."""
    return [Path(d["out_dir"]) for d in _unsettled(db).values() if _journal(Path(d["out_dir"]))[0].get("state") == "moving"]


def put_back(db: Path, out: Path, lock: FolderLock) -> list[str]:
    """recover(), for a folder the caller has locked (static folders the journal names are added to the lock). A file that is open:
    OSError, and until it worked NOTE stands in the folder and PENDING names the file (design P7)."""
    k = _norm(str(out))
    j = _journal(out)[0]
    for d, _, _ in _targets(out, j)[1:]:
        lock.add(d)
    _settle(db, j)
    try:
        did = recover(db, out)
    except OSError as e:
        PENDING[k] = {"dir": str(out), "file": Path(getattr(e, "filename", "") or "").name or type(e).__name__}
        try:
            (out / NOTE).write_bytes(NOTE_TEXT.encode("utf-8-sig"))
        except OSError:
            pass
        raise
    PENDING.pop(k, None)
    try:
        (out / NOTE).unlink(missing_ok=True)
    except OSError:
        pass
    return did


def recover_all(db: Path, skip: str = "") -> list[str]:
    """Every output folder with a cut-off swap is put back, staging folders of a killed compare are removed. A folder another AutoCheck
    holds is left alone (it is being written right now, not cut off); a file that is open leaves it PENDING. Returns the folders
    where old files went back. Never raises."""
    did = []
    try:
        todo = [d for k, d in _unsettled(db).items() if not skip or k != _norm(skip)]
    except Exception:  # noqa: BLE001
        return did
    for d in todo:
        out, sdir = Path(d["out_dir"]), Path(d["static"]) if d.get("static") else None
        try:
            if not any((f / n).is_dir() for f in (out, sdir) if f for n in (NEW_DIR, OLD_DIR)):
                continue
            with FolderLock(out) as lock:
                if sdir and sdir.is_dir():
                    lock.add(sdir)
                if put_back(db, out, lock):
                    did.append(str(out))
                if sdir:
                    shutil.rmtree(sdir / NEW_DIR, ignore_errors=True)
                    if not _files(sdir / OLD_DIR):      # made right before the journal; with files in it, some journal names it
                        shutil.rmtree(sdir / OLD_DIR, ignore_errors=True)
        except (OSError, FolderBusy):
            continue
    return did


def pending_line(out_dir: str) -> str:
    """Red line for an output folder that could not be put back yet; "" = nothing waits there."""
    p = PENDING.get(_norm(out_dir)) if out_dir else None
    return (f"上次換上新檔的途中 AutoCheck 被關掉，{p['dir']} 目前新舊混合；要把舊檔放回時 {p['file']} 被別的程式開著。"
            "請先關掉那個檔，再重新整理這一頁（或再按一次），放回之前不會往這個資料夾寫新檔") if p else ""


def running() -> bool:
    return COMPARE_LOCK.locked()


CUT_LINE = ("上次依新開關重跑在換檔途中被關掉，輸出資料夾目前新舊混合，有些檔在隱藏資料夾裡。在 Rule pool 頁按「現在重跑」會先把重跑前的檔"
            "放回（之後主頁比對改寫過的檔留它的新版；輸入檔改過、這次因此不重跑也會放回）。")


def _main_unfinished(db: Path, out_dir: str, since: str) -> list[str] | None:
    """The newest complete compare of the main page for this folder, not older than the newest re-run (since), was written through the
    staging folder and its swap did not finish: the red line. None = not this case."""
    out = _norm(out_dir)
    for r in rs.runs_newest(db):
        if r["created"] < since:
            return None
        sn = r["snapshot"] or {}
        if r["status"] != "complete" or sn.get("rerun_of") or _norm((sn.get("compare_params") or {}).get("out_dir", "")) != out:
            continue
        if not sn.get("staged"):
            return None
        end = next((o for o in rs.ops_of(db, (MAIN_FAIL, MAIN_DONE)) if o["detail"].get("new_run") == r["run_id"]), None)
        if end and end["kind"] == MAIN_DONE:
            return None
        if end:
            return [f"上次在主頁的比對已經算完（審查頁是那次的結果），但輸出資料夾的 {end['detail'].get('blocked', '')} 被別的程式開著，新檔沒有換上："
                    "輸出資料夾的檔案全部是更早一次的版本。請關掉那個檔，回主頁再按一次「開始檢查」。"]
        if CURRENT.get("out_dir") == out:
            return ["比對結果已完成，輸出資料夾的檔更新中。"]
        if left_over(db, Path(out_dir)):
            return ["上次在主頁的比對，換上新檔的途中 AutoCheck 被關掉，輸出資料夾目前新舊混合。打開 AutoCheck 主頁會先把舊檔放回。"]
        return ["上次在主頁的比對已經算完（審查頁是那次的結果），但換上新檔之前或途中 AutoCheck 被關掉：輸出資料夾的檔案是更早一次的版本。"
                "請回主頁再按一次「開始檢查」，才會換成新的。"]
    return None


def unfinished(db: Path, out_dir: str) -> list[str]:
    """Red lines for an output folder whose newest re-run did not finish (design CP57). [] = nothing to say."""
    if not out_dir:
        return []
    out = _norm(out_dir)
    if pending_line(out_dir):
        return [pending_line(out_dir) + "。"]
    ops = [o for o in rs.ops_of(db, (START, FAIL, DONE)) if _norm((o["detail"] or {}).get("out_dir", "")) == out]
    starts = [o for o in ops if o["kind"] == START]
    main = _main_unfinished(db, out_dir, starts[-1]["at"] if starts else "")
    if main is not None:
        return main
    if not starts:
        return []
    last = starts[-1]
    after = [o for o in ops if o["id"] > last["id"]]
    for r in rs.runs_newest(db):        # a compare of the main page to the same folder after it settles the folder
        if r["created"] < last["at"]:
            break
        sn = r["snapshot"] or {}
        if r["status"] == "complete" and not sn.get("rerun_of") and _norm((sn.get("compare_params") or {}).get("out_dir", "")) == out:
            lines = [CUT_LINE] if left_over(db, Path(out_dir)) else []     # Codex round 7 P2-c: other labels, an open file
            locked = (sn.get("outputs_locked") or []) + [x for o in rs.ops_of(db, (MAIN_DONE,)) if o["detail"].get("new_run") == r["run_id"]
                                                         for x in o["detail"].get("late") or []]
            if locked:
                lines.append("上次比對有檔案被別的程式開著，改存成新檔名，輸出資料夾可能新舊混合，請再重跑一次："
                             + "、".join(f"{a} → {b}" for a, b in locked))
            return lines
    if any(o["kind"] == DONE for o in after):
        return []
    if CURRENT.get("out_dir") == out:
        return ["正在依新開關重跑這個輸出資料夾的 Excel 與 PDF。新檔先寫到暫存資料夾，全部寫好才一起換上，跑完前輸出資料夾仍是重跑前的版本。"]
    if left_over(db, Path(out_dir)):    # Codex round 5 P2: a swap cut off half way leaves the folder mixed until the next press puts it back
        return [CUT_LINE]
    fail = next((o for o in reversed(after) if o["kind"] == FAIL), None)
    d = (fail or {}).get("detail") or {}
    if fail and d.get("step") == "swap":
        return [f"上次依新開關重跑已經算完（審查頁是新開關的結果），但輸出資料夾的 {d.get('blocked', '')} 被別的程式開著，新檔沒有換上："
                "輸出資料夾的檔案全部是重跑前的版本（舊開關）。請關掉那個檔，在 Rule pool 頁再重跑一次。"]
    if fail and d.get("step") == "input":    # an input or config file changed: the same re-run would be refused, compare again
        return ["上次依新開關重跑時輸入檔或設定檔被改過，結果沒有採用；輸出資料夾的檔案沒有被改寫（仍是比對當時的開關）。"
                "請確認輸入檔後回主頁重新比對。"]
    if fail and (d.get("step") == "compare" or d.get("written") == []):
        return ["上次依新開關重跑失敗，輸出資料夾的檔案沒有被改寫（仍是比對當時的開關），請再重跑一次。"]
    if fail:                            # written by the version before the staging folder: files may be mixed
        files = d.get("written")
        return ["上次依新開關重跑沒有全部完成，輸出資料夾可能新舊混合，請再重跑一次。"
                + (("已經改寫的檔：" + "、".join(files)) if files else "受影響的檔案未能確認。")]
    return ["上次依新開關重跑沒有跑完（程式中途被關掉）。輸出資料夾的檔案沒有被改寫，仍是重跑前的版本，請再重跑一次。"]
