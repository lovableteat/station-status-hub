import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import MaterialQuestionsDialog from '../../src/components/material-requests/MaterialQuestionsDialog';
import '../../src/index.css';

// 問題收集 in isolation: the real window with a store that keeps everything in this page (no account, database or upload).
const people = [
  { id: '00000000-0000-4000-8000-000000000001', name: 'QA 提問人', username: 'asker' },
  { id: '00000000-0000-4000-8000-000000000002', name: 'QA 負責人', username: 'answerer' },
  { id: '00000000-0000-4000-8000-000000000003', name: 'QA 第三位', username: 'third' },
];
const rows = new Map(), blobs = new Map(), failedOnce = new Set();
const qa = window.__questionsQA = { saves: 0, uploads: 0, notices: [], failNotify: false, rows };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const store = {
  async list() { await wait(30); return [...rows.values()].map(row => structuredClone(row)); },
  async save(id, change) { await wait(30); const next = change(rows.has(id) ? structuredClone(rows.get(id)) : null); rows.set(id, structuredClone(next)); qa.saves++; return next; },
  async upload(questionId, files, uploadedBy) {
    await wait(60);
    const uploaded = [], failures = [];
    for (const file of files) {
      qa.uploads++;
      if (file.name.startsWith('fail-') && !failedOnce.has(file.name)) { failedOnce.add(file.name); failures.push({ file, error: '網路中斷（測試）' }); continue; }
      const path = `material-questions/${questionId}/${qa.uploads}-${file.name}`;
      blobs.set(path, URL.createObjectURL(file));
      uploaded.push({ name: file.name, path, mimeType: file.type || 'application/octet-stream', size: file.size, uploadedAt: new Date().toISOString(), uploadedBy });
    }
    return { uploaded, failures };
  },
  async link(path) { return blobs.get(path) ?? 'data:image/gif;base64,R0lGODlhAQABAAAAACw='; },
  async notify(notices, context) { await wait(20); if (qa.failNotify) throw new Error('通知服務暫停（測試）'); qa.notices.push(...notices.map(notice => ({ ...notice, ...context }))); },
};

function App() {
  const [as, setAs] = useState(null);
  const user = as === null ? null : people[as];
  return <div className="min-h-screen bg-background text-foreground p-4">
    <p>問題收集隔離介面驗證</p>
    <button type="button" onClick={() => setAs(0)}>以提問人開啟</button>
    <button type="button" onClick={() => setAs(1)}>以負責人開啟</button>
    {user && <MaterialQuestionsDialog key={user.id} open onOpenChange={open => { if (!open) setAs(null); }} canEdit currentUser={{ id: user.id, name: user.name }} people={people}
      context={{ workspaceId: 'qa-bom', workspaceName: 'QA 主板', versionLabel: 'V2', projectName: 'QA 專案' }} store={store} />}
  </div>;
}
createRoot(document.getElementById('root')).render(<App />);
