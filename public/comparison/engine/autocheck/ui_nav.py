"""Sidebar menu shared by every UI page.

Streamlit's default page list names the entry page after its file (app.py -> "app") and has no setting to rename it
(https://docs.streamlit.io/develop/tutorials/multipage/st.page_link-nav). So .streamlit/config.toml turns the default
list off ([client] showSidebarNavigation = false) and each page calls sidebar_nav() right after st.set_page_config.
Add a page = add one line to PAGES."""
from __future__ import annotations

import json
from pathlib import Path

import streamlit as st

PREFS = Path(__file__).resolve().parent.parent / ".autocheck_ui.json"    # app.py remembers the last used paths here
# main-page path / label fields: plain session_state keys (app.py FIELDS), written to PREFS only by 開始檢查
PREF_FIELDS = ("a_dir", "b_dir", "ds_dir", "out_dir", "rail_map", "rail_domain", "i2c_declared", "config",
               "a_label", "b_label")


def board_prefs(session, saved: dict) -> dict:
    """Paths / options for the single-board panel: this session's main-page fields win (they survive page switches,
    a field cleared this session stays cleared), PREFS only fills what the main page has not set in this session
    (page opened first in a new tab). Bug 2026-10-21: the panel read PREFS only, so a folder changed without
    pressing 開始檢查 was ignored."""
    return {**saved, **{k: session[k] for k in PREF_FIELDS if k in session}}


