import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Plus, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { downloadLocal } from "./downloads";
import { applyProfileEdit, type ProfileState } from "./profileStore";
import { defaultOptions, type ProfileResult, type RuleDescription, type RuleEvaluation, type RuleOptions, type RuleProfile } from "./rulePool";
import { builtinName, changeCount, needLabels, newConfirmations, rerunNeeds, ruleImpact, switchesChanged } from "./ruleProfileModel";
import { notifyRuleProfile, type useComparisonRules } from "./useRuleProfile";
import { RuleList } from "./RuleList";
import type { ComparisonSession } from "./types";
import "./comparisonRules.css";

type Rules = ReturnType<typeof useComparisonRules>;
const options: [keyof RuleOptions, string, string?][] = [
  ["include_power", "Power 料（PC、PR、PL、PU、PQ、PD 等電源件）", "總開關 · 關閉時降為 INFO，標示 Power 件"],
  ["power_part_review", "零件與 BOM 變更"],
  ["power_net_review", "接線與電壓檢查"],
  ["tp_review", "測試點（TP）", "關閉後，僅涉及測試點的結果降為 INFO"],
  ["coupon_review", "Coupon（阻抗測試結構）", "關閉後降為 INFO，與 COUPON_NETLIST 自動填入無關"],
  ["gp_keep_warn", "-GP 符號名變更維持 WARN", "關閉後，沒有讀到數值或料號差異的改名降為 INFO，重新比對後生效"],
  ["pc_decouple", "PC 電容算去耦電容", "重新比對後生效"],
  ["protected_power_scope", "不可停用的規則套用到自訂 Power 範圍", "進階 · 0.5.4 以前的結果要重新比對"],
];
/** Hover text of each 比對選項 switch: what on and off do. */
const optionHints: Partial<Record<keyof RuleOptions, string>> = {
  include_power: "開：電源件（位號 PC、PR、PL、PU、PQ、PD 等）的結果照原本的嚴重度列入審查。關：這些結果降為 INFO、標示「Power 件」，不用回覆；BOM 有、線路圖沒有的位置號例外。PJ 連接器、PCIe 插槽、CPU 座、LED、按鈕不算電源件",
  power_part_review: "開：Power 料的零件與 BOM 變更列入審查。關：降為 INFO、標示「Power 件」",
  power_net_review: "開：Power 料的接線與電壓檢查列入審查。關：降為 INFO、標示「Power 件」",
  tp_review: "開：只和測試點有關的結果照常列入審查。關：這些結果降為 INFO",
  coupon_review: "開：阻抗測試結構的結果列入審查。關：降為 INFO；和 COUPON_NETLIST 自動填入無關",
  gp_keep_warn: "開：-GP 符號名變更維持 WARN。關：沒有數值或料號差異的改名降為 INFO；重新比對後生效",
  pc_decouple: "開：PC 開頭的電容算去耦電容。關：不算；重新比對後生效",
  protected_power_scope: "開：不可停用的規則也套用到自訂 Power 範圍。關：不套用；進階設定，0.5.4 以前的比對結果要重新比對才生效",
};
/** What the unsaved changes do to the open comparison, so a switch never looks as if nothing happened. */
function effectText(before: ReturnType<typeof ruleImpact>, impact: ReturnType<typeof ruleImpact>, waiting: string) {
  const lowered = impact.reasons.TP + impact.reasons.Coupon + impact.reasons.Power;
  return [impact.visible !== before.visible && `審查清單 ${before.visible} → ${impact.visible} 筆`, lowered > 0 && `${lowered} 筆降為 INFO`,
    waiting && `「${waiting}」重新比對後才會反映`].filter(Boolean).join("，") || "審查清單筆數不變";
}
const reason = (e: unknown) => e instanceof Error ? e.message : "請重新讀取後再試。";

