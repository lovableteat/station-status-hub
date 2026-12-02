/**
 * 問題收集 (2026-12-02, owner: 「再加上一個按鈕叫做問題收集，問題收集裡面包含，問題的標題問題說明，然後可以一次放很多張截圖複製
 * 貼上…一次可以上傳100張…問題說明的話可以一條說一個，送出回報的時候會押上時間以及是誰…可以指定要誰來負責他可以收到這個相關
 * 訊息，然後有這個指定的人來回覆這件事，上傳可以上傳PDF DSN Excel ppt .7z zip rar等常見的」).
 *
 * One question: a title, its explanation point by point, screenshots and files, who asked and when (the signed-in account and
 * the time it was sent), and the one person asked to answer, who is notified and replies in the question. Pure: the storage is
 * materialQuestionStorage.ts, the window MaterialQuestionsDialog.tsx.
 */

export interface MaterialQuestionFile { name: string; path: string; mimeType: string; size: number; uploadedAt: string; uploadedBy?: string }
export type MaterialQuestionStatus = "open" | "answered" | "closed";
export interface MaterialQuestionReply { id: string; authorId: string; authorName: string; createdAt: string; body: string; images: MaterialQuestionFile[]; files: MaterialQuestionFile[] }
export interface MaterialQuestionEvent { at: string; byId: string; byName: string; action: "assigned" | "closed" | "reopened"; detail?: string }
export interface MaterialQuestionContext { workspaceId?: string; workspaceName?: string; versionLabel?: string; projectName?: string }
export interface MaterialQuestion {
  id: string;
  title: string;
  /** The explanation, one point per entry (「問題說明…可以一條說一個」). */
  points: string[];
  images: MaterialQuestionFile[];
  files: MaterialQuestionFile[];
  reporterId: string;
  reporterName: string;
  /** When it was sent, stamped on sending. */
  createdAt: string;
  assigneeId: string;
  assigneeName: string;
  status: MaterialQuestionStatus;
  /** The BOM on screen when it was asked. */
  context: MaterialQuestionContext;
  replies: MaterialQuestionReply[];
  events: MaterialQuestionEvent[];
}
export interface MaterialQuestionActor { id: string; name: string }
export interface MaterialQuestionPerson { id: string; name: string; username?: string }

/** Up to this many screenshots per question or reply (「一次可以上傳100張」), and as many other files. */
export const MATERIAL_QUESTION_MAX_IMAGES = 100;
export const MATERIAL_QUESTION_MAX_FILES = 100;
export const MATERIAL_QUESTION_TITLE_MAX = 200;
export const MATERIAL_QUESTION_POINT_MAX = 4000;
export const MATERIAL_QUESTION_POINTS_MAX = 50;
export const MATERIAL_QUESTION_REPLY_MAX = 8000;
/** The shared row of each question in ui_table_preferences, and the storage folder of its files. */
export const MATERIAL_QUESTION_KEY_PREFIX = "material-question:";
export const MATERIAL_QUESTION_FOLDER = "material-questions";
/** The page address that opens one question (the notification's link). */
export const MATERIAL_QUESTION_QUERY = "materialQuestion";

export const MATERIAL_QUESTION_STATUS: Record<MaterialQuestionStatus, { label: string; hint: string }> = {
  open: { label: "待回覆", hint: "還在等負責人回覆" },
  answered: { label: "已回覆", hint: "負責人已經回覆，發問人看過後可以結案" },
  closed: { label: "已結案", hint: "問題已經解決；有新的回覆會重新打開" },
};
export const MATERIAL_QUESTION_STATUS_ORDER: MaterialQuestionStatus[] = ["open", "answered", "closed"];

const text = (value: unknown, max: number) => typeof value === "string" ? value.replace(/\r\n?/g, "\n").slice(0, max) : "";
const id = (value: unknown) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value) ? value : "";
const time = (value: unknown) => typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : "";

