import type { CircuitCropRect } from "./circuitPdf";

/**
 * One place on the drawing with too many boxes (2026-12-02, owner: 「如果同一個地方同一個元件上面的有問題的地方被框的太多你
 * 就給我框一個大的，然後把所有內容貼進去就好不要影響我看到裡面的元件」): marks of one drawing whose boxes, as drawn on screen,
 * touch or overlap are drawn as one outline around them all, and clicking it shows every one of them. A group never grows
 * past GROUP_MAX of the page either way, so one large drawing difference does not swallow the marks around it. Zooming in
 * pulls the boxes apart again. Pure: sizes are CSS pixels of the drawing on screen.
 */
export interface CircuitMarkGroup<T> {
  /** The mark's own id when it is alone; `group:` and the ids of its marks when it holds several. */
  id: string;
  rect: CircuitCropRect;
  /** Its marks, in the order given. */
  members: T[];
}

/** How far outside its area a box is drawn (CSS: 4 px each side, and at least 18 px across). Boxes whose drawn edges overlap or meet are one place. */
const DRAWN_EDGE = 4, DRAWN_MIN = 18, TOUCH = 0;
/** A group never covers more than this share of the page's width or height. */
const GROUP_MAX = 0.3;

const bounds = (rects: readonly CircuitCropRect[]): CircuitCropRect => {
  const left = Math.min(...rects.map(rect => rect.x)), top = Math.min(...rects.map(rect => rect.y));
  return { x: left, y: top, width: Math.max(...rects.map(rect => rect.x + rect.width)) - left, height: Math.max(...rects.map(rect => rect.y + rect.height)) - top };
};

export const circuitMarkGroupId = (ids: readonly string[]) => ids.length === 1 ? ids[0] : `group:${ids.join("+")}`;

export function groupCircuitMarks<T extends { id: string; rect: CircuitCropRect }>(marks: readonly T[], width: number, height: number): CircuitMarkGroup<T>[] {
  // The box as drawn on screen, in pixels.
  const drawn = (rect: CircuitCropRect) => {
    const w = Math.max(rect.width * width + 2 * DRAWN_EDGE, DRAWN_MIN), h = Math.max(rect.height * height + 2 * DRAWN_EDGE, DRAWN_MIN);
    const cx = (rect.x + rect.width / 2) * width, cy = (rect.y + rect.height / 2) * height;
    return { left: cx - w / 2, right: cx + w / 2, top: cy - h / 2, bottom: cy + h / 2 };
  };
  const touches = (a: ReturnType<typeof drawn>, b: ReturnType<typeof drawn>) => a.left <= b.right + TOUCH && b.left <= a.right + TOUCH && a.top <= b.bottom + TOUCH && b.top <= a.bottom + TOUCH;
  const clusters = marks.map((mark, index) => ({ members: [index], boxes: [drawn(mark.rect)], rect: mark.rect }));
  // Join any two clusters with touching boxes while the result stays small enough, until nothing more joins.
  for (let joined = true; joined;) {
    joined = false;
    for (let i = 0; i < clusters.length && !joined; i++) for (let j = i + 1; j < clusters.length && !joined; j++) {
      const a = clusters[i], b = clusters[j];
      if (!a.boxes.some(left => b.boxes.some(right => touches(left, right)))) continue;
      const rect = bounds([a.rect, b.rect]);
      if (rect.width > GROUP_MAX || rect.height > GROUP_MAX) continue;
      clusters[i] = { members: [...a.members, ...b.members].sort((x, y) => x - y), boxes: [...a.boxes, ...b.boxes], rect };
      clusters.splice(j, 1);
      joined = true;
    }
  }
  return clusters.sort((a, b) => a.members[0] - b.members[0]).map(cluster => {
    const members = cluster.members.map(index => marks[index]);
    return { id: circuitMarkGroupId(members.map(mark => mark.id)), rect: cluster.rect, members };
  });
}
