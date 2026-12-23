// The home page says why it has no entrance: the permissions could not be read, or nothing is opened for the account.
// Run with AUDIT_QA_DIR pointing to the external React 18 renderer fixture.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
const require = createRequire(import.meta.url);
const { React, create, act, flush, loader, database, deferred, browser } = require('./support/renderHarness.cjs');

const ACCOUNT = '00000000-0000-4000-8000-0000000000a1';
const profile = over => ({ data: { id: ACCOUNT, role: 'user', status: 'active', permissions: {}, ...over }, error: null });

function permissions(t) {
  let answer = () => ({ data: null, error: { code: '42501', message: 'permission denied' } });
  let user = { userId: ACCOUNT };
  const db = database(() => ({ data: [], error: null }));
  const quiet = { ...console, error() {} }; // the failed read is logged on purpose
  const load = loader({ window: browser(), globals: { console: quiet }, mocks: {
    '@/integrations/supabase/client': { supabase: db },
    '@/components/auth/UserContext': { useUser: () => ({ user }) },
    '@/lib/systemUserProfiles': { readSystemUserProfile: async () => answer() },
  } });
  const { PermissionsProvider, usePermissions } = load('src/hooks/usePermissions.ts');
  let value, root;
  const seen = [];
  function Probe() { value = usePermissions(); seen.push(value.loading); return null; }
  const tree = () => React.createElement(PermissionsProvider, null, React.createElement(Probe));
  const api = {
    get value() { return value; }, seen,
    answer(next) { answer = next; },
    async mount() { await act(async () => { root = create(tree()); }); await flush(); },
    async user(next) { user = next; await act(async () => root.update(tree())); await flush(); },
    async stop() { if (!root) return; const mounted = root; root = null; await act(async () => mounted.unmount()); },
  };
  // A failed assertion must still unmount, or the provider's listeners keep the test process alive.
  t.after(() => api.stop());
  return api;
}

test('a failed read is reported as a failure and keeps every module closed', async t => {
  const p = permissions(t);
  await p.mount();
  assert.equal(p.value.loading, false);
  assert.equal(p.value.loadFailed, true);
  assert.equal(p.value.isAdmin, false);
  for (const module of ['dashboard', 'issues', 'users', 'comparison', 'material-requests']) {
    assert.equal(p.value.canViewModule(module), false, module);
    assert.equal(p.value.canEditModule(module), false, module);
  }
  await p.stop();
});

test('an account whose permissions were read and open nothing is not a failure', async t => {
  const p = permissions(t);
  p.answer(() => profile({}));
  await p.mount();
  assert.equal(p.value.loadFailed, false);
  assert.equal(p.value.canViewModule('dashboard'), false);
  // An account that was switched off is read successfully too: it is told to ask an administrator, not to retry.
  p.answer(() => profile({ role: 'admin', status: 'disabled' }));
  await act(async () => { await p.value.reloadPermissions({ background: true }); });
  assert.equal(p.value.loadFailed, false);
  assert.equal(p.value.isAdmin, false);
  assert.equal(p.value.canViewModule('dashboard'), false);
  await p.stop();
});

test('a retry in the background keeps the page mounted and clears the failure once the read succeeds', async t => {
  const p = permissions(t);
  await p.mount();
  assert.equal(p.value.loadFailed, true);
  const pending = deferred();
  p.answer(() => pending.promise);
  p.seen.length = 0;
  let retry;
  await act(async () => { retry = p.value.reloadPermissions({ background: true }); });
  assert.equal(p.value.loadFailed, true, 'still closed while the retry is on its way');
  await act(async () => { pending.resolve(profile({ role: 'admin' })); await retry; });
  await flush();
  assert.ok(!p.seen.includes(true), 'the loading state never came back, so the notice kept its busy button');
  assert.equal(p.value.loadFailed, false);
  assert.equal(p.value.isAdmin, true);
  assert.equal(p.value.canViewModule('dashboard'), true);
  // A later failure closes everything again and says so.
  p.answer(() => ({ data: null, error: { message: 'network' } }));
  await act(async () => { await p.value.reloadPermissions({ background: true }); });
  assert.equal(p.value.loadFailed, true);
  assert.equal(p.value.canViewModule('dashboard'), false);
  await p.stop();
});

