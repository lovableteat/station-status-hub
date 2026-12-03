const test = require('node:test');
const assert = require('node:assert/strict');
const { React, act, browser, create, child, loader } = require('./support/renderHarness.cjs');
const { findingSession } = require('./comparison/fixtures/controlReview.mjs');

async function mount(compact, search = '', data = findingSession()) {
  const window = browser();
  window.location.href = 'https://paper.test/?workspace=comparison&module=comparison' + search;
  const hooks = { '@/hooks/use-mobile': { useIsCompactLayout: () => compact } };
  const mobile = loader({ mocks: hooks })('src/components/layout/mobile/MobileRecordCard.tsx');
  const load = loader({ window, globals: { TextDecoder }, mocks: {
    ...hooks, '@/components/layout/mobile': mobile,
    '@/components/ui/table': { Table: 'table', TableBody: 'tbody', TableCell: 'td', TableHead: 'th', TableHeader: 'thead', TableRow: 'tr' },
    './ComparisonReviewTools': { ComparisonBatchReview: child, ComparisonSideBySide: () => null },
  } });
  const { ComparisonResults } = load('src/components/comparison/ComparisonResults.tsx');
  const { useComparisonFilters } = load('src/components/comparison/useComparisonFilters.ts');
  function Page() {
    const { filters, update, clear, openReview } = useComparisonFilters();
    return React.createElement(ComparisonResults, { session: data, filters, update, clear, canEdit: true, busy: false, review: filters.tab === 'review',
      onReviewGroup: id => openReview('group', id, data.id), onSaveReplies: async () => 0, onRemember: async () => {} });
  }
  let root;
  await act(async () => { root = create(React.createElement(Page)); });
  return { root, window };
}
const cards = root => root.root.findAll(node => node.type === 'article' && node.props['data-testid'] === 'comparison-result-card');
const text = node => typeof node === 'string' ? node : node.children.map(text).join('');
const button = (node, label) => node.find(n => n.type === 'stub' && typeof n.props.onClick === 'function' && text(n) === label);
const click = node => act(async () => node.props.onClick());
const dispose = root => act(async () => root.unmount());

test('phone cards show one finding, eight refs, category and page, then review the exact group and its parent', async () => {
  const { root, window } = await mount(true);
  try {
    const list = cards(root);
    assert.equal(list.length, 2);
    const first = list[0];
    assert.equal(text(first.findByProps({ className: 'mobile-record-card__title' })), '請核對測試板的接腳');
    assert.equal(text(first.findByProps({ className: 'mobile-record-card__subtitle' })), 'F-1 · 接腳孤立');
    assert.match(JSON.stringify(root.toJSON()), /comparison-severity is-error/);
    assert.match(JSON.stringify(root.toJSON()), /comparison-row-status is-change/);
    assert.deepEqual(first.findAllByType('dt').map(text), ['類別', '頁', 'RefDes']);
    assert.deepEqual(first.findAllByType('dd').map(text), ['DRC', '7', 'U1, U2, U3, U4, U5, U6, U7, U8']);
    assert.doesNotMatch(text(first), /處置|負責人|未指派|U9/);
    assert.equal(root.root.findAllByType('table').length, 0);
    assert.ok(root.root.findAllByProps({ 'aria-label': '結果呈現方式' }).length);
    const action = button(first, '審查');
    assert.match(action.props.title, /F-1/);
    await click(action);
    assert.equal(window.location.searchParams.get('compareGroup'), 'F-1');
    assert.equal(window.location.searchParams.get('comparisonTab'), 'review');
    assert.equal(text(button(root.root, '發現：F-1')), '發現：F-1');
    assert.deepEqual(cards(root).map(n => text(n.findByProps({ className: 'mobile-record-card__title' }))), ['兩條測試線相連 outside', '請核對測試板的接腳 root', '請核對測試板的接腳 pin-two', '請核對測試板的接腳 cross']);
    const reopened = await mount(true, '&' + window.location.searchParams.toString());
    try {
      assert.deepEqual(cards(reopened.root).map(text), cards(root).map(text));
      await click(button(reopened.root.root, '發現：F-1'));
      assert.equal(reopened.window.location.searchParams.has('compareGroup'), false);
    } finally { await dispose(reopened.root); }
    await click(button(root.root.findByProps({ className: 'comparison-filter-chips' }), '全部清除'));
    assert.equal(window.location.searchParams.has('compareGroup'), false);
    assert.equal(window.location.searchParams.get('module'), 'comparison');
  } finally { await dispose(root); }
});

