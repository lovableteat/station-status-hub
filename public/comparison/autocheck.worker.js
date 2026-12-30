/* AutoCheck reads large local inputs directly from Blob slices on a read-only WORKERFS mount. */
const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.29.3/full/';
const LIMITS = { count: 1000, file: 5 * 1024 ** 3, total: 16 * 1024 ** 3 };
const LIMIT_MESSAGE = '輸入超過限制（1000 份、單檔 5 GiB、合計 16 GiB）';
const SKU_ROLES = ['dsn', 'pstxprt', 'bom'];
let runtime;
let sequence = 0;
let queue = Promise.resolve();

// A page opened before this engine was published keeps running and loads this same file name, with its own revision in the
// address. It refuses to store fields it does not know, so it gets the result in the form it was built for (2026-12-16).
const pageRevision = new URL(self.location.href).searchParams.get('revision');
const olderPage = pageRevision !== null && pageRevision < '2026-12-15';
// Pages of engine 0.5.1 (revisions up to 2026-12-17.2) know neither the snapshot's Power block nor the Power mark of a row (engine
// 0.5.4 lists Power parts as INFO instead of leaving them out). They get those rows back at their tool severity without the mark, so
// their own Power setting hides or lists them as it did with 0.5.1 (2026-12-23).
const before054 = pageRevision !== null && pageRevision < '2026-12-23';
const before060 = pageRevision !== null && pageRevision < '2026-12-29';
const beforeVariants = pageRevision !== null && Number(new URL(self.location.href).searchParams.get('inputs')) < 7;
function legacyLinks(result) {
  // 0.5.4 validates row keys strictly. The old UI only reads parent and children.
  for (const row of [...result.rows, ...(result.heldRows || [])]) delete row.links;
  if (result.engine051) {
    delete result.engine051.ruleFile;
    delete result.engine051.ruleFileSkip;
  }
  return result;
}
function withoutPower(result) {
  const power = new Set(), other = new Set();
  const restore = row => {
    if (row.dgReason === 'Power') power.add(row.gid);
    else if (row.dgReason) other.add(row.gid);
    return row.dgReason === 'Power' ? { ...row, severity: row.toolSeverity || row.severity, dgReason: '' } : row;
  };
  const rows = result.rows.map(restore);
  const heldRows = result.heldRows && result.heldRows.map(restore);
  const findings = result.findings.map(({ power_part, ...finding }) => {
    const id = String(finding.id);
    if (!finding.tool_severity || !power.has(id) || other.has(id)) return finding;
    const { tool_severity, ...rest } = finding;
    return { ...rest, severity: tool_severity };
  });
  const out = { ...result, rows, findings, ...(heldRows ? { heldRows } : {}) };
  const snapshot = result.engine051 && result.engine051.downgradeSnapshot;
  if (snapshot && 'power' in snapshot) {
    const { power: _block, ...rest } = snapshot;
    out.engine051 = { ...result.engine051, downgradeSnapshot: rest };
  }
  return out;
}
function forOlderPage({ engine051, heldRows, bomLookup, ...result }) {
  const { input_gate, ...meta } = result.meta;
  return {
    ...result, meta,
    rows: result.rows.map(({ refdesAll, fingerprint, dgReason, toolSeverity, verdict, verdict_reasons, ...row }) => row),
    artifacts: result.artifacts.filter(item => !['viewer', 'schematic_clean_a', 'schematic_clean_b', 'bom_compare'].includes(item.key)),
  };
}

function progress(id, message) {
  self.postMessage({ id, type: 'progress', message });
}

function validPath(path) {
  if (typeof path !== 'string' || !path || path.length > 4096 || /[\x00-\x1f:]/.test(path)) {
    throw new Error('檔案路徑無效');
  }
  const normalized = path.replaceAll('\\', '/').normalize('NFC');
  if (normalized.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('檔案路徑不可包含絕對路徑或上層目錄');
  }
  return normalized;
}

