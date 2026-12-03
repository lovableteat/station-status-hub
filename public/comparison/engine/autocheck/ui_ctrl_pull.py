"""Page「控制訊號 PU / PD 審查」(pages/5, 2026-12-02 owner + GPT review, docs/autocheck_ctrl_pull_ui_gpt_review_20261202.md).

One board at a time (pipeline.run_single + cli.write_single, the same run as the 只畫單板圖 panel): the rows of
netrules.rule_ctrl_pull shown ON the page instead of behind a download. Tabs: 待確認 WARN (N1) / 無法判定 / GPIO / 全部.
The page lists candidates a person has to confirm, it does not say the design is wrong (the mating board, a module's
internal pull and the power state are invisible to the tool). state() / *_table() are plain functions (tests call them
without Streamlit); render() / run_form() draw."""
from __future__ import annotations

import json
from pathlib import Path

STATE_KEY = "cp_done"       # st.session_state: last single-board run of this session (set here and by single_board_panel)
PAGE = "pages/5_控制訊號_PU_PD.py"
INTRO = ("列出 net 名像控制訊號 (PRSNT、EN、RST、PG、ALERT、INT ... ) 的訊號在這塊板子上有沒有上件的上下拉。"
         "「待確認」= 訊號經 connector 出板而本板沒有上件的上下拉：是請人確認的候選，不是判定設計錯誤。"
         "對接板、模組或 IC 內建的上下拉，以及各電源狀態下是否有效，工具看不到。")


def _numbers(schematic) -> dict:
    """{finding key: (#n, pdf page)} from the annotated schematic's sidecar; {} when there is none."""
    if not schematic:
        return {}
    p = Path(schematic)
    try:
        rows = json.loads(p.with_name(p.stem + ".annotations.json").read_text(encoding="utf-8")).get("rows", {})
        return {k: (v.get("n"), v.get("pdf_page")) for k, v in rows.items()}
    except Exception:  # noqa: BLE001
        return {}


def state(res, paths: dict) -> dict:
    """Everything the page needs from one single-board run, plain data (survives st.rerun and page switches)."""
    from .ui_nav import single_ctrl_pull_note
    cfg = getattr(res, "cfg", None) or {}
    cp = ((cfg.get("netrules", {}) or {}).get("ctrl_pull", {}) or {})
    note = single_ctrl_pull_note(res, paths)
    return {"label": getattr(res, "label", "") or "", "generated": getattr(res, "generated", ""),
            "cov": dict((getattr(res, "coverage", None) or {}).get("CTRL_PULL") or {}),
            "rows": [dict(r) for r in (getattr(res, "ctrl_pull", None) or [])],
            "list_rows": [dict(r) for r in (getattr(res, "ctrl_list", None) or [])],
            "list_tokens": list(cp.get("list_tokens") or []),
            "numbers": _numbers(paths.get("schematic")), "line": note["line"], "files": note["files"],
            "has_pdf": bool((getattr(res, "files", None) or {}).get("pdf"))}


def _ends(r: dict) -> str:
    """IC pins + FET gates on the network. Called 連接端點: the tool does not know which pin drives."""
    return "; ".join(x for x in (r.get("ic_pins"), r.get("fet_gates")) if x)


def _net(r: dict) -> str:
    """Key net, plus the control-looking name(s) that made it a row when the key net is another net of the node
    (GPIO1 joined to MB_..._EN through a 0R)."""
    hits = [h.strip() for h in (r.get("hit_nets") or "").split(",") if h.strip() and h.strip() != r.get("key_net")]
    return r.get("key_net", "") + (f" ({', '.join(hits)})" if hits else "")


def _onboard(r: dict) -> str:
    return f"有畫未上件：{r['dnp_pulls']}" if r.get("dnp_pulls") else "無"


def warn_table(st: dict) -> list[dict]:
    """N1 rows = leaves the board, no built pull here. # = the label next to the box in the annotated schematic."""
    from .checks.netrules import ctrl_confirm_text
    out = []
    for r in st.get("rows", []):
        if r.get("grade") != "N1":
            continue
        n, pg = st.get("numbers", {}).get(r.get("finding") or "", (None, None))
        out.append({"#": f"#{n}" if n else "", "Net": _net(r), "本板上下拉": _onboard(r),
                    "出板位置": r.get("connectors", ""), "IC 連接端點": _ends(r) or "(無)",
                    "頁": pg or r.get("page") or "", "請確認": ctrl_confirm_text(r.get("dnp_pulls", ""), r.get("connectors", "")),
                    "備註": r.get("notes", "")})
    return sorted(out, key=lambda x: (x["#"] == "", len(x["#"]), x["#"], x["Net"]))


