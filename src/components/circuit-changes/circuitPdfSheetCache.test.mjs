import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");

/** The part of IndexedDB the cache uses: one store keyed by `id`, one index, requests that answer on a later turn. */
function fakeIndexedDB() {
  const rows = new Map(), state = { opens: 0, failOpen: false };
  const request = run => {
    const pending = {};
    queueMicrotask(() => { try { pending.result = run(); pending.onsuccess?.(); } catch (error) { pending.error = error; pending.onerror?.(); } });
    return pending;
  };
  const store = {
    get: id => request(() => structuredClone(rows.get(id))),
    put: row => request(() => { rows.set(row.id, structuredClone(row)); return row.id; }),
    delete: id => request(() => { rows.delete(id); }),
    index: () => ({ getAllKeys: () => request(() => [...rows.values()].sort((a, b) => a.usedAt - b.usedAt).map(row => row.id)) }),
    createIndex() {},
  };
  const database = { objectStoreNames: { contains: () => state.opens > 1 }, createObjectStore: () => store, transaction: () => ({ objectStore: () => store }) };
  return { rows, state, open() {
    state.opens++;
    if (state.failOpen) throw new Error("storage is off");
    const opening = {};
    queueMicrotask(() => { opening.result = database; opening.onupgradeneeded?.(); opening.onsuccess?.(); });
    return opening;
  } };
}

const STAMP = "/station-status-hub/assets/CircuitChangesWorkspace-AbCd1234.js";
const sheet = (title, tokens) => ({ title, tokens, printedPage: null, printedTotal: null, isIndex: false });
const picture = (page, state = "skipped", images = []) => ({ page, state, images });
const book = () => ({ sheets: [sheet("POWER", ["U1", "VIN_12V"]), sheet("", [])], images: [picture(1), picture(2, "read", [{ width: 400, height: 300, kind: "rgb", sha256: "ab", box: { x: 0, y: 0, width: 1, height: 1 }, signature: { width: 400, height: 300, sha256: "ab", ink: new Uint8Array([1, 2, 3]), edges: new Uint8Array([4, 5, 6]) } }])] });
const open = (indexedDB = fakeIndexedDB()) => ({ indexedDB, cache: loader({ globals: indexedDB ? { indexedDB } : {} })("src/components/circuit-changes/circuitPdfSheetCache.ts") });

test("what was read from a PDF comes back the same for that file, that build and that page count only", async () => {
  const { cache, indexedDB } = open();
  await cache.writeCircuitSheetEvidence("file-a", STAMP, book(), 1000);
  const kept = await cache.readCircuitSheetEvidence("file-a", STAMP, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(kept.sheets)), JSON.parse(JSON.stringify(book().sheets)));
  assert.deepEqual([...kept.images[1].images[0].signature.ink], [1, 2, 3], "picture signatures keep their bytes");
  assert.equal(kept.images[1].images[0].signature.edges.constructor.name, "Uint8Array");
  assert.equal(await cache.readCircuitSheetEvidence("file-b", STAMP, 2), null, "another file");
  assert.equal(await cache.readCircuitSheetEvidence("file-a", STAMP.replace("AbCd1234", "ZZZZ9999"), 2), null, "another build may read a sheet differently");
  assert.equal(await cache.readCircuitSheetEvidence("file-a", STAMP, 3), null, "not the page count of the open PDF");
  assert.equal(indexedDB.state.opens, 1, "the database is opened once");
});

test("nothing is kept or used without a build stamp, and an incomplete reading is never kept", async () => {
  const { cache, indexedDB } = open();
  await cache.writeCircuitSheetEvidence("file-a", "", book());
  await cache.writeCircuitSheetEvidence("", STAMP, book());
  const failedWords = book(); failedWords.sheets[1].textReadFailedPage = 2;
  await cache.writeCircuitSheetEvidence("file-b", STAMP, failedWords);
  const failedPicture = book(); failedPicture.images[0] = picture(1, "unavailable");
  await cache.writeCircuitSheetEvidence("file-c", STAMP, failedPicture);
  const undecoded = book(); undecoded.images[1].images[0].sha256 = null;
  await cache.writeCircuitSheetEvidence("file-d", STAMP, undecoded);
  const lopsided = book(); lopsided.images.pop();
  await cache.writeCircuitSheetEvidence("file-e", STAMP, lopsided);
  assert.equal(indexedDB.rows.size, 0);
  assert.equal(await cache.readCircuitSheetEvidence("file-a", "", 2), null);
  // A mask has no pixels to digest: that alone does not make a reading incomplete.
  const masked = book(); masked.images[1].images.push({ width: 8, height: 8, kind: "mask", sha256: null, box: { x: 0, y: 0, width: .1, height: .1 } });
  assert.equal(cache.completeCircuitSheetEvidence(masked), true);
});

