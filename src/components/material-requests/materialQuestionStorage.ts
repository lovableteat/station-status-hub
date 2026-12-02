import { supabase } from "@/integrations/supabase/client";
import {
  MATERIAL_QUESTION_FOLDER, MATERIAL_QUESTION_KEY_PREFIX, normalizeMaterialQuestion,
  type MaterialQuestion, type MaterialQuestionFile, type MaterialQuestionNotice,
} from "./materialQuestions";
import { createMaterialSpecUrl, uploadMaterialSpecDocuments } from "./materialSpecDocuments";

/**
 * Where 問題收集 keeps its questions, without a new table, bucket or policy (no migration can be applied from here):
 * - each question is one shared row of ui_table_preferences (`material-question:<id>`), written with compare-and-swap on
 *   updated_at, like the 線路修改 PDF list;
 * - screenshots and files go to the 料號申請 SPEC bucket (料號申請 view to read, edit to upload; PDF, Office, images, DSN,
 *   7z, zip, rar and other engineering files, 50 MB each) under material-questions/<question>/;
 * - the person asked to answer is told through the site's notifications (協作), which any account may send a colleague.
 * The window takes a store, so a test can give it one that keeps everything in memory.
 */
export interface MaterialQuestionStore {
  list(): Promise<MaterialQuestion[]>;
  /** Writes `change(latest)` only if nobody saved since it was read; otherwise reads again and changes again. */
  save(questionId: string, change: (latest: MaterialQuestion | null) => MaterialQuestion): Promise<MaterialQuestion>;
  upload(questionId: string, files: File[], uploadedBy: string, onProgress?: (done: number, total: number) => void): Promise<{ uploaded: MaterialQuestionFile[]; failures: Array<{ file: File; error: string }> }>;
  link(path: string, downloadName?: string): Promise<string>;
  notify(notices: MaterialQuestionNotice[], context: { senderId: string; senderName: string; questionId: string; actionUrl: string }): Promise<void>;
}

// The preference and notification tables are used through the untyped client, as elsewhere for ui_table_preferences.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const TABLE = "ui_table_preferences";
const key = (questionId: string) => `${MATERIAL_QUESTION_KEY_PREFIX}${questionId}`;

async function withDeadline<T>(work: (signal: AbortSignal) => PromiseLike<T>, failure: string, milliseconds = 20_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), milliseconds);
  try { return await work(controller.signal); }
  catch (error) { if (controller.signal.aborted) throw new Error(`${failure}：連線逾時，請重試。`); throw error; }
  finally { clearTimeout(timer); }
}

type Row = { table_key?: string; column_order?: unknown; updated_at?: string };
async function readOne(questionId: string) {
  const { data, error } = await withDeadline(signal => db.from(TABLE).select("column_order, updated_at").eq("table_key", key(questionId)).abortSignal(signal).maybeSingle(), "無法讀取問題") as { data: Row | null; error: { message?: string } | null };
  if (error) throw new Error(error.message || "無法讀取問題，請重試。");
  return { question: normalizeMaterialQuestion(data?.column_order), updatedAt: data?.updated_at || "" };
}

export const materialQuestionStore: MaterialQuestionStore = {
  async list() {
    const { data, error } = await withDeadline(signal => db.from(TABLE).select("table_key, column_order").like("table_key", `${MATERIAL_QUESTION_KEY_PREFIX}%`).abortSignal(signal), "無法讀取問題清單") as { data: Row[] | null; error: { message?: string } | null };
    if (error) throw new Error(error.message || "無法讀取問題清單，請重試。");
    return (data ?? []).flatMap(row => { const question = normalizeMaterialQuestion(row.column_order); return question && row.table_key === key(question.id) ? [question] : []; });
  },
  async save(questionId, change) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const { question, updatedAt } = await readOne(questionId);
      const next = change(question);
      if (!updatedAt) {
        const { error } = await withDeadline(signal => db.from(TABLE).insert({ table_key: key(questionId), column_order: next }).abortSignal(signal), "問題尚未儲存") as { error: { code?: string; message?: string } | null };
        if (!error) return next;
        if (error.code === "23505") continue;
        throw new Error(error.message || "問題尚未儲存，請重試。");
      }
      const { data, error } = await withDeadline(signal => db.from(TABLE).update({ column_order: next, updated_at: new Date().toISOString() })
        .eq("table_key", key(questionId)).eq("updated_at", updatedAt).select("table_key").abortSignal(signal), "問題尚未儲存") as { data: unknown[] | null; error: { message?: string } | null };
      if (error) throw new Error(error.message || "問題尚未儲存，請重試。");
      if (Array.isArray(data) && data.length) return next;
    }
    throw new Error("這個問題同時有多人更新，請稍後再按一次；你寫的內容仍保留在畫面上。");
  },
  async upload(questionId, files, uploadedBy, onProgress) {
    const { documents, failures } = await uploadMaterialSpecDocuments({ workspaceId: MATERIAL_QUESTION_FOLDER, recordId: questionId, uploadedBy, files, onProgress });
    return { uploaded: documents.map(document => ({ name: document.name, path: document.path, mimeType: document.mimeType, size: document.size, uploadedAt: document.uploadedAt, ...(document.uploadedBy ? { uploadedBy: document.uploadedBy } : {}) })), failures };
  },
  link: (path, downloadName) => createMaterialSpecUrl(path, downloadName),
  async notify(notices, { senderId, senderName, questionId, actionUrl }) {
    if (!notices.length || !senderId) return;
    const rows = notices.map(notice => ({ recipient_id: notice.recipientId, sender_id: senderId, notification_type: "material_question", title: notice.title, message: notice.message,
      reference_type: "material_question", reference_id: questionId, action_url: actionUrl, priority: "normal", metadata: { sender_name: senderName, question_id: questionId } }));
    const { error } = await withDeadline(signal => db.from("user_notifications").insert(rows).abortSignal(signal), "通知沒有送出") as { error: { message?: string } | null };
    if (error) throw new Error(error.message || "通知沒有送出。");
  },
};