export function ComparisonRules({ rules, session, canEdit, busy, rerun, setup }: {
  rules: Rules; session?: ComparisonSession; canEdit: boolean; busy: boolean; rerun: (saved?: boolean) => void; setup: () => void;
}) {
  const { request, accountId, state, saved, profile, dirty, error, isAdmin, reload } = rules;
  const [catalog, setCatalog] = useState<RuleDescription>();
  const descriptionCache = useRef<{ request: typeof request; value: RuleDescription }>();
  const [report, setReport] = useState<{ state: ProfileState; data: RuleEvaluation }>();
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [dialog, setDialog] = useState<"new" | "copy" | "switch" | null>(null);
  const [destination, setDestination] = useState<RuleProfile | null>(null);
  const [name, setName] = useState("");
  const [activate, setActivate] = useState(true);
  const [formError, setFormError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const result = session?.result;
  const impact = useMemo(() => result && ruleImpact(result, profile), [result, profile]);
  const before = useMemo(() => result && ruleImpact(result, saved), [result, saved]);
  const needs = useMemo(() => result ? rerunNeeds(result, profile) : [], [result, profile]);
  useEffect(() => {
    if (!state || error || busy) return;
    let ignore = false;
    setFailure("");
    setAgreed(false);
    const cached = descriptionCache.current;
    void Promise.all([cached?.request === request ? cached.value : request<RuleDescription>({ action: "describe" }),
      request<RuleEvaluation>({ action: "evaluate", profile, confirmations: state.confirmations })])
      .then(([description, data]) => {
        if (ignore) return;
        if (!description.rules?.length || !data.effective) throw new Error("比對引擎沒有回傳規則清單。請重新整理網頁再試；使用比對伺服器時，請管理員更新伺服器的引擎。");
        descriptionCache.current = { request, value: description };
        setCatalog(description);
        setReport({ state, data });
      }).catch(e => { if (!ignore) setFailure("讀不到規則或設定組。" + reason(e)); });
    return () => { ignore = true; };
  }, [request, state, profile, error, busy]);

  const act = async (work: () => Promise<void>) => {
    if (working || busy) return;
    setWorking(true); setNotice(""); setFormError("");
    try { await work(); } catch (e) { (dialog ? setFormError : setNotice)(reason(e)); }
    finally { setWorking(false); }
  };
  const commit = async (edit: Parameters<typeof applyProfileEdit>[2], message = "", repeat = false) => {
    if (!mounted.current) return;
    await applyProfileEdit(accountId, state, edit);
    notifyRuleProfile(accountId);
    setDialog(null); setNotice(message);
    if (repeat && mounted.current) rerun();
  };
  const retry = <Button variant="outline" disabled={busy} title={busy ? "比對處理中，完成後才能重新讀取" : "再讀一次規則與設定組"} onClick={() => void reload()}>重新讀取</Button>;
  const back = <Button variant="ghost" disabled={busy} title={busy ? "比對處理中，完成後才能前往" : "到比對檢查的選用設定，可放入規則設定 YAML 等選用檔案"} onClick={setup}>前往選用設定</Button>;
  if (error || failure) return <div className="comparison-section rp-error" role="alert">
    <p>{error || failure}</p><div className="ac-row">{retry}{back}
      {state && canEdit && (state.activeId || state.draft) && <Button variant="outline" disabled={working || busy} title="丟掉還沒儲存的修改，下一次比對改用內建設定"
        onClick={() => void act(() => commit({ draft: null, activeId: null }))}>放棄草稿並改用內建設定</Button>}</div>{notice}</div>;
  if (!state || !catalog || !report) return busy ? <p role="status">比對完成後即可調整規則。</p>
    : <div className="comparison-loading rp-loading" role="status"><span className="comparison-progress-indicator" aria-hidden="true" />
      <div><strong>正在準備比對引擎</strong><p>第一次開啟或重新整理後約需 10 到 20 秒，之後切換頁面不用再等。</p></div></div>;
  const base = state.profiles.find(p => p.profile_id === profile?.profile_id) ?? catalog.builtin;
  const shown = profile ?? catalog.builtin;
  const opts = { ...defaultOptions, ...shown.options };
  const disabled = working || busy || !canEdit || report.state !== state;
  const evaluation = report.data;
  const { summary, unconfirmed } = evaluation;
  const newly = newConfirmations(base, shown, evaluation);
  const changes = changeCount(base, shown);
  const confirm = !!(unconfirmed.length || newly.length);
  const reruns = (next: RuleProfile) => !!result && (switchesChanged(saved, next) || rerunNeeds(result, next).length > 0);
  const repeat = reruns(shown);
  const waiting = needLabels(needs);
  const newName = (mode: "copy" | "new") => {
    setName(""); setFormError(""); setDialog(mode); setActivate(true);
  };
  const update = (next: ProfileResult) => commit({
    activeId: state.activeId, draft: changeCount(base, next.profile) ? next.profile : null,
  }, next.note);
  const select = (next: RuleProfile | null) => {
    setDestination(next); setDialog("switch"); setFormError("");
  };
  const save = async (copy: boolean, empty = false) => {
    const title = name.trim();
    if (copy && (!title || [builtinName, catalog.builtin.name, ...state.profiles.map(p => p.name)].includes(title)))
      throw new Error("請填寫尚未使用的設定組名稱。");
    const now = new Date().toISOString().slice(0, 19);
    const next: RuleProfile = copy ? { ...(empty ? catalog.builtin : shown), name: title, type: "personal",
      description: "", profile_id: "p-" + crypto.randomUUID().replaceAll("-", "").slice(0, 12), revision: 1,
      catalog_version: catalog.catalogVersion, created_at: now, updated_at: now }
      : { ...shown, revision: shown.revision + 1, updated_at: now };
    const validated = await request<ProfileResult>({ action: "validate", profile: next, confirm: true });
    const use = !copy || activate;
    await commit({ save: validated.profile, activeId: use ? next.profile_id : state.activeId,
      draft: empty && !use ? state.draft : null, confirmations: validated.confirmations },
    "已儲存「" + next.name + "」" + (use ? "，下一次比對會用這組。" : "，使用中的設定組不變。"),
    use && reruns(next));
  };
  const importFile = async (input: File) => {
    if (input.size > 2 * 1024 * 1024) throw new Error("設定組超過 2 MiB，請選擇其他 JSON 檔案。");
    const imported = await request<ProfileResult>({ action: "import", profile: await input.text(),
      existingNames: [catalog.builtin.name, builtinName, ...state.profiles.map(p => p.name)] });
    const extra = imported.profile._unknown ?? [];
    await commit({ save: imported.profile, activeId: state.activeId, draft: state.draft },
      "已匯入「" + imported.profile.name + "」，請從設定組選取。比對選項已恢復預設值，涵蓋缺口需重新確認。"
      + (imported.note ? "原檔的強制開啟未帶入。" : "") + (extra.length ? "已略過未知規則 " + extra.join("、") : ""));
  };
  const exportFile = async () => {
    const output = await request<ProfileResult>({ action: "export", profile: shown });
    downloadLocal(JSON.stringify(output.profile, null, 2), "AutoCheck_rule_profile_" + shown.profile_id + ".json", "application/json");
    setNotice("已匯出「" + rules.name + "」" + (dirty ? "，含畫面上的修改。" : "。"));
  };
  const next = dialog === "switch" ? destination : dialog === "new" ? catalog.builtin : shown;
  const willRun = (dialog === "switch" || activate) && reruns(next ?? catalog.builtin);
  const runReason = [switchesChanged(saved, next) && "測試點或 Coupon", result && needLabels(rerunNeeds(result, next))].filter(Boolean).join("、");
  const confirmCopy = dialog === "copy" && !!(evaluation.gaps.length || newly.length);
  return <section className="rp" aria-label="規則設定">
    <div className="ac-row rp-top">
      <label>設定組 <select aria-label="設定組" title={disabled && !canEdit ? "這個帳號只能檢視，不能切換設定組" : "切換下一次比對要用的規則設定組；切換前會請你確認"} disabled={disabled} value={shown.type === "builtin" ? "" : shown.profile_id}
        onChange={e => select(state.profiles.find(p => p.profile_id === e.target.value) ?? null)}>
        <option value="">{builtinName}</option>
        {state.profiles.map(p => <option key={p.profile_id} value={p.profile_id} disabled={!isAdmin && p.options?.dev_unlock}>{p.name}</option>)}
      </select></label>
      {dirty && <strong className="rp-confirm" title="畫面上的開關改過了但還沒儲存；按下方「儲存」或「另存新設定組」保留">未儲存</strong>}
      <Button variant="outline" disabled={disabled} title={!canEdit ? "這個帳號只能檢視，不能新增設定組" : "從內建的開關建立一組新的規則設定組並命名"} onClick={() => newName("new")}><Plus />新增</Button>
      <Button variant="outline" disabled={disabled} title={!canEdit ? "這個帳號只能檢視，不能匯入設定組" : "讀入別人匯出的設定組 JSON，加進設定組清單"} onClick={() => file.current?.click()}><Upload />匯入</Button>
      <input type="file" hidden ref={file} accept=".json,application/json" aria-label="匯入設定組 JSON"
        onChange={e => { const input = e.target.files?.[0]; e.target.value = ""; if (input) void act(() => importFile(input)); }} />
      <Button variant="outline" disabled={working || busy || report.state !== state} title="把目前這組（含畫面上的修改）存成 JSON，可給別人匯入" onClick={() => void act(exportFile)}><Download />匯出</Button>
      <div className="rp-totals"><span title="引擎共有幾條檢查規則">規則 {summary.total}</span><strong title="結果會出現在審查清單的規則條數">列入審查 {summary.enabled}</strong><span title="這組設定關掉的規則條數；檢查照常執行，只是結果不列入審查">這組隱藏 {summary.hidden}</span>
        <span title="被規則設定 YAML 關閉的規則條數，只有管理員能改">設定檔已關閉 {Object.values(evaluation.effective).filter(e => e.setting === "yaml_off").length}</span></div>
    </div>
    {notice && <p role="status" className="rp-warning">{notice}</p>}
    <div className="rp-grid">
      <div className="rp-options comparison-section">
        <h3>比對選項</h3><p className="ac-muted">開啟就列入審查，跟著設定組一起儲存</p>
        {options.map(([key, label, hint]) => {
          const child = key.startsWith("power_");
          const locked = catalog.lockedOptions[key];
          const optionHint = locked ? `${label}：${locked}` : child && !opts.include_power ? `先打開「Power 料」總開關，才能調整「${label}」` : optionHints[key];
          return <label key={key} className={child ? "rp-child" : ""} title={optionHint}>
            <Switch title={optionHint} checked={key === "protected_power_scope" ? opts[key] !== "custom" : !!opts[key]}
              aria-label={label} disabled={disabled || !!locked || (child && !opts.include_power)}
              onCheckedChange={on => void act(async () => update(await request<ProfileResult>({ action: "validate",
                profile: { ...shown, options: { ...opts, [key]: key === "protected_power_scope" ? on ? "default" : "custom" : on } } })))} />
            <span>{label}{(locked || hint) && <small>{locked || hint}</small>}</span>
          </label>;
        })}
        <div className="rp-impact" aria-live="polite">
          <h3>對審查清單的影響</h3>
          {session && <p>{session.projectName}</p>}
          {impact ? <><strong>顯示 {impact.visible}／{impact.total} 筆</strong>
            <p>規則隱藏 {impact.reasons.rule}{impact.reasons.power > 0 && ` · Power 料 ${impact.reasons.power}`} · 設定檔關閉 {impact.reasons.yaml_off}</p>
            <p>降為 INFO 測試點 {impact.reasons.TP} · Coupon {impact.reasons.Coupon} · Power 件 {impact.reasons.Power}</p></> : <p>完成雙板比對後可查看影響筆數。</p>}
          {result && !result.engine051 && <p>這份是舊版引擎的結果，當時沒有列出的項目要重新比對才看得到。</p>}
          <p>關閉規則只隱藏結果，檢查照常執行。含回覆 Excel 跟著目前設定，隱藏的列寫「不適用」、不算進統計。PDF 與原始報表須重新比對。</p>
          <p>{isAdmin ? "管理員可調整不可停用的規則與強制開啟設定。" : "不可停用的規則與設定檔已關閉的開關僅限管理員調整。"}</p>
          {back}
        </div>
      </div>
      <RuleList catalog={catalog} evaluation={evaluation} profile={shown} counts={impact?.counts} newly={newly}
        waiting={needs.flatMap(n => n.switch ?? [])}
        disabled={disabled} isAdmin={isAdmin}
        flip={(rule, turnOn) => void act(async () => update(await request<ProfileResult>({ action: "force_step", profile: shown, rule, turnOn })))}
        cancel={key => void act(async () => update(await request<ProfileResult>({ action: "force_cancel", profile: shown, switch: key })))} />
    </div>
    <footer className="ac-row comparison-section">
      <strong>{dirty ? "改了 " + changes + " 項" : "下一次比對使用「" + rules.name + "」"}</strong>
      {confirm && <label title="關掉這些規則後，報告會寫出哪些範圍沒有列入審查；勾選後才能儲存"><input type="checkbox" title="勾選表示你了解這些範圍不會列入審查" checked={agreed} disabled={disabled} onChange={e => setAgreed(e.target.checked)} />我了解這些範圍不會列入審查，報告會寫出來</label>}
      {(dirty || waiting) && <span className="ac-muted" role="status">{!impact ? "下次比對會使用這份草稿" : dirty ? effectText(before, impact, waiting) : `「${waiting}」重新比對後才會反映`}</span>}
      <div className="ac-row">
        {waiting && <Button variant="outline" disabled={disabled || confirm} title={confirm ? "先勾選上方的確認，才能重新比對" : `用同一批檔案重新比對，讓「${waiting}」生效`} onClick={() => rerun(false)}>重新比對</Button>}
        <Button variant="outline" disabled={disabled || !dirty} title={!dirty ? "目前沒有未儲存的修改" : "把開關恢復成這組設定上次儲存的樣子"} onClick={() => void act(() => commit({ activeId: state.activeId, draft: null }, "已放棄修改。"))}>放棄修改</Button>
        <Button variant={shown.type === "builtin" ? "default" : "outline"} disabled={disabled || (confirm && !agreed)} title={confirm && !agreed ? "先勾選左邊的「我了解…」才能儲存" : "把畫面上的開關存成一組新的設定組並命名"} onClick={() => newName("copy")}>另存新設定組</Button>
        {shown.type !== "builtin" && <Button disabled={disabled || (!dirty && !confirm) || (confirm && !agreed)}
          title={confirm && !agreed ? "先勾選左邊的「我了解…」才能儲存" : !dirty && !confirm ? "目前沒有要儲存的修改" : repeat ? "儲存這組設定，並用同一批檔案重新比對讓它生效" : "把畫面上的修改存回這組設定"}
          onClick={() => void act(() => save(false))}>{repeat ? "儲存並重新比對" : "儲存"}</Button>}
      </div>
    </footer>
    <Dialog open={!!dialog} onOpenChange={open => { if (!open && !working) setDialog(null); }}>
      <DialogContent className="rp-dialog">
        <DialogHeader><DialogTitle>{dialog === "switch" ? "切換設定組" : dialog === "new" ? "新增設定組" : "另存新設定組"}</DialogTitle>
          <DialogDescription>{dialog === "switch" ? "下一次比對改用「" + (destination?.name ?? builtinName) + "」。"
            : dialog === "new" ? "從內建的開關設定開始。" : "儲存目前畫面上的開關與規則。"}</DialogDescription></DialogHeader>
        {dialog !== "switch" && <><label>名稱（1 到 60 個字）<Input title="新設定組的名字，不能和現有的重複" maxLength={60} value={name} onChange={e => setName(e.target.value)} /></label>
          <label><input type="checkbox" title="勾選：下一次比對改用這組。不勾：只儲存，使用中的設定組不變" checked={activate} onChange={e => setActivate(e.target.checked)} />下一次比對使用這組</label></>}
        {dirty && (dialog === "switch" || (dialog === "new" && activate)) && <p className="rp-confirm">切換會放棄目前未儲存的修改。</p>}
        {confirmCopy && !confirm && <label><input type="checkbox" title="勾選表示你了解這些範圍不會列入審查；勾選後才能另存" checked={agreed} onChange={e => setAgreed(e.target.checked)} />我了解畫面列出的涵蓋缺口，這些範圍不會列入審查。</label>}
        {willRun && <p className="rp-confirm">「{runReason}」重新比對後才會完整更新，將重新比對「{session.projectName}」。若原檔不在此頁，需允許讀取或重選檔案。</p>}
        {formError && <p role="alert">{formError}</p>}
        <div className="ac-row"><Button variant="outline" disabled={working} title="關閉視窗，不做任何變更" onClick={() => setDialog(null)}>取消</Button>
          <Button disabled={disabled || (confirmCopy && !agreed)} title={dialog === "switch" ? "改用選的設定組" + (willRun ? "，並重新比對" : "") : "用上面的名稱儲存設定組" + (willRun ? "，並重新比對" : "")} onClick={() => void act(() => dialog === "switch"
            ? commit({ activeId: destination?.profile_id ?? null, draft: null }, "已切換設定組。", willRun)
            : save(true, dialog === "new"))}>{dialog === "switch" ? "確定切換" : dialog === "new" ? "建立" : "另存"}{willRun && "並重新比對"}</Button></div>
      </DialogContent>
    </Dialog>
  </section>;
}