function normalizeFile(value: unknown): MaterialQuestionFile | null {
  if (!value || typeof value !== "object") return null;
  const file = value as Record<string, unknown>;
  const path = text(file.path, 500), name = text(file.name, 300);
  if (!path || !name) return null;
  return { name, path, mimeType: text(file.mimeType, 200) || "application/octet-stream", size: typeof file.size === "number" && file.size >= 0 ? file.size : 0,
    uploadedAt: time(file.uploadedAt), ...(typeof file.uploadedBy === "string" && file.uploadedBy ? { uploadedBy: text(file.uploadedBy, 200) } : {}) };
}
const files = (value: unknown, max: number) => Array.isArray(value) ? value.map(normalizeFile).filter((file): file is MaterialQuestionFile => Boolean(file)).slice(0, max) : [];

/** A stored question as the window uses it, or null when the row is not one. Unknown fields are dropped, lengths bounded. */
export function normalizeMaterialQuestion(value: unknown): MaterialQuestion | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const questionId = id(row.id), title = text(row.title, MATERIAL_QUESTION_TITLE_MAX).trim();
  if (!questionId || !title) return null;
  const status = MATERIAL_QUESTION_STATUS_ORDER.includes(row.status as MaterialQuestionStatus) ? row.status as MaterialQuestionStatus : "open";
  const context = row.context && typeof row.context === "object" ? row.context as Record<string, unknown> : {};
  return {
    id: questionId, title,
    points: Array.isArray(row.points) ? row.points.map(point => text(point, MATERIAL_QUESTION_POINT_MAX)).filter(point => point.trim()).slice(0, MATERIAL_QUESTION_POINTS_MAX) : [],
    images: files(row.images, MATERIAL_QUESTION_MAX_IMAGES), files: files(row.files, MATERIAL_QUESTION_MAX_FILES),
    reporterId: id(row.reporterId), reporterName: text(row.reporterName, 200) || "未知使用者", createdAt: time(row.createdAt),
    assigneeId: id(row.assigneeId), assigneeName: text(row.assigneeName, 200), status,
    context: { workspaceId: text(context.workspaceId, 200) || undefined, workspaceName: text(context.workspaceName, 300) || undefined, versionLabel: text(context.versionLabel, 50) || undefined, projectName: text(context.projectName, 300) || undefined },
    replies: Array.isArray(row.replies) ? row.replies.flatMap(reply => {
      if (!reply || typeof reply !== "object") return [];
      const entry = reply as Record<string, unknown>, replyId = id(entry.id);
      const body = text(entry.body, MATERIAL_QUESTION_REPLY_MAX);
      const images = files(entry.images, MATERIAL_QUESTION_MAX_IMAGES), attached = files(entry.files, MATERIAL_QUESTION_MAX_FILES);
      if (!replyId || (!body.trim() && !images.length && !attached.length)) return [];
      return [{ id: replyId, authorId: id(entry.authorId), authorName: text(entry.authorName, 200) || "未知使用者", createdAt: time(entry.createdAt), body, images, files: attached }];
    }) : [],
    events: Array.isArray(row.events) ? row.events.flatMap(event => {
      if (!event || typeof event !== "object") return [];
      const entry = event as Record<string, unknown>;
      if (!["assigned", "closed", "reopened"].includes(entry.action as string)) return [];
      return [{ at: time(entry.at), byId: id(entry.byId), byName: text(entry.byName, 200), action: entry.action as MaterialQuestionEvent["action"], ...(typeof entry.detail === "string" ? { detail: text(entry.detail, 300) } : {}) }];
    }) : [],
  };
}

export interface MaterialQuestionDraft { title: string; points: string[]; assigneeId: string }
/** What still has to be filled in before a question can be sent, in plain words (empty: ready). */
export function materialQuestionProblems(draft: MaterialQuestionDraft, uploading: boolean): string[] {
  const problems: string[] = [];
  if (!draft.title.trim()) problems.push("請填寫問題標題");
  if (!draft.points.some(point => point.trim())) problems.push("請至少寫一條問題說明");
  if (!draft.assigneeId) problems.push("請選擇負責回覆的人");
  if (uploading) problems.push("截圖或檔案還在上傳，請等上傳完成");
  return problems;
}

