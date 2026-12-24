// Draws the part of a PDF page around error cases, with what the reader read drawn over it, to look at each case by eye.
// usage: node scripts/circuit-eval/answer-key/renderCases.mjs --pdf <file.pdf> --reading <folder> --out <folder for pictures>
//          ( --errors <errors.json> ( --ids 3,17 | --kind false-join [--limit 8] [--page 12] ) | --page 12 --box x,y,w,h [--name label] )
//          [--scale 5] [--margin 45] [--plain]
//   red box: the case; green: pins the reader read (Ref.pin and its line number); orange: parts the reader formed;
//   blue text: names the reader put on a line (at the first pin of that line). --plain draws the page only.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { openPdf, parseArgs, pageFile } from "./readPdf.mjs";

export async function renderRegion(pdf, pageNumber, region, scale, overlay) {
  const page = await pdf.getPage(pageNumber), viewport = page.getViewport({ scale });
  const width = Math.max(1, Math.ceil(region.width * scale)), height = Math.max(1, Math.ceil(region.height * scale));
  const made = pdf.canvasFactory.create(width, height), context = made.context;
  context.fillStyle = "#ffffff"; context.fillRect(0, 0, width, height);
  await page.render({ canvasContext: context, canvas: made.canvas, viewport, transform: [1, 0, 0, 1, -region.x * scale, -region.y * scale] }).promise;
  if (overlay) overlay(context, (x, y) => [(x - region.x) * scale, (y - region.y) * scale]);
  return made.canvas.toBuffer("image/png");
}

export function drawReading(context, at, record, scale, focus, plain) {
  const { netlist, width, height } = record;
  const rect = (box, colour, line = 1.5) => { const [x, y] = at(box.x * width, box.y * height); context.strokeStyle = colour; context.lineWidth = line; context.strokeRect(x, y, box.width * width * scale, box.height * height * scale); return [x, y]; };
  if (!plain) {
    context.font = `${Math.max(9, Math.round(scale * 2.1))}px sans-serif`;
    for (const part of netlist.drawn ?? []) { const [x, y] = rect(part.box, "rgba(255,140,0,0.9)", 1); context.fillStyle = "rgba(200,90,0,0.95)"; context.fillText(part.ref + (part.copy ? `#${part.copy}` : ""), x + 2, y - 2); }
    const named = new Map((netlist.names ?? []).map(item => [item.net, item.names])), shown = new Set();
    for (const pin of netlist.pins) {
      const [x, y] = rect(pin.box, "rgba(0,150,0,0.9)", 1);
      context.fillStyle = "rgba(0,110,0,0.95)"; context.fillText(`${pin.ref}.${pin.pin}${pin.guessed ? "?" : ""}${pin.noConnect ? " x" : ""} L${pin.net}`, x, y + pin.box.height * height * scale + Math.max(9, scale * 2.1));
      if (named.has(pin.net) && !shown.has(pin.net)) { shown.add(pin.net); context.fillStyle = "rgba(0,0,220,0.95)"; context.fillText(`=${named.get(pin.net).join("/")}`, x, y - 2); }
    }
  }
  for (const box of focus ?? []) if (box) rect({ x: box.x - 1.5 / width, y: box.y - 1.5 / height, width: box.width + 3 / width, height: box.height + 3 / height }, "rgba(230,0,0,0.95)", 2.5);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.pdf || !args.reading || !args.out) { console.error("usage: see the top of renderCases.mjs"); process.exit(2); }
  const scale = Number(args.scale ?? 5), margin = Number(args.margin ?? 45), out = path.resolve(args.out);
  await mkdir(out, { recursive: true });
  let cases = [];
  if (args.box) { const [x, y, width, height] = String(args.box).split(",").map(Number); cases = [{ id: args.name ?? "region", page: Number(args.page), kind: "region", box: { x, y, width, height }, exact: true }]; }
  else {
    const errors = JSON.parse(await readFile(path.resolve(args.errors), "utf8"));
    if (args.ids) { const ids = new Set(String(args.ids).split(",").map(Number)); cases = errors.filter(error => ids.has(error.id)); }
    else cases = errors.filter(error => (!args.kind || error.kind === args.kind) && (!args.page || error.page === Number(args.page))).slice(0, Number(args.limit ?? 8));
  }
  const pdf = await openPdf(path.resolve(args.pdf)), records = new Map();
  for (const item of cases) {
    if (!item.box) { console.log(`case ${item.id}: no place on the page`); continue; }
    if (!records.has(item.page)) records.set(item.page, JSON.parse(await readFile(pageFile(path.resolve(args.reading), item.page), "utf8")));
    const record = records.get(item.page), { width, height } = record;
    const boxes = [item.box, item.otherBox, item.nameBox, ...(item.boxes ?? [])].filter(Boolean), focus = [item.box, ...(item.boxes ?? [])];
    const x0 = Math.min(...boxes.map(box => box.x)) * width, y0 = Math.min(...boxes.map(box => box.y)) * height, x1 = Math.max(...boxes.map(box => box.x + box.width)) * width, y1 = Math.max(...boxes.map(box => box.y + box.height)) * height;
    const pad = item.exact ? 0 : margin;
    const region = { x: Math.max(0, x0 - pad), y: Math.max(0, y0 - pad), width: 0, height: 0 };
    region.width = Math.min(width, x1 + pad) - region.x; region.height = Math.min(height, y1 + pad) - region.y;
    // Keep a picture within what can be looked at in one go.
    const fit = Math.min(scale, 2600 / Math.max(region.width, region.height));
    const png = await renderRegion(pdf, item.page, region, fit, (context, at) => drawReading(context, at, record, fit, item.exact ? [] : focus, Boolean(args.plain)));
    const file = path.join(out, `p${String(item.page).padStart(2, "0")}-${item.kind}-${item.id}.png`);
    await writeFile(file, png);
    console.log(`${path.basename(file)} ${Math.round(region.width * fit)}x${Math.round(region.height * fit)}`);
  }
  await pdf.destroy();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
