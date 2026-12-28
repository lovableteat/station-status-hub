import { useEffect, useId, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { filePath } from "./files";
import { readEngineFile } from "./inputBytes";
import type { EngineRuntime } from "./runtime";
import type { EngineMode } from "./engineSettings";
import { SKU_HINT, SKU_LABEL, SKU_NONE, SKU_OPEN_HINT, SKU_READING, bothSidesNote, columnOf, dsnIdentity, loadRemembered, noneHint, noneLabel, openPartsText, openToggleLabel, optionHint, optionLabel, parseSkuAnswer, remember, rememberedFor, saveRemembered, selectValue, sideSku, skuNotes, type SkuAnswer } from "./skuChoice";

/** The compare settings that change how the DSN marks are read (the rule profile may bring its own "not installed" list). */
export interface SkuPeekOptions { config?: File; ruleProfile?: unknown; isAdmin?: boolean }
/** What a side reports to the page: the column it shows, and what the compare gets (undefined = the tool picks). */
export interface SkuSideState { shown: string; send?: string }

const CONFIG_LIMIT = 2 * 1024 * 1024;
const stamp = (file?: File) => file ? dsnIdentity({ path: filePath(file), lastModified: file.lastModified, size: file.size }) : "";

function optionsKey(options?: SkuPeekOptions): string {
  const profile = options?.ruleProfile as { profile_id?: unknown; revision?: unknown; options?: { not_populated?: unknown } } | null | undefined;
  return JSON.stringify([stamp(options?.config), profile?.profile_id ?? "", profile?.revision ?? "", profile?.options?.not_populated ?? null, options?.isAdmin === true]);
}

/** 上件組合（SKU） of one side, under its file table: which SKU column of the DSN decides what is installed (desktop ui_sku.py). */
export function SkuPicker({ side, dsn, pstxprt, bom, settled, runtime, engineMode, disabled, options, onSku }: { side: "A" | "B"; dsn?: File; pstxprt?: File; bom?: File; settled: boolean; runtime: EngineRuntime; engineMode: EngineMode; disabled: boolean; options?: SkuPeekOptions; onSku?: (state?: SkuSideState) => void }) {
  const id = useId();
  const [remembered, setRemembered] = useState(loadRemembered);
  const [answer, setAnswer] = useState<{ base: string; key: string; value: SkuAnswer }>();
  // Bumped when a reply was dropped because the engine was cancelled meanwhile: the same files are read again.
  const [retry, setRetry] = useState(0);
  const dsnId = stamp(dsn);
  const choice = dsnId ? rememberedFor(remembered, dsnId) : undefined;
  // base = the files and settings read; key = base + the choice sent with it. A new choice re-reads, the picker stays on screen.
  const base = dsnId && settled ? JSON.stringify([engineMode, dsnId, stamp(pstxprt), stamp(bom), optionsKey(options)]) : "";
  const key = base ? JSON.stringify([base, choice ?? null]) : "";
  const current = answer && answer.base === base ? answer : undefined;
  const fresh = current?.key === key;
  const generation = runtime.generation;
  const inputs = useRef({ base, dsn, pstxprt, bom, options, choice });
  inputs.current = { base, dsn, pstxprt, bom, options, choice };
  const latest = useRef(key);
  const inflight = useRef("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { latest.current = key; }, [key]);
  useEffect(() => {
    // A compare in progress (disabled) only delays the read; a reply for files or a choice no longer on screen is dropped.
    if (!key || disabled || fresh || inflight.current === key) return;
    inflight.current = key;
    const { base: readBase, dsn: file, pstxprt: parts, bom: list, options: settings, choice: chosen } = inputs.current;
    const read = (source: File) => readEngineFile(source, filePath(source));
    void (async () => {
      let value: SkuAnswer;
      try {
        if (!file || (settings?.config && settings.config.size > CONFIG_LIMIT)) throw new Error("no picker");
        const payload = {
          dsn: await read(file), ...(parts && { pstxprt: await read(parts) }), ...(list && { bom: await read(list) }), ...(chosen !== undefined && { choice: chosen }),
          options: { ...(settings?.config && { config: await settings.config.text() }), ...(settings?.ruleProfile != null && { ruleProfile: settings.ruleProfile }), ...(settings?.isAdmin !== undefined && { isAdmin: settings.isAdmin }) },
        };
        value = parseSkuAnswer(await runtime.request<unknown>("sku", payload));
      } catch {
        // An older worker or server refuses the kind; a cancelled or failed read is the same: no picker, the compare picks by itself.
        value = { available: false };
      }
      if (inflight.current === key) inflight.current = "";
      if (!alive.current || latest.current !== key) return;
      if (runtime.generation !== generation) setRetry(n => n + 1);
      else setAnswer({ base: readBase, key, value });
    })();
  }, [key, disabled, fresh, runtime, generation, retry]);
  const peek = current?.value.available ? current.value : undefined;
  const { shown, send } = sideSku(current?.value, fresh, choice, Boolean(key) && !current);
  const report = useRef(onSku);
  report.current = onSku;
  useEffect(() => { report.current?.(shown === undefined ? undefined : { shown, send }); }, [shown, send]);
  useEffect(() => () => report.current?.(undefined), []);
  const choose = (value: string) => {
    if (!dsnId) return;
    // Read the stored list again: the other side may have remembered its own DSN since this panel opened.
    const next = remember(loadRemembered(), dsnId, columnOf(value));
    saveRemembered(next);
    setRemembered(next);
  };
  const failed = current?.value;
  const error = failed?.available === false ? failed.error : undefined;
  // Nothing to choose (no SKU column, an older engine, no DSN): no picker and no empty space.
  if (!key || (current && !peek && !error)) return null;
  return <div className="comparison-sku" data-side={side}>
    {!current && !disabled && <p className="comparison-input-footnote" role="status">{SKU_READING}</p>}
    {error && <p className="comparison-input-warning" role="status"><AlertCircle /><span>{error}</span></p>}
    {peek && <>
      <div className="comparison-sku-pick">
        <Label htmlFor={id}>{SKU_LABEL}</Label>
        <Select value={selectValue(shown ?? "")} onValueChange={choose} disabled={disabled}>
          <SelectTrigger id={id} title={SKU_HINT} aria-busy={!fresh || undefined} aria-label={`${side} 版${SKU_LABEL}`} className="comparison-sku-select"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={SKU_NONE} title={noneHint(peek.bomDecides)}>{noneLabel(peek.bomDecides)}</SelectItem>
            {peek.columns.map(column => <SelectItem key={column.name} value={column.name} title={optionHint(column)}>{optionLabel(column)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      {skuNotes(peek).map(note => note.kind === "warning"
        ? <div key={note.text} className="comparison-sku-warning">
          <p className="comparison-input-warning" role="status"><AlertCircle /><span>{note.text}</span></p>
          {note.open && <details className="comparison-sku-open"><summary title={SKU_OPEN_HINT}>{openToggleLabel(peek)}</summary><p>{openPartsText(peek)}</p></details>}
        </div>
        : <p key={note.text} className="comparison-input-footnote comparison-sku-note">{note.text}</p>)}
    </>}
  </div>;
}

/** The information line under the two panels when A and B are judged with different SKU columns. */
export function SkuBothNote({ a, b }: { a?: SkuSideState; b?: SkuSideState }) {
  const text = a && b ? bothSidesNote(a.shown, b.shown) : "";
  return text ? <p className="comparison-input-footnote comparison-sku-both" role="status">{text}</p> : null;
}
