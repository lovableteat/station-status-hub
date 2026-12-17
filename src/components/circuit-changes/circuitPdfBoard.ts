/**
 * 整塊板一起比 (2026-12-17). The pages of a pair are compared with each other, but a part is a part of the board: the
 * reference draws a connector's third section on sheet 169 where the redraw has its first, and two sheets of sensors are
 * exchanged. Page by page, 112 pins of that connector were on one drawing only and the same 112 on the other drawing's side
 * of another sheet. The netlist check of this site (AutoCheck) has no pages: it compares the two boards. Every sheet read
 * with its pins is joined here into one board per drawing (lines of one name are one line), and the boards are compared pin
 * by pin. What agrees on the board is no finding on any page; what differs between sheets not paired with each other is
 * listed on the checked drawing's sheet.
 */
import { circuitReadingProblems, compareCircuitNetlists, type CircuitPageNetlist, type CircuitPinDifference } from "./circuitPdfNetlist";

export interface CircuitBoard {
  /** Pins ("U1.5") on the same line in both drawings, whatever sheets they are drawn on. */
  agreed: ReadonlySet<string>;
  /** Parts with pins joined the same in both drawings and none joined elsewhere. */
  same: ReadonlySet<string>;
  /** Pins on another line, by the checked drawing's sheet. */
  differences: ReadonlyMap<number, CircuitPinDifference[]>;
  /** Diodes and LEDs numbered the same way in both drawings, and with pins 1 and 2 exchanged. */
  polar: { straight: string[]; exchanged: string[] };
  /** The sheets each part is drawn on, with its pins read there. */
  parts: { base: ReadonlyMap<string, number[]>; work: ReadonlyMap<string, number[]> };
}

/** One sheet of each drawing as read; null when every sheet was paired and read well enough leaves nothing to join. */
export function compareCircuitBoards(basePages: readonly CircuitPageNetlist[], workPages: readonly CircuitPageNetlist[]): CircuitBoard | null {
  const sheets = (pages: readonly CircuitPageNetlist[]) => [...new Map(pages.filter(page => page.pins.length && !circuitReadingProblems(page).length).map(page => [page.page, page])).values()].sort((a, b) => a.page - b.page);
  const base = sheets(basePages), work = sheets(workPages);
  if (base.length < 2 || work.length < 2) return null;
  const agreed = new Set<string>(), compared = compareCircuitNetlists(base, work, agreed);
  const differences = new Map<number, CircuitPinDifference[]>();
  for (const entry of compared.differences) differences.set(entry.work.page, [...(differences.get(entry.work.page) ?? []), entry]);
  const same = new Set([...agreed].map(key => key.split(".")[0]));
  for (const entry of compared.differences) same.delete(entry.ref);
  const partsOf = (pages: readonly CircuitPageNetlist[]) => { const parts = new Map<string, number[]>(); for (const page of pages) for (const ref of new Set(page.pins.map(pin => pin.own ?? pin.ref))) parts.set(ref, [...(parts.get(ref) ?? []), page.page]); return parts; };
  return { agreed, same, differences, polar: compared.polar ?? { straight: [], exchanged: [] }, parts: { base: partsOf(base), work: partsOf(work) } };
}