def unknown_table(st: dict) -> list[dict]:
    """無法判定: kept apart from NONE (NONE = no pull found; here a part the tool cannot read sits on the network)."""
    return [{"Net": _net(r), "原因": r.get("notes", ""), "有畫未上件": r.get("dnp_pulls", ""),
             "出板位置": r.get("connectors", ""), "IC 連接端點": _ends(r), "頁": r.get("page") or ""}
            for r in st.get("rows", []) if r.get("cls") == "無法判定"]


def _state_txt(r: dict) -> str:
    return r.get("cls", "") + (f" ({r['cls_note']})" if r.get("cls_note") else "")


def gpio_table(st: dict) -> list[dict]:
    """Every node with a GPIO-like name: the list-only ones plus those already in the control table (a GPIO that is
    also a WARN stays a WARN, column 已列待確認)."""
    from .checks.netrules import ctrl_name_rx
    toks = st.get("list_tokens") or []
    if not toks:
        return []
    rx = ctrl_name_rx(toks)[0]
    both = [(r, True) for r in st.get("rows", []) if any(rx.search(n.strip()) for n in
                                                          (r.get("nets", "").split(" (via ")[0]).split(","))]
    out = []
    for r, in_tbl in both + [(r, False) for r in st.get("list_rows", [])]:
        out.append({"Net": r.get("key_net", ""), "狀態": _state_txt(r), "電位": r.get("level", ""),
                    "上件上拉": r.get("pull_up", ""), "上件下拉": r.get("pull_down", ""),
                    "有畫未上件": r.get("dnp_pulls", ""), "出板位置": r.get("connectors", ""),
                    "IC 連接端點": _ends(r), "已列待確認": "是" if in_tbl and r.get("grade") == "N1" else "",
                    "node 內 net": r.get("nets", ""), "頁": r.get("page") or ""})
    return sorted(out, key=lambda x: (x["狀態"] != "NONE", x["狀態"], x["Net"]))


def all_table(st: dict) -> list[dict]:
    order = {"NONE": 0, "無法判定": 1, "DIVIDER": 2, "PU": 3, "PD": 4}
    rows = sorted(st.get("rows", []), key=lambda r: (order.get(r.get("cls"), 9), r.get("grade") or "", r.get("key_net") or ""))
    return [{"Net": r.get("key_net", ""), "狀態": _state_txt(r), "分級": r.get("grade", ""), "電位": r.get("level", ""),
             "上件上拉": r.get("pull_up", ""), "上件下拉": r.get("pull_down", ""), "有畫未上件": r.get("dnp_pulls", ""),
             "出板位置": r.get("connectors", ""), "IC 連接端點": _ends(r), "備註": r.get("notes", ""),
             "頁": r.get("page") or ""} for r in rows]


def render(st_mod, st: dict) -> None:
    """Result block: heading, counts, tabs, downloads. st_mod = the streamlit module (passed in, tests use AppTest)."""
    s, cov = st_mod, st.get("cov") or {}
    s.subheader(f"單板：{st.get('label', '')}　　產生：{st.get('generated', '')}")
    if not cov:
        s.warning(st.get("line") or "控制訊號 PU / PD 沒有跑。")
        return
    warn, unk, gpio, full = warn_table(st), unknown_table(st), gpio_table(st), all_table(st)
    m = s.columns(4)
    m[0].metric("已檢查訊號 (node)", cov.get("hit_nodes", 0))
    m[1].metric("待確認 WARN", len(warn))
    m[2].metric("無法判定", len(unk))
    m[3].metric("GPIO 列出", len(gpio))
    conn = ", ".join(f"{k} x{v}" for k, v in (cov.get("connectors") or {}).items()) or "(無)"
    s.caption(f"PU {cov.get('PU', 0)} / PD {cov.get('PD', 0)} / DIVIDER {cov.get('DIVIDER', 0)} / NONE {cov.get('NONE', 0)} / "
              f"無法判定 {cov.get('無法判定', 0)}　|　NONE 分級：出板 N1 {cov.get('N1', 0)}、板內有 IC 端點 N2 {cov.get('N2', 0)}、"
              f"沒有端點 N3 {cov.get('N3', 0)}　|　本次認到的 connector：{conn}")
    t = s.tabs([f"待確認 WARN ({len(warn)})", f"無法判定 ({len(unk)})", f"GPIO ({len(gpio)})", f"全部 ({len(full)})"])
    with t[0]:
        if warn:
            s.caption("第一欄的編號 = 標註線路圖上框旁的 #n，有編號的列「頁」= 標註線路圖 PDF 的頁碼 (沒有編號 = 已由 open-drain "
                      "規則涵蓋，或沒有線路圖 PDF)。"
                      "IC 連接端點：工具不知道哪一支是驅動、哪一支是接收。")
            s.table(warn)
        else:
            s.success("沒有「出板且本板沒有上件上下拉」的控制訊號。")
    with t[1]:
        if unk:
            s.caption("網路上有工具讀不懂的零件 (阻值寫法、電阻陣列等)，不能確認有沒有上下拉；不算「沒有」。請人工看。")
            s.table(unk)
        else:
            s.info("沒有無法判定的訊號。")
    with t[2]:
        if gpio:
            s.caption("名稱含 GPIO 的訊號全部列出現況，不出 WARN (等 GPIO table 才能分級)。「已列待確認」= 同時命中控制字樣且"
                      "在待確認清單裡。")
            s.dataframe(gpio, hide_index=True, width="stretch")
        else:
            s.info("這塊板沒有名稱含 GPIO 的訊號 (或 config netrules.ctrl_pull.list_tokens 是空的)。")
    with t[3]:
        s.dataframe(full, hide_index=True, width="stretch")
    files = [(n, Path(p)) for n, p in st.get("files", []) if Path(p).is_file()]
    if files:
        cols = s.columns(len(files))
        for i, (name, p) in enumerate(files):
            cols[i].download_button(f"下載 {name}", p.read_bytes(), file_name=p.name, key=f"cp_dl_{i}",
                                    mime="application/pdf" if p.suffix == ".pdf" else None)
    if warn and not any(n == "標註線路圖 (PDF)" for n, _ in st.get("files", [])):
        s.caption("沒有標註線路圖：" + ("資料夾裡沒有線路圖 PDF。" if not st.get("has_pdf")
                                    else "待確認的列都已由 open-drain 規則涵蓋，或標註失敗 (見上方警告)。"))
    with s.expander("已知極限 (工具看不到的)"):
        from .report.xlsx_tracker import CTRL_LIMITS
        for x in CTRL_LIMITS:
            s.markdown(f"- {x}")


