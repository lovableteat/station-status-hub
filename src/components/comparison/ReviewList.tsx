import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { groups, layout, memberOf, rdOf, topSev, tri } from "./refdesGroups";
import { findTargets } from "./reviewBoard";
import type { ComparisonSession, TrackRow } from "./types";

/** `done` runs after a jump that had one answer, so a sheet holding this box can close. */
export function ReviewJump({ all, pick, done }: { all: TrackRow[]; pick: (key: string) => boolean | void; done?: () => void }) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [index, setIndex] = useState(0);
  const { keys, candidates } = useMemo(() => findTargets(all, search), [all, search]);
  const go = (text: string) => {
    setQuery(text); setSearch(text.trim()); setIndex(0);
    const found = findTargets(all, text).keys;
    if (found.length && pick(found[0]) !== false && found.length === 1) done?.();
  };
  const step = (i: number) => { setIndex(i); pick(keys[i]); };
  return <form className="rv-jump" onSubmit={e => { e.preventDefault(); go(query); }}>
    <Input aria-label="跳到項目" placeholder="#編號或 RefDes" value={query} onChange={e => { setQuery(e.target.value); setSearch(""); }} />
    {(!search || keys.length === 1) && <Button variant="outline" type="submit">跳轉</Button>}
    {search && keys.length !== 1 && <div className="rv-match" role="status">
      {candidates.length ? <select aria-label="候選零件" value="" onChange={e => go(e.target.value)}>
        <option disabled value="">選擇零件（{candidates.length}）</option>{candidates.map(c => <option key={c}>{c}</option>)}</select>
        : keys.length ? <><Button variant="ghost" type="button" aria-label="上一個符合" title="上一個符合" onClick={() => step((index + keys.length - 1) % keys.length)}><ChevronLeft /></Button>
          {index + 1}／{keys.length}<Button type="button" variant="ghost" aria-label="下一個符合" title="下一個符合" onClick={() => step((index + 1) % keys.length)}><ChevronRight /></Button></>
          : "找不到"}
      <Button type="button" aria-label="關閉跳轉結果" variant="ghost" onClick={() => setSearch("")}><X /></Button>
    </div>}
  </form>;
}

export function ReviewList({ session, rows, numbers, checked, toggle, current, pick, busy }: {
  session: ComparisonSession; rows: TrackRow[]; numbers: Map<string, number>; checked: Set<string>; toggle: (keys: string[]) => void;
  current: string; pick: (key: string) => void; busy: boolean;
}) {
  const groupRows = useMemo(() => rows.map(row => ({ ...row, n: numbers.get(row.key)! })), [rows, numbers]);
  const grouped = useMemo(() => groups(groupRows, 2), [groupRows]);
  const byKey = useMemo(() => new Map(groupRows.map(r => [r.key, r])), [groupRows]);
  const rd = memberOf(grouped)[current];
  const [expanded, setExpanded] = useState(new Set<string>());
  const selected = useRef<HTMLTableRowElement>(null);
  const table = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (rd) setExpanded(prev => new Set(prev).add(rd));
  }, [rd, current]);
  useEffect(() => {
    const el = selected.current, scroller = table.current;
    if (!el || !scroller) return;
    const y = el.offsetTop - scroller.scrollTop;
    if (y < 36 || y + el.offsetHeight > scroller.clientHeight) scroller.scrollTop = el.offsetTop - scroller.clientHeight / 2;
  }, [current, expanded, rows]);
  const entries = layout(groupRows, grouped, expanded);
  return <div className="rv-table" ref={table}>
    <table><thead><tr><th><span className="sr-only">勾選</span></th><th>#</th><th>嚴重度</th><th>RefDes</th><th>說明</th><th>處置</th></tr></thead>
      <tbody>{entries.map(([id, kind]) => {
        const group = kind === "group", label = group ? rdOf(id) : "";
        const keys = group ? grouped[label] : [id];
        const kids = keys.map(key => byKey.get(key)!);
        const item = kids[0], state = tri(keys, checked);
        const title = group ? keys.length + " 筆，未填 " + keys.filter(k => !session.replies[k]?.disp).length : (item.wording ?? item).title;
        const refs = group ? label : item.refdes.join(", ") || "—";
        const open = expanded.has(label);
        const action = () => {
          if (!group) return pick(id);
          const next = new Set(expanded);
          if (open) next.delete(label); else next.add(label);
          setExpanded(next);
        };
        return <tr key={id} ref={current === id ? selected : undefined} data-current={current === id} data-kind={kind}
          onClick={() => { if (!busy) action(); }}>
          <td onClick={e => e.stopPropagation()}><label><input type="checkbox" aria-label={"勾選" + (group ? label + " 整組" : " #" + item.n)}
            checked={state === "all"} ref={el => { if (el) el.indeterminate = state === "some"; }} disabled={busy} onChange={() => toggle(keys)} /></label></td>
          <td><button type="button" disabled={busy} aria-expanded={group ? open : undefined} aria-label={group ? label + " 群組" : "查看 #" + item.n}>
            {group ? open ? <ChevronDown /> : <ChevronRight /> : "#" + item.n}</button></td>
          <td><span className={"rv-level is-" + topSev(kids).toLowerCase()}>{topSev(kids)}</span></td>
          <td title={refs}>{kind === "child" && "└ "}{refs}</td><td title={title}>{title}</td>
          <td>{group ? "" : session.replies[id]?.disp || (session.reviewState?.changed[id] ? "已變更" : "未填")}</td>
        </tr>;
      })}
      {!entries.length && <tr><td colSpan={6}>目前篩選條件沒有符合的比對結果</td></tr>}</tbody>
    </table>
  </div>;
}
