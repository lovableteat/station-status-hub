// Vite emits only static package assets; font/CMap requests never send a PDF to another service.
const resources = import.meta.glob<string>([
  "../../../node_modules/pdfjs-dist/cmaps/*.bcmap",
  "../../../node_modules/pdfjs-dist/standard_fonts/*.pfb",
  "../../../node_modules/pdfjs-dist/standard_fonts/*.ttf",
  "../../../node_modules/pdfjs-dist/wasm/*.wasm",
], { eager: true, query: "?url", import: "default" });

async function readResource(folder: string, filename: string): Promise<Uint8Array> {
  const entry = Object.entries(resources).find(([path]) => path.endsWith(`/${folder}/${filename}`));
  if (!entry) throw new Error(`PDF 資源不存在：${filename}`);
  const response = await fetch(entry[1]);
  if (!response.ok) throw new Error(`無法載入 PDF 資源：${filename}`);
  return new Uint8Array(await response.arrayBuffer());
}

export class LocalCMapReaderFactory {
  async fetch({ name }: { name: string }) { return { cMapData: await readResource("cmaps", `${name}.bcmap`), isCompressed: true }; }
}
export class LocalStandardFontDataFactory {
  async fetch({ filename }: { filename: string }) { return readResource("standard_fonts", filename); }
}
export class LocalWasmFactory {
  async fetch({ filename }: { filename: string }) { return readResource("wasm", filename); }
}


export async function loadComparisonPdfReader() {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  // PDF.js transfers this copy to its worker. Keep the original available for export.
  return (bytes: ArrayBuffer) => pdfjs.getDocument({
    data: new Uint8Array(bytes.slice(0)), isEvalSupported: false, useSystemFonts: false, useWorkerFetch: false,
    CMapReaderFactory: LocalCMapReaderFactory, StandardFontDataFactory: LocalStandardFontDataFactory, WasmFactory: LocalWasmFactory,
  });
}