def run_form(st_mod) -> None:
    """Pick A / B of the main page or any folder, run it, keep the result in session_state[STATE_KEY]."""
    from .cli import SINGLE_PREFIX, write_single
    from .loader import classify, files_in
    from .pipeline import run_single
    from .ui_nav import MAIN_LABEL, PREFS, ui_prefs
    s, prefs = st_mod, ui_prefs()

    def clean(v) -> str:
        return str(v or "").strip().strip('"').strip("'")

    s.caption(f"選一塊板：「{MAIN_LABEL}」頁欄位裡的 A / B，或任何一個 netlist 資料夾 (打完路徑按 Enter)。"
              "資料夾裡有線路圖 PDF 時另出只框待確認 net 名的標註線路圖。")
    cols = s.columns(3)
    picks = []
    for i, side in enumerate(("a", "b")):
        folder, label = clean(prefs.get(f"{side}_dir")), clean(prefs.get(f"{side}_label")) or side.upper()
        if cols[i].button(f"檢查 {label}", key=f"cp_{side}", disabled=not folder,
                          help=folder or f"「{MAIN_LABEL}」頁還沒填 {side.upper()} 路徑"):
            picks.append((folder, label))
    cfolder = cols[2].text_input("其他資料夾", key="cp_dir", placeholder="netlist 資料夾")
    clabel = cols[2].text_input("標籤", key="cp_label", placeholder="例：MB")
    if cols[2].button("檢查這個資料夾", key="cp_custom", disabled=not clean(cfolder)):
        picks.append((clean(cfolder), clean(clabel) or Path(clean(cfolder)).name))
    for folder, label in picks[:1]:
        p = Path(folder)
        if not p.is_dir():
            s.error(f"找不到資料夾: {folder}")
            return
        files = classify(files_in(p))
        if not {"pstxnet", "pstxprt", "pstchip"} <= set(files):
            s.error(f"{folder} 缺 pstxnet / pstxprt / pstchip，不能檢查。")
            return
        out_root = clean(prefs.get("out_dir"))
        out = (Path(out_root) if out_root else PREFS.parent / "out") / f"{SINGLE_PREFIX}{label}"
        with s.spinner(f"解析 {label} ..."):
            try:
                res = run_single(files, label, clean(prefs.get("config")) or None, clean(prefs.get("rail_map")) or None,
                                 clean(prefs.get("i2c_declared")) or None, datasheets_dir=clean(prefs.get("ds_dir")) or None)
                paths = write_single(res, out)
            except Exception as e:  # noqa: BLE001
                s.error(f"檢查失敗: {type(e).__name__}: {e}")
                return
        st = state(res, paths)
        st["issues"] = [(lv, msg) for lv, msg in getattr(res, "input_issues", [])]
        st["warnings"] = [w for w in getattr(res, "warnings", []) if "CTRL_PULL" in w or w.startswith("annotate: single")]
        s.session_state[STATE_KEY] = st
