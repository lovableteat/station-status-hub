import { Fragment, useEffect, useRef } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CIRCUIT_CHECK_PRINCIPLES, CIRCUIT_CHECK_RULES, CIRCUIT_CHECK_RULES_VERSION, CIRCUIT_CHECK_STEPS, CIRCUIT_DECISION_LABELS, CIRCUIT_DECISION_ORDER, CIRCUIT_FAILURES, CIRCUIT_PAGE_RESULTS,
  CIRCUIT_SEVERITY, CIRCUIT_SEVERITY_ORDER,
} from "./circuitCheckRules";
import "./circuitPdfMarks.css";

/**
 * 檢查規則 (2026-12-02, owner: 「規則一定要非常的明確怎麼操作怎麼檢查」): 線路比對檢查規範 as the people who check read it,
 * from the same list the comparison, the AI prompt and the report use. Opened at a rule when one is chosen from a finding.
 */
export function CircuitCheckRulesView({ focus, onBack }: { focus?: string; onBack: () => void }) {
  const view = useRef<HTMLElement>(null);
  useEffect(() => {
    const target = focus ? view.current?.querySelector<HTMLElement>(`[data-rule="${focus}"]`) : view.current;
    target?.scrollIntoView({ block: "start" });
    (target?.querySelector<HTMLElement>("h4") ?? view.current?.querySelector<HTMLElement>("h3"))?.focus({ preventScroll: true });
  }, [focus]);
  const failures = [...new Set(Object.values(CIRCUIT_FAILURES))];
  let group = "";
  return <section ref={view} className="circuit-check-rules" aria-label="檢查規則">
    <header>
      <Button type="button" variant="outline" title="回到這一頁的比對結果" onClick={onBack}><ArrowLeft aria-hidden="true" />返回比對結果</Button>
      <div><h3 tabIndex={-1}>線路比對檢查規範 {CIRCUIT_CHECK_RULES_VERSION}</h3><p>網站的本機比對、任何 AI 模型和下載的報告都照這份規則檢查；嚴重度由程式依規則判定。</p></div>
    </header>
    <section aria-labelledby="circuit-rules-levels">
      <h4 id="circuit-rules-levels" tabIndex={-1}>嚴重度與顏色</h4>
      <ul className="circuit-check-rules-levels">{CIRCUIT_SEVERITY_ORDER.map(level => <li key={level}>
        <span className="circuit-severity" data-severity={level}>{CIRCUIT_SEVERITY[level].symbol && <b aria-hidden="true">{CIRCUIT_SEVERITY[level].symbol}</b>}{CIRCUIT_SEVERITY[level].label}</span>
        <i aria-hidden="true" className="circuit-severity-swatch" data-severity={level} />
        <p>{CIRCUIT_SEVERITY[level].meaning}<strong>{CIRCUIT_SEVERITY[level].action}</strong></p>
      </li>)}</ul>
      <p className="circuit-check-rules-note">每一項的判定：{CIRCUIT_DECISION_ORDER.map(decision => CIRCUIT_DECISION_LABELS[decision]).join("、")}，點圖上的框就能直接選、直接寫備註。紅色只給必須馬上修正的項目，必須檢查、需要判斷與參考都是灰色；判定「{CIRCUIT_DECISION_LABELS.confirmed}」的在圖上變成紅色（參考項目除外），編號後加「✓」；選了「{CIRCUIT_DECISION_LABELS.pending}」的編號後加「待」；判定「{CIRCUIT_DECISION_LABELS.dismissed}」的在圖上變成綠色（已看過），不算在數量裡。</p>
    </section>
    <section aria-labelledby="circuit-rules-steps">
      <h4 id="circuit-rules-steps" tabIndex={-1}>操作流程</h4>
      <ol>{CIRCUIT_CHECK_STEPS.map(step => <li key={step}>{step}</li>)}</ol>
    </section>
    <section aria-labelledby="circuit-rules-list">
      <h4 id="circuit-rules-list" tabIndex={-1}>規則</h4>
      <div className="circuit-check-rules-list">{CIRCUIT_CHECK_RULES.map(rule => {
        const heading = rule.group !== group ? rule.group : ""; group = rule.group;
        return <Fragment key={rule.id}>{heading && <h5>{heading}</h5>}<article data-rule={rule.id} data-focused={focus === rule.id || undefined}>
          <h4 tabIndex={-1}><span className="circuit-check-rules-id">{rule.id}</span>{rule.name}{rule.level && <span className="circuit-severity" data-severity={rule.level}>{CIRCUIT_SEVERITY[rule.level].short}</span>}</h4>
          <p><strong>檢查什麼</strong>{rule.what}</p>
          <div><strong>怎麼查</strong><ul>{rule.how.map(step => <li key={step}>{step}</li>)}</ul></div>
          <p><strong>嚴重度</strong>{rule.levels}</p>
        </article></Fragment>;
      })}</div>
    </section>
    <section aria-labelledby="circuit-rules-pages">
      <h4 id="circuit-rules-pages" tabIndex={-1}>各頁結果怎麼看</h4>
      <dl className="circuit-check-rules-pairs">{CIRCUIT_PAGE_RESULTS.map(([name, meaning]) => <div key={name}><dt>{name}</dt><dd>{meaning}</dd></div>)}</dl>
    </section>
    <section aria-labelledby="circuit-rules-failures">
      <h4 id="circuit-rules-failures" tabIndex={-1}>比對失敗時怎麼看</h4>
      <dl className="circuit-check-rules-pairs">{failures.map(item => <div key={item.title + item.why}><dt>{item.title}<small data-action={item.action}>{item.action}</small></dt><dd>{item.why} {item.steps.join(" ")}</dd></div>)}</dl>
    </section>
    <section aria-labelledby="circuit-rules-principles">
      <h4 id="circuit-rules-principles" tabIndex={-1}>原則</h4>
      <ul>{CIRCUIT_CHECK_PRINCIPLES.map(line => <li key={line}>{line}</li>)}</ul>
    </section>
    <footer><Button type="button" variant="outline" title="回到這一頁的比對結果" onClick={onBack}><ArrowLeft aria-hidden="true" />返回比對結果</Button></footer>
  </section>;
}
