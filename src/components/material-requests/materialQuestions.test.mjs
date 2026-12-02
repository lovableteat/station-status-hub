import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const model = () => loader()("src/components/material-requests/materialQuestions.ts");
const plain = value => JSON.parse(JSON.stringify(value));

const ASKER = { id: "00000000-0000-4000-8000-000000000001", name: "提問的同仁" };
const ANSWERER = { id: "00000000-0000-4000-8000-000000000002", name: "負責的同仁" };
const OTHER = { id: "00000000-0000-4000-8000-000000000003", name: "第三位同仁" };
const QID = "11111111-1111-4111-8111-111111111111";
const file = (name, path = `material-questions/${QID}/${name}`) => ({ name, path, mimeType: "image/png", size: 10, uploadedAt: "2026-12-02T08:00:00.000Z" });
const question = (k, overrides = {}) => k.createMaterialQuestion({ questionId: QID, draft: { title: "  BOM 的 C1 料號被退件  ", points: ["退件原因寫缺 SPEC", "  ", "要補什麼？"], assigneeId: ANSWERER.id },
  images: [file("a.png")], files: [], reporter: ASKER, assignee: ANSWERER, context: { workspaceName: "QA 主板", versionLabel: "V2" }, now: "2026-12-02T08:54:00.000Z", ...overrides });

test("a question is stamped with who sent it and when, and asks one person to answer", () => {
  // Owner 2026-12-02: 「送出回報的時候會押上時間以及是誰…可以指定要誰來負責」.
  const k = model(), q = plain(question(k));
  assert.equal(q.title, "BOM 的 C1 料號被退件");
  assert.deepEqual(q.points, ["退件原因寫缺 SPEC", "要補什麼？"], "one point per entry, blank ones dropped");
  assert.equal(q.reporterId, ASKER.id); assert.equal(q.reporterName, ASKER.name); assert.equal(q.createdAt, "2026-12-02T08:54:00.000Z");
  assert.equal(q.assigneeId, ANSWERER.id); assert.equal(q.status, "open");
  assert.deepEqual(q.events.map(event => event.action), ["assigned"]);
  assert.equal(k.formatMaterialQuestionTime(q.createdAt), "2026/12/02 16:54", "shown in Taipei time");
  assert.deepEqual(plain(k.materialQuestionProblems({ title: " ", points: [""], assigneeId: "" }, true)), ["請填寫問題標題", "請至少寫一條問題說明", "請選擇負責回覆的人", "截圖或檔案還在上傳，請等上傳完成"]);
  assert.deepEqual(plain(k.materialQuestionProblems({ title: "x", points: ["y"], assigneeId: ANSWERER.id }, false)), []);
});

test("the person asked answers: 已回覆; the asker adds details: 待回覆 again; a reply reopens a closed question", () => {
  const k = model(), q = question(k);
  const reply = (author, id, body = "請補 SPEC") => ({ id, authorId: author.id, authorName: author.name, createdAt: "2026-12-02T09:00:00.000Z", body, images: [], files: [] });
  const answered = k.addMaterialQuestionReply(q, reply(ANSWERER, "22222222-2222-4222-8222-222222222222"));
  assert.equal(answered.status, "answered");
  assert.equal(k.addMaterialQuestionReply(answered, reply(ANSWERER, "22222222-2222-4222-8222-222222222222")), answered, "the same reply saved twice is kept once");
  const followed = k.addMaterialQuestionReply(answered, reply(ASKER, "33333333-3333-4333-8333-333333333333", "補好了，再幫我看"));
  assert.equal(followed.status, "open");
  const closed = k.setMaterialQuestionClosed(followed, true, ASKER, "2026-12-02T10:00:00.000Z");
  assert.equal(closed.status, "closed");
  assert.equal(k.setMaterialQuestionClosed(closed, false, ASKER, "2026-12-02T10:05:00.000Z").status, "answered", "reopened, it shows the answer it already has");
  const reopened = k.addMaterialQuestionReply(closed, reply(OTHER, "44444444-4444-4444-8444-444444444444", "我也遇到"));
  assert.equal(reopened.status, "open");
  assert.equal(reopened.events.at(-1).action, "reopened");
  const moved = k.reassignMaterialQuestion(q, { id: OTHER.id, name: OTHER.name }, ASKER, "2026-12-02T11:00:00.000Z");
  assert.equal(moved.assigneeId, OTHER.id); assert.equal(moved.events.at(-1).detail, OTHER.name);
  assert.equal(k.reassignMaterialQuestion(moved, { id: OTHER.id, name: OTHER.name }, ASKER, "x"), moved, "the same person again changes nothing");
});

