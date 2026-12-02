/**
 * What a finding sets side by side, and exactly where the two differ (2026-12-02, owner, an SDA line whose long name in
 * the redraw differs from the reference by one digit: 「他把它框出來之後寫的那個文字我也很難看」). Pure: the finding card
 * marks the characters that differ.
 */
import { circuitFindingText } from "./circuitCheckRules";

export interface CircuitTextPiece { text: string; changed: boolean }
export interface CircuitFindingPair { base: string; work: string }

/** Tails the comparison puts after what it compares, never part of a name or value. */
const TAIL = /（[^（）]*）$/;
const clean = (value: string) => { let text = value.trim(); while (TAIL.test(text)) text = text.replace(TAIL, "").trim(); return text.replace(/…$/, "").trim(); };

/**
 * The two things a finding title compares, in the forms the local comparison writes: 「基準版 X，比對版 Y」 (line names, a
 * swapped pair or bus) and 「A → B」 (a rewritten word, a Ref Des, a value). Null for any other title.
 */
export function circuitFindingPair(title: string): CircuitFindingPair | null {
  const text = circuitFindingText(title);
  const sides = /基準版 (.+?)，比對版 (.+)$/.exec(text);
  if (sides) { const base = clean(sides[1]), work = clean(sides[2]); return base && work && base !== work ? { base, work } : null; }
  const arrow = /：(.+?) → (.+)$/.exec(text);
  if (arrow) { const base = clean(arrow[1]), work = clean(arrow[2]); return base && work && base !== work ? { base, work } : null; }
  return null;
}

/**
 * The two strings in pieces: what both begin and end with stays plain, the middle of each is marked as changed
 * (X4_GP61_…_SDA / X4_GP60_…_SDA → only 「1」 and 「0」). A string with nothing in common is marked whole.
 */
export function circuitTextDifference(base: string, work: string): { base: CircuitTextPiece[]; work: CircuitTextPiece[] } {
  const left = [...base], right = [...work];
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) start++;
  let end = 0;
  while (end < left.length - start && end < right.length - start && left[left.length - 1 - end] === right[right.length - 1 - end]) end++;
  const pieces = (chars: string[]) => [
    { text: chars.slice(0, start).join(""), changed: false },
    { text: chars.slice(start, chars.length - end).join(""), changed: true },
    { text: chars.slice(chars.length - end).join(""), changed: false },
  ].filter(piece => piece.text);
  return { base: pieces(left), work: pieces(right) };
}
