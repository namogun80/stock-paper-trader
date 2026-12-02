'use strict';
// 모의투자 백테스터 - Electron main process
// - EODHD API 호출 (API 키는 Windows 자격 증명으로 암호화해 사용자 폴더에 저장)
// - GitHub Releases 기반 자동 업데이트 (electron-updater)

const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Menu, Tray, Notification, nativeImage } = require('electron');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { autoUpdater } = require('electron-updater');
const store = require('./lib/pricestore');
const tradesLib = require('./lib/trades');
const sig = require('./lib/signals');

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

// ---------- 관심 종목 · 내 매매 기록 (보관함 폴더에 저장 → 구글 드라이브로 공유) ----------
const wlFile = () => path.join(dataDir(), 'watchlist.json');
const trFile = () => path.join(dataDir(), 'trades.csv');
function atomicWrite(f, text) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', text, 'utf8'); fs.renameSync(f + '.tmp', f); }
function readWatch() { try { const v = JSON.parse(fs.readFileSync(wlFile(), 'utf8')); return Array.isArray(v.tickers) ? v.tickers.filter((t) => /^[A-Z0-9][A-Z0-9.\-]{0,20}$/.test(t)) : []; } catch (e) { return []; } }
function writeWatch(list) { const t = [...new Set((list || []).map((x) => String(x).trim().toUpperCase()).filter((x) => /^[A-Z0-9][A-Z0-9.\-]{0,20}$/.test(x)))]; atomicWrite(wlFile(), JSON.stringify({ tickers: t, updated: new Date().toISOString() }, null, 2)); return t; }
function readTrades() { try { return tradesLib.parse(fs.readFileSync(trFile(), 'utf8')); } catch (e) { return []; } }
function tradeState(list) { const h = tradesLib.holdings(list); return { trades: list, holdings: [...h.by.values()], error: h.error || null }; }
function saveTrades(list) {
  const h = tradesLib.holdings(list);
  if (h.error) throw new Error(h.error);
  atomicWrite(trFile(), tradesLib.serialize(list));
  // 매매한 종목은 관심 종목에 자동으로 넣어요
  const w = readWatch(); const add = list.map((t) => t.ticker).filter((t) => !w.includes(t));
  if (add.length) writeWatch(w.concat(add));
  return tradeState(list);
}
ipcMain.handle('wl:get', () => readWatch());
ipcMain.handle('wl:set', (_e, list) => writeWatch(list));
ipcMain.handle('tr:list', () => tradeState(readTrades()));
ipcMain.handle('tr:add', (_e, t) => saveTrades(readTrades().concat([tradesLib.normalize(t)])));
ipcMain.handle('tr:update', (_e, id, t) => { const l = readTrades(); const i = l.findIndex((x) => x.id === id); if (i < 0) throw new Error('기록을 찾지 못했어요'); l[i] = tradesLib.normalize({ ...t, id }); return saveTrades(l); });
ipcMain.handle('tr:remove', (_e, id) => saveTrades(readTrades().filter((x) => x.id !== id)));
ipcMain.handle('tr:export', async () => {
  const r = await dialog.showSaveDialog(win, { title: '매매 기록 내보내기', defaultPath: path.join(app.getPath('documents'), 'trades.csv'), filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, '\uFEFF' + tradesLib.serialize(readTrades()), 'utf8'); return r.filePath;
});
ipcMain.handle('tr:import', async (_e, mode) => {
  const r = await dialog.showOpenDialog(win, { title: '매매 기록 가져오기', filters: [{ name: 'CSV', extensions: ['csv'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const inc = tradesLib.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
  if (!inc.length) throw new Error('가져올 수 있는 줄이 없어요');
  const cur = mode === 'replace' ? [] : readTrades(); const ids = new Set(cur.map((x) => x.id));
  return { ...saveTrades(cur.concat(inc.filter((x) => !ids.has(x.id)))), imported: inc.length };
});

// ---------- 자동 갱신 ----------
const AUTO_DEF = { enabled: true, scope: 'watch', notify: true, tray: true, autostart: false };
function autoCfg() { return { ...AUTO_DEF, ...(readCfg().auto || {}) }; }
let autoTimer = null, autoRunning = false, nextAt = null, autoStatus = { state: 'idle' };
const lockFile = () => path.join(dataDir(), 'refresh.lock');
function sendAll(ch, v) { if (win && !win.isDestroyed()) win.webContents.send(ch, v); }
function setStatus(s) { autoStatus = { ...s, next: nextAt, at: new Date().toISOString() }; sendAll('auto:status', autoStatus); }
function autoTargets(cfg) {
  const L = store.list(dataDir());
  if (cfg.scope === 'all') return L.map((x) => x.sym);
  const want = new Set(readWatch().concat(readTrades().map((t) => t.ticker)));
  return [...want].map((t) => { try { return normTicker(t); } catch (e) { return null; } }).filter(Boolean);
}
async function autoRefresh(manual) {
  const cfg = autoCfg();
  if (autoRunning || (!cfg.enabled && !manual)) return autoStatus;
  autoRunning = true;
  try {
    const dir = dataDir(), last = store.lastSessionDate();
    const targets = autoTargets(cfg);
    const stale = targets.filter((s) => { try { const r = store.read(dir, s); return !r || !r.length || r[r.length - 1].date < last; } catch (e) { return false; } });
    if (!stale.length) { setStatus({ state: 'fresh', session: last, count: targets.length }); return autoStatus; }
    // 다른 컴퓨터가 갱신 중이면 기다려요 (15분 넘은 표시는 무시)
    try { const l = JSON.parse(fs.readFileSync(lockFile(), 'utf8')); if (l.host !== os.hostname() && Date.now() - Date.parse(l.time) < 15 * 60 * 1000) { setStatus({ state: 'other', session: last, host: l.host }); return autoStatus; } } catch (e) { /* no lock */ }
    atomicWrite(lockFile(), JSON.stringify({ host: os.hostname(), time: new Date().toISOString() }));
    let y = 0, e = 0, ok = 0; const fails = [], changed = [];
    try {
      for (let i = 0; i < stale.length; i++) {
        setStatus({ state: 'running', session: last, i: i + 1, n: stale.length, sym: stale[i] });
        try {
          const r = await store.ensure(dir, stale[i], fetchDaily, { historyDays: Math.round(settings().years * 365.25) });
          if (r.calls) { if (r.src === 'eodhd') e++; else y++; }
          if (r.status === 'stale') fails.push(stale[i]); else { ok++; if (['created', 'updated', 'extended'].includes(r.status)) changed.push(stale[i]); }
        } catch (err) { fails.push(stale[i]); }
      }
    } finally { try { fs.unlinkSync(lockFile()); } catch (x) { /* ignore */ } }
    const c = readCfg(); c.autoLast = { time: new Date().toISOString(), checked: targets.length, updated: ok, failed: fails.length, yahoo: y, eodhd: e }; writeCfg(c);
    setStatus({ state: fails.length && !ok ? 'error' : 'done', session: last, updated: ok, failed: fails.length });
    if (changed.length) { sendAll('lib:changed', { syms: changed }); notifySignals(cfg); }
    return autoStatus;
  } finally { autoRunning = false; }
}
const SIG_LABEL = { ma: '이동평균', rsi: 'RSI', bb: '볼린저', macd: 'MACD' };
function notifySignals(cfg) {
  if (!cfg.notify || !Notification.isSupported()) return;
  const dir = dataDir(), c = readCfg(), prev = c.lastSignals || {}, now = {}, buys = [], sells = [];
  for (const t of readWatch()) {
    let s; try { const rows = store.read(dir, normTicker(t)); if (!rows) continue; s = sig.signals(rows.map((r) => ({ c: r.adj }))); } catch (e) { continue; }
    if (!s) continue;
    const key = Object.entries(s).map(([k, v]) => k + ':' + v).join(',');
    now[t] = key;
    if (prev[t] === key) continue;
    const b = Object.keys(s).filter((k) => s[k] === 'buy'), d = Object.keys(s).filter((k) => s[k] === 'sell');
    if (b.length) buys.push(t + '(' + b.map((k) => SIG_LABEL[k]).join('·') + ')');
    if (d.length) sells.push(t + '(' + d.map((k) => SIG_LABEL[k]).join('·') + ')');
  }
  c.lastSignals = now; writeCfg(c);
  if (!buys.length && !sells.length) return;
  const n = new Notification({ title: '모의투자 백테스터 · 새 신호', body: [buys.length ? '매수 ' + buys.join(', ') : '', sells.length ? '매도 ' + sells.join(', ') : ''].filter(Boolean).join('\n') + '\n(기본 설정 기준, 다음 거래일 시가)' });
  n.on('click', () => showWindow('backtester.html', 'signals'));
  n.show();
}
function scheduleAuto() {
  if (autoTimer) clearInterval(autoTimer);
  nextAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  autoTimer = setInterval(() => { nextAt = new Date(Date.now() + 30 * 60 * 1000).toISOString(); autoRefresh(false).catch(() => {}); }, 30 * 60 * 1000);
}
ipcMain.handle('auto:get', () => ({ cfg: autoCfg(), status: autoStatus, last: readCfg().autoLast || null, next: nextAt, session: store.lastSessionDate() }));
ipcMain.handle('auto:set', (_e, o) => {
  const c = readCfg(); const a = { ...autoCfg() };
  for (const k of ['enabled', 'notify', 'tray', 'autostart']) if (typeof (o || {})[k] === 'boolean') a[k] = o[k];
  if (o && (o.scope === 'watch' || o.scope === 'all')) a.scope = o.scope;
  c.auto = a; writeCfg(c);
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!a.autostart, args: ['--hidden'] });
  updateTray();
  return a;
});
ipcMain.handle('auto:run', () => autoRefresh(true));

// ---------- 트레이 ----------
let tray = null;
const iconPath = (n) => path.join(__dirname, 'assets', n);
function showWindow(page, hash) {
  if (!win || win.isDestroyed()) createWindow();
  if (page) { const f = path.join(__dirname, 'src', page); win.loadFile(f, hash ? { hash } : undefined); }
  win.show(); win.focus();
}
function updateTray() {
  const want = autoCfg().tray;
  if (want && !tray) {
    tray = new Tray(nativeImage.createFromPath(iconPath('icon32.png')));
    tray.setToolTip('모의투자 백테스터');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '열기', click: () => showWindow() },
      { label: '지금 데이터 갱신', click: () => autoRefresh(true) },
      { type: 'separator' },
      { label: '종료', click: () => { app.isQuitting = true; app.quit(); } }
    ]));
    tray.on('click', () => showWindow());
  } else if (!want && tray) { tray.destroy(); tray = null; }
}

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
  if (r.response === 0) setImmediate(() => { app.isQuitting = true; autoUpdater.quitAndInstall(); });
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
    backgroundColor: '#f5f4f0',
    icon: iconPath('icon256.png'),
    show: !(process.argv.includes('--hidden') && autoCfg().tray),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, 'src', 'backtester.html'));
  win.on('close', (e) => {
    if (!app.isQuitting && autoCfg().tray && tray) {
      e.preventDefault(); win.hide();
      if (!readCfg().trayHintShown && Notification.isSupported()) { new Notification({ title: '모의투자 백테스터', body: '트레이에서 계속 실행하며 데이터를 자동으로 갱신해요. 완전히 끄려면 트레이 아이콘에서 종료를 누르세요.' }).show(); const c = readCfg(); c.trayHintShown = true; writeCfg(c); }
    }
  });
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
  { label: '파일', submenu: [{ role: 'reload', label: '새로고침' }, { label: '지금 데이터 갱신', click: () => autoRefresh(true) }, { type: 'separator' }, { label: '종료', click: () => { app.isQuitting = true; app.quit(); } }] },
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
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
  app.on('before-quit', () => { app.isQuitting = true; });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(menu);
    if (process.platform === 'win32') app.setAppUserModelId('io.github.namogun80.stockpapertrader');
    createWindow();
    updateTray();
    setTimeout(() => checkUpdates(false), 3000);
    scheduleAuto();
    setTimeout(() => autoRefresh(false).catch(() => {}), 60 * 1000);
  });
  app.on('window-all-closed', () => { if (!(autoCfg().tray && tray)) app.quit(); });
}