test("filters keep the order 搜尋 → 狀態 → 負責人 and search the title, points, replies and names; newest first", () => {
  const k = model();
  const first = question(k), second = k.createMaterialQuestion({ questionId: "55555555-5555-4555-8555-555555555555", draft: { title: "PCB footprint 對不上", points: ["0402 還是 0603？"], assigneeId: OTHER.id },
    images: [], files: [], reporter: ANSWERER, assignee: OTHER, context: {}, now: "2026-12-02T12:00:00.000Z" });
  const replied = k.addMaterialQuestionReply(first, { id: "66666666-6666-4666-8666-666666666666", authorId: ANSWERER.id, authorName: ANSWERER.name, createdAt: "2026-12-02T13:00:00.000Z", body: "請找 CE 確認", images: [], files: [] });
  const all = [replied, second];
  const ids = filters => plain(k.filterMaterialQuestions(all, { ...k.EMPTY_MATERIAL_QUESTION_FILTERS, ...filters })).map(item => item.id);
  assert.deepEqual(ids({}), [second.id, first.id]);
  assert.deepEqual(ids({ query: "ce 確認" }), [first.id], "replies are searched");
  assert.deepEqual(ids({ query: "0603" }), [second.id]);
  assert.deepEqual(ids({ status: "answered" }), [first.id]);
  assert.deepEqual(ids({ assigneeId: OTHER.id }), [second.id]);
  assert.deepEqual(ids({ reporterId: ASKER.id }), [first.id]);
  assert.deepEqual(ids({ status: "closed" }), []);
  assert.equal(k.materialQuestionsWaitingFor(all, OTHER.id), 1);
  assert.equal(k.materialQuestionsWaitingFor(all, ANSWERER.id), 0, "answered already");
});

test("the person asked hears of a new question; a reply tells the asker and the person asked, never its writer", () => {
  const k = model(), q = question(k);
  assert.deepEqual(plain(k.materialQuestionNotices("created", q, ASKER)).map(notice => [notice.recipientId, notice.title]), [[ANSWERER.id, `問題收集：${ASKER.name} 請你回覆`]]);
  assert.deepEqual(plain(k.materialQuestionNotices("created", { ...q, assigneeId: ASKER.id }, ASKER)), [], "nobody is told about their own question");
  assert.deepEqual(plain(k.materialQuestionNotices("replied", q, ANSWERER)).map(notice => notice.recipientId), [ASKER.id]);
  assert.deepEqual(plain(k.materialQuestionNotices("replied", q, OTHER)).map(notice => notice.recipientId), [ASKER.id, ANSWERER.id]);
  assert.match(k.materialQuestionNotices("replied", q, ANSWERER)[0].message, /回覆了問題「BOM 的 C1 料號被退件」/);
  // The notification's link opens this question on the 料號申請 page, keeping the project and nothing else.
  const link = k.materialQuestionLink("https://example.test/hub/?reload=1&project=abc&workspace=material-requests&fileSpace=x", QID);
  assert.equal(link, `https://example.test/hub/?workspace=material-requests&project=abc&materialQuestion=${QID}`);
  assert.equal(k.readMaterialQuestionLink(new URL(link).search), QID);
  assert.equal(k.readMaterialQuestionLink("?materialQuestion=../../x"), "");
});

test("stored rows are read safely: unknown fields dropped, bad rows refused, at most 100 screenshots", () => {
  const k = model();
  assert.equal(k.normalizeMaterialQuestion({ id: "not-a-uuid", title: "x" }), null);
  assert.equal(k.normalizeMaterialQuestion({ id: QID, title: "  " }), null);
  const many = Array.from({ length: 130 }, (_, index) => file(`${index}.png`));
  const q = plain(k.normalizeMaterialQuestion({ ...plain(question(k)), images: many, secret: "x", status: "weird", replies: [{ id: "bad" }, { id: "77777777-7777-4777-8777-777777777777", authorName: "A", body: "", images: [], files: [] }] }));
  assert.equal(q.images.length, k.MATERIAL_QUESTION_MAX_IMAGES);
  assert.equal(q.status, "open");
  assert.equal("secret" in q, false);
  assert.deepEqual(q.replies, [], "an empty reply or one without an id is not kept");
  // A pasted screenshot has no name of its own: it gets one with its time and an extension the storage accepts.
  assert.equal(k.nameMaterialQuestionScreenshot({ name: "image.png", type: "image/png" }, 2, new Date(2026, 11, 2, 16, 54, 7)), "screenshot-20261202-165407-3.png");
  assert.equal(k.nameMaterialQuestionScreenshot({ name: "板子.jpg", type: "image/jpeg" }, 0, new Date()), "板子.jpg");
  assert.equal(k.isMaterialQuestionImage({ name: "x.dsn", type: "" }), false);
  assert.equal(k.isMaterialQuestionImage({ name: "", type: "image/png" }), true);
});
