import { useEffect, useRef, useState } from "react";
import { LockKeyhole, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { replaceWorkspaceHistory } from "@/lib/workspaceHistory";
import type { RuleDescription, RuleEvaluation, RuleProfile } from "./rulePool";

function readQuery() {
  const params = new URLSearchParams(window.location.search);
  return { search: params.get("ruleSearch") ?? "", categories: params.getAll("ruleCategory") };
}

export function RuleList({ catalog, evaluation, profile, counts, disabled, isAdmin, flip, cancel, newly, waiting = [] }: {
  catalog: RuleDescription; evaluation: RuleEvaluation; profile: RuleProfile;
  counts?: Map<string, number>; disabled: boolean; isAdmin: boolean; newly: string[];
  /** Config switches that are forced on here and were off in the stored run. */
  waiting?: string[];
  flip: (rule: string, turnOn: boolean) => void; cancel: (key: string) => void;
}) {
  const [{ search, categories }, setQuery] = useState(readQuery);
  useEffect(() => {
    const restore = () => setQuery(readQuery());
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const update = (value: string, selected: string[]) => {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set("ruleSearch", value); else url.searchParams.delete("ruleSearch");
    url.searchParams.delete("ruleCategory");
    for (const cat of selected) url.searchParams.append("ruleCategory", cat);
    replaceWorkspaceHistory(url);
    setQuery(readQuery());
  };
  const toggle = (cat: string) => update(search, categories.includes(cat) ? categories.filter(x => x !== cat) : [...categories, cat]);
  const { effective, gaps, needs_confirm } = evaluation;
  const query = search.trim().toLowerCase();
  const name = (id: string) => catalog.rules.find(r => r.id === id)?.name || id;
  const enabled = (id: string) => effective[id].setting === "enabled";
  const groups = Object.entries(catalog.categories).map(([key, label]) => {
    const rules = catalog.rules.filter(r => r.category === key);
    return { key, label, rules, matching: rules.filter(r => [r.id, r.name, r.help].some(x => x.toLowerCase().includes(query))) };
  });
  const visible = groups.filter(g => (!categories.length || categories.includes(g.key)) && g.matching.length);
  const warnings = gaps.length + newly.length > 0;
  const results = useRef<HTMLDivElement>(null);
  const filters = JSON.stringify([search, categories]);
  useEffect(() => { if (results.current) results.current.scrollTop = 0; }, [filters, warnings]);
  return <>
    <div className="rp-categories comparison-section">
      <Input type="search" aria-label="搜尋規則" placeholder="搜尋規則" value={search} onChange={e => update(e.target.value, categories)} />
      <div className="rp-category-list" role="group" aria-label="規則分類">
        <Button variant="ghost" aria-pressed={!categories.length} onClick={() => update(search, [])}>全部<span>{evaluation.summary.enabled}／{catalog.rules.length}</span></Button>
        {groups.map(g => <Button key={g.key} variant="ghost" aria-pressed={categories.includes(g.key)} onClick={() => toggle(g.key)}>
          {g.label}<span>{g.rules.filter(r => enabled(r.id)).length}／{g.rules.length}</span></Button>)}
      </div>
    </div>
    <div className="rp-results comparison-section" ref={results}>
      {warnings && <div className="rp-warning" role="status">
        {gaps.length > 0 && <><strong>涵蓋缺口</strong>{gaps.map(g => <p key={g.id}>{g.gap}（{g.rules.map(name).join("、")}）</p>)}</>}
        {newly.length > 0 && <><strong>關閉前請確認</strong>{newly.map(id => <p key={id}>{name(id)} {needs_confirm[id].join("、")}</p>)}</>}
      </div>}
      {profile.force_on?.map(key => <div key={key} className="rp-warning ac-row">
        <span>強制開啟 · {catalog.switches[key]?.rules.map(name).join("、") || key}{waiting.includes(key) && "（重新比對後才有結果）"}</span>
        <Button variant="outline" disabled={disabled || !isAdmin} onClick={() => cancel(key)}>取消強制</Button>
      </div>)}
      <div className="rp-list-top">
        {(categories.length > 0 || search) && <div className="ac-row rp-chips">
          {search && <Button variant="secondary" onClick={() => update("", categories)}>搜尋「{search}」<X /></Button>}
          {[...new Set(categories)].map(cat => <Button key={cat} variant="secondary" onClick={() => toggle(cat)}>分類「{catalog.categories[cat] || cat}」<X /></Button>)}
          <Button variant="ghost" onClick={() => update("", [])}>全部清除</Button>
        </div>}
        <div className="rp-heading"><span>列入審查</span><span>規則名稱與代號</span><span>上次比對</span></div>
      </div>
      {!visible.length && <p className="rp-empty">目前篩選條件沒有符合的規則</p>}
      {visible.map(g => <section key={g.key}><h3>{g.label}</h3>
        {g.matching.map(rule => {
          const e = effective[rule.id];
          const off = e.setting === "yaml_off";
          const protectedRule = e.policy === "protected";
          const forced = profile.force_on?.includes(rule.switch);
          const locked = !isAdmin && (protectedRule || off || forced);
          const count = counts?.get(rule.id) || 0;
          return <div className="rp-rule" key={rule.id}>
            <Switch aria-label={rule.name} title={locked ? "只有管理員能調整" : rule.name} disabled={disabled || locked}
              checked={enabled(rule.id)} onCheckedChange={on => flip(rule.id, on)} />
            <details>
              <summary><span>{rule.name}</span> <code>{rule.id}</code>
                {protectedRule && <small className="rp-protected">{locked && <LockKeyhole />}不可停用{isAdmin && "（管理員可調整）"}</small>}
                {!protectedRule && !!needs_confirm[rule.id]?.length && <small className="rp-confirm">關閉須確認</small>}
                {off && <small>設定檔已關閉 · {e.by}</small>}
                {forced && <small className="rp-confirm">{e.force ? "強制開啟" : "強制開啟未生效"}</small>}
              </summary>
              <p>{rule.help}</p>
              {!!needs_confirm[rule.id]?.length && <p>關閉前請注意 {needs_confirm[rule.id].join("、")}</p>}
            </details>
            <span className={count ? "rp-count" : "ac-muted"}>{forced && waiting.includes(rule.switch) ? "待重跑" : counts ? count + " 筆" : "—"}</span>
          </div>;
        })}
      </section>)}
    </div>
  </>;
}
