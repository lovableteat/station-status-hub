import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { React, create, act, loader, deferred } = createRequire(import.meta.url)("./support/renderHarness.cjs");
const key = "v1:official:working:2:3";
const report = (id = "existing", page = 3) => ({ id, key: `v1:official:working:${page - 1}:${page}`, officialVersionId: "official", workingVersionId: "working", officialPage: page - 1, workingPage: page, createdAt: "2026-11-10T00:00:00Z", summary: "本頁初審", findings: [] });
const pdfs = () => ({ compare: { id: "official", name: "官方.pdf" }, comparePdf: { numPages: 500 }, comparePage: 2, compareOffset: -1,
  active: { id: "working", name: "工作.pdf" }, activePdf: { numPages: 500 }, page: 3 });

class CircuitAiReviewConflict extends Error {}
async function mount({ rows = [], firstLoad, save, ...overrides } = {}) {
  const loads = [], saves = [];
  let loadResult = firstLoad;
  const storage = {
    CircuitAiReviewConflict,
    loadCircuitPdfAiPairReviews: async () => structuredClone(rows),
    loadCircuitPdfAiReviews: async (seriesId, targetKey) => {
      loads.push({ seriesId, targetKey });
      return loadResult ? loadResult() : structuredClone(rows);
    },
    saveCircuitPdfAiReview: async (seriesId, value, expectedRevision) => {
      saves.push({ seriesId, report: structuredClone(value), expectedRevision });
      if (save) return save(value, expectedRevision);
      return { report: structuredClone(value), revision: expectedRevision + 1 };
    },
  };
  // Provider execution and the review form have their own tests. This probe
  // exposes their onSave boundary so this suite exercises the session wrapper.
  const { CircuitPdfAiReviewSession } = loader({ globals: { Error }, mocks: {
    "./pdfAiReviewStorage": storage,
    "./CircuitPdfAiReviewDialog": { CircuitPdfAiReview: props => React.createElement("review-probe", props) },
  } })("src/components/circuit-changes/CircuitPdfAiReviewSession.tsx");
  let props = { open: true, onOpenChange() {}, seriesId: "series-A", userId: "user-A", userName: "工程師 A", canEdit: true, pdfs: pdfs(), ...overrides };
  let root;
  await act(async () => { root = create(React.createElement(CircuitPdfAiReviewSession, props)); });
  return {
    root, loads, saves,
    get props() { return props; },
    get review() { return root.root.findAllByType("review-probe")[0]?.props; },
    text: () => JSON.stringify(root.toJSON()),
    setLoad: fn => { loadResult = fn; },
    update: patch => act(async () => { props = { ...props, ...patch }; root.update(React.createElement(CircuitPdfAiReviewSession, props)); }),
    unmount: () => act(() => root.unmount()),
  };
}

test("session blocks generation and editing until the stored reports for the exact pair have loaded", async () => {
  const pending = deferred(), existing = report();
  const view = await mount({ firstLoad: () => pending.promise });
  try {
    assert.equal(view.review, undefined);
    assert.match(view.text(), /正在讀取這兩個版本的初審紀錄/);
    assert.deepEqual(view.loads, [{ seriesId: "series-A", targetKey: key }]);
    await act(async () => pending.resolve([{ report: existing, revision: 7 }]));
    assert.deepEqual(view.review.savedReport, existing);
    assert.deepEqual(view.review.previousReports, [existing]);
    assert.equal(view.review.official.page, 2);
    assert.equal(view.review.working.page, 3);
    assert.equal(view.saves.length, 0);
  } finally { view.unmount(); }
});

test("a newly generated report saves at revision zero and its next manual save uses the returned revision", async () => {
  const view = await mount();
  try {
    const generated = report("new-report");
    assert.equal(view.review.savedReport, undefined);
    await act(async () => view.review.onSave(generated));
    assert.deepEqual(view.saves[0], { seriesId: "series-A", report: generated, expectedRevision: 0 });
    assert.deepEqual(structuredClone(view.review.previousReports), [generated]);
    const decision = { ...generated, summary: "工程師已人工核對" };
    await act(async () => view.review.onSave(decision));
    assert.equal(view.saves[1].expectedRevision, 1);
    assert.equal(view.review.savedReport.summary, "工程師已人工核對");
  } finally { view.unmount(); }
});

test("manual changes to a loaded report use its loaded revision without creating another report", async () => {
  const existing = report(), older = report("older");
  const view = await mount({ rows: [{ report: existing, revision: 7 }, { report: older, revision: 3 }] });
  try {
    const edited = { ...existing, summary: "已核對 NET 與接腳" };
    await act(async () => view.review.onSave(edited));
    assert.equal(view.saves[0].expectedRevision, 7);
    assert.deepEqual(view.review.previousReports, [edited, older]);
    await act(async () => view.review.onSave({ ...edited, summary: "補充人工備註" }));
    assert.equal(view.saves[1].expectedRevision, 8);
    assert.equal(view.review.previousReports.length, 2);
  } finally { view.unmount(); }
});