/** A new question, stamped with who sent it and when (「押上時間以及是誰」). */
export function createMaterialQuestion({ questionId, draft, images, files: attached, reporter, assignee, context, now }: {
  questionId: string; draft: MaterialQuestionDraft; images: MaterialQuestionFile[]; files: MaterialQuestionFile[];
  reporter: MaterialQuestionActor; assignee: MaterialQuestionPerson; context: MaterialQuestionContext; now: string;
}): MaterialQuestion {
  return {
    id: questionId, title: draft.title.trim().slice(0, MATERIAL_QUESTION_TITLE_MAX),
    points: draft.points.map(point => point.trim()).filter(Boolean).slice(0, MATERIAL_QUESTION_POINTS_MAX).map(point => point.slice(0, MATERIAL_QUESTION_POINT_MAX)),
    images: images.slice(0, MATERIAL_QUESTION_MAX_IMAGES), files: attached.slice(0, MATERIAL_QUESTION_MAX_FILES),
    reporterId: reporter.id, reporterName: reporter.name, createdAt: now,
    assigneeId: assignee.id, assigneeName: assignee.name, status: "open", context, replies: [],
    events: [{ at: now, byId: reporter.id, byName: reporter.name, action: "assigned", detail: assignee.name }],
  };
}

/**
 * A reply added to the question as it is now (latest, read again before saving). The person asked to answer moves it to
 * 已回覆; anyone else (the asker adding details) moves it back to 待回覆. A reply on a closed question reopens it.
 */
export function addMaterialQuestionReply(latest: MaterialQuestion, reply: MaterialQuestionReply): MaterialQuestion {
  if (latest.replies.some(item => item.id === reply.id)) return latest;
  const byAssignee = Boolean(latest.assigneeId) && reply.authorId === latest.assigneeId;
  return { ...latest, replies: [...latest.replies, reply], status: byAssignee ? "answered" : "open",
    events: latest.status === "closed" ? [...latest.events, { at: reply.createdAt, byId: reply.authorId, byName: reply.authorName, action: "reopened", detail: "有新的回覆" }] : latest.events };
}

/** Someone else is asked to answer from now on. */
export function reassignMaterialQuestion(latest: MaterialQuestion, assignee: MaterialQuestionPerson, actor: MaterialQuestionActor, now: string): MaterialQuestion {
  if (latest.assigneeId === assignee.id) return latest;
  return { ...latest, assigneeId: assignee.id, assigneeName: assignee.name, status: latest.status === "closed" ? "closed" : "open",
    events: [...latest.events, { at: now, byId: actor.id, byName: actor.name, action: "assigned", detail: assignee.name }] };
}

/** Closed when solved; reopened to wait for an answer again. */
export function setMaterialQuestionClosed(latest: MaterialQuestion, closed: boolean, actor: MaterialQuestionActor, now: string): MaterialQuestion {
  if ((latest.status === "closed") === closed) return latest;
  const answered = latest.replies.some(reply => reply.authorId === latest.assigneeId);
  return { ...latest, status: closed ? "closed" : answered ? "answered" : "open", events: [...latest.events, { at: now, byId: actor.id, byName: actor.name, action: closed ? "closed" : "reopened" }] };
}

export interface MaterialQuestionFilters { query: string; status: MaterialQuestionStatus | ""; assigneeId: string; reporterId: string }
export const EMPTY_MATERIAL_QUESTION_FILTERS: MaterialQuestionFilters = { query: "", status: "", assigneeId: "", reporterId: "" };

