/**
 * Reads the electrical figures two BOMs write differently about the same part, so they can be compared as numbers:
 * 「MLCC 0.1UF/16V(0402) X7R 10%」 and 「CHIP CAP C 0.1U 16V K0402 X7R」 are the same capacitor.
 * Only what is written is read. A figure one side does not state is left out of the comparison, never guessed.
 */
export type BomSpecKind = "capacitor" | "resistor" | "inductor" | "bead" | "crystal";
export type BomSpecField = "kind" | "value" | "voltage" | "tolerance" | "size" | "dielectric" | "power";
export interface BomSpec {
  kind?: BomSpecKind;
  /** Farads, ohms, henries or hertz, by kind. */
  value?: number;
  /** A resistance written in capitals as 「10MOHM」 may be 10 mΩ or 10 MΩ. */
  valueUnsure?: boolean;
  voltage?: number;
  /** Per cent. */
  tolerance?: number;
  /** EIA size code, four or five digits. */
  size?: string;
  dielectric?: string;
  /** Watts. */
  power?: number;
}
export interface BomSpecDifference { field: BomSpecField; own: string; nv: string }

export const BOM_SPEC_KIND_LABELS: Record<BomSpecKind, string> = { capacitor: "電容", resistor: "電阻", inductor: "電感", bead: "磁珠", crystal: "石英振盪" };
const VALUE_LABELS: Record<BomSpecKind, string> = { capacitor: "容值", resistor: "阻值", inductor: "感值", bead: "阻抗", crystal: "頻率" };
const FIELD_LABELS: Record<Exclude<BomSpecField, "value">, string> = { kind: "種類", voltage: "耐壓", tolerance: "誤差", size: "尺寸", dielectric: "介質", power: "功率" };
export const bomSpecFieldLabel = (field: BomSpecField, kind?: BomSpecKind) => field === "value" ? (kind ? VALUE_LABELS[kind] : "數值") : FIELD_LABELS[field];

const SIZES = ["01005", "0201", "0402", "0603", "0805", "1206", "1210", "1808", "1812", "1825", "2010", "2220", "2512"];
const SHORT_SIZES: Record<string, string> = { "201": "0201", "402": "0402", "603": "0603", "805": "0805" };
/** EIA tolerance letters that mean a percentage. B, C and D are absolute picofarads on small capacitors, so they are not read. */
const TOLERANCE_LETTERS: Record<string, number> = { F: 1, G: 2, J: 5, K: 10, M: 20 };
const DIELECTRICS = "X5R|X6S|X6T|X7R|X7S|X7T|X8L|X8R|Y5V|Z5U|U2J|C0G|COG|NP0|NPO";

function detectKind(text: string): BomSpecKind | undefined {
  if (/(?<![A-Z])(?:XTAL|CRYSTAL|OSC|OSCILLATOR)(?![A-Z])/.test(text)) return "crystal";
  if (/BEAD/.test(text)) return "bead";
  if (/(?<![A-Z])(?:IND|INDUCTOR|CHOKE)(?![A-Z])/.test(text)) return "inductor";
  if (/(?<![A-Z])(?:MLCC|CAP|CAPACITOR)(?![A-Z])/.test(text)) return "capacitor";
  if (/(?<![A-Z])(?:RES|RESISTOR)(?![A-Z])/.test(text)) return "resistor";
  return undefined;
}

/** The kind a reference designator suggests when the text names none. L may be a bead, so it is not used. */
export function bomSpecKindFromRef(ref: string): BomSpecKind | undefined {
  const prefix = /^[A-Z]+/.exec(ref.toUpperCase())?.[0] ?? "";
  if (prefix === "C" || prefix === "PC") return "capacitor";
  if (prefix === "R" || prefix === "PR") return "resistor";
  return undefined;
}

const number = (value: string) => Number(value);

