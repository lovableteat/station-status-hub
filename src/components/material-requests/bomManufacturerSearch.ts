import { supabase } from "@/integrations/supabase/client";
import { withReadDeadline } from "@/lib/readDeadline";
import { normalizeApiKeyPermissions } from "../api-management/apiKeyHelpers";
import { AiRequestFailure } from "../api-management/aiRequestRecovery";
import { OPENAI_MANUFACTURER_SEARCH } from "../api-management/aiProviderTransport";
import { trackedProviderFetch } from "../api-management/aiUsageTelemetry";
import { manufacturerDomains } from "./bomManufacturerDomains.ts";
import type { Lookup as SearchRequest, Citation as SearchHit } from "./bomManufacturerEvidence.ts";

type ManufacturerSearch = (request: SearchRequest, signal: AbortSignal) => Promise<SearchHit[]>;

function webSearchBody(model: string, { maker, mpn, domains }: SearchRequest) {
  // Project these two identifiers explicitly. A caller may hold a whole BOM line.
  if (!/^[A-Z0-9][A-Z0-9._+/#,()-]{2,79}$/.test(mpn) || !/\d/.test(mpn))
    throw new Error("廠牌或廠商料號格式不清楚，請確認完整料號。");
  const official = manufacturerDomains[maker];
  if (!Array.isArray(official) || !domains.length || domains.some(domain => !official.includes(domain)))
    throw new Error("找不到這家原廠的官方網站。");
  return { model, maker, mpn, domains: [...domains] };
}

function originalSite(raw: unknown, domains: string[]) {
  if (typeof raw !== "string" || !raw.startsWith("https://") || /[\s\\]/.test(raw)) return;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.port) return;
    if (!domains.some(domain => url.hostname === domain || url.hostname.endsWith("." + domain))) return;
    // Compare the same page with and without the citation's tracking tag or fragment.
    url.hash = "";
    url.searchParams.delete("utm_source");
    return url.href;
  } catch { return; }
}

type SearchOutput = {
  type: string; status: string; role?: string;
  action?: { type?: string; sources?: { type: string; url: string }[] };
  content?: { type: string; text: string; annotations?: { type: string; url: string; start_index: number; end_index: number }[] }[];
};

/** A cited search result is a lead for review, not independent verification of the page. */
function readHits(response: { status?: string; output?: SearchOutput[] }, { domains, mpn }: SearchRequest) {
  if (response?.status !== "completed" || !Array.isArray(response.output))
    throw new Error("原廠搜尋沒有完成，請稍後重試。");
  const searches = response.output.filter(item => item?.type === "web_search_call" && item.status === "completed" && item.action?.type === "search");
  if (!searches.length) throw new Error("這個模型沒有執行網頁搜尋，請到 API 管理確認設定。");
  const sources = new Set<string>();
  for (const { action } of searches) {
    if (!Array.isArray(action.sources)) continue;
    for (const source of action.sources) {
      const page = source?.type === "url" && originalSite(source.url, domains);
      if (page) sources.add(page);
    }
  }
  const hits: SearchHit[] = [];
  for (const message of response.output) {
    if (message?.type !== "message" || message.status !== "completed" || message.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part?.type !== "output_text" || typeof part.text !== "string" || !Array.isArray(part.annotations)) continue;
      for (const citation of part.annotations) {
        if (citation?.type !== "url_citation") continue;
        const { url, start_index: start, end_index: end } = citation;
        const page = originalSite(url, domains);
        if (!page || !sources.has(page) || !Number.isInteger(start) || !Number.isInteger(end) || start <= 0 || end <= start || end > part.text.length) continue;
        // Bind each citation to its own line only. Do not borrow a code or a value from another line.
        const quote = part.text.slice(part.text.lastIndexOf("\n", start - 1) + 1, start)
          .trim().replace(/^[•*\s"“]+|[(*\s"”]+$/g, "");
        if (!quote.toUpperCase().startsWith(mpn.toUpperCase()) || !/^[\s:|]/.test(quote.slice(mpn.length))) continue;
        if (quote.length > 360 || !/\d/.test(quote.slice(mpn.length)) || /https?:|\b(?:not found|unverified|possibly|inferred)\b/i.test(quote)) continue;
        if (!hits.some(hit => hit.quote === quote && hit.url === url)) hits.push({ url, quote });
        if (hits.length === 2) return hits;
      }
    }
  }
  return hits;
}

export async function createManufacturerSearch(signal: AbortSignal): Promise<ManufacturerSearch> {
  signal.throwIfAborted();
  const { data, error } = await withReadDeadline(deadline => supabase.from("api_keys")
    .select("id,is_active,expires_at,permissions").eq("is_active", true)
    .order("created_at", { ascending: false }).abortSignal(AbortSignal.any([deadline, signal])), 15_000);
  signal.throwIfAborted();
  if (error) throw new Error("無法讀取 API 設定，請確認登入與使用權限。");
  const key = data?.find(record => {
    const { read, metadata } = normalizeApiKeyPermissions(record.permissions);
    return read && record.is_active && (!record.expires_at || Date.parse(record.expires_at) > Date.now())
      && metadata.provider.trim().toLowerCase() === "openai" && metadata.model.trim()
      && metadata.baseUrl.trim().replace(/\/+$/, "") === "https://api.openai.com/v1";
  });
  if (!key) throw new Error("請在 API 管理啟用可使用網頁搜尋的 OpenAI 模型，並確認讀取權限。");
  const model = normalizeApiKeyPermissions(key.permissions).metadata.model.trim();
  return async (request, querySignal) => {
    const active = AbortSignal.any([signal, querySignal]);
    active.throwIfAborted();
    if (key.expires_at && Date.parse(key.expires_at) <= Date.now()) throw new Error("OpenAI 金鑰已到期，請到 API 管理更新。");
    const body = webSearchBody(model, request);
    let response: Response;
    try {
      response = await trackedProviderFetch({
        apiKeyId: key.id, provider: "openai", model, source: "ai-chat", attemptNumber: 1,
        url: OPENAI_MANUFACTURER_SEARCH,
        init: { method: "POST", signal: active, body: JSON.stringify(body) },
      });
    } catch (cause) {
      active.throwIfAborted();
      if (cause instanceof AiRequestFailure && cause.kind === "tracking") throw cause;
      if (cause instanceof AiRequestFailure && cause.kind === "timeout") throw new Error("原廠搜尋逾時，請稍後重試。");
      throw new Error("無法連到 OpenAI 網頁搜尋，請確認網路或公司連線限制。");
    }
    active.throwIfAborted();
    if ([401, 403].includes(response.status)) throw new Error("無法使用 OpenAI 網頁搜尋，請確認金鑰和權限。");
    if ([400, 404].includes(response.status)) throw new Error("目前的 OpenAI 設定不支援網頁搜尋，請到 API 管理確認模型。");
    if (response.status === 429) throw new Error("OpenAI 搜尋已達用量限制，請稍後重試或檢查額度。");
    if (!response.ok) throw new Error("原廠搜尋暫時無法使用，請稍後重試。");
    const payload = await response.json().catch(() => null);
    active.throwIfAborted();
    return readHits(payload, body);
  };
}