test("a drawing with a picture too large to fingerprint is still kept: that picture reads the same every time", async () => {
  const { cache, indexedDB } = open();
  // The sizes of the three pictures that kept a 166-page board from ever being kept (live site, 2026-12-04).
  const large = book();
  for (const [width, height] of [[5239, 3188], [4346, 2420], [4893, 3957]]) large.images[1].images.push({ width, height, kind: "rgb", sha256: null, box: { x: 0, y: 0, width: .9, height: .9 } });
  assert.equal(cache.completeCircuitSheetEvidence(large), true);
  await cache.writeCircuitSheetEvidence("file-large", STAMP, large, 1000);
  assert.equal(indexedDB.rows.size, 1);
  const kept = await cache.readCircuitSheetEvidence("file-large", STAMP, 2);
  assert.deepEqual(kept.images[1].images.slice(1).map(image => [image.width, image.height, image.sha256]), [[5239, 3188, null], [4346, 2420, null], [4893, 3957, null]], "size and place are kept, without a fingerprint");
  // At the bound and below it a missing fingerprint is still a picture that did not decode this once.
  const atBound = book(); atBound.images[1].images.push({ width: 4096, height: 2048, kind: "rgb", sha256: null, box: { x: 0, y: 0, width: .9, height: .9 } });
  assert.equal(cache.completeCircuitSheetEvidence(atBound), false);
  const justOver = book(); justOver.images[1].images.push({ width: 4097, height: 2048, kind: "rgb", sha256: null, box: { x: 0, y: 0, width: .9, height: .9 } });
  assert.equal(cache.completeCircuitSheetEvidence(justOver), true);
});

test("an entry that is not what this build would have written is read again, not trusted", () => {
  const { cache } = open();
  const entry = { id: "file-a", stamp: STAMP, pages: 2, usedAt: 1, ...book() };
  const usable = change => cache.usableCircuitSheetEvidence(change(structuredClone(entry)), "file-a", STAMP, 2);
  assert.equal(usable(row => row), true);
  assert.equal(usable(row => ({ ...row, sheets: row.sheets.slice(0, 1) })), false);
  assert.equal(usable(row => ({ ...row, images: [row.images[1], row.images[0]] })), false, "pictures filed under another page");
  assert.equal(usable(row => { row.sheets[0].tokens = "U1"; return row; }), false);
  assert.equal(usable(row => { row.sheets[1].textReadFailedPage = 2; return row; }), false);
  assert.equal(usable(row => { row.images[0].state = "unavailable"; return row; }), false);
  assert.equal(usable(() => null), false);
  assert.equal(usable(() => "file-a"), false);
});

test("the drawings written longest ago make room, and a browser without storage only reads the PDF again", async () => {
  const { cache, indexedDB } = open();
  for (let index = 0; index < cache.CIRCUIT_SHEET_CACHE_KEEP + 3; index++) await cache.writeCircuitSheetEvidence(`file-${index}`, STAMP, book(), 1000 + index);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(indexedDB.rows.size, cache.CIRCUIT_SHEET_CACHE_KEEP);
  assert.ok(!indexedDB.rows.has("file-0") && !indexedDB.rows.has("file-2") && indexedDB.rows.has("file-3"));
  // Written again: it is the newest and stays.
  await cache.writeCircuitSheetEvidence("file-3", STAMP, book(), 5000);
  await cache.writeCircuitSheetEvidence("file-new", STAMP, book(), 5001);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(indexedDB.rows.has("file-3") && !indexedDB.rows.has("file-4"));

  const none = open(null).cache;
  await none.writeCircuitSheetEvidence("file-a", STAMP, book());
  assert.equal(await none.readCircuitSheetEvidence("file-a", STAMP, 2), null);
  const broken = fakeIndexedDB(); broken.state.failOpen = true;
  const off = open(broken).cache;
  await off.writeCircuitSheetEvidence("file-a", STAMP, book());
  assert.equal(await off.readCircuitSheetEvidence("file-a", STAMP, 2), null);
});

test("the build stamp is the address of a built file with a content hash, and empty anywhere else", () => {
  const stampOf = url => loader({ transform: source => source.replaceAll('"file:///render-harness.js"', JSON.stringify(url)) })("src/components/circuit-changes/circuitPdfSheetCacheStamp.ts").CIRCUIT_SHEET_CACHE_STAMP;
  assert.equal(stampOf("https://example.test/station-status-hub/assets/CircuitChangesWorkspace-DF7Mer6l.js"), "/station-status-hub/assets/CircuitChangesWorkspace-DF7Mer6l.js");
  assert.equal(stampOf("https://example.test/station-status-hub/assets/index-B_x-9aQ2.js"), "/station-status-hub/assets/index-B_x-9aQ2.js");
  assert.equal(stampOf("http://localhost:8080/src/components/circuit-changes/circuitPdfSheetCacheStamp.ts"), "", "a development address does not change with the code");
  assert.equal(stampOf("file:///render-harness.js"), "");
});