/** The questions the filters keep, newest first; the search looks in the title, points, replies, names and BOM. */
export function filterMaterialQuestions(questions: readonly MaterialQuestion[], filters: MaterialQuestionFilters): MaterialQuestion[] {
  const words = filters.query.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  return questions.filter(question => {
    if (filters.status && question.status !== filters.status) return false;
    if (filters.assigneeId && question.assigneeId !== filters.assigneeId) return false;
    if (filters.reporterId && question.reporterId !== filters.reporterId) return false;
    if (!words.length) return true;
    const haystack = [question.title, ...question.points, question.reporterName, question.assigneeName, question.context.workspaceName ?? "", question.context.projectName ?? "",
      ...question.replies.map(reply => `${reply.authorName} ${reply.body}`), ...question.files.map(file => file.name)].join("\n").normalize("NFKC").toLowerCase();
    return words.every(word => haystack.includes(word));
  }).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

/** Questions waiting for this person's answer (the count on the button). */
export const materialQuestionsWaitingFor = (questions: readonly MaterialQuestion[], userId: string) =>
  userId ? questions.filter(question => question.assigneeId === userId && question.status === "open").length : 0;

/** The time as people here read it (Taipei), e.g. 2026/12/02 16:54. */
export function formatMaterialQuestionTime(value: string) {
  if (!value) return "時間未知";
  const parts = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(value));
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${get("year")}/${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`;
}

/** The address of the 料號申請 page with one question open, for the notification's link. */
export function materialQuestionLink(currentUrl: string, questionId: string) {
  const url = new URL(currentUrl);
  const keep = new URLSearchParams();
  keep.set("workspace", "material-requests");
  const project = url.searchParams.get("project");
  if (project) keep.set("project", project);
  keep.set(MATERIAL_QUESTION_QUERY, questionId);
  return `${url.origin}${url.pathname}?${keep.toString()}`;
}
/** The question an address asks to open, if any. */
export const readMaterialQuestionLink = (search: string) => { const value = new URLSearchParams(search).get(MATERIAL_QUESTION_QUERY) ?? ""; return /^[0-9a-f-]{36}$/i.test(value) ? value : ""; };

export interface MaterialQuestionNotice { recipientId: string; title: string; message: string }
/**
 * Who hears about a change and what they read: a new or reassigned question tells the person asked to answer; a reply tells
 * the asker and the person asked to answer, never the one who wrote it.
 */
export function materialQuestionNotices(kind: "created" | "assigned" | "replied", question: MaterialQuestion, actor: MaterialQuestionActor): MaterialQuestionNotice[] {
  const short = question.title.length > 60 ? `${question.title.slice(0, 59)}…` : question.title;
  if (kind === "created" || kind === "assigned") {
    if (!question.assigneeId || question.assigneeId === actor.id) return [];
    return [{ recipientId: question.assigneeId, title: `問題收集：${actor.name} 請你回覆`, message: `${actor.name} 把問題「${short}」指派給你回覆。` }];
  }
  const recipients = [...new Set([question.reporterId, question.assigneeId].filter(person => person && person !== actor.id))];
  return recipients.map(recipientId => ({ recipientId, title: `問題收集：${actor.name} 回覆了`, message: `${actor.name} 回覆了問題「${short}」。` }));
}

/** Screenshot or other file, by what it is. */
export const isMaterialQuestionImage = (file: Pick<File, "name" | "type">) => /^image\/(png|jpe?g|webp|gif|bmp)$/i.test(file.type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
/** A name for a pasted screenshot, which has none of its own (the storage path needs an extension). */
export function nameMaterialQuestionScreenshot(file: Pick<File, "name" | "type">, index: number, now: Date) {
  if (file.name && /\.[a-z0-9]+$/i.test(file.name) && !/^image\.(png|jpe?g)$/i.test(file.name)) return file.name;
  const extension = /jpe?g/i.test(file.type) ? "jpg" : /webp/i.test(file.type) ? "webp" : /gif/i.test(file.type) ? "gif" : /bmp/i.test(file.type) ? "bmp" : "png";
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
  return `screenshot-${stamp}-${index + 1}.${extension}`;
}
