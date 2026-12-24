import type { CircuitCropRect } from "./circuitPdf";

/**
 * Boxes of one part drawn as one. 2026-12-02, owner: 「如果同一個地方同一個元件上面的有問題的地方被框的太多你就給我框一個大的，
 * 然後把所有內容貼進去就好不要影響我看到裡面的元件」. Until 2026-12-24 every box that touched another was joined, whatever it
 * was about: on the real boards 91 of 108 such outlines went round different parts, up to 13 findings and 29 % of the sheet across
 * in one, and nobody could tell what was boxed (owner: 「改成只合併同一顆零件的」). Since then marks of one drawing are one
 * outline only when they are about the same part there (`part`, circuitFindingPart) and their boxes, as drawn on screen,
 * touch or overlap; clicking it shows every one of them, and zooming in pulls them apart again. Boxes of different parts
 * stay apart however close they are, and so does a box about a line, a word or the drawing itself.
 * One exception keeps every finding within reach: two boxes on the very same spot (two findings about one word, a mark
 * printed between two parts and listed for both) are one at any zoom, since the one underneath could not be clicked.
 * A group never grows past GROUP_MAX of the page either way. Pure: sizes are CSS pixels of the drawing on screen.
 */
export interface CircuitMarkGroup<T> {
  /** The mark's own id when it is alone; `group:` and the ids of its marks when it holds several. */
  id: string;
  rect: CircuitCropRect;
  /** Its marks, in the order given. */
  members: T[];
  /** The part all of its marks are about, when it holds several marks of one part (one spot marked twice has none). */
  part?: string;
}

/** How far outside its area a box is drawn (CSS: 4 px each side, and at least 18 px across). Boxes whose drawn edges overlap or meet are one place. */
const DRAWN_EDGE = 4, DRAWN_MIN = 18, TOUCH = 0;
/** A group never covers more than this share of the page's width or height. */
const GROUP_MAX = 0.3;
/**
 * Two boxes are on the same spot when both cover this share of the area they cover together. The boxes of two parts drawn
 * side by side cover each other up to 0.65 on the real boards (each goes round its part and the words beside it), the same
 * word boxed twice 1: nothing was found in between.
 */
const SAME_SPOT = 0.9;
/** A box with no size (a point) still has a place. */
const POINT = 1e-6;

const bounds = (rects: readonly CircuitCropRect[]): CircuitCropRect => {
  const left = Math.min(...rects.map(rect => rect.x)), top = Math.min(...rects.map(rect => rect.y));
  return { x: left, y: top, width: Math.max(...rects.map(rect => rect.x + rect.width)) - left, height: Math.max(...rects.map(rect => rect.y + rect.height)) - top };
};
/** The share of the area two boxes cover together that both of them cover. */
const shared = (a: CircuitCropRect, b: CircuitCropRect) => {
  const wide = (rect: CircuitCropRect) => Math.max(rect.width, POINT), high = (rect: CircuitCropRect) => Math.max(rect.height, POINT);
  const w = Math.min(a.x + wide(a), b.x + wide(b)) - Math.max(a.x, b.x), h = Math.min(a.y + high(a), b.y + high(b)) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return w * h / (wide(a) * high(a) + wide(b) * high(b) - w * h);
};

export const circuitMarkGroupId = (ids: readonly string[]) => ids.length === 1 ? ids[0] : `group:${ids.join("+")}`;

/** `part`: the part the mark is about on this drawing (its Ref Des there); none for a line, a word or several parts. */
export function groupCircuitMarks<T extends { id: string; rect: CircuitCropRect; part?: string | null }>(marks: readonly T[], width: number, height: number): CircuitMarkGroup<T>[] {
  // The box as drawn on screen, in pixels.
  const drawn = (rect: CircuitCropRect) => {
    const w = Math.max(rect.width * width + 2 * DRAWN_EDGE, DRAWN_MIN), h = Math.max(rect.height * height + 2 * DRAWN_EDGE, DRAWN_MIN);
    const cx = (rect.x + rect.width / 2) * width, cy = (rect.y + rect.height / 2) * height;
    return { left: cx - w / 2, right: cx + w / 2, top: cy - h / 2, bottom: cy + h / 2 };
  };
  const touches = (a: ReturnType<typeof drawn>, b: ReturnType<typeof drawn>) => a.left <= b.right + TOUCH && b.left <= a.right + TOUCH && a.top <= b.bottom + TOUCH && b.top <= a.bottom + TOUCH;
  // What may be one box, worked out once for every two marks: the very same spot (2), or one part with boxes that touch (1).
  const boxes = marks.map(mark => drawn(mark.rect)), count = marks.length, links = new Uint8Array(count * count);
  for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) {
    const link = shared(marks[i].rect, marks[j].rect) >= SAME_SPOT ? 2 : marks[i].part && marks[i].part === marks[j].part && touches(boxes[i], boxes[j]) ? 1 : 0;
    links[i * count + j] = links[j * count + i] = link;
  }
  const clusters = marks.map((mark, index) => ({ members: [index], rect: mark.rect }));
  // Join any two clusters with marks that may be one box while the result stays small enough, until nothing more joins.
  for (let joined = true; joined;) {
    joined = false;
    for (let i = 0; i < clusters.length && !joined; i++) for (let j = i + 1; j < clusters.length && !joined; j++) {
      const a = clusters[i], b = clusters[j];
      let link = 0;
      for (const left of a.members) for (const right of b.members) link = Math.max(link, links[left * count + right]);
      if (!link) continue;
      const rect = bounds([a.rect, b.rect]);
      // The same spot is one box whatever its size: nothing else is taken in with it.
      if (link < 2 && (rect.width > GROUP_MAX || rect.height > GROUP_MAX)) continue;
      clusters[i] = { members: [...a.members, ...b.members].sort((x, y) => x - y), rect };
      clusters.splice(j, 1);
      joined = true;
    }
  }
  return clusters.sort((a, b) => a.members[0] - b.members[0]).map(cluster => {
    const members = cluster.members.map(index => marks[index]), part = members[0].part;
    const group: CircuitMarkGroup<T> = { id: circuitMarkGroupId(members.map(mark => mark.id)), rect: cluster.rect, members };
    if (members.length > 1 && part && members.every(mark => mark.part === part)) group.part = part;
    return group;
  });
}
