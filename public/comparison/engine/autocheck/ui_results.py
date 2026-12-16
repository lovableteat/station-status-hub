"""Main page 檢查結果 table (owner 2026-12-03 round 2: RD wording everywhere, filters as clickable options).

Pure helpers (result_rows / counts) are tested directly; render(st, res) only draws. Text comes from wording_zh
(same 說明 / 細節 as the Excel tracker and the review page); the tool's own text stays available under 原文.
"""
from __future__ import annotations

from collections import Counter

from . import wording_zh as W

SEV_ORDER = {"ERROR": 0, "WARN": 1, "INFO": 2}
SEVS = ["ERROR", "WARN", "INFO"]
STATUSES = ["NEW", "CHANGE", "EXISTING"]


def result_rows(findings, cfg: dict | None) -> list[dict]:
    """One dict per finding, sorted 請修改 > 請確認 > 備查, then severity, then page. Keys: display columns + _f."""
    out = []
    for f in findings:
        tag, title, detail = W.display(f, cfg)
        out.append({"標籤": tag, "嚴重度": f"{f.severity} {W.SEV_SHORT.get(f.severity, '')}".strip(),
                    "狀態": W.STATUS_SHORT.get(f.status, f.status), "頁": f.page, "說明": title,
                    "RefDes": ", ".join(f.refdes[:8]) + (f" 等 {len(f.refdes)} 顆" if len(f.refdes) > 8 else ""),
                    "規則": W.rule_name(f.rule), "_detail": detail, "_f": f})
    out.sort(key=lambda r: (W.TAG_ORDER.get(r["標籤"], 3), SEV_ORDER.get(r["_f"].severity, 3), r["頁"] or 999))
    return out


def counts(findings) -> tuple[Counter, Counter]:
    return Counter(f.severity for f in findings), Counter(f.status for f in findings)


def render(st, res) -> None:
    st.subheader("檢查結果")
    sev_n, st_n = counts(res.findings)
    f1, f2 = st.columns(2)
    sev = f1.pills("嚴重度（點選加入或取消）", SEVS, selection_mode="multi", default=["ERROR", "WARN"],
                   format_func=lambda s: f"{s} {W.SEV_SHORT[s]} ({sev_n[s]})", key="res_sev") or []
    status = f2.pills("狀態（點選加入或取消）", STATUSES, selection_mode="multi", default=["NEW", "CHANGE"],
                      format_func=lambda s: f"{W.STATUS_SHORT[s]} {s} ({st_n[s]})", key="res_status") or []
    st.caption("標籤：【請修改】證據充分，要改線路或文件；【請確認】工具無法判定，請 RD 看一下；【備查】看過就好，不必回覆。"
               "嚴重度是風險高低，標籤是要不要動作，兩者分開看。提示 (INFO) 不等於沒問題。")
    rows = [r for r in result_rows(res.findings, res.cfg) if r["_f"].severity in sev and r["_f"].status in status]
    if not rows:
        if res.findings:
            st.info(f"目前的篩選沒有結果。全部共 {len(res.findings)} 筆："
                    + "、".join(f"{W.SEV_SHORT[s]} {sev_n[s]}" for s in SEVS if sev_n[s]) + "；"
                    + "、".join(f"{W.STATUS_SHORT[s]} {st_n[s]}" for s in STATUSES if st_n[s])
                    + "。請點上面的按鈕把它們加進來。")
        else:
            st.success("這次沒有任何檢查結果。")
        return
    show = [{k: v for k, v in r.items() if not k.startswith("_")} for r in rows]
    # the table key follows the filters: a row picked under another filter must not survive into a shorter table
    # (2026-12-03 owner screenshot: IndexError after INFO was switched off with row 3 selected)
    ev = st.dataframe(show, hide_index=True, on_select="rerun", selection_mode="single-row",
                      key="res_table_" + "_".join(sev) + "__" + "_".join(status),
                      column_config={"標籤": st.column_config.TextColumn(width=70),
                                     "嚴重度": st.column_config.TextColumn(width=90),
                                     "狀態": st.column_config.TextColumn(width=80),
                                     "頁": st.column_config.NumberColumn(width=45),
                                     "說明": st.column_config.TextColumn(width="large"),
                                     "RefDes": st.column_config.TextColumn(width="small"),
                                     "規則": st.column_config.TextColumn(width="medium")})
    sel = [i for i in (getattr(getattr(ev, "selection", None), "rows", []) or []) if 0 <= i < len(rows)]
    if not sel:
        st.caption(f"共 {len(rows)} 筆。點表格最左邊勾選一列，下面會顯示細節。")
        return
    r = rows[sel[0]]
    f = r["_f"]
    with st.container(border=True):
        st.markdown(f"**{('【' + r['標籤'] + '】') if r['標籤'] else ''}{r['說明']}**")
        st.caption(f"{r['嚴重度']}｜{r['狀態']}｜第 {f.page or '?'} 頁｜{r['規則']}")
        if "\n項目｜舊版｜新版\n" in (r["_detail"] or ""):
            gp_cards(st, r["_detail"])      # design D+: one bordered card per downgraded -GP part
        else:
            st.text(r["_detail"] or "（沒有細節）")
        with st.expander("工具原文（給工具維護者）"):
            st.text(f"ID {f.id}　規則 {f.rule}\n{f.title}\n{f.detail}")


def _md_cell(x: str) -> str:
    for ch in "\\|*_$~`[]<>#":
        x = x.replace(ch, "\\" + ch)
    return x or "-"


def gp_cards(st, detail: str) -> None:
    """Detail text of -GP rows (wording_zh._gp_card): text before the first card as text, then each card in a bordered
    container with its old / new lines as a markdown table. Text is the tool's own: escaped, never interpreted."""
    blocks = detail.split("\n\n")
    for blk in blocks:
        lines = blk.split("\n")
        if len(lines) >= 3 and lines[1] == "項目｜舊版｜新版":
            with st.container(border=True):
                st.markdown(f"**{_md_cell(lines[0])}**")
                tab = [ln.split("｜") for ln in lines[2:] if ln.count("｜") == 2]
                rest = [ln for ln in lines[2:] if ln.count("｜") != 2]
                st.markdown("| 項目 | 舊版 | 新版 |\n|---|---|---|\n"
                            + "\n".join(f"| {_md_cell(a)} | {_md_cell(b)} | {_md_cell(c)} |" for a, b, c in tab))
                for ln in rest:
                    st.caption(_md_cell(ln))
        else:
            st.text(blk)