test("failed report loading leaves the review blocked and an explicit retry reloads the same target", async () => {
  const view = await mount({ firstLoad: async () => { throw new Error("暫時離線"); } });
  try {
    assert.equal(view.review, undefined);
    assert.match(view.text(), /暫時離線/);
    const pending = deferred();
    view.setLoad(() => pending.promise);
    const retry = view.root.root.findAll(node => node.type === "stub" && node.props.children === "重試讀取")[0];
    assert.ok(retry);
    await act(async () => retry.props.onClick());
    assert.equal(view.review, undefined);
    assert.match(view.text(), /正在讀取這兩個版本的初審紀錄/);
    assert.equal(view.loads.length, 2);
    assert.deepEqual(view.loads[1], view.loads[0]);
    await act(async () => pending.resolve([{ report: report(), revision: 4 }]));
    assert.ok(view.review);
    assert.equal(view.saves.length, 0);
  } finally { view.unmount(); }
});

test("callbacks captured under another page or account cannot save into the new session", async () => {
  for (const change of [view => ({ pdfs: { ...view.props.pdfs, page: 4, comparePage: 3 } }), () => ({ userId: "user-B", userName: "工程師 B" })]) {
    const view = await mount();
    try {
      const oldSave = view.review.onSave;
      await view.update(change(view));
      await assert.rejects(oldSave(report("late-AI-result")), /比到一半，選的 PDF、頁碼或你的權限變了/);
      assert.equal(view.saves.length, 0, "a stale callback must not reach persistence");
      assert.equal(view.loads.length, 2);
    } finally { view.unmount(); }
  }
});

test("a response from the old page is ignored while the new page's reports are still loading", async () => {
  const oldPage = deferred(), newPage = deferred();
  const view = await mount({ firstLoad: () => oldPage.promise });
  try {
    view.setLoad(() => newPage.promise);
    await view.update({ pdfs: { ...view.props.pdfs, page: 4, comparePage: 3 } });
    await act(async () => oldPage.resolve([{ report: report("old-page"), revision: 5 }]));
    assert.equal(view.review, undefined);
    await act(async () => newPage.resolve([]));
    assert.equal(view.review.working.page, 4);
    assert.equal(view.review.savedReport, undefined);
    assert.deepEqual(view.review.previousReports, []);
    assert.equal(view.saves.length, 0);
  } finally { view.unmount(); }
});

test("read-only sessions display loaded reports with generation and manual saves disabled", async () => {
  const view = await mount({ canEdit: false, rows: [{ report: report(), revision: 9 }] });
  try {
    assert.equal(view.review.disabled, true);
    assert.equal(view.review.savedReport.id, "existing");
    await assert.rejects(view.review.onSave(report()), /比到一半，選的 PDF、頁碼或你的權限變了/);
    assert.equal(view.saves.length, 0);
  } finally { view.unmount(); }
});

test("a reattached legacy local PDF can show history but cannot store a fresh comparison under an unverified document identity", async () => {
  const localIdentityWarning = "早期本機版本沒有原檔指紋";
  const old = report();
  const view = await mount({ pdfs: { ...pdfs(), localIdentityWarning }, rows: [{ report: old, revision: 4 }] });
  try {
    assert.equal(view.review.savedReport.id, old.id);
    assert.equal(view.review.disabled, true);
    assert.equal(view.review.historyOnlyReason, localIdentityWarning);
    await assert.rejects(view.review.allPages.onSave(report("new")), /比到一半，選的 PDF、頁碼或你的權限變了/);
    assert.equal(view.saves.length, 0);
  } finally { view.unmount(); }
});

test("all-pages saves retain each mapped page and its revision without replacing the initial page", async () => {
  const first = report(), view = await mount({ rows: [{ report: first, revision: 7 }] });
  try {
    assert.equal(view.review.allPages.officialOffset, -1);
    const other = report("page-four", 4);
    await act(async () => view.review.allPages.onSave(other));
    assert.equal(view.saves[0].expectedRevision, 0);
    assert.equal(view.review.savedReport.id, first.id);
    await act(async () => view.review.allPages.onSave({ ...other, summary: "第四頁人工判讀" }));
    assert.equal(view.saves[1].expectedRevision, 1);
    assert.equal(view.review.previousReports.find(row => row.id === other.id).summary, "第四頁人工判讀");
    await assert.rejects(view.review.onSave(other), /比到一半，選的 PDF、頁碼或你的權限變了/);
    await assert.rejects(view.review.allPages.onSave({ ...other, key: "v1:official:working:4:4", officialPage: 4 }), /比到一半，選的 PDF、頁碼或你的權限變了/);
    assert.equal(view.saves.length, 2);
  } finally { view.unmount(); }
});

test("selecting a batch result loads that page's own prior history and uses its stored revision", async () => {
  const view = await mount();
  try {
    const other = report("page-four", 4);
    view.setLoad(async () => [{ report: other, revision: 9 }]);
    await act(async () => view.review.allPages.onLoadPage(4));
    assert.equal(view.loads.at(-1).targetKey, other.key);
    await act(async () => view.review.allPages.onSave(other));
    assert.equal(view.saves[0].expectedRevision, 9);
    assert.equal(view.review.savedReport, undefined);
    await act(async () => view.review.allPages.onLoadPage(4));
    assert.equal(view.loads.length, 2);
  } finally { view.unmount(); }
});

