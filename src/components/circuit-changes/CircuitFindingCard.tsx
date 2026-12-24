import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { CircuitPdfAiFinding } from "./circuitPdfAiReview";
import type { CircuitMarkLook } from "./circuitPdfMarkTags";
import { CIRCUIT_NOTE_MAX, type CircuitFindingJudgement } from "./useCircuitPdfAiResults";
import { CircuitSpinner } from "./CircuitFeedback";
import { CIRCUIT_DECISION_HINTS, CIRCUIT_DECISION_LABELS, CIRCUIT_DECISION_ORDER, CIRCUIT_SEVERITY, CIRCUIT_SEVERITY_ORDER, circuitFindingAnswer, circuitFindingTitle } from "./circuitCheckRules";
import { circuitFindingPair, circuitTextDifference, type CircuitTextPiece } from "./circuitFindingDifference";

const Pieces = ({ pieces }: { pieces: CircuitTextPiece[] }) => <>{pieces.map((piece, index) => piece.changed ? <mark key={index}>{piece.text}</mark> : <span key={index}>{piece.text}</span>)}</>;

export interface CircuitFindingCardItem { finding: CircuitPdfAiFinding; look: CircuitMarkLook }
/** How the card judges its findings. */
export interface CircuitFindingJudging {
  /** "" for a finding that can be judged here; otherwise the sentence saying why it cannot. */
  why: (finding: CircuitPdfAiFinding) => string;
  save: (findingId: string, judgement: CircuitFindingJudgement) => Promise<void>;
  /** What was typed for a finding and is not saved yet (by finding id), kept while its card is closed so nothing typed is lost. */
  drafts: Map<string, string>;
}

/** What one finding says: the two names or values it compares with the differing characters marked, what each drawing shows, what to do. */
function FindingBody({ finding }: { finding: CircuitPdfAiFinding }) {
  const pair = circuitFindingPair(finding.title), difference = pair ? circuitTextDifference(pair.base, pair.work) : null;
  return <>
    {pair && difference && <dl className="circuit-finding-card-pair" aria-label="兩版不同的地方">
      <div><dt>基準版</dt><dd><Pieces pieces={difference.base} /></dd></div>
      <div><dt>比對版</dt><dd><Pieces pieces={difference.work} /></dd></div>
    </dl>}
    <dl className="circuit-finding-card-evidence">
      <div><dt>基準版</dt><dd>{finding.officialEvidence || "—"}</dd></div>
      <div><dt>比對版</dt><dd>{finding.workingEvidence || "—"}</dd></div>
      {finding.suggestion && <div><dt>怎麼處理</dt><dd>{finding.suggestion}</dd></div>}
    </dl>
  </>;
}

const tidy = (text: string) => text.trim().slice(0, CIRCUIT_NOTE_MAX);
const sayWhen = (stamp: string) => { const date = new Date(stamp); return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }); };
const sayWho = (finding: CircuitPdfAiFinding) => [finding.reviewedBy, finding.reviewedAt && sayWhen(finding.reviewedAt)].filter(Boolean).join(" · ");

/**
 * The judgement of one finding, made where the finding is read (owner 2026-12-04: 「他硬要我在開兩版判定，然後再進去裡面找到
 * 這個錯誤的地方我才能夠填寫狀況，我想要點下去就可以直接跳出那些框我就直接寫內容就好」). Three answers: 有問題 and 待判定 are
 * then put into words in the note, 只是資訊 is one click and turns the box green. An answer is saved the moment it is
 * clicked, with the note as it stands; the note alone is saved by 儲存備註, Ctrl + Enter, leaving the field or closing the
 * card. A save that does not get through says so here and keeps what was typed; from then on, and once somebody else's
 * note has arrived under text typed here, nothing is saved by itself: only a click or Ctrl + Enter saves, so another
 * person's judgement is never written over without being seen.
 */
