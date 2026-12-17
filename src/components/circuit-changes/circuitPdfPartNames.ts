/**
 * Ref Des written with a tail (2026-12-17, the user's CPU module and its reference: R24_A1B1, U1_2A5_A1B1, C12_B5):
 * a circuit drawn several times over keeps one number for each of its parts and adds the copy's name behind it. About
 * half the parts of that board are numbered so. Shaped like a line name, they were read as 4,300 lines: the parts had no
 * number, so neither their pins, values nor fitted marks were compared, and nothing said so.
 *
 * The shape alone cannot tell them apart (A0_1V2 and D1_P are lines of the same sheets), the sheet can: one tail stands
 * behind several numbers there (R24, C12 and U1 all end in _A1B1), each with its value printed by it. Such words are
 * given PART_TAIL in place of the underscore as they are read, so every later step knows them for what they are by the
 * word itself; plainCircuitNames writes them the way the sheet prints them again.
 */

/** Stands for the underscore before a Ref Des's tail, from reading a sheet until its findings are written. */
export const PART_TAIL = "ˍ";
const TAILED = /^([A-Z]{1,3})(\d{1,5}[A-Z]?)((?:_[A-Z0-9]{1,8}){1,3})$/;
/** Letters a Ref Des starts with that a copied circuit holds; a line's name starts with one of them now and then (C0_, L1_). */
const PART_LETTERS = new Set(["R", "C", "L", "U", "Q", "D", "J", "Y", "X", "F", "T", "K", "FB", "RN", "RT", "RS", "TP", "SW", "CN", "IC", "PR", "PC", "PL", "PQ", "PU", "PD", "PF", "EC", "TC", "VR", "VS", "ZD", "BD", "LED", "MOS"]);
/** Parts with a value printed beside or under their number. */
const VALUED = /^(R|C|L|PR|PC|PL|EC|TC|FB|RS|RN|RT)$/;
const VALUE = /^\d+(?:\.\d+)?\s*(?:[munpµkMUNPK]?(?:ohm|Ohm|OHM|Ω|F|H)|[kKM]|MHZ|MHz)(?![A-Za-z])/;

interface PlacedWord { str: string; x: number; y: number; width: number; height: number }

/** The tails of this sheet that stand behind part numbers. */
export function circuitPartTails(words: readonly PlacedWord[]): Set<string> {
  const values: PlacedWord[] = [], groups = new Map<string, Array<{ letters: string; number: string; at: PlacedWord }>>();
  for (const at of words) {
    if (VALUE.test(at.str.trim())) values.push(at);
    for (const word of at.str.trim().split(/\s+/)) {
      const match = TAILED.exec(word);
      if (match && PART_LETTERS.has(match[1])) groups.set(match[3], [...(groups.get(match[3]) ?? []), { letters: match[1], number: match[2], at }]);
    }
  }
  const tails = new Set<string>();
  for (const [tail, all] of groups) {
    // C0_ and C1_ in front of a signal are the two processors; a Ref Des is never numbered 0.
    const parts = all.filter(part => Number.parseInt(part.number, 10) > 0);
    const different = new Set(parts.map(part => part.letters + part.number));
    if (different.size < 3 || all.length - parts.length > parts.length / 4) continue;
    const valued = parts.filter(part => VALUED.test(part.letters));
    if (!valued.length) continue;
    // A value close by: under the number, beside it, or past the part it stands at.
    const near = valued.filter(({ at }) => {
      const line = Math.min(at.height, at.width), cx = at.x + at.width / 2, cy = at.y + at.height / 2;
      return values.some(value => Math.abs(value.y + value.height / 2 - cy) <= line * 3 && Math.max(0, value.x - cx, cx - value.x - value.width) <= line * 16);
    }).length;
    if (near >= valued.length * (new Set(parts.map(part => part.letters)).size >= 2 ? 0.5 : 0.8)) tails.add(tail);
  }
  return tails;
}

const tailed = (word: string, tails: ReadonlySet<string>) => {
  const match = TAILED.exec(word);
  return match && tails.has(match[3]) && PART_LETTERS.has(match[1]) && Number.parseInt(match[2], 10) > 0 ? match[1] + match[2] + match[3].replaceAll("_", PART_TAIL) : word;
};
/** A printed string with its tailed Ref Des marked as such. */
export const markCircuitPartNames = (text: string, tails: ReadonlySet<string>) => tails.size && text.includes("_") ? text.split(/(\s+)/).map(word => tailed(word, tails)).join("") : text;

/** The same thing with every Ref Des written the way the sheet prints it. */
export function plainCircuitNames<T>(value: T): T {
  if (typeof value === "string") return (value.includes(PART_TAIL) ? value.replaceAll(PART_TAIL, "_") : value) as T;
  if (Array.isArray(value)) { const list = value.map(plainCircuitNames); return (list.some((item, at) => item !== value[at]) ? list : value) as T; }
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return value;
  let changed = false;
  const entries = Object.entries(value).map(([key, item]) => { const name = plainCircuitNames(key), plain = plainCircuitNames(item); changed ||= name !== key || plain !== item; return [name, plain] as const; });
  return (changed ? Object.fromEntries(entries) : value) as T;
}
