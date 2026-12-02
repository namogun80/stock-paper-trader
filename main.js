'use strict';
// 모의투자 백테스터 - Electron main process
// - EODHD API 호출 (API 키는 Windows 자격 증명으로 암호화해 사용자 폴더에 저장)
// - GitHub Releases 기반 자동 업데이트 (electron-updater)

const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { autoUpdater } = require('electron-updater');
const store = require('./lib/pricestore');

let win = null;
const keyFile = () => path.join(app.getPath('userData'), 'eodhd.key');

// ---------- API key ----------
function readKey() {
  try {
    const buf = fs.readFileSync(keyFile());
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
  } catch (e) {
    return null;
  }
}
function writeKey(key) {
  const k = String(key || '').trim();
  if (!k) {
    try { fs.unlinkSync(keyFile()); } catch (e) { /* none */ }
    return;
  }
  const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(k) : Buffer.from(k, 'utf8');
  fs.writeFileSync(keyFile(), data, { mode: 0o600 });
}

// ---------- EODHD ----------
const EOD = 'https://eodhd.com/api';
function normTicker(t) {
  // AAPL -> AAPL.US, BRK.B -> BRK-B.US, 005930.KO stays as is
  let s = String(t || '').trim().toUpperCase();
  if (!s) throw new Error('티커가 비어 있어요');
  if (!/^[A-Z0-9.\-^]+$/.test(s)) throw new Error('티커 형식이 올바르지 않아요: ' + s);
  const m = s.match(/^(.+)\.([A-Z]{2,6})$/);
  if (m) return s;                    // already has exchange suffix
  return s.replace(/\./g, '-') + '.US';
}
async function eodGet(pathPart, params) {
  const key = readKey();
  if (!key) throw new Error('설정에서 EODHD API 키를 먼저 입력해 주세요');
  const u = new URL(EOD + pathPart);
  for (const [k, v] of Object.entries(params || {})) if (v != null) u.searchParams.set(k, String(v));
  u.searchParams.set('api_token', key);
  u.searchParams.set('fmt', 'json');
  const res = await fetch(u, { headers: { 'User-Agent': 'stock-paper-trader' } });
  if (res.status === 401 || res.status === 403) throw new Error('API 키가 거부됐어요 (' + res.status + ')');
  if (res.status === 402 || res.status === 429) throw new Error('EODHD 요청 한도를 넘었어요 (' + res.status + ')');
  if (!res.ok) throw new Error('EODHD 오류 ' + res.status);
  return res.json();
}

ipcMain.handle('key:status', () => ({ hasKey: !!readKey(), encrypted: safeStorage.isEncryptionAvailable() }));
ipcMain.handle('key:set', (_e, key) => { writeKey(key); return { hasKey: !!readKey() }; });
ipcMain.handle('eod:user', () => eodGet('/user'));
ipcMain.handle('eod:history', async (_e, ticker, opts) => {
  const o = opts || {};
  const period = ['d', 'w', 'm'].includes(o.period) ? o.period : 'd';
  const from = /^\d{4}-\d{2}-\d{2}$/.test(o.from || '') ? o.from : undefined;
  const rows = await eodGet('/eod/' + encodeURIComponent(normTicker(ticker)), { period, from, order: 'a' });
  if (!Array.isArray(rows)) throw new Error('예상하지 못한 응답이에요');
  return rows;
});

