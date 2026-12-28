import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
const { loader } = createRequire(import.meta.url)("./support/renderHarness.cjs");

const criteria = { maker: "WALSIN", mpn: "WR04X5761FTLZ", domains: ["passivecomponent.com"] };
const quote = criteria.mpn + " Chip Resistor 5760 Ω 0402 ±1% 1/16 W";
const domain = "https://www.passivecomponent.com/product-search/chipr/?pg=722";
const metadata = { provider: "openai", model: "gpt-5.4", baseUrl: "https://api.openai.com/v1/" };
const key = { id: "test-key", is_active: true, permissions: { read: true, metadata } };
const unavailable = [
  { ...key, is_active: false }, { ...key, expires_at: "2000-01-01" },
  { ...key, permissions: { read: false, metadata } },
  { ...key, permissions: { metadata: { ...metadata, baseUrl: "https://other.invalid" } } },
].map(record => ({ ...record, id: "blocked-key" }));

function result(text = quote, url = domain, source = url) {
  const tag = "([source](" + url + "))";
  return { status: "completed", output: [
    { type: "web_search_call", status: "completed", action: { type: "search", sources: [{ type: "url", url: source }] } },
    { type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: text + " " + tag,
      annotations: [{ type: "url_citation", url, start_index: text.length + 1, end_index: text.length + tag.length + 1 }] }] },
  ] };
}

function fixture(records = [...unavailable, key]) {
  const calls = [], usage = [], columns = [];
  const supabase = {
    from(table) {
      assert.equal(table, "api_keys");
      return { select(fields) { columns.push(fields); return this; }, eq() { return this; }, order() { return this; },
        abortSignal: async () => ({ data: records, error: null }) };
    },
    rpc: (name, args) => ({ abortSignal: async () => { usage.push({ name, args }); return { error: null }; } }),
    functions: { async invoke(name, options) {
      calls.push({ name, body: JSON.parse(JSON.stringify(options.body)) });
      return supabase.reply;
    } },
    reply: { data: result() },
  };
  const load = loader({ mocks: { "@/integrations/supabase/client": { supabase } }, globals: { AbortSignal, Headers, Response, DOMException } });
  const { createManufacturerSearch } = load("src/components/material-requests/bomManufacturerSearch.ts");
  const controller = new AbortController();
  return { create: () => createManufacturerSearch(controller.signal), controller, supabase, calls, usage, columns };
}

test("search uses the authorized proxy and tracking without reading keys or sending BOM fields", async () => {
  const f = fixture();
  const search = await f.create();
  const hits = await search({ ...criteria, row: "private", project: "private", comment: "private" }, new AbortController().signal);
  assert.deepEqual(f.columns, ["id,is_active,expires_at,permissions"]);
  assert.deepEqual(f.calls, [{ name: "openai-proxy", body: { operation: "manufacturer-search", apiKeyId: key.id, request: { ...criteria, model: metadata.model } } }]);
  assert.equal(f.usage[0].name, "start_ai_model_usage_attempt");
  assert.equal(f.usage[1].args.p_outcome, "succeeded");
  assert.deepEqual(structuredClone(hits), [{ url: domain, quote }]);
});

test("only exact codes, same-line citations and a matching original manufacturer search URL count", async () => {
  const f = fixture();
  const search = await f.create();
  const read = async data => { f.supabase.reply = { data }; return search(criteria, f.controller.signal); };
  assert.equal((await read(result(quote, domain + "&utm_source=chatgpt.com", domain))).length, 1);
  for (const invalid of [
    result(criteria.mpn + ",125 100 Ω"), result(criteria.mpn + "-A 100 Ω"), result(quote + "\nOTHER 100 Ω"),
    result(quote, domain, domain + "9"), result(quote, "https://notpassivecomponent.com"),
    result(quote, "https://passivecomponent.com.other.invalid/"), result(quote, "https://other.invalid@passivecomponent.com"),
    result(quote, "http://passivecomponent.com"), result(quote, "https://passivecomponent.com:444/"),
  ]) assert.equal((await read(invalid)).length, 0);
  const uncited = result();
  uncited.output[1].content[0].annotations = [];
  assert.equal((await read(uncited)).length, 0);
  await assert.rejects(read({ status: "completed", output: [result().output[1]] }), /沒有執行網頁搜尋/);
});

test("no implicit fallback for inactive settings, quota failures or cancellations", async () => {
  await assert.rejects(fixture(unavailable).create(), /API 管理/);
  const f = fixture();
  const search = await f.create();
  const run = () => search(criteria, new AbortController().signal);
  await assert.rejects(search({ ...criteria, domains: ["other.invalid"] }, f.controller.signal), /官方網站/);
  f.supabase.reply = { error: new Error("private"), response: new Response("private", { status: 429 }) };
  await assert.rejects(run(), /用量限制/);
  f.controller.abort();
  await assert.rejects(run(), { name: "AbortError" });
  assert.equal(f.calls.length, 1);
});