test("all-pages remains available when the current working page has no baseline counterpart", async () => {
  const inputs = pdfs();
  const view = await mount({ pdfs: { ...inputs, comparePage: 0, page: 5, comparePdf: { numPages: 3 }, activePdf: { numPages: 5 }, compareOffset: 1 } });
  try {
    assert.ok(view.review);
    assert.equal(view.review.allPages.officialOffset, 1);
    assert.equal(view.loads.length, 0);
    await act(async () => view.review.allPages.onSave({ ...report("first", 1), key: "v1:official:working:2:1", officialPage: 2 }));
    assert.equal(view.saves.length, 1);
  } finally { view.unmount(); }
});

test("an arbitrary pair reads and saves by both selected PDF IDs even when a different official PDF exists", async () => {
  const inputs = { ...pdfs(), compare: { id: "working-a", name: "A.pdf" }, active: { id: "working-b", name: "B.pdf" }, official: { id: "official" } };
  const view = await mount({ pdfs: inputs });
  try {
    assert.equal(view.review.official.id, "working-a");
    assert.equal(view.review.working.id, "working-b");
    assert.equal(view.loads[0].targetKey, "v1:working-a:working-b:2:3");
    const result = { ...report(), key: "v1:working-a:working-b:3:4", officialVersionId: "working-a", workingVersionId: "working-b", officialPage: 3, workingPage: 4 };
    await act(async () => view.review.allPages.onSave(result));
    assert.deepEqual(view.saves[0].report, result);
    const oldSave = view.review.allPages.onSave;
    await view.update({ pdfs: { ...inputs, compare: inputs.active, active: inputs.compare } });
    assert.equal(view.loads.at(-1).targetKey, "v1:working-b:working-a:2:3");
    await assert.rejects(oldSave(result), /比到一半，選的 PDF、頁碼或你的權限變了/);
  } finally { view.unmount(); }
});

test("all-pages callbacks cannot load or save after a version/account/permission change", async () => {
  const view = await mount();
  try {
    const old = view.review.allPages;
    await view.update({ userId: "user-B" });
    await assert.rejects(old.onSave(report("late", 4)), /比到一半，選的 PDF、頁碼或你的權限變了/);
    await assert.rejects(old.onLoadPage(4), /比到一半，選的 PDF、頁碼或你的權限變了/);
    assert.equal(view.saves.length, 0);
  } finally { view.unmount(); }
});

// Review 2026-11-19: the result was stored but the reply never arrived (a dropped connection); the retry is refused as
// "already changed" and used to leave a paid answer unsaved for good.
test("a new result stored by an attempt whose reply was lost is recognised on the retry instead of being refused", async () => {
  const generated = report("new-report");
  let stored = false;
  const view = await mount({ save: async value => { if (!stored) { stored = true; throw Object.assign(new Error("無法連到系統"), { kind: "network" }); } throw new CircuitAiReviewConflict("初審紀錄已變更"); } });
  try {
    await assert.rejects(view.review.onSave(generated), /無法連到系統/);
    view.setLoad(() => [{ report: structuredClone(generated), revision: 1 }]);
    await act(async () => view.review.onSave(generated));
    assert.deepEqual(structuredClone(view.review.previousReports), [generated], "the stored record is adopted");
    // The next manual judgement goes out at the stored revision.
    view.setLoad(undefined);
    await assert.rejects(view.review.onSave({ ...generated, summary: "人工判讀" }), CircuitAiReviewConflict);
    assert.equal(view.saves.at(-1).expectedRevision, 1);
  } finally { view.unmount(); }
});

test("a conflict on a record somebody else really changed is still refused", async () => {
  const existing = report("existing");
  const view = await mount({ rows: [{ report: existing, revision: 2 }], save: async () => { throw new CircuitAiReviewConflict("初審紀錄已變更"); } });
  try {
    await assert.rejects(view.review.onSave({ ...existing, summary: "我的判讀" }), CircuitAiReviewConflict);
    const fresh = report("brand-new");
    view.setLoad(() => []);
    await assert.rejects(view.review.onSave(fresh), CircuitAiReviewConflict, "nothing with that id is stored, so it is a real refusal");
  } finally { view.unmount(); }
});

test("batch actions remain unavailable until the document pair has finished matching", async () => {
  const input = { ...pdfs(), comparePage: 0, alignment: { aligning: true }, alignmentKey: "reading", comparePageFor: () => 0 };
  const view = await mount({ pdfs: input });
  try {
    assert.equal(view.review, undefined);
    assert.match(view.text(), /依圖面內容配對頁面/);
    await view.update({ pdfs: { ...input, comparePage: 17, comparePageFor: () => 17, alignment: { aligning: false }, alignmentKey: "ready" } });
    assert.equal(view.review.allPages.officialPageFor(3), 17);
    assert.equal(view.review.official.page, 17);
  } finally { view.unmount(); }
});