function Judgement({ finding, judging }: { finding: CircuitPdfAiFinding; judging?: CircuitFindingJudging }) {
  const why = judging ? judging.why(finding) : "這個帳號在這裡只能看，不能判定。";
  const noteId = useId(), statusId = useId();
  const [note, setNote] = useState(() => judging?.drafts.get(finding.id) ?? finding.reviewNote);
  const [waiting, setWaiting] = useState(0);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const block = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null);
  const alive = useRef(true), typed = useRef(false);
  // The note last sent to be saved: closing the card saves what was typed since, once.
  const sent = useRef(finding.reviewNote);
  // What was last asked for: 再存一次 asks for the same again.
  const asked = useRef<CircuitFindingJudgement>({});
  // The saved note changed under the card (the review window, somebody else). Nothing typed here: the saved one is shown,
  // in the same render, so the field never counts as changed by the person looking at it. Something typed here: it
  // stays, theirs is shown above it.
  const [base, setBase] = useState(finding.reviewNote);
  const [theirs, setTheirs] = useState(false);
  if (base !== finding.reviewNote) {
    setBase(finding.reviewNote);
    if (tidy(note) === base) setNote(finding.reviewNote);
    else if (tidy(note) !== finding.reviewNote && sent.current !== finding.reviewNote) setTheirs(true);
  }
  const quiet = Boolean(error) || theirs;
  const now = useRef({ note, stored: finding.reviewNote, judging, why, quiet }); now.current = { note, stored: finding.reviewNote, judging, why, quiet };
  const forget = (text: string) => { const target = now.current.judging; if (target && tidy(target.drafts.get(finding.id) ?? "") === text) target.drafts.delete(finding.id); };
  const save = async (judgement: CircuitFindingJudgement) => {
    if (!judging || why) return;
    const text = tidy(now.current.note);
    sent.current = text; asked.current = judgement;
    setWaiting(count => count + 1); setError(""); setSaved(false);
    try { await judging.save(finding.id, { ...judgement, reviewNote: text }); forget(text); if (alive.current) { setSaved(true); setTheirs(false); } }
    catch (failure) { if (alive.current) setError(failure instanceof Error && failure.message ? failure.message : "這一項的判定沒有存進系統，原因還不清楚。你寫的內容還留在這裡，再按一次；還是不行的話請找管理者。"); }
    finally { if (alive.current) setWaiting(count => count - 1); }
  };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const last = now.current, text = tidy(last.note);
      if (typed.current && last.judging && !last.why && !last.quiet && text !== last.stored && text !== sent.current) void last.judging.save(finding.id, { reviewNote: text }).then(() => forget(text), () => undefined);
    };
  // One card, one finding: the card is keyed by what it holds.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finding.id]);

  const answer = circuitFindingAnswer(finding), who = sayWho(finding);
  if (why || !judging) return <div className="circuit-finding-judge" data-readonly="true">
    <p className="circuit-finding-judge-status">{answer ? <>判定：<strong>{CIRCUIT_DECISION_LABELS[answer]}</strong>{who && ` · ${who}`}</> : "還沒有人判定這一項"}</p>
    {finding.reviewNote && <p className="circuit-finding-judge-said">{finding.reviewNote}</p>}
    <small>{why}</small>
  </div>;
  const dirty = tidy(note) !== finding.reviewNote;
  const choose = (decision: CircuitPdfAiFinding["decision"]) => {
    if (answer !== decision || dirty || error) void save({ decision });
    // 有問題 and 待判定 are put into words next; 只是資訊 needs none.
    if (decision !== "dismissed") field.current?.focus();
  };
  return <div ref={block} className="circuit-finding-judge">
    <div className="circuit-finding-judge-choices" role="group" aria-label={`${finding.id} 判定`}>
      {CIRCUIT_DECISION_ORDER.map(decision => <button key={decision} type="button" data-decision={decision} aria-pressed={answer === decision} title={CIRCUIT_DECISION_HINTS[decision]} onClick={() => choose(decision)}>
        {answer === decision && <Check aria-hidden="true" />}{CIRCUIT_DECISION_LABELS[decision]}</button>)}
    </div>
    {theirs && <p className="circuit-finding-judge-said">{finding.reviewedBy || "別人"}存的備註：{finding.reviewNote || "（沒有寫）"}</p>}
    <label className="circuit-finding-judge-note" htmlFor={noteId}>判定備註</label>
    <Textarea id={noteId} ref={field} rows={2} value={note} maxLength={CIRCUIT_NOTE_MAX} aria-label={`${finding.id} 判定備註`} aria-describedby={statusId} placeholder="寫下你看到的狀況，例如：這顆是故意換的。會和判定一起寫進報告。"
      onChange={event => { typed.current = true; setNote(event.target.value); setSaved(false); judging.drafts.set(finding.id, event.target.value); }}
      onBlur={event => { if (dirty && !quiet && !block.current?.contains(event.relatedTarget as Node | null)) void save({}); }}
      onKeyDown={event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void save({}); } }} />
    <p id={statusId} className="circuit-finding-judge-status" role="status" data-state={waiting ? "saving" : error ? "failed" : dirty ? "unsaved" : saved ? "saved" : undefined}>
      {waiting > 0 ? <><CircuitSpinner />儲存中…</>
        : error ? "沒有存進去"
        : dirty ? <>備註還沒儲存<Button type="button" data-circuit-tone="done" title="把備註存進系統（Ctrl + Enter）；關掉這張卡片時也會自動儲存" onClick={() => void save({})}>儲存備註</Button></>
        : saved ? <><Check aria-hidden="true" />已儲存{who && ` · ${who}`}</>
        : who ? who : "還沒有人判定這一項"}
    </p>
    {error && !waiting && <p className="circuit-finding-judge-error" role="alert"><span>{error}</span><Button type="button" variant="outline" title="把剛剛沒存進去的判定和備註再存一次" onClick={() => void save(asked.current)}>再存一次</Button></p>}
  </div>;
}

