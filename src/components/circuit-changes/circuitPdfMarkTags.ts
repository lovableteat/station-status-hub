import type { CircuitCropRect } from "./circuitPdf";
import { CIRCUIT_DECISION_LABELS, CIRCUIT_SEVERITY, circuitFindingAnswer, circuitFindingSeverity, circuitNeedsFix, type CircuitSeverity } from "./circuitCheckRules";

/**
 * How a finding is drawn (2026-12-02, owner: 「不同的問題可以用不同的顏色來標示，例如location畫錯這種非常嚴重要把它特別標
 * 起來…有一些是必須檢查的，有些是要判斷的」): by its severity under 線路比對檢查規範 — 必須馬上修正 with 「!」 before its
 * number, 需要判斷 dashed with 「?」, 參考 grey dashed. What a person answered shows on it too (2026-12-04): 有問題 keeps the
 * colour and gets 「✓」; 待判定 chosen, or a note written with no answer yet, gets 「待」; 只是資訊 turns the box green with the
 * plain number: looked at, nothing to fix (「那個框框就在我的圖面上就變成綠色代表我已經看過」). The CSS reads data-severity,
 * data-confirmed and data-seen (circuitPdfMarks.css).
 */
/** `fix`: to be fixed (circuitNeedsFix), the only thing drawn red. The CSS reads data-fix for it. */
export interface CircuitMarkLook { severity: CircuitSeverity; confirmed: boolean; seen: boolean; fix: boolean; tag: string; words: string }
export function circuitMarkLook(finding: { id: string; title: string; category?: string; decision?: string; certainty?: string; reviewedAt?: string }, report?: { source?: string; local?: unknown } | null): CircuitMarkLook {
  const severity = circuitFindingSeverity(finding, report), answer = circuitFindingAnswer(finding), look = CIRCUIT_SEVERITY[severity];
  if (answer === "dismissed") return { severity, confirmed: false, seen: true, fix: false, tag: finding.id, words: `已看過，判定${CIRCUIT_DECISION_LABELS.dismissed}` };
  const confirmed = answer === "confirmed";
  return { severity, confirmed, seen: false, fix: circuitNeedsFix(severity, finding), tag: `${look.symbol}${finding.id}${confirmed ? "✓" : answer === "pending" ? "待" : ""}`,
    words: `${look.label}${confirmed ? `，已判定${CIRCUIT_DECISION_LABELS.confirmed}` : answer === "pending" ? `，${CIRCUIT_DECISION_LABELS.pending}` : ""}` };
}

/**
 * Where the number tag of each AI mark goes (2026-11-24, the user's MCU1 sheet: tags of neighbouring marks lay on top of
 * each other, F9 under F11 under F10, and nothing was readable). A tag sits above the top-left corner of its box, as the
 * CSS draws it; when that place is taken it moves along the top edge, then to a row above, then below the box, and keeps
 * its box's colour so it still reads as that mark's. Pure: sizes are CSS pixels of the drawing on screen.
 */
export interface CircuitMarkTagOffset { dx: number; dy: number }

/** The tag as the CSS draws it: 18px high, 5px padding, bold 12px digits (a Chinese character about 12px), at least 22px wide. */
const TAG_HEIGHT = 18, TAG_GAP = 6, TAG_INSET = 5, SPACE = 2;
export const circuitMarkTagWidth = (id: string) => Math.max(22, Math.ceil(10 + [...id].reduce((width, character) => { const code = character.codePointAt(0) ?? 0; return width + ((code >= 0x3000 && code <= 0x9fff) || (code >= 0xff00 && code <= 0xffef) ? 12 : character === " " ? 3.5 : 7.5); }, 0)));

type Box = { x: number; y: number; width: number; height: number };
const clash = (a: Box, b: Box) => a.x < b.x + b.width + SPACE && b.x < a.x + a.width + SPACE && a.y < b.y + b.height + SPACE && b.y < a.y + a.height + SPACE;