function readResistance(original: string, upper: string): Pick<BomSpec, "value" | "valueUnsure"> {
  // 「mΩ」 survives only in the original case; in capitals the same letters mean megohm.
  const milli = /(?<![0-9.A-Za-z])(\d+(?:\.\d+)?)\s*m\s*(?:[Oo]hms?|Ω|R\b)/.exec(original);
  if (milli) return { value: number(milli[1]) / 1000 };
  const scale = (unit: string | undefined) => unit === "K" ? 1e3 : unit === "M" ? 1e6 : unit === "G" ? 1e9 : 1;
  // A number in front of 「OHM」 is the strongest reading, also when it is glued to a word: 「FILM33.2KOHM」.
  const stated = /(?<![0-9.])(\d+(?:\.\d+)?)\s*([KMG])?\s*OHMS?(?![A-Z])/.exec(upper);
  if (stated) return { value: number(stated[1]) * scale(stated[2]), ...(stated[2] === "M" ? { valueUnsure: true } : {}) };
  const infix = /(?<![A-Z0-9.])(\d+)([RKM])(\d+)(?![A-Z0-9.])/.exec(upper);
  if (infix) return { value: number(`${infix[1]}.${infix[3]}`) * (infix[2] === "R" ? 1 : scale(infix[2])) };
  const leading = /(?<![A-Z0-9.])R(\d+)(?![A-Z0-9.])/.exec(upper);
  if (leading) return { value: number(`0.${leading[1]}`) };
  const bare = /(?<![A-Z0-9./])(\d+(?:\.\d+)?)([KMG]|R)?(?![A-Z0-9./%])/.exec(upper);
  if (bare) return { value: number(bare[1]) * (bare[2] === "R" ? 1 : scale(bare[2])) };
  return {};
}

function readByUnit(upper: string, units: Record<string, number>, infix = false): number | undefined {
  const names = Object.keys(units).sort((left, right) => right.length - left.length).join("|");
  // 「4U7」 is 4.7 µF. It is read first: 「number then unit」 would stop at 「4U」 and call it 4 µF.
  const short = infix ? new RegExp(`(?<![A-Z0-9.])(\\d+)(${names})(\\d+)(?![A-Z0-9.])`).exec(upper) : null;
  if (short) return number(`${short[1]}.${short[3]}`) * units[short[2]];
  const stated = new RegExp(`(?<![A-Z0-9.])(\\d+(?:\\.\\d+)?)\\s*(${names})(?![A-Z])`).exec(upper);
  return stated ? number(stated[1]) * units[stated[2]] : undefined;
}

/**
 * `sizeOnly` reads a second, free-text field for the one figure it is trusted for (「0402 tolerance=0.1」, 「402」):
 * the thickness tolerances and application notes written there are not electrical figures.
 */