/**
 * Everything about an AI mark, opened at once by clicking its box on the drawing (2026-12-02, owner: 「我希望我點一下那個框
 * 就可以看到完整內容，不要每次我滑上去還要等一下子他才會顯示出來」). The two names or values it compares are set one under the
 * other with the characters that differ marked, then what each drawing shows and what to do. Under them the finding is
 * judged on the spot (2026-12-04, Judgement above); 放大看兩版 still opens the review at that item. A box that gathers
 * several marks of one part (groupCircuitMarks, 2026-12-02: 「框一個大的，然後把所有內容貼進去」; 2026-12-24: 「改成只合併同
 * 一顆零件的」) lists every one of them, most serious first and those already judged 只是資訊 when the card opened last,
 * each with its own judgement, and is headed by that part (`part`; one spot marked twice has none). A tap on boxes
 * lying on each other lists them the same way (`piled`): they stay separate boxes on the drawing.
 */
export function CircuitFindingCard({ items, part, piled, side, place, style, judging, onOpen, onClose }: {
  items: readonly CircuitFindingCardItem[]; side: "official" | "working";
  /** The part all the items are about, when the box holds several findings of one part. */
  part?: string;
  /** The items are of several boxes under one tap, not of one box. */
  piled?: boolean;
  /** Where the card sits over the drawing: away from the box that was clicked (`style` sets the top edge when on top). */
  place: "top" | "bottom"; style?: CSSProperties;
  /** Absent: the card only shows what was judged. */
  judging?: CircuitFindingJudging;
  /** Opens the review at one finding. */
  onOpen: (id: string) => void; onClose: () => void;
}) {
  const card = useRef<HTMLElement>(null), heading = useId();
  const rank = (item: CircuitFindingCardItem) => (item.look.seen ? CIRCUIT_SEVERITY_ORDER.length : 0) + CIRCUIT_SEVERITY_ORDER.indexOf(item.look.severity);
  // The order is settled when the card opens: an item judged 只是資訊 does not jump to the end under the pointer (and the
  // note field being typed in is not moved, which would take the keyboard away from it).
  const order = useRef<{ set: string; ids: string[] }>({ set: "", ids: [] });
  const set = items.map(item => item.finding.id).sort().join("+");
  if (order.current.set !== set) order.current = { set, ids: [...items].sort((left, right) => rank(left) - rank(right)).map(item => item.finding.id) };
  const sorted = order.current.ids.map(id => items.find(item => item.finding.id === id)).filter((item): item is CircuitFindingCardItem => Boolean(item));
  const top = sorted[0], many = sorted.length > 1, level = CIRCUIT_SEVERITY[top.look.severity];
  const key = sorted.map(item => item.finding.id).join("+");
  // The card is read where it opens; the keyboard goes to it so Esc and Tab act on it.
  useEffect(() => { card.current?.focus({ preventScroll: true }); }, [key]);
  const where = top.finding.location ? ` · ${top.finding.location}` : "";
  return <section ref={card} className="circuit-finding-card" data-severity={top.look.severity} data-seen={sorted.every(({ look }) => look.seen) || undefined} data-fix={sorted.some(({ look }) => look.fix) || undefined} data-place={place} data-count={many ? sorted.length : undefined} style={style} role="dialog" aria-modal="false" aria-labelledby={heading} tabIndex={-1}
    onPointerDown={event => event.stopPropagation()}>
    <header>
      <span className="circuit-finding-card-tag">{many ? `${sorted.length} 項` : top.look.tag}</span>
      {!many && <span className="circuit-severity" data-severity={top.look.severity}>{level.label}</span>}
      <span className="circuit-finding-card-side">點的是{side === "official" ? "基準版" : "比對版"}的框{many ? piled ? " · 疊在一起的框一次列出" : part ? " · 同一顆零件的項目合成一個框" : " · 同一處的項目合成一個框" : where}</span>
      <Button type="button" variant="ghost" className="circuit-finding-card-close" aria-label={many ? "關閉這一處的內容" : "關閉這一項的內容"} title="關閉（Esc）；寫到一半的備註會先儲存" onClick={onClose}><X aria-hidden="true" /></Button>
    </header>
    {many ? <>
      <h4 id={heading}>{part ? `${part} 這顆零件有` : "這一處有"} {sorted.length} 項（{sorted.map(item => item.look.tag).join("、")}）</h4>
      <ol className="circuit-finding-card-list">
        {sorted.map(({ finding, look }) => <li key={finding.id} className="circuit-finding-card-item" data-severity={look.severity} data-seen={look.seen || undefined} data-fix={look.fix || undefined}>
          <div className="circuit-finding-card-item-head">
            <span className="circuit-finding-card-tag">{look.tag}</span>
            <span className="circuit-severity" data-severity={look.severity}>{CIRCUIT_SEVERITY[look.severity].label}</span>
          </div>
          <h5>{circuitFindingTitle(finding.title)}</h5>
          <FindingBody finding={finding} />
          <div className="circuit-finding-card-act">
            <Judgement key={finding.id} finding={finding} judging={judging} />
            <footer>
              <span>{CIRCUIT_SEVERITY[look.severity].action}</span>
              <Button type="button" variant="outline" data-circuit-tone="view" title={`打開 AI 比對，放大並排兩版的 ${finding.id}；判定在那裡也可以改`} onClick={() => onOpen(finding.id)}>放大看兩版</Button>
            </footer>
          </div>
        </li>)}
      </ol>
    </> : <>
      <h4 id={heading}>{circuitFindingTitle(top.finding.title)}</h4>
      <FindingBody finding={top.finding} />
      <div className="circuit-finding-card-act">
        <Judgement key={top.finding.id} finding={top.finding} judging={judging} />
        <footer>
          <span>{level.action}</span>
          <Button type="button" variant="outline" data-circuit-tone="view" title="打開 AI 比對，放大並排兩版的這個地方；判定在那裡也可以改" onClick={() => onOpen(top.finding.id)}>放大看兩版</Button>
        </footer>
      </div>
    </>}
  </section>;
}