def ui_prefs() -> dict:
    """board_prefs(st.session_state, PREFS file); an unreadable / missing file counts as empty."""
    try:
        saved = json.loads(PREFS.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        saved = {}
    return board_prefs(st.session_state, saved if isinstance(saved, dict) else {})


MAIN_LABEL = "AutoCheck 比對"
PAGES = (                                         # (path relative to app.py, sidebar label, icon)
    ("app.py", MAIN_LABEL, ":material/compare_arrows:"),
    ("pages/1_審查回覆.py", "審查回覆", ":material/rate_review:"),
    ("pages/2_Power_tree.py", "Power tree 圖", ":material/account_tree:"),
    ("pages/3_I2C_map.py", "I2C map", ":material/lan:"),
    ("pages/4_I2C_位址庫.py", "I2C 位址庫", ":material/menu_book:"),
    ("pages/5_控制訊號_PU_PD.py", "控制訊號 PU / PD", ":material/rule:"),
)


def sidebar_nav() -> None:
    with st.sidebar:
        for path, label, icon in PAGES:
            st.page_link(path, label=label, icon=icon)


BRAND = "Cody Chueh"


def brand_line() -> None:
    """'Powered by Cody Chueh' above each page title (orange, bold, h4 size)."""
    st.markdown(f"#### :material/bolt: Powered by :orange[**{BRAND}**]")


def ui_datasheets_dir(cfg: dict) -> Path:
    """I2C datasheet folder chosen in app.py block C (this session's field, else the remembered path), else config
    i2c.datasheets_dir (AutoCheck/datasheets). The I2C 位址庫 page and the compare run use the same folder.
    QA 2026-10-21 (F1): a field cleared this session stays cleared (= config default, as the compare run does);
    before, an empty field fell back to the remembered PREFS folder."""
    from .checks.i2c_map import datasheets_dir
    v = str(ui_prefs().get("ds_dir") or "").strip().strip('"').strip("'")
    # relative path = relative to the AutoCheck folder, same rule as the compare run (i2c_map.datasheets_dir)
    return datasheets_dir({"i2c": {"datasheets_dir": v}}) if v else datasheets_dir(cfg)


# st.session_state: messages of the LAST single-board run of this session, one key for pages/2 and pages/3. The run
# overwrites both drawings of its tag whichever page started it, so per-page keys showed board A's "no BOM" error
# above board B's drawing on the other page (Codex 2026-12-03).
SINGLE_DONE = "single_done"


def single_board_panel(kind: str) -> None:
    """「只畫單板圖」expander on pages/2 and pages/3 (2026-10-19, owner): draw the power tree + I2C map of A or B alone
    (paths / labels / options = this session's main-page fields, else .autocheck_ui.json: ui_prefs / board_prefs) or of
    any other folder, without a compare run. Output = static/單板_<label>/ (overwritten each time) + <out_dir>/單板_<label>/. kind = "pt" / "i2c" only
    makes the widget keys unique per page. On success the page reruns so the new run shows in the selectbox."""
    from .cli import SINGLE_PREFIX, write_single
    from .loader import classify, files_in
    from .pipeline import run_single
    prefs = ui_prefs()

    def clean(v) -> str:
        return str(v or "").strip().strip('"').strip("'")

    with st.expander("只畫單板圖 (不跑比對)", expanded=bool(st.session_state.get(SINGLE_DONE))):
        st.caption(f"用「{MAIN_LABEL}」頁目前欄位裡的 A / B 路徑與選用設定 (這次沒開過主頁則用上次「開始檢查」存的)，"
                   "算 power tree、I2C map；控制訊號 PU / PD 也一起算，結果在「控制訊號 PU / PD」頁。"
                   "不出追蹤表 / PDF 報告。圖上的 RefDes 不帶連結。結果存在 static/單板_<標籤>/，每次覆蓋。")
        done = st.session_state.get(SINGLE_DONE)
        if done:                # 2026-12-02 (owner): the 乙 result lives on its own page, only a link here
            from .ui_ctrl_pull import PAGE
            st.page_link(PAGE, label=done["link"], icon=":material/rule:")
            # 2026-12-03 (Codex N4): the messages of the run were shown and wiped by st.rerun() in the same click;
            # a missing BOM (every part counted as built) must stay readable next to the drawing
            # 2026-12-03 (owner: "點產生都沒反應"): a board without I2C / converters redraws the same empty page, and these
            # messages sit above the fold. Floating toasts are sent in the click's own run (start + done, they survive
            # st.rerun(); a toast sent from the rerun itself did not show in Chrome); the summary line stays here.
            if done.get("ok"):
                st.success(done["ok"])
            if done.get("summary"):
                st.info(done["summary"])
            for lv, msg in done.get("issues", []):
                (st.error if lv == "ERROR" else st.warning)(msg)
            for w in done.get("warnings", []):
                st.warning(w)
        # QA F2: show the folders in plain text (help is a tooltip only); a path typed on the main page without Enter can
        # be lost if Streamlit coalesces two reruns, and this line makes that visible before drawing
        st.caption("目前路徑：" + "　".join(
            f"{clean(prefs.get(f'{s}_label')) or s.upper()} = {clean(prefs.get(f'{s}_dir')) or '(未填)'}" for s in ("a", "b")),
            help="這裡不是你要的資料夾，就回主頁確認欄位 (打完路徑按 Enter)。")
        cols = st.columns(3)
        picks = []
        for i, side in enumerate(("a", "b")):
            folder, label = clean(prefs.get(f"{side}_dir")), clean(prefs.get(f"{side}_label")) or side.upper()
            if cols[i].button(f"產生 {label} 的圖", key=f"single_{kind}_{side}", disabled=not folder,
                              help=folder or f"「{MAIN_LABEL}」頁還沒填 {side.upper()} 路徑"):
                picks.append((folder, label))
        cfolder = cols[2].text_input("其他資料夾", key=f"single_{kind}_dir", placeholder="任何一版的 netlist 資料夾")
        clabel = cols[2].text_input("標籤", key=f"single_{kind}_label", placeholder="例：CRB")
        if cols[2].button("產生這個資料夾的圖", key=f"single_{kind}_custom", disabled=not clean(cfolder)):
            picks.append((clean(cfolder), clean(clabel) or Path(clean(cfolder)).name))
        for folder, label in picks:
            p = Path(folder)
            if not p.is_dir():
                st.error(f"找不到資料夾: {folder}")
                continue
            files = classify(files_in(p))
            if not {"pstxnet", "pstxprt", "pstchip"} <= set(files):
                st.error(f"{folder} 缺 pstxnet / pstxprt / pstchip，不能畫。")
                continue
            out_root = clean(prefs.get("out_dir"))
            out = (Path(out_root) if out_root else PREFS.parent / "out") / f"{SINGLE_PREFIX}{label}"
            _toast(f"開始畫 {label}，請稍候...")
            with st.spinner(f"解析 {label} 並畫圖..."):
                try:
                    res = run_single(files, label, clean(prefs.get("config")) or None, clean(prefs.get("rail_map")) or None,
                                     clean(prefs.get("i2c_declared")) or None, datasheets_dir=clean(prefs.get("ds_dir")) or None)
                    paths = write_single(res, out)
                except Exception as e:  # noqa: BLE001
                    st.error(f"畫圖失敗: {type(e).__name__}: {e}")
                    continue
            for lv, msg in res.input_issues:
                (st.error if lv == "ERROR" else st.warning)(msg)
            for w in res.warnings:
                st.warning(w)
            st.success(f"{label} 的圖已產生：{out}　({', '.join(sorted(x.name for x in paths.values()))})")
            from .ui_ctrl_pull import STATE_KEY, state, warn_table
            cp = state(res, paths)                     # same run, shown on pages/5 (survives the rerun below)
            st.session_state[STATE_KEY] = cp
            summary = single_summary(label, res)
            st.session_state[SINGLE_DONE] = {
                "summary": summary,
                "link": f"{label} 的控制訊號 PU / PD 審查結果 (待確認 WARN {len(warn_table(cp))} 筆) 在「控制訊號 PU / PD」頁",
                "ok": f"{label} 的圖已產生：{out}　({', '.join(sorted(x.name for x in paths.values()))})",
                "issues": [(lv, msg) for lv, msg in res.input_issues], "warnings": list(res.warnings)}
            # Point the page's run selectbox at this run. 2026-12-03: popping the key left the browser showing the old
            # choice (單板_EVT) above the new run's heading (單板：DVT); the pages drop a value that is not an option.
            from .cli import ROOT as _ROOT
            _static = _ROOT / (((getattr(res, "cfg", None) or {}).get("publish", {}) or {}).get("static_dir", "static")) / f"{SINGLE_PREFIX}{label}"
            for _key, _name in (("pt_run", f"power_tree_{label}.html"), ("i2c_run", f"i2c_map_{label}.html")):
                if (_static / _name).is_file():
                    st.session_state[_key] = str(_static / _name)
                else:
                    st.session_state.pop(_key, None)
            _toast(summary)
            st.rerun()


def single_summary(label: str, res) -> str:
    """One line saying what the run found, so an empty drawing reads as a result and not as a dead button."""
    from datetime import datetime
    pt, im = getattr(res, "power_tree", None) or {}, getattr(res, "i2c_map", None) or {}
    n_rail, n_conv, n_bus = len(pt.get("rails") or {}), len(pt.get("rows") or []), len(im.get("buses") or [])
    pt_txt = f"power tree {n_rail} 個 rail / {n_conv} 個轉換器" if n_rail or n_conv else "power tree 沒有可畫的 rail (圖會是空的)"
    i2c_txt = f"I2C bus {n_bus} 條" if n_bus else "沒有 I2C bus (I2C map 頁只會有說明文字)"
    return f"{label} 畫完了 ({datetime.now():%H:%M:%S})：{pt_txt}；{i2c_txt}。"


def _toast(msg: str) -> None:
    try:
        st.toast(msg, duration="long")
    except TypeError:               # Streamlit without the duration argument
        st.toast(msg)


def single_ctrl_pull_note(res, paths: dict) -> dict:
    """乙 line + downloads of a single-board run for single_board_panel: same text as `autocheck diagram`
    (ctrl_pull_summary + WARN list count, annotated schematic counts), files = [(caption, path)]."""
    cov = (getattr(res, "coverage", None) or {}).get("CTRL_PULL")
    label = getattr(res, "label", "") or ""
    if not cov:
        return {"line": f"{label}：控制訊號 PU / PD (CTRL_PULL) 沒有跑 (config netrules.enabled 未含)", "files": []}
    from .checks.netrules import ctrl_pull_summary
    line = f"{label}：{ctrl_pull_summary(cov)} | WARN 清單 (N1) {cov.get('N1', 0)} 列"
    files = [("控制訊號 PU_PD 表 (xlsx)", str(paths["ctrl_pull"]))] if paths.get("ctrl_pull") else []
    if paths.get("schematic"):
        a = getattr(res, "annotate", None) or {}
        line += f" | 標註線路圖 N1 {a.get('rows', 0)} 列，框 {a.get('boxed', 0)}"
        files.append(("標註線路圖 (PDF)", str(paths["schematic"])))
    elif cov.get("N1") and not (getattr(res, "files", None) or {}).get("pdf"):
        line += " | 資料夾裡沒有線路圖 PDF，沒出標註線路圖"
    elif cov.get("N1"):
        line += " | 沒出標註線路圖 (N1 都已由 OD 規則涵蓋、只進表，或標註失敗見警告)"
    return {"line": line, "files": files}


def run_source(run_path: Path) -> str:
    """One line under the heading of pages/2 and pages/3: which folder(s) the drawing of this run came from
    (static/<run>/source.json, written by cli.note_source since 2026-12-03). A label is free text, so the folder is
    the only proof of which board is on screen."""
    from .cli import SOURCE_FILE
    try:
        src = json.loads((Path(run_path) / SOURCE_FILE).read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return "來源資料夾：沒有紀錄 (2026-12-03 以前產生的圖；標籤相同的不同板子會互相覆蓋，重跑一次就會記錄)"
    a, b = str(src.get("a") or ""), str(src.get("b") or "")
    return "來源資料夾：" + (f"A = {a}　B = {b}" if a else b or "(未知)")


def run_heading(run_dir: str) -> str:
    """'比對：EVT → DVT' for a compare run folder, '單板：CRB' for a single-board one (static/<run>/)."""
    from .cli import SINGLE_PREFIX
    if run_dir.startswith(SINGLE_PREFIX):
        return f"單板：{run_dir[len(SINGLE_PREFIX):]}"
    return f"比對：{run_dir.replace('_vs_', ' → ')}"