// ---------- CSV 데이터 보관함 ----------
const cfgFile = () => path.join(app.getPath('userData'), 'config.json');
function readCfg() { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch (e) { return {}; } }
function writeCfg(c) { fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 2)); }
// Google Drive for desktop가 만든 '내 드라이브' 폴더를 찾아요 (드라이브 문자 G: 등, 또는 사용자 폴더 미러링)
function detectDrive() {
  const names = ['My Drive', '내 드라이브'];
  const roots = [];
  if (process.platform === 'win32') {
    for (const l of 'GHIJKLMNOPQRSTUVWXYZDEF') for (const n of names) roots.push(l + ':\\' + n);
  }
  for (const n of names) roots.push(path.join(app.getPath('home'), n), path.join(app.getPath('home'), 'Google Drive', n));
  roots.push(path.join(app.getPath('home'), 'Google Drive'));
  for (const r of roots) { try { if (fs.statSync(r).isDirectory()) return r; } catch (e) { /* next */ } }
  return null;
}
const driveDataDir = (root) => path.join(root, 'StockPaperTrader', 'prices');
const localDataDir = () => path.join(app.getPath('documents'), 'StockPaperTrader', 'prices');
function isOnDrive(dir) { const r = detectDrive(); return !!r && path.resolve(dir).toLowerCase().startsWith(path.resolve(r).toLowerCase()); }
// 예전 폴더의 CSV 중 새 폴더에 없는 것만 복사해요 (덮어쓰지 않음)
function migrate(from, to) {
  let n = 0;
  try {
    if (!fs.existsSync(from) || path.resolve(from) === path.resolve(to)) return 0;
    fs.mkdirSync(to, { recursive: true });
    for (const f of fs.readdirSync(from)) {
      if (!/\.csv$/i.test(f)) continue;
      const dst = path.join(to, f);
      if (!fs.existsSync(dst)) { fs.copyFileSync(path.join(from, f), dst); n++; }
    }
  } catch (e) { /* ignore */ }
  return n;
}
function dataDir() {
  const c = readCfg();
  if (c.dataDir) return c.dataDir;
  // 처음 실행: 구글 드라이브가 있으면 거기를 기본으로 쓰고, 예전 PC 폴더의 CSV를 옮겨 와요
  const root = detectDrive();
  const dir = root ? driveDataDir(root) : localDataDir();
  if (root) { migrate(localDataDir(), dir); c.dataDir = dir; try { writeCfg(c); } catch (e) { /* ignore */ } }
  return dir;
}
// ---------- 시세 출처: Yahoo Finance(무료, 긴 기록) 우선, 실패하면 EODHD ----------
// Yahoo의 공개 차트 주소를 써요. 공식 API가 아니라서 바뀌거나 막힐 수 있어요.
function settings() { const c = readCfg(); return { source: c.source === 'eodhd' ? 'eodhd' : 'yahoo', years: [3, 5, 10, 20].includes(+c.years) ? +c.years : 5 }; }
function yahooSymbol(sym) {
  const m = sym.match(/^(.+)\.([A-Z]+)$/);
  if (!m) return sym;
  const map = { US: '', KO: '.KS', KQ: '.KQ', LSE: '.L', TO: '.TO', V: '.V', XETRA: '.DE', PA: '.PA', AS: '.AS', MI: '.MI', MC: '.MC', SW: '.SW', HK: '.HK', TSE: '.T', AU: '.AX', SHG: '.SS', SHE: '.SZ', TW: '.TW', TWO: '.TWO', NSE: '.NS', BSE: '.BO' };
  return m[1] + (m[2] in map ? map[m[2]] : '.' + m[2]);
}
let lastYahoo = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function yahooDaily(sym, from) {
  const wait = 400 - (Date.now() - lastYahoo);
  if (wait > 0) await sleep(wait);
  lastYahoo = Date.now();
  const p1 = Math.floor(new Date(from + 'T00:00:00Z').getTime() / 1000);
  const p2 = Math.floor(Date.now() / 1000) + 86400;
  const path_ = '/v8/finance/chart/' + encodeURIComponent(yahooSymbol(sym)) + '?period1=' + p1 + '&period2=' + p2 + '&interval=1d&events=div%2Csplit&includeAdjustedClose=true';
  let lastErr;
  for (const host of ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com']) {
    try {
      const res = await fetch(host + path_, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', Accept: 'application/json' } });
      if (res.status === 404) throw new Error('Yahoo에 없는 종목이에요');
      if (!res.ok) throw new Error('Yahoo 응답 ' + res.status);
      const j = await res.json();
      const r = j && j.chart && j.chart.result && j.chart.result[0];
      if (!r || !Array.isArray(r.timestamp)) throw new Error((j && j.chart && j.chart.error && j.chart.error.description) || 'Yahoo 데이터가 비어 있어요');
      const q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
      const adj = (r.indicators && r.indicators.adjclose && r.indicators.adjclose[0] && r.indicators.adjclose[0].adjclose) || [];
      const off = (r.meta && r.meta.gmtoffset) || 0;
      const rows = [];
      r.timestamp.forEach((t, i) => {
        const c = q.close && q.close[i];
        if (c == null || !(c > 0)) return;
        rows.push({ date: new Date((t + off) * 1000).toISOString().slice(0, 10), open: q.open[i] ?? c, high: q.high[i] ?? c, low: q.low[i] ?? c, close: c, adjusted_close: adj[i] ?? c, volume: (q.volume && q.volume[i]) || 0 });
      });
      return rows;
    } catch (e) { lastErr = e; if (/없는 종목/.test(e.message)) break; }
  }
  throw lastErr;
}
const eodDaily = (sym, from) => eodGet('/eod/' + encodeURIComponent(sym), { period: 'd', from, order: 'a' });
async function fetchDaily(sym, from) {
  if (settings().source === 'yahoo') {
    try { return { rows: await yahooDaily(sym, from), src: 'yahoo' }; } catch (e) {
      if (!readKey()) { const err = new Error('Yahoo 실패(' + e.message + '), EODHD 키도 없어요'); err.src = 'yahoo'; throw err; }
      try { return { rows: await eodDaily(sym, from), src: 'eodhd' }; } catch (e2) { const err = new Error('Yahoo 실패(' + e.message + '), EODHD 실패(' + e2.message + ')'); err.src = 'eodhd'; throw err; }
    }
  }
  try { return { rows: await eodDaily(sym, from), src: 'eodhd' }; } catch (e) { e.src = 'eodhd'; throw e; }
}

ipcMain.handle('lib:dir', () => dataDir());
ipcMain.handle('lib:info', () => {
  const dir = dataDir(), st = settings();
  return { dir, isDrive: isOnDrive(dir), driveRoot: detectDrive(), lastSession: store.lastSessionDate(), source: st.source, years: st.years, minFrom: store.addDays(new Date().toISOString().slice(0, 10), -Math.round(st.years * 365.25)) };
});
ipcMain.handle('lib:setSource', (_e, o) => {
  const c = readCfg(); o = o || {};
  if (o.source === 'yahoo' || o.source === 'eodhd') c.source = o.source;
  if ([3, 5, 10, 20].includes(+o.years)) c.years = +o.years;
  writeCfg(c); return settings();
});
ipcMain.handle('lib:useDrive', () => {
  const root = detectDrive();
  if (!root) throw new Error('Google Drive for desktop의 ‘내 드라이브’ 폴더를 찾지 못했어요. 먼저 설치하고 로그인해 주세요.');
  const from = dataDir(), to = driveDataDir(root);
  fs.mkdirSync(to, { recursive: true });
  const moved = migrate(from, to);
  const c = readCfg(); c.dataDir = to; writeCfg(c);
  return { dir: to, copied: moved };
});
ipcMain.handle('lib:chooseDir', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'CSV를 저장할 폴더 선택', defaultPath: dataDir(), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return dataDir();
  migrate(dataDir(), r.filePaths[0]);
  const c = readCfg(); c.dataDir = r.filePaths[0]; writeCfg(c);
  return c.dataDir;
});
ipcMain.handle('lib:resetDir', () => { const c = readCfg(); c.dataDir = localDataDir(); writeCfg(c); return c.dataDir; });
ipcMain.handle('lib:list', () => store.list(dataDir()));
ipcMain.handle('lib:open', async () => { fs.mkdirSync(dataDir(), { recursive: true }); const e = await shell.openPath(dataDir()); if (e) throw new Error(e); return true; });
// tickers를 보관함에서 꺼내 줘요. 오래됐으면 EODHD에서 부족한 날짜만 받아 덧붙여요.
ipcMain.handle('lib:load', async (e, tickers, opts) => {
  const o = opts || {};
  const dir = dataDir();
  const out = [];
  const list = Array.isArray(tickers) ? tickers.slice(0, 200) : [];
  for (let i = 0; i < list.length; i++) {
    let sym = String(list[i]);
    try {
      sym = normTicker(sym);
      e.sender.send('lib:progress', { i: i + 1, n: list.length, sym });
      const r = o.cacheOnly
        ? (() => { const rows = store.read(dir, sym); if (!rows) throw new Error('보관함에 없어요'); return { sym, status: 'cached', calls: 0, rows }; })()
        : await store.ensure(dir, sym, fetchDaily, { force: !!o.force, minFrom: o.minFrom, historyDays: Math.round(settings().years * 365.25) });
      out.push({ sym, status: r.status, calls: r.calls, src: r.src || null, added: r.added || 0, rescaled: !!r.rescaled, error: r.error, rows: o.withRows === false ? undefined : store.toBacktest(r.rows) });
    } catch (err) {
      out.push({ sym, status: 'error', calls: 0, error: String(err.message || err) });
    }
  }
  return out;
});
// CSV 업로드한 데이터도 보관함에 저장해요 (rows: 백테스터 형식 {d,o,h,l,c})
ipcMain.handle('lib:save', (_e, name, rows) => {
  const sym = normTicker(String(name).replace(/\.csv$/i, ''));
  const clean = (Array.isArray(rows) ? rows : []).filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(r.d) && Number.isFinite(+r.c) && +r.c > 0)
    .map((r) => ({ date: r.d, open: +r.o || +r.c, high: +r.h || +r.c, low: +r.l || +r.c, close: +r.c, adj: +r.c, vol: 0 }));
  if (clean.length < 2) throw new Error('저장할 행이 없어요');
  store.write(dataDir(), sym, clean);
  return { sym, rows: clean.length };
});
ipcMain.handle('lib:remove', async (_e, syms) => {
  const done = [];
  for (const s of (Array.isArray(syms) ? syms : [])) {
    const f = store.fileFor(dataDir(), String(s));
    if (fs.existsSync(f)) { await shell.trashItem(f); done.push(s); }
  }
  return done;
});

