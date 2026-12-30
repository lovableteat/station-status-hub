import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { groups, layout, memberOf, rdOf, topSev, tri } from "./refdesGroups";
import { findTargets } from "./reviewBoard";
import { LoweredMark } from "./ComparisonReviewTools";
import { undetermined } from "./reviewRuleFile";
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
    <Input aria-label="跳到項目" title="輸入項次（例如 #12）或 RefDes，按 Enter 跳過去" placeholder="#編號或 RefDes" value={query} onChange={e => { setQuery(e.target.value); setSearch(""); }} />
    {(!search || keys.length === 1) && <Button variant="outline" type="submit" title="跳到左邊輸入的項次或 RefDes">跳轉</Button>}
    {search && keys.length !== 1 && <div className="rv-match" role="status">
      {candidates.length ? <select aria-label="候選零件" title="符合的零件不只一顆，選一顆跳過去" value="" onChange={e => go(e.target.value)}>
        <option disabled value="">選擇零件（{candidates.length}）</option>{candidates.map(c => <option key={c}>{c}</option>)}</select>
        : keys.length ? <><Button variant="ghost" type="button" aria-label="上一個符合" title="跳到前一筆符合的項目" onClick={() => step((index + keys.length - 1) % keys.length)}><ChevronLeft /></Button>
          {index + 1}／{keys.length}<Button type="button" variant="ghost" aria-label="下一個符合" title="跳到後一筆符合的項目" onClick={() => step((index + 1) % keys.length)}><ChevronRight /></Button></>
          : "找不到"}
      <Button type="button" aria-label="關閉跳轉結果" title="收起符合結果，回到輸入框" variant="ghost" onClick={() => setSearch("")}><X /></Button>
    </div>}
  </form>;
}

const HEAD = 32, OVERSCAN = 12, WINDOW_FROM = 200;
/** A long list draws only the rows near the visible part. Every row is one line, so one measured height places them all. */
function useRowWindow(count: number, table: RefObject<HTMLDivElement>) {
  const [view, setView] = useState({ start: 0, size: 60, height: 35 });
  const windowed = count > WINDOW_FROM;
  const measure = useCallback(() => {
    const box = table.current;
    if (!box || !windowed) return;
    const height = box.querySelector<HTMLElement>("tr[data-kind]")?.offsetHeight || 35;
    const size = Math.ceil(box.clientHeight / height) + 2 * OVERSCAN;
    // Steps of six rows, so scrolling a little does not render at all.
    const start = Math.max(0, Math.floor((Math.floor((box.scrollTop - HEAD) / height) - OVERSCAN) / 6) * 6);
    setView(v => v.start === start && v.size === size && v.height === height ? v : { start, size, height });
  }, [table, windowed]);
  useEffect(() => {
    const box = table.current;
    if (!box || !windowed) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [measure, table, windowed, count]);
  if (!windowed) return { from: 0, to: count, height: view.height, windowed, measure };
  const from = Math.min(view.start, Math.max(0, count - view.size));
  return { from, to: Math.min(count, from + view.size), height: view.height, windowed, measure };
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
  const entries = useMemo(() => layout(groupRows, grouped, expanded), [groupRows, grouped, expanded]);
  const { from, to, height, windowed, measure } = useRowWindow(entries.length, table);
  const at = useMemo(() => entries.findIndex(([id, kind]) => id === current && kind !== "group"), [entries, current]);
  useEffect(() => {
    const el = selected.current, scroller = table.current;
    if (!scroller || at < 0) return;
    const row = windowed ? { top: HEAD + at * height, height } : el && { top: el.offsetTop, height: el.offsetHeight };
    if (!row) return;
    const y = row.top - scroller.scrollTop;
    if (y < 36 || y + row.height > scroller.clientHeight) scroller.scrollTop = row.top - scroller.clientHeight / 2;
  }, [at, entries, height, windowed]);
  const gap = (count: number) => windowed && count > 0 && <tr aria-hidden="true"><td colSpan={6} style={{ height: count * height, padding: 0, border: 0 }} /></tr>;
  return <div className="rv-table" ref={table} onScroll={windowed ? measure : undefined}>
    <table aria-rowcount={windowed ? entries.length + 1 : undefined}><thead><tr><th><span className="sr-only">勾選</span></th><th>#</th><th>嚴重度</th><th>RefDes</th><th>說明</th><th>處置</th></tr></thead>
      <tbody>{gap(from)}{entries.slice(from, to).map(([id, kind]) => {
        const group = kind === "group", label = group ? rdOf(id) : "";
        const keys = group ? grouped[label] : [id];
        const kids = keys.map(key => byKey.get(key)!);
        const item = kids[0], state = tri(keys, checked);
        const title = group ? keys.length + " 筆，未填 " + kids.filter(r => !undetermined(r) && !session.replies[r.key]?.disp).length : (item.wording ?? item).title;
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
          <td onClick={e => e.stopPropagation()}><label><input type="checkbox" aria-label={"勾選" + (group ? label + " 整組" : " #" + item.n)} title="勾選兩筆以上，可以一次填同樣的回覆"
            checked={state === "all"} ref={el => { if (el) el.indeterminate = state === "some"; }} disabled={busy} onChange={() => toggle(keys)} /></label></td>
          <td><button type="button" disabled={busy} aria-expanded={group ? open : undefined} aria-label={group ? label + " 群組" : "查看 #" + item.n} title={group ? (open ? "收起這顆零件的項目" : "展開這顆零件的全部項目") : "看這一筆的線路圖與回覆"}>
            {group ? open ? <ChevronDown /> : <ChevronRight /> : "#" + item.n}</button></td>
          <td><span className={"rv-level is-" + topSev(kids).toLowerCase()}>{topSev(kids)}</span></td>
          <td title={refs}>{kind === "child" && "└ "}{refs}</td><td title={title}>{!group && <LoweredMark row={item} />}{title}</td>
          <td>{group ? "" : session.replies[id]?.disp || (session.reviewState?.changed[id] ? "已變更" : undetermined(item) ? "選填" : "未填")}</td>
        </tr>;
      })}{gap(entries.length - to)}
      {!entries.length && <tr><td colSpan={6}>目前篩選條件沒有符合的比對結果</td></tr>}</tbody>
    </table>
  </div>;
}
