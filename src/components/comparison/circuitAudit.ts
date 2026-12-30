export interface DrawingEvidence {
  preview?: number;
  status: "nearby" | "ref" | "page" | "missing" | "ambiguous";
  page: number | null;
  box: number[];
  matched: string[];
  labelBoxes: Record<string, number[]>;
}

interface Located {
  ref: string;
  a?: DrawingEvidence;
  b?: DrawingEvidence;
}

export interface CircuitDecision extends Located {
  key: string;
  rule: string;
  level: "likely" | "review" | "unlikely" | "unknown";
  summary: string;
  reason: string;
  action: string;
  before: string;
  after: string;
  refs: string[];
  peers: string[];
}

export interface ResistorRisk extends Located {
  page: number | null;
  nets: [string, string];
  volts: [number, number];
  ohms: number;
  watts: number;
  rating: number;
  source: string;
  voltageSource: string[];
  previousOhms: number | null;
  previousBomOhms: number | null;
  previousSymbolOhms: number | null;
  previousChangeTo: boolean;
  previousConflict: boolean;
}

export interface CircuitAudit {
  notes: string[];
  errors: CircuitDecision[];
  power: null | { checked: number; total: number; skipped: Record<string, number>; risks: ResistorRisk[] };
}

const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every(v => typeof v === "string");
const count = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const page = (x: unknown) => x === null || (count(x) && x > 0);
const box = (x: unknown) => Array.isArray(x) && x.length === 4 && x.every(n => Number.isFinite(n) && n >= 0 && n <= 1)
  && x[0] < x[2] && x[1] < x[3];
function drawing(x: unknown) {
  if (x === undefined) return true;
  return obj(x) && typeof x.status === "string" && ["nearby", "ref", "page", "missing", "ambiguous"].includes(x.status)
    && page(x.page) && (x.preview === undefined || (count(x.preview) && x.preview > 0)) && Array.isArray(x.box) && (x.box.length === 0 || box(x.box))
    && strings(x.matched) && obj(x.labelBoxes) && Object.values(x.labelBoxes).every(box);
}

function located(x: unknown): x is Record<string, unknown> {
  return obj(x) && typeof x.ref === "string" && drawing(x.a) && drawing(x.b);
}

// Backups can originate outside the application. Validate finite values and normalized crop coordinates.
export function validCircuitAudit(value: unknown): value is CircuitAudit {
  if (!obj(value) || !strings(value.notes) || !Array.isArray(value.errors) || value.errors.length > 100000) return false;
  if (!value.errors.every(x => located(x) && strings(x.refs) && strings(x.peers)
    && ["key", "rule", "level", "summary", "reason", "action", "before", "after"].every(k => typeof x[k] === "string")
    && ["likely", "review", "unlikely", "unknown"].includes(String(x.level)))) return false;
  const p = value.power;
  return p === null || (obj(p) && count(p.total) && count(p.checked) && p.total >= p.checked
    && obj(p.skipped) && Object.values(p.skipped).every(count)
    && Array.isArray(p.risks) && p.risks.length <= p.checked && p.risks.every(x =>
      located(x) && page(x.page) && strings(x.nets) && x.nets.length === 2 && strings(x.voltageSource)
      && Array.isArray(x.volts) && x.volts.length === 2 && x.volts.every(Number.isFinite)
      && [x.ohms, x.rating, x.watts].every(n => typeof n === "number" && Number.isFinite(n) && n > 0)
      && typeof x.source === "string" && [x.previousOhms, x.previousBomOhms, x.previousSymbolOhms].every(n => n === null || Number.isFinite(n))
      && typeof x.previousChangeTo === "boolean" && typeof x.previousConflict === "boolean"));
}