// ---------- misc ----------
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('open:external', (_e, url) => {
  const u = new URL(String(url));
  if (u.protocol !== 'https:') throw new Error('https 링크만 열 수 있어요');
  return shell.openExternal(u.toString());
});

// ---------- auto update ----------
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;
let manualCheck = false;
const sendUpd = (status, extra) => { if (win && !win.isDestroyed()) win.webContents.send('update:status', { status, ...(extra || {}) }); };

autoUpdater.on('checking-for-update', () => sendUpd('checking'));
autoUpdater.on('update-not-available', (info) => {
  sendUpd('latest', { version: info && info.version });
  if (manualCheck) dialog.showMessageBox(win, { type: 'info', message: '최신 버전을 쓰고 있어요', detail: '현재 버전 v' + app.getVersion() });
  manualCheck = false;
});
autoUpdater.on('update-available', async (info) => {
  manualCheck = false;
  sendUpd('available', { version: info.version });
  const r = await dialog.showMessageBox(win, {
    type: 'info',
    buttons: ['지금 내려받기', '나중에'],
    defaultId: 0,
    cancelId: 1,
    message: '새 버전 v' + info.version + '이(가) 나왔어요',
    detail: '현재 버전 v' + app.getVersion() + '. 내려받은 뒤 재시작하면 설치돼요.'
  });
  if (r.response === 0) autoUpdater.downloadUpdate().catch((e) => sendUpd('error', { message: String(e.message || e) }));
});
autoUpdater.on('download-progress', (p) => {
  sendUpd('downloading', { percent: Math.round(p.percent || 0) });
  if (win) win.setProgressBar((p.percent || 0) / 100);
});
autoUpdater.on('update-downloaded', async (info) => {
  if (win) win.setProgressBar(-1);
  sendUpd('downloaded', { version: info.version });
  const r = await dialog.showMessageBox(win, {
    type: 'info',
    buttons: ['지금 재시작해서 설치', '앱을 닫을 때 설치'],
    defaultId: 0,
    cancelId: 1,
    message: 'v' + info.version + ' 업데이트를 내려받았어요'
  });
  if (r.response === 0) setImmediate(() => autoUpdater.quitAndInstall());
});
autoUpdater.on('error', (e) => {
  if (win) win.setProgressBar(-1);
  sendUpd('error', { message: String((e && e.message) || e) });
  if (manualCheck) dialog.showMessageBox(win, { type: 'warning', message: '업데이트를 확인하지 못했어요', detail: String((e && e.message) || e) });
  manualCheck = false;
});