test('an empty filtered phone result keeps the table headings and the shared empty text', async () => {
  const { root } = await mount(true, '&compareSeverity=INFO');
  try {
    assert.equal(cards(root).length, 0);
    assert.equal(root.root.findAllByType('th').length, 9);
    assert.equal(text(root.root.findByType('td')), '目前篩選條件沒有符合的比對結果');
    assert.equal(root.root.findByType('td').props.colSpan, 9);
  } finally { await dispose(root); }
});

test('desktop nine columns use engine order and group counts; default chips and one status control can be cleared', async () => {
  const { root, window } = await mount(false);
  try {
    assert.equal(cards(root).length, 0);
    assert.equal(root.root.findAllByProps({ 'data-testid': 'comparison-result-cards' }).length, 0);
    assert.equal(root.root.findByType('table').props.className, 'comparison-result-table');
    assert.deepEqual(root.root.findAllByType('th').map(text), ['ID', '嚴重度', '狀態', '類別', '規則', '頁', '說明', 'RefDes', '操作']);
    const cells = () => root.root.findByType('tbody').findAllByType('tr').map(tr => tr.findAllByType('td').map(text));
    assert.deepEqual(cells(), [
      ['F-1', 'WARN', '新增問題', 'DRC', '接腳孤立', '7', '請核對測試板的接腳', 'U1, U2, U3, U4, U5, U6, U7, U8', '審查'],
      ['F-10', 'ERROR', '改版差異', '連線差異', '網路短接', '3', '兩條測試線相連', 'J2', '審查'],
    ]);
    const chips = root.root.findByProps({ className: 'comparison-filter-chips' });
    assert.deepEqual(chips.findAll(n => n.type === 'stub').filter(n => n.props.onClick).map(text),
      ['狀態：新增問題', '狀態：改版差異', '嚴重度：ERROR', '嚴重度：WARN', '全部清除']);
    const bar = root.root.findByProps({ className: 'comparison-filterbar' });
    assert.deepEqual(bar.findAll(n => n.type === 'stub' && n.props['aria-label']).map(n => n.props['aria-label']),
      ['搜尋比對結果', '狀態', '嚴重度', '類別', '檢查規則', '線路圖頁碼']);
    await click(button(chips, '狀態：改版差異'));
    assert.equal(window.location.searchParams.get('compareStatus'), 'NEW');
    assert.deepEqual(cells().map(row => row[0]), ['F-1']);
    await click(button(chips, '全部清除'));
    assert.deepEqual(cells()[2], ['F-20', 'INFO', '既有問題', '元件', '新增元件', '—', '既有的測試元件', 'C5', '審查']);
    assert.equal(window.location.searchParams.get('compareSeverity'), 'all');
    assert.equal(window.location.searchParams.get('compareStatus'), 'all');
  } finally { await dispose(root); }
});

test('page two begins with finding 51 regardless of the number of tracking keys', async () => {
  const session = findingSession();
  session.result.findings = Array.from({ length: 51 }, (_, i) => ({ ...session.result.findings[0], id: 'F-' + (i + 1) }));
  const { root } = await mount(false, '', session);
  try {
    assert.equal(root.root.findByType('tbody').findAllByType('tr').length, 50);
    await click(root.root.find(n => n.type === 'stub' && n.props['aria-label'] === '下一頁結果'));
    assert.equal(text(root.root.findAllByType('td')[0]), 'F-51');
  } finally { await dispose(root); }
});