export function parseBomSpec(source: string, options: { sizeOnly?: boolean } = {}): BomSpec {
  const original = String(source ?? "").normalize("NFKC").replace(/[µμ]/g, "u");
  let upper = original.toUpperCase().replace(/Ω/g, "OHM");
  const spec: BomSpec = {};
  if (options.sizeOnly) {
    const full = new RegExp(`(?<![A-Z0-9.])(${SIZES.join("|")})(?![A-Z0-9.])`).exec(upper);
    const short = /(?<![A-Z0-9.=])(201|402|603|805)(?![A-Z0-9.])/.exec(upper);
    if (full) spec.size = full[1]; else if (short) spec.size = SHORT_SIZES[short[1]];
    return spec;
  }
  const kind = detectKind(upper);
  if (!kind) return spec;
  spec.kind = kind;

  // A power rating goes first: its 「1/16」 would otherwise read as two numbers, and 「1/16W0402」 hides the size.
  const fraction = /(?<![0-9.])(\d+)\s*\/\s*(\d+)\s*W(?![A-Z])/.exec(upper);
  // CPU AML expresses e.g. 1/16 W as 62.5 mW. Read the lowercase milli prefix before case folding.
  const milliwatts = /(?<![A-Za-z0-9./])(\d+(?:\.\d+)?)\s*m[Ww](?![A-Za-z])/.exec(original);
  const watts = /(?<![A-Z0-9./])(\d+(?:\.\d+)?)\s*W(?![A-Z])/.exec(upper);
  if (kind === "resistor") {
    if (fraction) spec.power = number(fraction[1]) / number(fraction[2]);
    else if (milliwatts) spec.power = number(milliwatts[1]) / 1000;
    else if (watts) spec.power = number(watts[1]);
  }
  if (fraction) upper = upper.replace(fraction[0], " ");
  else if (milliwatts && kind === "resistor") upper = upper.replace(milliwatts[0].toUpperCase(), " ");
  else if (watts && kind === "resistor") upper = upper.replace(watts[0], " ");
  upper = upper.replace(/[/(),;]/g, " ");

  const dielectric = new RegExp(`(?<![A-Z0-9])(${DIELECTRICS})(?![A-Z0-9])`).exec(upper);
  if (dielectric && kind === "capacitor") spec.dielectric = /^(?:C0G|COG|NP0|NPO)$/.test(dielectric[1]) ? "C0G" : dielectric[1];
  if (dielectric) upper = upper.replace(dielectric[0], " ");

  // 「K0402」 is a tolerance letter in front of the size; 「CC0402KRX7R」 is a part number and is left alone.
  const passive = kind !== "crystal";
  // 「1210 OHM」 is a resistance, not a size.
  const size = passive ? new RegExp(`(?<![A-Z0-9.])([FGJKM])?(${SIZES.join("|")})(?![A-Z0-9.])(?!\\s*(?:OHM|K\\b|R\\b))`).exec(upper) : null;
  if (size) {
    spec.size = size[2];
    if (size[1]) spec.tolerance = TOLERANCE_LETTERS[size[1]];
    upper = upper.replace(size[0], " ");
  }
  const percent = /(\d+(?:\.\d+)?)\s*%/.exec(upper);
  if (percent) { spec.tolerance = number(percent[1]); upper = upper.replace(percent[0], " "); }
  else if (spec.tolerance === undefined && passive) {
    const letter = /(?<![A-Z0-9.])([FGJKM])(?![A-Z0-9.])/.exec(upper);
    if (letter) { spec.tolerance = TOLERANCE_LETTERS[letter[1]]; upper = upper.replace(letter[0], " "); }
  }
  const voltage = /(?<![A-Z0-9.])(\d+(?:\.\d+)?)\s*(K)?V(?:DC)?(?![A-Z0-9])/.exec(upper);
  if (voltage) {
    if (kind === "capacitor") spec.voltage = number(voltage[1]) * (voltage[2] ? 1000 : 1);
    upper = upper.replace(voltage[0], " ");
  }

  if (kind === "capacitor") spec.value = readByUnit(upper, { PF: 1e-12, P: 1e-12, NF: 1e-9, N: 1e-9, UF: 1e-6, U: 1e-6 }, true);
  else if (kind === "inductor") spec.value = readByUnit(upper, { NH: 1e-9, UH: 1e-6, MH: 1e-3 });
  else if (kind === "crystal") spec.value = readByUnit(upper, { HZ: 1, KHZ: 1e3, MHZ: 1e6 });
  else if (kind === "bead") {
    const stated = /(?<![0-9.])(\d+(?:\.\d+)?)\s*(K)?\s*OHMS?(?![A-Z])/.exec(upper);
    if (stated) spec.value = number(stated[1]) * (stated[2] ? 1000 : 1);
  } else Object.assign(spec, readResistance(original.replace(/[/(),;]/g, " "), upper));
  if (spec.value === undefined) delete spec.value;
  return spec;
}

/** The name carries the figures; the second field only supplies a size the name left out. */
export function parseOwnBomSpec(name: string, description: string): BomSpec {
  const spec = parseBomSpec(name);
  if (spec.kind && spec.kind !== "crystal" && !spec.size) {
    const size = parseBomSpec(description, { sizeOnly: true }).size;
    if (size) spec.size = size;
  }
  return spec;
}