function validateFiles(files, totals, classification = false) {
  if (!Array.isArray(files)) throw new Error('檔案清單格式無效');
  const seen = new Set();
  return files.map(file => {
    const path = validPath(file?.path);
    const inline = file.bytes instanceof ArrayBuffer;
    if (!inline && !(typeof Blob !== 'undefined' && file.bytes instanceof Blob)) throw new Error(`${path} 缺少檔案內容`);
    const key = path.toLowerCase();
    if (seen.has(key)) throw new Error(`重複檔案路徑：${path}`);
    seen.add(key);
    const length = inline ? file.bytes.byteLength : file.bytes.size;
    const size = classification ? file.size ?? length : length;
    if (!Number.isSafeInteger(size) || size < length) throw new Error('檔案大小無效');
    totals.count += 1;
    totals.bytes += length;
    // Old tabs can still send copied buffers. Bound those allocations separately from disk-backed inputs.
    if (inline) {
      totals.inline += length;
      if (length > 64 * 1024 ** 2 || totals.inline > 128 * 1024 ** 2) throw new Error('記憶體緩衝超過限制，請重新整理網站後選擇原檔。');
    }
    if (size > LIMITS.file || totals.bytes > LIMITS.total || totals.count > LIMITS.count) {
      throw new Error(LIMIT_MESSAGE);
    }
    return { path, bytes: file.bytes };
  });
}

function validateRequest(type, payload) {
  if (!payload || typeof payload !== 'object') throw new Error('工作內容格式無效');
  const totals = { count: 0, bytes: 0, inline: 0 };
  if (type === 'classify') return { files: validateFiles(payload.files, totals, true) };
  const ruleFields = type === 'rulepool' ? payload : type === 'run' ? payload.options : null;
  for (const text of [ruleFields?.ruleFile, ruleFields?.candidate]) {
    if (text != null && (typeof text !== 'string' || new TextEncoder().encode(text).length > 8 * 1024 ** 2))
      throw new Error('每份 JSON 規則檔最多 8 MiB。');
  }
  if (type === 'run' || type === 'single') {
    const a = validateFiles(type === 'single' ? [] : payload.a, totals);
    const b = validateFiles(payload.b, totals);
    const options = payload.options || {};
    const out = { ...options, datasheets: validateFiles(options.datasheets || [], totals) };
    for (const key of ['config', 'railMap', 'railDomain', 'i2cDeclared', 'powerLibrary', 'library']) {
      if (options[key] == null) continue;
      if (typeof options[key] === 'string') {
        const text = options[key];
        const size = text.length > 2 * 1024 * 1024 ? text.length : new TextEncoder().encode(text).length;
        if (key === 'library' && size > 2 * 1024 * 1024) {
          delete out.library;
          out.libraryTooLarge = true;
          continue;
        }
        if (!['config', 'library'].includes(key) || size > 2 * 1024 * 1024) {
          throw new Error(`${key} 格式或大小無效`);
        }
        totals.count += 1;
        totals.bytes += size;
        if (totals.count > LIMITS.count || totals.bytes > LIMITS.total) throw new Error(LIMIT_MESSAGE);
      } else out[key] = validateFiles([options[key]], totals)[0];
    }
    return { ...payload, a, b, options: out };
  }
  if (type === 'datasheet') return { ...payload, file: validateFiles([payload.file], totals)[0] };
  if (type === 'sku' || type === 'dnp') {
    // One side's DSN, part list and BOM for SKU selection or the pre-run check for extra unpopulated parts.
    const roles = SKU_ROLES.filter(key => key === 'dsn' || payload[key] != null);
    const files = validateFiles(roles.map(key => payload[key]), totals);
    const options = payload.options || {};
    const out = {};
    for (const key of ['ruleProfile', 'isAdmin']) if (options[key] !== undefined) out[key] = options[key];
    if (options.config != null) {
      const size = typeof options.config === 'string' ? new TextEncoder().encode(options.config).length : -1;
      if (size < 0 || size > 2 * 1024 * 1024) throw new Error('config 格式或大小無效');
      totals.count += 1;
      totals.bytes += size;
      if (totals.count > LIMITS.count || totals.bytes > LIMITS.total) throw new Error(LIMIT_MESSAGE);
      out.config = options.config;
    }
    return { ...Object.fromEntries(roles.map((key, index) => [key, files[index]])), ...(typeof payload.choice === 'string' && { choice: payload.choice }), options: out };
  }
  if (type === 'tracker') {
    if (!(payload.template instanceof ArrayBuffer) || payload.template.byteLength > 64 * 1024 ** 2) {
      throw new Error('Excel 範本格式或大小無效');
    }
    if (!Array.isArray(payload.rows) || payload.rows.length > 100000) throw new Error('追蹤列格式或數量無效');
    return payload;
  }
  if (type === 'rulepool' || type === 'bom_export') {
    if (type === 'bom_export' && (!payload.bomLookup || !Array.isArray(payload.rows) || payload.rows.length > 100000)) {
      throw new Error('請提供 BOM 對照資料與追蹤列。');
    }
    if (type === 'rulepool' && new TextEncoder().encode(JSON.stringify({ ...payload, candidate: undefined, ruleFile: undefined })).length > 2 * 1024 * 1024) {
      throw new Error('設定組資料超過 2 MiB。');
    }
    return payload;
  }
  if (type === 'library') {
    for (const key of ['yaml', 'entryYaml']) {
      if (payload[key] != null && (typeof payload[key] !== 'string' || new TextEncoder().encode(payload[key]).length > 2 * 1024 * 1024)) {
        throw new Error('使用者位址 YAML 格式或大小無效');
      }
    }
    return payload;
  }
  throw new Error('不支援的 AutoCheck 工作');
}