test('signing out forgets the failure of the previous account', async t => {
  const p = permissions(t);
  await p.mount();
  assert.equal(p.value.loadFailed, true);
  await p.user(null);
  assert.equal(p.value.loadFailed, false);
  await p.stop();
});

const copyOf = () => loader()('src/components/layout/workspaceAccessCopy.ts').accessNoticeCopy;

test('each notice says what happened, why, and what to do, in plain words', () => {
  const copy = copyOf();
  const failed = copy('failed');
  assert.equal(failed.title, '讀不到這個帳號的權限');
  assert.match(failed.body, /暫時不顯示任何工作區/);
  assert.match(failed.body, /登入已經過期/);
  assert.match(failed.body, /網路中斷/);
  assert.match(failed.next, /「再試一次」/);
  assert.match(failed.next, /「重新登入」/);
  assert.deepEqual([failed.retry, failed.leave], ['再試一次', '重新登入']);

  const none = copy('none');
  assert.equal(none.title, '這個帳號目前沒有可以進入的工作區');
  assert.match(none.body, /請管理員/);
  assert.match(none.body, /啟用/);
  assert.match(none.next, /「重新讀取」/);
  assert.deepEqual([none.retry, none.leave], ['重新讀取', '改用其他帳號']);

  const adminOnly = copy('none', true);
  assert.match(adminOnly.body, /只能進後台管理/);
  assert.match(adminOnly.next, /「重新讀取」/);
  // Reading failed is never worded as "you have no access", and the other way round.
  assert.doesNotMatch(failed.title + failed.body, /沒有可以進入|請管理員/);
  assert.doesNotMatch(none.title + none.body + adminOnly.body, /讀不到|過期|網路/);
  for (const words of [failed, none, adminOnly]) {
    for (const text of Object.values(words)) assert.doesNotMatch(text, /[A-Za-z]{3,}|permission|RPC|401/, text);
    // A hover hint explains what the button does; it is not the label again.
    assert.notEqual(words.retryHint, words.retry);
    assert.notEqual(words.leaveHint, words.leave);
    assert.ok(words.retryHint.length > words.retry.length + 6 && words.leaveHint.length > words.leave.length + 6);
    assert.match(words.leaveHint, /登出/);
  }
});

function notice(t, props) {
  const load = loader({ window: browser() });
  const { WorkspaceAccessNotice } = load('src/components/layout/WorkspaceAccessNotice.tsx');
  const calls = { retry: 0, leave: 0, admin: 0 };
  let answer = () => Promise.resolve();
  let root;
  const element = extra => React.createElement(WorkspaceAccessNotice, {
    problem: 'failed', account: '測試帳號',
    onRetry: () => { calls.retry += 1; return answer(); },
    onLeave: () => { calls.leave += 1; },
    onOpenAdmin: () => { calls.admin += 1; },
    ...props, ...extra,
  });
  const words = node => typeof node === 'string' ? node : (node.children ?? []).map(words).join('');
  const buttons = () => root.root.findAll(node => node.type === 'stub' && typeof node.props.onClick === 'function');
  const api = {
    calls,
    answer(next) { answer = next; },
    async mount() { await act(async () => { root = create(element()); }); },
    async update(extra) { await act(async () => root.update(element(extra))); },
    button: name => buttons().find(node => words(node).includes(name)),
    names: () => buttons().map(words),
    text: () => words(root.root),
    box: () => root.root.find(node => node.type === 'div' && node.props.role),
    async stop() { if (!root) return; const mounted = root; root = null; await act(async () => mounted.unmount()); },
  };
  // A failed assertion must still unmount, or the provider's listeners keep the test process alive.
  t.after(() => api.stop());
  return api;
}

test('the failed notice is an alert with retry first and a way to sign in again', async t => {
  const n = notice(t);
  await n.mount();
  assert.equal(n.box().props.role, 'alert');
  assert.deepEqual(n.names(), ['再試一次', '重新登入']);
  assert.match(n.text(), /讀不到這個帳號的權限/);
  assert.match(n.text(), /目前登入的帳號：測試帳號/);
  assert.match(n.button('再試一次').props.title, /不會登出/);
  assert.match(n.button('重新登入').props.title, /登出並回到登入畫面/);
  assert.doesNotMatch(n.text(), /個入口|選擇要進入的工作區/);
  await act(async () => n.button('重新登入').props.onClick());
  assert.deepEqual(n.calls, { retry: 0, leave: 1, admin: 0 });
  await n.stop();
});