const trim = (value: number) => String(Number(value.toPrecision(6)));
function scaled(value: number, steps: Array<[number, string]>) {
  for (const [factor, unit] of steps) if (Math.abs(value) >= factor * 0.999999) return `${trim(value / factor)} ${unit}`;
  const [factor, unit] = steps[steps.length - 1];
  return `${trim(value / factor)} ${unit}`;
}

export function formatBomSpecValue(kind: BomSpecKind, value: number) {
  if (kind === "capacitor") return scaled(value, [[1e-6, "µF"], [1e-9, "nF"], [1e-12, "pF"]]);
  if (kind === "inductor") return scaled(value, [[1e-3, "mH"], [1e-6, "µH"], [1e-9, "nH"]]);
  if (kind === "crystal") return scaled(value, [[1e6, "MHz"], [1e3, "kHz"], [1, "Hz"]]);
  if (value === 0) return "0 Ω";
  return scaled(value, [[1e6, "MΩ"], [1e3, "kΩ"], [1, "Ω"], [1e-3, "mΩ"]]);
}

function formatPower(value: number) {
  const denominator = Math.round(1 / value);
  return value < 1 && Math.abs(1 / denominator - value) < 1e-9 ? `1/${denominator} W` : `${trim(value)} W`;
}

export function formatBomSpecField(spec: BomSpec, field: BomSpecField): string {
  if (field === "kind") return spec.kind ? BOM_SPEC_KIND_LABELS[spec.kind] : "";
  if (field === "value") return spec.kind && spec.value !== undefined ? formatBomSpecValue(spec.kind, spec.value) : "";
  if (field === "voltage") return spec.voltage === undefined ? "" : `${trim(spec.voltage)} V`;
  if (field === "tolerance") return spec.tolerance === undefined ? "" : `${trim(spec.tolerance)}%`;
  if (field === "power") return spec.power === undefined ? "" : formatPower(spec.power);
  return spec[field] ?? "";
}

const close = (left: number, right: number) => left === right || Math.abs(left - right) <= Math.max(Math.abs(left), Math.abs(right)) * 1e-6;
export const BOM_SPEC_FIELDS = ["value", "size", "voltage", "dielectric", "tolerance", "power"] as const;

/**
 * `compared` lists the figures both sides state; `differences` the ones that disagree; `unsure` the ones written
 * in a way that cannot be told apart (a resistance that may be milliohm or megohm).
 */
export function compareBomSpecs(own: BomSpec, nv: BomSpec): { compared: BomSpecField[]; differences: BomSpecDifference[]; unsure: BomSpecField[] } {
  const compared: BomSpecField[] = [], differences: BomSpecDifference[] = [], unsure: BomSpecField[] = [];
  if (!own.kind || !nv.kind) return { compared, differences, unsure };
  const sameFamily = own.kind === nv.kind || [own.kind, nv.kind].every(kind => kind === "inductor" || kind === "bead");
  if (!sameFamily) {
    differences.push({ field: "kind", own: BOM_SPEC_KIND_LABELS[own.kind], nv: BOM_SPEC_KIND_LABELS[nv.kind] });
    return { compared: ["kind"], differences, unsure };
  }
  // A bead's impedance and an inductor's inductance are different quantities.
  const sameQuantity = own.kind === nv.kind;
  for (const field of BOM_SPEC_FIELDS) {
    const left = own[field], right = nv[field];
    if (left === undefined || right === undefined || field === "value" && !sameQuantity) continue;
    // A 0 Ω link has no meaningful tolerance.
    if (field === "tolerance" && own.kind === "resistor" && own.value === 0 && nv.value === 0) continue;
    compared.push(field);
    const equal = typeof left === "number" && typeof right === "number" ? close(left, right) : left === right;
    if (equal) continue;
    if (field === "value" && own.kind === "resistor" && (own.valueUnsure || nv.valueUnsure)
      && typeof left === "number" && typeof right === "number" && (close(left * 1e9, right) || close(left, right * 1e9))) { unsure.push(field); continue; }
    differences.push({ field, own: formatBomSpecField(own, field), nv: formatBomSpecField(nv, field) });
  }
  return { compared, differences, unsure };
}