function checkUpdates(manual) {
  if (!app.isPackaged) {
    sendUpd('dev', {});
    if (manual) dialog.showMessageBox(win, { type: 'info', message: '개발 모드에서는 업데이트를 확인하지 않아요', detail: '설치 파일로 설치한 앱에서 동작해요.' });
    return;
  }
  manualCheck = !!manual;
  autoUpdater.checkForUpdates().catch(() => { /* handled by error event */ });
}
ipcMain.handle('update:check', () => { checkUpdates(true); return true; });

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 900,
    minWidth: 380,
    title: '모의투자 백테스터',
    backgroundColor: '#dff1f7',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, 'src', 'backtester.html'));
  // open external links in the browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); }
  });
}

const menu = Menu.buildFromTemplate([
  { label: '파일', submenu: [{ role: 'reload', label: '새로고침' }, { type: 'separator' }, { role: 'quit', label: '종료' }] },
  { label: '보기', submenu: [{ role: 'zoomIn', label: '확대' }, { role: 'zoomOut', label: '축소' }, { role: 'resetZoom', label: '원래 크기' }, { role: 'togglefullscreen', label: '전체 화면' }, { type: 'separator' }, { role: 'toggleDevTools', label: '개발자 도구' }] },
  { label: '도움말', submenu: [
    { label: '업데이트 확인', click: () => checkUpdates(true) },
    { label: 'GitHub 저장소 열기', click: () => shell.openExternal('https://github.com/namogun80/stock-paper-trader') },
    { label: '버전 정보', click: () => dialog.showMessageBox(win, { type: 'info', message: '모의투자 백테스터', detail: 'v' + app.getVersion() }) }
  ] }
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(menu);
    createWindow();
    setTimeout(() => checkUpdates(false), 3000);
  });
  app.on('window-all-closed', () => app.quit());
}