async function initialize(id) {
  if (!runtime) runtime = (async () => {
    progress(id, '首次載入 Python 執行環境');
    importScripts(`${PYODIDE_URL}pyodide.js`);
    const pyodide = await loadPyodide({ indexURL: PYODIDE_URL });
    progress(id, '載入原始引擎所需的解析與報表套件');
    await pyodide.loadPackage(['pandas', 'lxml', 'pyyaml', 'pillow', 'cryptography', 'xlrd', 'sqlite3', 'micropip']);
    await pyodide.runPythonAsync(`
import micropip
await micropip.install(['openpyxl==3.1.5', 'olefile==0.47', 'reportlab==4.4.10', 'pypdf==6.1.1', 'pdfminer.six==20251230', 'charset-normalizer==3.4.4'])
await micropip.install('pdfplumber==0.11.7', deps=False)
`);
    const base = new URL('.', self.location.href);
    const manifestResponse = await fetch(new URL('engine/manifest.json', base), { cache: 'no-cache' });
    if (!manifestResponse.ok) throw new Error('無法載入 AutoCheck 原始碼清單');
    const manifest = await manifestResponse.json();
    await Promise.all(manifest.files.map(async file => {
      const relative = validPath(file.path);
      const response = await fetch(new URL(`engine/${relative}`, base), { cache: 'no-cache' });
      if (!response.ok) throw new Error(`無法載入 AutoCheck ${relative}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
      if (hash !== file.sha256) throw new Error(`AutoCheck 原始碼完整性驗證失敗：${relative}`);
      const path = `/engine/${relative}`;
      pyodide.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
      pyodide.FS.writeFile(path, bytes);
    }));
    const adapters = await Promise.all(['browser_compat.py', 'power_tree_compat.py', 'dsn_only.py', 'circuit_diagnosis.py', 'resistor_audit.py', 'diagram_evidence.py', 'browser_bridge.py'].map(async name => {
      const response = await fetch(new URL(name, base), { cache: 'no-cache' });
      if (!response.ok) throw new Error(`無法載入 Python 瀏覽器橋接：${name}`);
      return response.text();
    }));
    await pyodide.runPythonAsync(`import sys\nsys.path.insert(0, '/engine')`);
    for (const source of adapters) await pyodide.runPythonAsync(source);
    return pyodide;
  })().catch(error => { runtime = undefined; throw error; });
  return runtime;
}

function writeInputs(pyodide, root, type, payload, mounts = []) {
  const fs = pyodide.FS;
  const writeGroup = (files, folder) => {
    const dir = `${root}/${folder}`;
    const paths = files.map(file => `${dir}/${file.path}`);
    if (files.some(file => !(file.bytes instanceof ArrayBuffer))) {
      // WORKERFS uses FileReaderSync on Blob.slice(position, position + length).
      // Keep each source tree together so relative names and identical A/B filenames survive.
      const blobs = files.map(({ path, bytes }) => ({ name: path, data: bytes instanceof ArrayBuffer ? new Blob([bytes]) : bytes }));
      fs.mkdirTree(dir);
      fs.mount(fs.filesystems.WORKERFS, { blobs }, dir);
      mounts.push(dir);
    } else {
      files.forEach((file, index) => {
        const path = paths[index];
        fs.mkdirTree(path.slice(0, path.lastIndexOf('/')));
        fs.writeFile(path, new Uint8Array(file.bytes));
      });
    }
    return paths;
  };
  const write = (file, folder) => writeGroup([file], folder)[0];
  if (type === 'classify') {
    writeGroup(payload.files, 'candidates');
    return { root };
  }
  if (type === 'run' || type === 'single') {
    const options = { ...payload.options };
    for (const key of ['config', 'railMap', 'railDomain', 'i2cDeclared', 'powerLibrary', 'library']) {
      if (options[key] && typeof options[key] !== 'string') options[key] = { file: write(options[key], `options/${key}`) };
    }
    options.datasheets = writeGroup(options.datasheets, 'datasheets');
    return { ...payload, a: writeGroup(payload.a, 'a'), b: writeGroup(payload.b, 'b'), options, root };
  }
  if (type === 'datasheet') return { ...payload, file: write(payload.file, 'datasheets'), root };
  if (type === 'sku' || type === 'dnp') {
    const out = { ...payload, root };
    const keys = SKU_ROLES.filter(key => payload[key]);
    const paths = writeGroup(keys.map(key => payload[key]), 'sku');
    keys.forEach((key, index) => { out[key] = paths[index]; });
    return out;
  }
  if (type === 'tracker') {
    const template = write({ path: 'template.xlsx', bytes: payload.template }, 'tracker');
    return { ...payload, template, root };
  }
  return { ...payload, root };
}

function removeWork(fs, path) {
  for (const name of fs.readdir(path)) {
    if (name === '.' || name === '..') continue;
    const child = `${path}/${name}`;
    if (fs.isDir(fs.stat(child).mode)) removeWork(fs, child);
    else fs.unlink(child);
  }
  fs.rmdir(path);
}

async function execute({ id, type, payload }) {
  let pyodide;
  let root;
  const mounts = [];
  try {
    const validated = validateRequest(type, payload);
    pyodide = await initialize(id);
    root = `/work/request-${++sequence}`;
    pyodide.FS.mkdirTree(root);
    const prepared = writeInputs(pyodide, root, type, validated, mounts);
    pyodide.globals.set('_autocheck_request', JSON.stringify({ type, payload: prepared }));
    pyodide.globals.set('_autocheck_progress', message => progress(id, message?.toJs ? message.toJs({ dict_converter: Object.fromEntries }) : message));
    const full = JSON.parse(await pyodide.runPythonAsync('autocheck_dispatch(_autocheck_request, _autocheck_progress)'));
    if (beforeVariants && full.engine051) {
      delete full.engine051.liveVariants;
      if (full.engine051.downgradeSnapshot) delete full.engine051.downgradeSnapshot.not_listed;
    }
    if (before060 && (type === 'run' || type === 'single')) legacyLinks(full);
    const compared = before054 && (type === 'run' || type === 'single') ? withoutPower(full) : full;
    const result = olderPage && (type === 'run' || type === 'single') ? forOlderPage(compared) : compared;
    const transfers = [];
    const artifact = ({ path, ...rest }) => {
      const bytes = pyodide.FS.readFile(path).slice().buffer;
      transfers.push(bytes);
      return { ...rest, bytes };
    };
    let returned = result;
    if (type === 'run' || type === 'single') returned = { ...result, artifacts: result.artifacts.map(artifact) };
    if (type === 'tracker' || type === 'bom_export') returned = artifact(result);
    self.postMessage({ id, type: 'result', result: returned }, transfers);
  } catch (error) {
    self.postMessage({ id, type: 'error', message: error instanceof Error ? error.message : String(error) });
  } finally {
    for (const path of mounts.reverse()) pyodide.FS.unmount(path);
    if (pyodide && root) removeWork(pyodide.FS, root);
    if (pyodide) {
      pyodide.globals.delete('_autocheck_request');
      pyodide.globals.delete('_autocheck_progress');
    }
  }
}

self.onmessage = event => {
  queue = queue.then(() => execute(event.data));
};