/** `tag`: the text the tag shows when it is more than the id (「!F3」, 「F2✓」). */
export function placeCircuitMarkTags(marks: ReadonlyArray<{ id: string; rect: CircuitCropRect; tag?: string }>, width: number, height: number): Map<string, CircuitMarkTagOffset> {
  const offsets = new Map<string, CircuitMarkTagOffset>();
  if (!width || !height) return offsets;
  const placed: Box[] = [];
  // The marked areas themselves (with their corner brackets): a tag on another mark's area would cover what is to be read.
  const areas = new Map(marks.map(mark => [mark.id, { x: mark.rect.x * width - TAG_INSET, y: mark.rect.y * height - TAG_INSET, width: mark.rect.width * width + 2 * TAG_INSET, height: mark.rect.height * height + 2 * TAG_INSET }]));
  const order = [...marks].sort((left, right) => left.rect.y - right.rect.y || left.rect.x - right.rect.x);
  for (const mark of order) {
    const left = mark.rect.x * width, top = mark.rect.y * height, boxWidth = mark.rect.width * width, boxHeight = mark.rect.height * height;
    const tag = { width: circuitMarkTagWidth(mark.tag ?? mark.id), height: TAG_HEIGHT };
    const home = { x: left - TAG_INSET, y: top - TAG_GAP - TAG_HEIGHT };
    const step = tag.width + SPACE, row = TAG_HEIGHT + SPACE;
    // Along the top edge first (as far as the box reaches, at least three tags), then rows above, then beside the box on
    // the right, then under it.
    const along = Math.max(3, Math.floor((boxWidth + TAG_INSET) / step));
    const candidates: CircuitMarkTagOffset[] = [];
    for (let k = 0; k <= along; k++) candidates.push({ dx: k * step, dy: 0 });
    for (let r = 1; r <= 3; r++) for (let k = 0; k <= along; k++) candidates.push({ dx: k * step, dy: -r * row });
    for (let r = 0; r <= 3; r++) candidates.push({ dx: boxWidth + 2 * TAG_INSET + SPACE + TAG_INSET, dy: TAG_GAP + TAG_HEIGHT + r * row });
    const under = boxHeight + 2 * TAG_GAP + TAG_HEIGHT;
    for (let k = 0; k <= along; k++) candidates.push({ dx: k * step, dy: under });
    const fits = (offset: CircuitMarkTagOffset) => {
      const box = { x: home.x + offset.dx, y: home.y + offset.dy, ...tag };
      return box.x >= -TAG_INSET && box.x + box.width <= width + TAG_INSET && box.y >= 0 && box.y + box.height <= height ? box : null;
    };
    // A larger mark around this one (a changed drawing around a renamed label) cannot be left; only the others count.
    const middle = { x: left + boxWidth / 2, y: top + boxHeight / 2 };
    const obstacles = [...areas].filter(([id, area]) => id !== mark.id && !(middle.x >= area.x && middle.x <= area.x + area.width && middle.y >= area.y && middle.y <= area.y + area.height)).map(([, area]) => area);
    const free = (box: Box, strict: boolean) => !placed.some(other => clash(box, other)) && (!strict || !obstacles.some(area => clash(box, area)));
    let chosen: CircuitMarkTagOffset | null = null, chosenBox: Box | null = null;
    // Clear of other tags and of other marked areas; failing that, clear of other tags at least.
    for (const strict of [true, false]) {
      for (const offset of candidates) {
        const box = fits(offset);
        if (box && free(box, strict)) { chosen = offset; chosenBox = box; break; }
      }
      if (chosen) break;
    }
    // Nowhere free: the usual place (a tag off the page edge still shows; the hide toggle clears them all).
    if (!chosen) { chosen = { dx: 0, dy: 0 }; chosenBox = { x: home.x, y: home.y, ...tag }; }
    placed.push(chosenBox!);
    if (chosen.dx || chosen.dy) offsets.set(mark.id, chosen);
  }
  return offsets;
}

/** The style that moves a tag: CSS variables read by `.circuit-pdf-ai-mark > span` / `.circuit-pdf-ai-annotation-box > span`. */
export const circuitMarkTagStyle = (offset: CircuitMarkTagOffset | undefined) => offset ? { "--tag-dx": `${offset.dx}px`, "--tag-dy": `${offset.dy}px` } as Record<string, string> : {};