test('retry shows that it is working, runs once, and says so when nothing changed', async t => {
  const n = notice(t);
  const pending = deferred();
  n.answer(() => pending.promise);
  await n.mount();
  assert.doesNotMatch(n.text(), /剛剛又試了一次/);
  await act(async () => { n.button('再試一次').props.onClick(); });
  const busy = n.button('讀取中');
  assert.equal(busy.props.pending, true);
  await act(async () => { busy.props.onClick(); busy.props.onClick(); });
  assert.equal(n.calls.retry, 1, 'a second press while busy does not read twice');
  assert.equal(n.button('重新登入').props.pending, undefined, 'signing in again stays available during a retry');
  await act(async () => { pending.resolve(); });
  await flush(450);
  assert.equal(n.button('再試一次').props.pending, false);
  assert.match(n.text(), /剛剛又試了一次，還是讀不到/);
  await n.stop();
});

test('a retry that changes the situation does not claim that nothing changed', async t => {
  const n = notice(t);
  const pending = deferred();
  n.answer(() => pending.promise);
  await n.mount();
  await act(async () => { n.button('再試一次').props.onClick(); });
  // The read succeeded, and it turned out that the account has nothing opened.
  await n.update({ problem: 'none' });
  await act(async () => { pending.resolve(); });
  await flush(450);
  assert.equal(n.box().props.role, 'status');
  assert.deepEqual(n.names(), ['重新讀取', '改用其他帳號']);
  assert.doesNotMatch(n.text(), /剛剛/);
  await n.stop();
});

test('an account that may only open 後台管理 is sent there first', async t => {
  const n = notice(t, { problem: 'none', adminOnly: true });
  await n.mount();
  assert.deepEqual(n.names(), ['前往後台管理', '重新讀取', '改用其他帳號']);
  assert.match(n.button('前往後台管理').props.title, /調整帳號與工作區權限/);
  assert.equal(n.button('重新讀取').props.variant, 'outline', 'only one filled button');
  await act(async () => n.button('前往後台管理').props.onClick());
  assert.deepEqual(n.calls, { retry: 0, leave: 0, admin: 1 });
  await n.stop();
  // Without that permission the button does not exist, whatever the caller passes.
  const plain = notice(t, { problem: 'none', adminOnly: false });
  await plain.mount();
  assert.deepEqual(plain.names(), ['重新讀取', '改用其他帳號']);
  await plain.stop();
  const closed = notice(t, { problem: 'failed', adminOnly: true, onOpenAdmin: undefined });
  await closed.mount();
  assert.equal(closed.button('前往後台管理'), undefined);
  await closed.stop();
});

test('the home page shows the notice in place of an empty list, and only once the read has settled', () => {
  const page = readFileSync(new URL('../src/pages/Index.tsx', import.meta.url), 'utf8');
  const home = page.slice(page.indexOf('if (activeWorkspace === null) {'));
  const notice = home.indexOf('<WorkspaceAccessNotice');
  const entrance = home.indexOf('<WorkspaceEntrance');
  assert.ok(notice > 0 && entrance > notice, 'the notice is decided before the entrance list');
  const guard = home.slice(0, notice);
  assert.match(guard, /if \(!permissionsLoading && entranceItems\.length === 0\) \{\s*return $/);
  const props = home.slice(notice, entrance);
  assert.match(props, /problem=\{permissionsFailed \? "failed" : "none"\}/);
  // A failed read opens nothing, 後台管理 included.
  assert.match(props, /adminOnly=\{!permissionsFailed && canOpenAdminWorkspace\}/);
  assert.match(props, /onRetry=\{\(\) => reloadPermissions\(\{ background: true \}\)\}/);
  assert.match(props, /onLeave=\{logout\}/);
  assert.match(page, /loading: permissionsLoading, loadFailed: permissionsFailed, reloadPermissions \} = usePermissions\(\)/);
  // Lazy pages stay where the boot preload expects them; the notice is part of the home chunk.
  assert.match(page, /^import \{ WorkspaceAccessNotice \} from "@\/components\/layout\/WorkspaceAccessNotice";$/m);
});
