import { supabase } from "@/integrations/supabase/client";
import { bomCompareObjectMissing, createBomCompareStore, type BomCompareBucket, type BomCompareBucketError } from "./bomCompareBoard";
import { MATERIAL_SPEC_BUCKET } from "./materialSpecDocuments";
import { archiveStore } from "./bomCompareArchiveStorage";

/**
 * Where BOM COMPARE keeps each board's files: the 料號申請 SPEC file store,
 * under bom-compare/<board>/. It is private: 料號申請 view to read, edit to
 * write, 50 MB a file. The two files, the list of comparisons and the ticks and notes all live there.
 */
const files = () => supabase.storage.from(MATERIAL_SPEC_BUCKET);
let reads = 0;

/**
 * The two lists change, and the file store may answer a plain download from a copy kept along the way for up to a
 * minute. A link made for this one read, with something unique on it, is always answered from what is stored now.
 */
async function readNow(path: string): Promise<{ data: Blob | null; error: BomCompareBucketError | null }> {
  const signed = await files().createSignedUrl(path, 60);
  if (signed.error || !signed.data?.signedUrl) return { data: null, error: signed.error ?? { message: "讀取失敗" } };
  const response = await fetch(`${signed.data.signedUrl}&v=${Date.now()}-${reads++}`, { cache: "no-store" });
  if (response.ok) return { data: await response.blob(), error: null };
  const said = await response.json().catch(() => null) as { message?: string; statusCode?: string } | null;
  return { data: null, error: { message: said?.message || `HTTP ${response.status}`, status: response.status, statusCode: said?.statusCode } };
}

const bucket: BomCompareBucket = {
  upload: (path, body, options) => files().upload(path, body, options),
  async download(path, fresh) {
    if (fresh) {
      const now = await readNow(path).catch((failure: unknown) => ({ data: null, error: { message: failure instanceof Error ? failure.message : "讀取失敗" } }));
      if (now.data || now.error && bomCompareObjectMissing(now.error)) return now;
      // The link could not be made or followed: the plain download is the second way, at worst a minute behind.
    }
    // The two files of a comparison never change once stored, so the plain download is right for them.
    return files().download(path);
  },
};

export const bomCompareStore = { ...createBomCompareStore(() => bucket), archive: archiveStore };
