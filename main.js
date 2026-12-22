'use strict';
// 모의투자 백테스터 - Electron main process
// - EODHD API 호출 (API 키는 Windows 자격 증명으로 암호화해 사용자 폴더에 저장)
// - GitHub Releases 기반 자동 업데이트 (electron-updater)

const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Menu, Tray, Notification, nativeImage, net } = require('electron');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { autoUpdater } = require('electron-updater');
const store = require('./lib/pricestore');
const tradesLib = require('./lib/trades');
const sig = require('./lib/signals');
const an = require('./lib/analysis');
const kw = require('./lib/kiwoom');
const companyLib = require('./lib/company');
const clLib = require('./lib/claudeNews');
const mk = require('./lib/market');
const notesLib = require('./lib/notes');
const rulesLib = require('./src/rules.js');
const kwApiLib = require('./lib/kiwoomApi');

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
let lastYahoo = 0, yahooBlockedUntil = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function yahooDaily(sym, from) {
  // Yahoo가 요청이 많다고 막으면(429) 10분 동안은 묻지 않고 바로 EODHD로 넘어가요
  if (Date.now() < yahooBlockedUntil) throw new Error('Yahoo가 요청이 많다고 잠시 막았어요(429), ' + new Date(yahooBlockedUntil).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) + '까지 쉬어요');
  const wait = 700 - (Date.now() - lastYahoo);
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
      if (res.status === 429) { yahooBlockedUntil = Date.now() + 10 * 60 * 1000; throw new Error('Yahoo가 요청이 많다고 잠시 막았어요(429)'); }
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
    } catch (e) { lastErr = e; if (/없는 종목|429/.test(e.message)) break; }
  }
  throw lastErr;
}
const eodTried = new Set();
const eodDaily = (sym, from) => eodGet('/eod/' + encodeURIComponent(sym), { period: 'd', from, order: 'a' });
const FX_SYM = 'USDKRW.FX';
async function fetchDaily(sym, from) {
  if (mk.YAHOO[sym]) return { rows: await yahooDaily(mk.YAHOO[sym], from), src: 'yahoo' };
  if (sym === FX_SYM) {
    try { return { rows: await yahooDaily('KRW=X', from), src: 'yahoo' }; } catch (e) {
      if (!readKey()) throw e;
      return { rows: await eodDaily('USDKRW.FOREX', from), src: 'eodhd' };
    }
  }
  if (settings().source === 'yahoo') {
    let yr = null;
    try { yr = await yahooDaily(sym, from); } catch (e) { yr = e; }
    if (Array.isArray(yr)) {
      const want = store.lastSessionDate(), got = yr.length ? yr[yr.length - 1].date : '';
      const k = sym + '|' + want;
      if (got < want && readKey() && !eodTried.has(k)) {
        eodTried.add(k);
        try { const er = await eodDaily(sym, from); if (Array.isArray(er) && er.length && er[er.length - 1].date > got) return { rows: er, src: 'eodhd' }; } catch (x) { /* EODHD도 없으면 Yahoo 결과로 */ }
      }
      return { rows: yr, src: 'yahoo' };
    }
    try { throw yr; } catch (e) {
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
ipcMain.handle('lib:list', () => store.list(dataDir()).filter((x) => x.sym !== FX_SYM && !mk.YAHOO[x.sym]));
ipcMain.handle('lib:open', async () => { fs.mkdirSync(dataDir(), { recursive: true }); const e = await shell.openPath(dataDir()); if (e) throw new Error(e); return true; });
// tickers를 보관함에서 꺼내 줘요. 오래됐으면 EODHD에서 부족한 날짜만 받아 덧붙여요.
ipcMain.handle('lib:load', async (e, tickers, opts) => {
  const o = opts || {};
  const dir = dataDir();
  const out = [];
  const list = Array.isArray(tickers) ? tickers.slice(0, 200) : [];
  // 직접 누른 최신화(force)는 이번 거래일에 이미 한 번 시도한 EODHD도 다시 시도해요
  if (o.force) for (const k of [...eodTried]) if (list.some((t) => { try { return k.startsWith(normTicker(String(t)) + '|'); } catch (x) { return false; } })) eodTried.delete(k);
  for (let i = 0; i < list.length; i++) {
    let sym = String(list[i]);
    try {
      sym = normTicker(sym);
      e.sender.send('lib:progress', { i: i + 1, n: list.length, sym });
      const r = o.cacheOnly
        ? (() => { const rows = store.read(dir, sym); if (!rows) throw new Error('보관함에 없어요'); return { sym, status: 'cached', calls: 0, rows }; })()
        : await store.ensure(dir, sym, fetchDaily, { force: !!o.force, minFrom: o.minFrom, historyDays: Math.round(settings().years * 365.25) });
      out.push({ sym, status: r.status, calls: r.calls, src: r.src || null, last: r.rows && r.rows.length ? r.rows[r.rows.length - 1].date : null, hasKey: !!readKey(), added: r.added || 0, rescaled: !!r.rescaled, error: r.error, rows: o.withRows === false ? undefined : store.toBacktest(r.rows) });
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
function readWatchAll() { try { const v = JSON.parse(fs.readFileSync(wlFile(), 'utf8')); return { tickers: Array.isArray(v.tickers) ? v.tickers.filter((t) => /^[A-Z0-9][A-Z0-9.\-]{0,20}$/.test(t)) : [], items: v.items && typeof v.items === 'object' ? v.items : {} }; } catch (e) { return { tickers: [], items: {} }; } }
function readWatch() { return readWatchAll().tickers; }
function writeWatch(list, items) { const cur = readWatchAll(); const t = [...new Set((list || []).map((x) => String(x).trim().toUpperCase()).filter((x) => /^[A-Z0-9][A-Z0-9.\-]{0,20}$/.test(x)))]; atomicWrite(wlFile(), JSON.stringify({ tickers: t, items: items || cur.items, updated: new Date().toISOString() }, null, 2)); return t; }
// 종목별 투자 금액·전략 (관심 탭). 보관함 폴더에 저장돼서 두 컴퓨터가 같이 써요.
function setItem(t, o) {
  const w = readWatchAll(); const k = String(t).toUpperCase(); const it = { ...(w.items[k] || {}) };
  if (o.amount != null) { const a = +o.amount; if (!(a > 0) || a > 1e9) throw new Error('투자 금액이 올바르지 않아요'); it.amount = Math.round(a * 100) / 100; }
  if (o.manual != null) { if (o.manual) it.manual = true; else delete it.manual; }
  if (o.strategy != null) { if (!['ma', 'rsi', 'bb', 'macd'].includes(o.strategy)) throw new Error('전략이 올바르지 않아요'); it.strategy = o.strategy; }
  w.items[k] = it; writeWatch(w.tickers.includes(k) ? w.tickers : w.tickers.concat(k), w.items); return w.items;
}
// 백테스트 조건(전략·숫자·자금·수수료·분석 대상·고른 대가): 보관함 폴더의 bt-settings.json
// 두 컴퓨터가 드라이브로 같이 쓰고, 가장 나중에 바꾼 설정이 이겨요
const btFile = () => path.join(dataDir(), 'bt-settings.json');
function readBtShared() { try { const v = JSON.parse(fs.readFileSync(btFile(), 'utf8')); return v && typeof v === 'object' && typeof v.at === 'string' && v.s && typeof v.s === 'object' ? v : null; } catch (e) { return null; } }
ipcMain.handle('bt:get', () => { const v = readBtShared(); return v ? { ...v, me: os.hostname() } : null; });
ipcMain.handle('bt:set', (_e, o) => {
  if (!o || typeof o !== 'object' || typeof o.at !== 'string' || isNaN(Date.parse(o.at)) || !o.s || typeof o.s !== 'object') throw new Error('백테스트 설정이 올바르지 않아요');
  if (JSON.stringify(o.s).length > 20000) throw new Error('백테스트 설정이 너무 커요');
  const cur = readBtShared();
  if (cur && cur.at > o.at) return { ...cur, me: os.hostname() };   // 다른 컴퓨터가 더 나중에 바꿨으면 그 설정을 돌려줘요
  const v = { at: o.at, host: os.hostname(), s: o.s };
  atomicWrite(btFile(), JSON.stringify(v, null, 2));
  return { ...v, me: os.hostname() };
});
// 포워드 테스트 기록: 보관함 폴더의 forward.json — 숫자·종목·시작일을 고정한 기록 목록 (두 컴퓨터가 같이 봐요)
const fwFile = () => path.join(dataDir(), 'forward.json');
function readFw() { try { const v = JSON.parse(fs.readFileSync(fwFile(), 'utf8')); return v && Array.isArray(v.records) ? v : { records: [] }; } catch (e) { return { records: [] }; } }
const okDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
ipcMain.handle('fw:get', () => readFw());
// o: { add: 기록 } | { id, end: 'YYYY-MM-DD' | null } | { remove: id }
ipcMain.handle('fw:set', (_e, o) => {
  const v = readFw();
  if (o && o.add) {
    const r = o.add;
    if (!r || typeof r.id !== 'string' || !okDate(r.start) || !Array.isArray(r.tickers) || !r.tickers.length || !r.sets || !r.sets.def || !r.sets.mine || !r.cap) throw new Error('포워드 기록이 올바르지 않아요');
    if (JSON.stringify(r).length > 40000) throw new Error('포워드 기록이 너무 커요');
    if (v.records.length >= 30) throw new Error('기록은 30개까지예요. 끝난 기록을 지우고 다시 시작해 주세요');
    v.records.push({ ...r, host: os.hostname() });
  } else if (o && typeof o.remove === 'string') {
    v.records = v.records.filter((r) => r.id !== o.remove);
  } else if (o && typeof o.id === 'string') {
    const r = v.records.find((x) => x.id === o.id); if (!r) throw new Error('기록을 찾지 못했어요');
    if (o.end === null) delete r.end; else if (okDate(o.end)) r.end = o.end; else throw new Error('끝낸 날짜가 올바르지 않아요');
  } else throw new Error('포워드 기록 요청이 올바르지 않아요');
  v.at = new Date().toISOString();
  atomicWrite(fwFile(), JSON.stringify(v, null, 2));
  return v;
});
// 공유 설정(수수료·손절·세금 등): 보관함 폴더의 prefs.json
const pfFile = () => path.join(dataDir(), 'prefs.json');
function readPrefs() { let p; try { p = an.prefs(JSON.parse(fs.readFileSync(pfFile(), 'utf8'))); } catch (e) { p = an.prefs({}); } applySig(p); return p; }
// 전략 숫자: 설정이 ‘내 숫자’면 백테스터 공유 설정(bt-settings.json)의 전략별 숫자를 써요. 읽을 때마다 맞춰요.
function applySig(p) { const b = p.sigParams === 'mine' ? readBtShared() : null; sig.use(b && b.s && b.s.pm ? b.s.pm : null); }
function sigInfo(p) { const b = readBtShared(), mine = b && b.s && b.s.pm ? sig.clean(b.s.pm) : null; return { mode: p.sigParams, P: sig.cur(), mine, mineAt: b ? b.at : null, mineHost: b ? b.host : null, def: sig.DEF, hasMine: !!(mine && !sig.isDef(mine)) }; }
function writePrefs(o) {
  const cur = readPrefs(), nx = { ...cur };
  for (const k of Object.keys(an.PREF_DEF)) if (o && o[k] !== undefined) nx[k] = o[k];
  const p = an.prefs(nx);
  if (p.clDays < 1 || p.clDays > 90 || p.clMovePct < 1 || p.clMovePct > 50 || p.clMax < 1 || p.clMax > 50) throw new Error('Claude 뉴스 정리 기준이 범위를 벗어났어요 (1~90일, 1~50%, 1~50종목)');
  if (p.feePct < 0 || p.feePct > 5 || p.stopPct <= 0 || p.stopPct > 50 || !(p.nearPct > 0 && p.nearPct <= 20) || !(p.fallDays >= 2 && p.fallDays <= 10) || !(p.fallPct > 0 && p.fallPct <= 30) || p.riskPct <= 0 || p.riskPct > 20 || p.taxRate < 0 || p.taxRate > 60 || p.amount <= 0) throw new Error('설정 값이 범위를 벗어났어요');
  atomicWrite(pfFile(), JSON.stringify(p, null, 2)); return p;
}
function readTrades() { try { return tradesLib.parse(fs.readFileSync(trFile(), 'utf8')); } catch (e) { return []; } }
function tradeState(list) { const h = tradesLib.holdings(list); return { trades: list, holdings: [...h.by.values()], error: h.error || null }; }
// 매매한 종목은 관심 종목에 자동으로 넣어요 (어디서 들어왔는지도 적어 둬요)
function autoWatch(list, from) {
  const W = readWatchAll(); const add = [...new Set(list.map((t) => t.ticker))].filter((t) => !W.tickers.includes(t));
  if (!add.length) return;
  for (const t of add) { const src = from || ((list.find((x) => x.ticker === t) || {}).src === 'kiwoom-api' ? 'kiwoom' : 'trade'); W.items[t] = { ...(W.items[t] || {}), from: src }; }
  writeWatch(W.tickers.concat(add), W.items);
}
function saveTrades(list) {
  const h = tradesLib.holdings(list);
  if (h.error) throw new Error(h.error);
  atomicWrite(trFile(), tradesLib.serialize(list));
  autoWatch(list);
  return tradeState(list);
}
// ---------- 모의 계좌: 데이터 폴더의 paper/ (계좌 목록 accounts.json, 계좌마다 CSV 하나) ----------
const paperDir = () => path.join(dataDir(), 'paper');
const acctFile = () => path.join(paperDir(), 'accounts.json');
const isPaper = (a) => !!a && a !== 'real';
function readAccts() { try { const v = JSON.parse(fs.readFileSync(acctFile(), 'utf8')); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
function writeAccts(l) { fs.mkdirSync(paperDir(), { recursive: true }); atomicWrite(acctFile(), JSON.stringify(l, null, 2)); }
function acctOf(id) { const a = readAccts().find((x) => x.id === id); if (!a) throw new Error('모의 계좌를 찾지 못했어요'); return a; }
const paperFile = (id) => { if (!/^p[a-z0-9]{3,20}$/.test(id)) throw new Error('계좌 이름이 올바르지 않아요'); return path.join(paperDir(), id + '.csv'); };
function readTradesA(acct) { if (!isPaper(acct)) return readTrades(); acctOf(acct); try { return tradesLib.parse(fs.readFileSync(paperFile(acct), 'utf8')); } catch (e) { return []; } }
// 모의 계좌 현금: 날짜 순서대로 따라가며 한 번이라도 모자라면 error
function cashFlow(list, cash0) {
  let cash = +cash0 || 0;
  const sorted = list.map((t, i) => ({ t, i })).sort((a, b) => (a.t.date < b.t.date ? -1 : a.t.date > b.t.date ? 1 : a.i - b.i)).map((x) => x.t);
  for (const t of sorted) {
    if (t.side === 'buy') { cash -= t.qty * t.price + t.fee; if (cash < -0.005) return { error: `${t.date} ${t.ticker} 매수: 모의 계좌 현금이 $${(-cash).toFixed(2)} 모자라요` }; }
    else cash += t.qty * t.price - t.fee;
  }
  return { cash: Math.round(cash * 100) / 100 };
}
function acctState(acct, list) {
  const st = tradeState(list); st.acct = isPaper(acct) ? acct : 'real';
  if (isPaper(acct)) { const a = acctOf(acct); st.account = a; const c = cashFlow(list, a.cash); st.cash = c.cash == null ? null : c.cash; if (c.error && !st.error) st.error = c.error; }
  return st;
}
function saveTradesA(acct, list) {
  if (!isPaper(acct)) return acctState('real', saveTrades(list).trades);
  const a = acctOf(acct), h = tradesLib.holdings(list);
  if (h.error) throw new Error(h.error);
  const c = cashFlow(list, a.cash); if (c.error) throw new Error(c.error);
  fs.mkdirSync(paperDir(), { recursive: true });
  atomicWrite(paperFile(acct), tradesLib.serialize(list));
  autoWatch(list, 'paper');
  sendAll('lib:changed', { trades: true });
  return acctState(acct, list);
}
// 키움에서 가져온 기록을 지우거나 고치면, 다음 가져오기 때 원래 기록이 다시 들어오지 않게 기억해요
function kwForget(t) { if (!t || t.src !== 'kiwoom-api') return; const c = readCfg(); c.kwSkip = [...new Set((c.kwSkip || []).concat(kw.tradeKey(t)))].slice(-1000); writeCfg(c); }
function kwUnforget(t) { if (!t) return; const c = readCfg(); const k = kw.tradeKey(t); if ((c.kwSkip || []).includes(k)) { c.kwSkip = c.kwSkip.filter((x) => x !== k); writeCfg(c); } }
ipcMain.handle('wl:get', () => readWatch());
ipcMain.handle('wl:set', (_e, list) => writeWatch(list));
ipcMain.handle('wl:item', (_e, t, o) => setItem(t, o || {}));
// 투자 금액 한꺼번에: [{t, amount, manual}] — 관심 종목만, 한 번에 검사하고 한 번에 저장
ipcMain.handle('wl:amounts', (_e, list) => {
  const w = readWatchAll(), L = Array.isArray(list) ? list.slice(0, 1000) : [];
  for (const x of L) { const k = String(x && x.t || '').toUpperCase(), a = +(x && x.amount); if (!w.tickers.includes(k)) throw new Error(`${k}는 관심 종목이 아니에요`); if (!(a > 0) || a > 1e9) throw new Error(`${k} 투자 금액이 올바르지 않아요`); }
  for (const x of L) { const k = String(x.t).toUpperCase(), it = { ...(w.items[k] || {}) }; it.amount = Math.round(+x.amount * 100) / 100; if (x.manual) it.manual = true; else delete it.manual; w.items[k] = it; }
  writeWatch(w.tickers, w.items); return L.length;
});
ipcMain.handle('pf:get', () => ({ prefs: readPrefs(), defaults: an.PREF_DEF }));
ipcMain.handle('pf:set', (_e, o) => { const p = writePrefs(o); clWrite(); return p; });
// ---------- Claude 뉴스 정리 (예약 작업과 파일로 주고받기) ----------
function clWrite() {
  try {
    const dir = dataDir(), h = tradesLib.holdings(readTrades());
    const holds = [...h.by.values()].filter((x) => x.qty > 1e-9).map((x) => x.ticker);
    return clLib.buildRequest({ dir, prefs: readPrefs(), watch: readWatchAll().tickers, holds, atomicWrite, today: new Date().toISOString().slice(0, 10), nameOf: () => null,
      priceOf: (t) => { const R = readRows(t); if (!R || !R.length) return null; const L = R[R.length - 1]; return { date: L.date, close: +(+L.close).toFixed(4) }; },
      earnOf: (t) => { try { const p = company.peek(t); return (p && p.earnings && p.earnings.dates) || []; } catch (e) { return []; } } });
  } catch (e) { return { error: String((e && e.message) || e) }; }
}
ipcMain.handle('cl:flags', (_e, list, mode) => { clLib.saveFlags(dataDir(), list, mode, atomicWrite); return clWrite(); });
ipcMain.handle('cl:get', () => ({ ...clLib.readNews(dataDir()), ...clLib.status(dataDir()) }));
ipcMain.handle('cl:refresh', () => clWrite());
// acct: 'real'(기본, 키움 실전) 또는 모의 계좌 id
ipcMain.handle('tr:list', (_e, acct) => acctState(acct, readTradesA(acct)));
ipcMain.handle('tr:add', (_e, t, acct) => saveTradesA(acct, readTradesA(acct).concat([tradesLib.normalize(t)])));
ipcMain.handle('tr:update', (_e, id, t, acct) => {
  const l = readTradesA(acct); const i = l.findIndex((x) => x.id === id); if (i < 0) throw new Error('기록을 찾지 못했어요');
  const old = l[i]; const src = old.src === 'kiwoom-api' ? 'kiwoom-edit' : (t.src || old.src || '');
  l[i] = tradesLib.normalize({ ...t, id, src });
  const r = saveTradesA(acct, l); if (!isPaper(acct)) kwForget(old); return r;
});
ipcMain.handle('tr:remove', (_e, id, acct) => {
  const l = readTradesA(acct); const old = l.find((x) => x.id === id);
  const r = saveTradesA(acct, l.filter((x) => x.id !== id)); if (!isPaper(acct)) kwForget(old); return r;
});
// 지운 기록 되돌리기
ipcMain.handle('tr:restore', (_e, t, acct) => { const l = readTradesA(acct); if (l.some((x) => x.id === t.id)) return acctState(acct, l); const r = saveTradesA(acct, l.concat([tradesLib.normalize(t)])); if (!isPaper(acct)) kwUnforget(t); return r; });
// 계좌 목록과 간단 요약
ipcMain.handle('acct:list', () => readAccts().map((a) => { const l = readTradesA(a.id), h = tradesLib.holdings(l), c = cashFlow(l, a.cash); return { ...a, n: l.length, held: [...h.by.values()].filter((x) => x.qty > 0).length, left: c.cash == null ? null : c.cash }; }));
ipcMain.handle('acct:create', (_e, o) => {
  o = o || {}; const name = String(o.name || '').trim().slice(0, 30), cash = +o.cash, start = /^\d{4}-\d{2}-\d{2}$/.test(o.start || '') ? o.start : new Date().toISOString().slice(0, 10);
  if (!name) throw new Error('계좌 이름을 넣어 주세요'); if (!(cash > 0) || cash > 1e9) throw new Error('시작 자금(달러)을 넣어 주세요');
  const L = readAccts(); if (L.some((a) => a.name === name)) throw new Error('같은 이름의 모의 계좌가 있어요');
  const a = { id: 'p' + Date.now().toString(36), name, cash: Math.round(cash * 100) / 100, start, created: new Date().toISOString() };
  writeAccts(L.concat(a)); return a;
});
ipcMain.handle('acct:update', (_e, id, o) => {
  const L = readAccts(); const i = L.findIndex((a) => a.id === id); if (i < 0) throw new Error('모의 계좌를 찾지 못했어요');
  const a = { ...L[i] }; o = o || {};
  if (o.name != null) { const n = String(o.name).trim().slice(0, 30); if (!n) throw new Error('계좌 이름을 넣어 주세요'); if (L.some((x, j) => j !== i && x.name === n)) throw new Error('같은 이름의 모의 계좌가 있어요'); a.name = n; }
  if (o.cash != null) { const c = +o.cash; if (!(c > 0)) throw new Error('시작 자금이 올바르지 않아요'); const f = cashFlow(readTradesA(id), c); if (f.error) throw new Error('그 금액이면 ' + f.error); a.cash = Math.round(c * 100) / 100; }
  L[i] = a; writeAccts(L); return a;
});
// 계좌 지우기: 기록 파일은 백업 폴더로 옮겨 둬요
ipcMain.handle('acct:remove', (_e, id) => {
  const L = readAccts(); if (!L.some((a) => a.id === id)) throw new Error('모의 계좌를 찾지 못했어요');
  try { const f = paperFile(id); if (fs.existsSync(f)) { const d = path.join(dataDir(), 'backup'); fs.mkdirSync(d, { recursive: true }); fs.renameSync(f, path.join(d, 'paper-deleted-' + id + '-' + new Date().toISOString().slice(0, 10) + '.csv')); } } catch (e) { /* 파일 이동 실패는 무시 */ }
  writeAccts(L.filter((a) => a.id !== id)); sendAll('lib:changed', { trades: true }); return true;
});
// 매매 탭: 종목별 최근 종가, 그리고 기준 날짜부터 SPY 수익률
ipcMain.handle('tr:prices', (_e, list, since, dates) => {
  const px = {};
  for (const t of new Set((Array.isArray(list) ? list : []).slice(0, 300))) { const R = readRows(t); if (R && R.length) { const L = R[R.length - 1], P = R.length > 1 ? R[R.length - 2] : null; px[t] = { close: L.close, date: L.date, prev: P ? P.close : null }; } }
  let spy = null; const S = readRows('SPY');
  if (S && S.length && since) { const i = S.findIndex((r) => r.date >= since); if (i >= 0) spy = { from: S[i].date, to: S[S.length - 1].date, ret: S[S.length - 1].adj / S[i].adj - 1 }; }
  const fxNow = fxRows().length ? fxRows()[fxRows().length - 1] : null;
  const fxOf = fxOfFactory(), fxd = {};
  for (const d of new Set((Array.isArray(dates) ? dates : []).slice(0, 5000))) { const v = fxOf(d); if (v) fxd[d] = v; }
  return { px, spy, fx: fxNow ? { date: fxNow.date, rate: fxNow.close } : null, fxd, prefs: readPrefs() };
});
ipcMain.handle('tr:addMany', (_e, list) => {
  const cur = readTrades(); const keys = new Set(cur.map(kw.tradeKey));
  const add = (Array.isArray(list) ? list : []).map((t) => tradesLib.normalize(t)).filter((t) => !keys.has(kw.tradeKey(t)));
  return { ...saveTrades(cur.concat(add)), added: add.length };
});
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

// ---------- 분석 (관심·오늘·종목 상세) ----------
// SEC는 크롬과 같은 네트워크(Electron net)로 보내요. 연락 이메일은 이 PC 설정에만 저장해요.
// SEC 요청 방식: ① 크롬 방식 + 이메일 식별값 ② 크롬 방식 그대로(브라우저와 같음) ③ Node 방식 + 이메일 식별값
// 처음 성공한 방식을 기억해 다음부터 먼저 써요.
const SEC_MODES = ['net-ua', 'net-plain', 'node-ua'];
const SEC_MODE_LABEL = { 'net-ua': '크롬 방식 + 이메일', 'net-plain': '브라우저와 같은 방식', 'node-ua': 'Node 방식 + 이메일' };
const secModeBy = {}; let secMode = null; // 주소(www.sec.gov, data.sec.gov)마다 성공한 방식
async function secFetch(u, o) {
  const netOk = net && typeof net.fetch === 'function';
  let host = ''; try { host = new URL(u).host; } catch (e) { /* ignore */ }
  const pref = secModeBy[host];
  const order = pref ? [pref, ...SEC_MODES.filter((m) => m !== pref)] : SEC_MODES;
  let last = null, lastErr = null;
  for (const m of order) {
    if (m.startsWith('net') && !netOk) continue;
    try {
      let r;
      if (m === 'net-ua') r = await net.fetch(u, { ...o, cache: 'no-store' });
      else if (m === 'net-plain') { const h = { ...(o && o.headers) }; delete h['User-Agent']; r = await net.fetch(u, { ...o, headers: h, cache: 'no-store' }); }
      else r = await fetch(u, o);
      if (r.status !== 403) { if (r.ok) { secModeBy[host] = m; secMode = m; } return r; }
      last = r;
    } catch (e) { lastErr = e; }
  }
  if (last) return last;
  throw lastErr || new Error('SEC 요청 실패');
}
const company = companyLib.create({ dir: () => dataDir(), fetch: (u, o) => fetch(u, o), secFetch, secEmail: () => readCfg().secEmail || '', yahooFetch: async (u, o) => { const w = 400 - (Date.now() - lastYahoo); if (w > 0) await sleep(w); lastYahoo = Date.now(); return fetch(u, o); } });
const symOf = (t) => { try { return normTicker(t); } catch (e) { return null; } };
function readRows(t) { const s = symOf(t); if (!s) return null; try { return store.read(dataDir(), s); } catch (e) { return null; } }
function fxRows() { try { return store.read(dataDir(), FX_SYM) || []; } catch (e) { return []; } }
function fxOfFactory() {
  const R = fxRows();
  return (d) => { if (!R.length || !d) return null; let lo = 0, hi = R.length - 1, ans = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (R[m].date <= d) { ans = R[m]; lo = m + 1; } else hi = m - 1; } return ans ? ans.close : null; };
}
// 지금 보유 중인 종목 + 손절선
function holdingsNow(P) {
  P = P || readPrefs();
  const h = tradesLib.holdings(readTrades());
  const out = [];
  for (const x of h.by.values()) {
    if (!(x.qty > 0)) continue;
    const rows = readRows(x.ticker); const last = rows && rows.length ? rows[rows.length - 1] : null;
    const stop = x.stop ? { price: x.stop, method: 'manual' } : an.stopFor(x.avg, P, rows);
    out.push({ ...x, last, stop });
  }
  return out;
}
function bizUntil(d) { const t = new Date().toISOString().slice(0, 10); return d >= t ? an.bizDaysBetween(t, d) : -1; }
function earnSoon(peek, P) {
  const e = peek && peek.earnings; if (!e || !e.dates || !e.dates.length) return null;
  const d = e.dates.find((x) => x >= new Date().toISOString().slice(0, 10)); if (!d) return null;
  const n = bizUntil(d); return { date: d, days: n, soon: n >= 0 && n <= P.earnWarnDays, estimate: e.estimate };
}
const profTried = new Map(); let profBusy = false;
async function profileFill(list) {
  const todo = list.filter((t) => !profTried.has(t) || Date.now() - profTried.get(t) > 86400000).slice(0, 20);
  if (!todo.length || profBusy) return;
  profBusy = true; let got = 0;
  try {
    for (const t of todo) {
      profTried.set(t, Date.now());
      try { const r = await company.get(t); if (r && (r.industry || r.sector)) got++; } catch (e) { /* 다음에 */ }
      await sleep(400);
    }
  } finally { profBusy = false; }
  if (got) sendAll('lib:changed', { profile: true });
}
// ---------- 모멘텀 순위 신호 (관심 탭·오늘 확인할 일·알림) ----------
// 모멘텀은 여러 종목을 함께 줄 세워야 해서, 백테스터 분석 대상(두 컴퓨터 공유 설정의 그룹·분야)과 같은 종목끼리 비교해요.
// 앱이 따로 계산할 수 있는 그룹(관심·보유·매매·보관함 전체)은 그대로 따르고, 나머지(추천·신호·스크리너)는 관심 종목으로 비교해요.
const MOM_LAB = { watch: '관심 종목', held: '내 보유', traded: '매매한 종목', all: '보관함 전체' };
const momRowCache = new Map();
function momRows(sym) {
  const f = path.join(dataDir(), sym + '.csv'); let mt = 0; try { mt = fs.statSync(f).mtimeMs; } catch (e) { return null; }
  const c = momRowCache.get(sym); if (c && c.mt === mt) return c.rows;
  let rows = null; try { rows = store.read(dataDir(), sym); } catch (e) { rows = null; }
  momRowCache.set(sym, { mt, rows }); return rows;
}
function momUniverse(W, trs, H) {
  const b = readBtShared(), s = (b && b.s) || {}, g = s.group, secs = Array.isArray(s.secs) ? s.secs.filter((x) => typeof x === 'string') : [];
  const key = MOM_LAB[g] ? g : 'watch';
  let ts;
  if (key === 'held') ts = [...H.by.entries()].filter(([, h]) => h.qty > 0).map(([t]) => t);
  else if (key === 'traded') ts = trs.map((t) => t.ticker);
  else if (key === 'all') { try { ts = fs.readdirSync(dataDir()).filter((f) => /\.csv$/i.test(f)).map((f) => f.replace(/\.csv$/i, '')).filter((x) => x !== FX_SYM && !mk.YAHOO[x]).map((x) => x.replace(/\.US$/, '')); } catch (e) { ts = []; } }
  else ts = W.tickers;
  if (secs.length) ts = ts.filter((t) => secs.includes(company.peek(t).sector || '분야 모름'));
  const seen = new Set(), out = [];
  for (const t of ts) { const k = symOf(t); if (k && !seen.has(k)) { seen.add(k); out.push({ t, k }); } }
  return { key, label: MOM_LAB[key] + (secs.length ? ' · ' + secs.join(', ') : ''), fell: !!g && !MOM_LAB[g], group: g || null, list: out };
}
function momCtx(W, trs, H) {
  const P = sig.cur().mom, U = momUniverse(W, trs, H), S = [];
  for (const { t, k } of U.list) { const R = momRows(k); if (R && R.length) S.push({ t: k, d: R.map((r) => r.date), c: R.map((r) => r.adj) }); }
  const M = sig.momTargets(S, P);
  return { U, M, P };
}
// 매매 이유 미리 체크용: 그 종목의 모멘텀 신호. date를 주면 그날 전 종가까지, 없으면 마지막 종가까지 봐요. 비교 대상이 아니면 null
function momSigAt(C, t, R, date) {
  const k = symOf(t), T = C && C.M && k ? C.M.T[k] : null;
  if (!T || !R || T.length !== R.length) return null;
  const n = date ? R.filter((x) => x.date < date).length : R.length;
  return n >= 70 ? sig.stateOf(T.slice(0, n)) : null;
}
function momNow() { const trs = readTrades(); return momCtx(readWatchAll(), trs, tradesLib.holdings(trs)); }
// 관심 탭·오늘 확인할 일에 보내는 모멘텀 요약
function momInfo(C) {
  const { U, M, P } = C;
  if (!M) return { label: U.label, fell: U.fell, group: U.group, n: U.list.length, ok: false, P };
  return { label: U.label, fell: U.fell, group: U.group, n: M.n, ok: true, P: M.P, lastD: M.lastD, left: M.left, pend: M.pend, lastPick: M.last ? M.last.d : null, pick: M.last ? [...M.last.pick].map((k) => (U.list.find((x) => x.k === k) || { t: k }).t) : [] };
}
function watchData() {
  const P = readPrefs(), W = readWatchAll(), trs = readTrades(), H = tradesLib.holdings(trs);
  const PA = readAccts().map((a) => ({ a, h: tradesLib.holdings(readTradesA(a.id)).by }));
  const tickers = [...new Set(W.tickers.concat(trs.map((t) => t.ticker)))];
  const totalAmount = W.tickers.reduce((a, t) => a + ((W.items[t] && W.items[t].amount) || P.amount), 0);
  const MC = momCtx(W, trs, H), MI = momInfo(MC);
  const rows = tickers.map((t) => {
    const it = W.items[t] || {}, amount = it.amount || P.amount, st = it.strategy || P.strategy;
    const R = readRows(t), last = R && R.length ? R[R.length - 1] : null, prev = R && R.length > 1 ? R[R.length - 2] : null;
    const mk0 = symOf(t), MT = MC.M && mk0 && MC.M.T[mk0] && R && MC.M.T[mk0].length === R.length ? MC.M.T[mk0] : null, mz = MT ? MC.M.today.get(mk0) || null : null;
    const ex = R && R.length > 80 ? an.expect(R, P, st, amount, MT ? { mom: MT } : null) : null;
    const s0 = R && R.length >= 70 ? sig.signals(R.map((r) => ({ c: r.adj }))) : null, s = s0 && MT ? { ...s0, mom: sig.stateOf(MT) } : s0;
    const why = s ? whyOf(R) : null;
    const rb = R && R.length >= 70 ? sig.recent(R.map((r) => ({ c: r.adj })), P.sigDays || 3).concat(MT ? [sig.recentOf(MT, P.sigDays || 3)].filter(Boolean).map((x) => ({ st: 'mom', ...x })) : []).map((x) => ({ st: x.st, ago: x.ago, date: R[x.i].date, close: R[x.i].close, next: R[x.i + 1] ? { date: R[x.i + 1].date, open: R[x.i + 1].open } : null })) : [];
    const h = H.by.get(t) || null, peek = company.peek(t);
    const stop = h && h.qty > 0 ? (h.stop ? { price: h.stop, method: 'manual' } : an.stopFor(h.avg, P, R)) : null;
    // 새로 산다면: 지금 종가 기준 손절선과 살 수량
    const entry = last ? last.close : null, nst = entry ? an.stopFor(entry, P, R) : null;
    const size = entry && nst ? an.sizeFor(entry, nst.price, totalAmount * P.riskPct / 100, P) : null;
    return {
      ticker: t, watched: W.tickers.includes(t), amount, manual: !!it.manual, strategy: st, last, from: it.from || null,
      paper: PA.map(({ a, h }) => { const x = h.get(t); return x ? { id: a.id, name: a.name, qty: x.qty, avg: x.avg, realized: x.realized, n: x.n } : null; }).filter(Boolean), chg: last && prev ? last.close / prev.close - 1 : null,
      late: last ? an.bizDaysBetween(last.date, store.lastSessionDate()) : null,
      expect: ex ? { from: ex.from, to: ex.to, strat: strip(ex[st]), hold: ex.hold, all: Object.fromEntries(['ma', 'rsi', 'bb', 'macd', 'mom'].filter((k) => ex[k]).map((k) => [k, strip(ex[k])])) } : null,
      signals: s, recentBuy: rb, mom: MT ? { r: mz ? mz.r : null, r2: mz ? mz.r2 : null, s: mz ? mz.s : null, ok: mz ? mz.ok : null, held: !!(MC.M.last && MC.M.last.pick.has(mk0)) } : null, why, holding: h ? { qty: h.qty, avg: h.avg, realized: h.realized, n: h.n, reasons: h.reasons, since: h.since } : null,
      unreal: h && h.qty > 0 && last ? (last.close - h.avg) * h.qty : null, stop, trend: an.trendOf(R), below: !!(stop && last && last.close < stop.price),
      sector: peek.sector, industry: peek.industry, line: peek.line, earn: earnSoon(peek, P), newBuy: nst ? { entry, stop: nst, size } : null,
      issues: R ? an.checkRows(R) : [], hasData: !!R
    };
  });
  profileFill(rows.filter((r) => !r.industry && !r.sector).map((r) => r.ticker)).catch(() => {});
  const results = [...H.by.values()].flatMap((x) => x.results || []);
  const px = {}; for (const t of new Set(trs.map((x) => x.ticker))) { const R = readRows(t); if (R) px[t] = new Map(R.map((r) => [r.date, r.close])); }
  const bR = readRows(P.benchmark);
  const fxOf = fxOfFactory(), fxNow = fxRows().length ? fxRows()[fxRows().length - 1] : null;
  const year = new Date().getFullYear();
  return {
    prefs: P, sigInfo: sigInfo(P), totalAmount, rows, mom: MI, error: H.error || null, trades: trs,
    reasons: an.reasonStats(results), twr: bR ? an.twr(trs, px, bR) : null,
    tax: an.tax(trs, year, P, fxOf), fx: fxNow ? { date: fxNow.date, rate: fxNow.close } : null,
    lastSession: store.lastSessionDate(), dataIssues: readCfg().dataIssues || null, backupAt: (readCfg().backupLast || null),
    kw: { hasKeys: !!readKw(), last: readCfg().kwLast || null, pending: readCfg().kwPending || [] },
    accounts: readAccts().map((a) => ({ id: a.id, name: a.name }))
  };
}
// 오늘 신호의 근거 값 (수정주가 기준, 지금 쓰는 전략 숫자)
function whyOf(R) {
  const c = R.map((r) => r.adj), n = c.length - 1, k = R[n].close ? R[n].close / R[n].adj : 1;
  const D = sig.cur(), bb = sig.bands(c, D.bb.n, D.bb.k), f = sig.ema(c, D.macd.f), sl = sig.ema(c, D.macd.s), m = f.map((v, i) => v - sl[i]), g = sig.ema(m, D.macd.g);
  return { ma: { a: sig.sma(c, D.ma.short)[n] * k, b: sig.sma(c, D.ma.long)[n] * k }, rsi: sig.rsi(c, D.rsi.n)[n], bb: { c: R[n].close, lo: bb.lo[n] * k, m: bb.m[n] * k, u: bb.u[n] * k }, macd: { m: m[n] * k, g: g[n] * k } };
}
function strip(x) { if (!x) return null; const { eq, ...r } = x; return { ...r, tr: (x.tr || []).slice(-30) }; }
ipcMain.handle('an:watch', () => watchData());
// ---------- 종목 선정 기준 (추천 순위) — 앱이 뒤에서 계산해 두고 모든 화면이 같이 써요 ----------
const recFile = () => path.join(dataDir(), 'rec.json');
function readRec() { try { return JSON.parse(fs.readFileSync(recFile(), 'utf8')); } catch (e) { return null; } }
function saveRec(c) { atomicWrite(recFile(), JSON.stringify(c)); sendAll('rec:changed', { at: c.at }); return { at: c.at }; }
const FKEYS = ['per', 'pbr', 'roe', 'eg', 'qeg', 'debt', 'cr', 'dy'];
function computeRec(by) {
  const dir = dataDir(), prev = readRec() || {};
  const list = [];
  for (const x of store.list(dir)) {
    if (x.sym === FX_SYM || mk.YAHOO[x.sym]) continue;
    let rows = null; try { rows = store.read(dir, x.sym); } catch (e) { /* skip */ }
    if (rows && rows.length >= 30) list.push({ t: x.sym.replace(/\.US$/, ''), rows: store.toBacktest(rows) });
  }
  if (!list.length) return null;
  const funds = {};
  for (const d of list) {
    const T = d.t.toUpperCase(), last = d.rows[d.rows.length - 1];
    let f = null; try { f = company.fundOf(T, last ? last.c : null); } catch (e) { /* none */ }
    if (f && !f.none) { const o = {}; for (const k of FKEYS) if (f[k] != null) o[k] = f[k]; funds[T] = o; }
  }
  const csv = prev.fundCsv || {}; for (const t in csv) funds[t] = { ...(funds[t] || {}), ...csv[t], _csv: true };
  const ids = Array.isArray(prev.bookIds) && prev.bookIds.length ? prev.bookIds : rulesLib.BOOKS.map((b) => b.id);
  const out = rulesLib.evaluate(rulesLib.contexts(list, funds), ids);
  const cache = rulesLib.toCache(out);
  if (prev.out && JSON.stringify(prev.out) === JSON.stringify(cache.out)) return prev; // 바뀐 게 없으면 그대로
  const c = { at: new Date().toISOString(), by: by || '앱', bookIds: ids, books: rulesLib.BOOKS.filter((b) => ids.includes(b.id)).map((b) => b.a), fundCsv: csv, ...cache };
  saveRec(c);
  return c;
}
ipcMain.handle('rec:get', () => readRec());
ipcMain.handle('rec:save', (_e, c) => { if (!c || typeof c !== 'object' || !c.out) throw new Error('저장할 결과가 없어요'); return saveRec(c); });
ipcMain.handle('rec:compute', () => { const c = computeRec('직접 요청'); return c ? { at: c.at } : null; });

// ---------- 시장 흐름 (거시 지표 · 섹터) ----------
const mkFetchedAt = {};
function mkRead(s) { try { return store.read(dataDir(), s); } catch (e) { return null; } }
function mkMine() {
  const W = new Set(readWatch()), H = new Set();
  const pos = new Map(); for (const t of readTrades()) pos.set(t.ticker, (pos.get(t.ticker) || 0) + (t.side === 'buy' ? 1 : -1) * t.qty);
  for (const [t, q] of pos) if (q > 1e-9) H.add(t);
  return [...new Set([...W, ...H])].map((t) => { const p = company.peek(t) || {}; return { t, sector: p.sector || null, watched: W.has(t), held: H.has(t) }; }).filter((x) => x.sector);
}
let mkBusy = null;
ipcMain.handle('mk:get', async (_e, o) => {
  o = o || {};
  const c = readCfg(); if (!c.mkUsed) { c.mkUsed = true; writeCfg(c); }
  const dir = dataDir(), last = store.lastSessionDate(), syms = mk.allSyms().concat([FX_SYM]);
  const isStale = (s) => { if (mkFetchedAt[s] && Date.now() - mkFetchedAt[s] < 3 * 3600 * 1000) return false; const r = mkRead(s); return !r || !r.length || r[r.length - 1].date < last; };
  const fails = [];
  if (o.refresh) {
    if (!mkBusy) mkBusy = (async () => {
      const st = syms.filter(isStale);
      for (let i = 0; i < st.length; i++) {
        sendAll('mk:progress', { i: i + 1, n: st.length, sym: mk.YAHOO[st[i]] || st[i].replace(/\.US$/, '') });
        try { const r = await store.ensure(dir, st[i], fetchDaily, { force: !!o.force && !mkRead(st[i]), historyDays: Math.round(settings().years * 365.25) }); mkFetchedAt[st[i]] = Date.now(); if (r.status === 'stale') fails.push(st[i]); } catch (e) { mkFetchedAt[st[i]] = Date.now(); fails.push(mk.YAHOO[st[i]] || st[i].replace(/\.US$/, '')); }
      }
      sendAll('mk:progress', null);
    })().finally(() => { mkBusy = null; });
    await mkBusy;
  }
  const out = mk.compute(mkRead, { mine: mkMine() });
  out.stale = syms.filter(isStale).length; out.fails = fails;
  return out;
});
// 관심 탭 분야 표시용 (받지 않고 저장된 값만)
ipcMain.handle('mk:peek', () => { const r = mk.compute(mkRead, {}); return { asof: r.asof, sectors: r.sectors.map((s) => ({ t: s.t, ko: s.ko, name: s.name, stage: s.stage, rel1: s.rel1 })) }; });
// ---------- 투자 노트 ----------
const notes = notesLib.create({ dir: () => dataDir(), atomicWrite });
ipcMain.handle('nt:list', () => notes.list());
ipcMain.handle('nt:save', (_e, n) => notes.save(n));
ipcMain.handle('nt:remove', (_e, id) => notes.remove(id));
ipcMain.handle('nt:dir', () => notes.dir());
ipcMain.handle('nt:import', async () => {
  const r = await dialog.showOpenDialog(win, { title: '노트 가져오기 (.md, .txt)', properties: ['openFile', 'multiSelections'], filters: [{ name: '노트', extensions: ['md', 'markdown', 'txt'] }] });
  if (r.canceled || !r.filePaths.length) return { added: 0 };
  return { added: notes.importFiles(r.filePaths) };
});
ipcMain.handle('nt:export', async () => {
  const r = await dialog.showOpenDialog(win, { title: '노트를 내보낼 폴더 선택', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { saved: 0 };
  return { saved: notes.exportTo(r.filePaths[0]), dir: r.filePaths[0] };
});
// 상단 통화 선택용 최신 원/달러 환율 (없으면 한 번 받아요)
ipcMain.handle('fx:latest', async () => {
  let R = fxRows();
  const stale = !R.length || an.bizDaysBetween(R[R.length - 1].date, store.lastSessionDate()) > 1;
  if (stale) { try { await store.ensure(dataDir(), FX_SYM, fetchDaily, { historyDays: Math.round(settings().years * 365.25) }); R = fxRows(); } catch (e) { /* 저장된 값으로 */ } }
  const L = R.length ? R[R.length - 1] : null;
  return L ? { date: L.date, rate: L.close } : null;
});
ipcMain.handle('an:stock', (_e, t) => {
  const P = readPrefs(), tk = String(t || '').toUpperCase().replace(/\.US$/, ''), R = readRows(tk);
  const W = readWatchAll(), it = W.items[tk] || {}, amount = it.amount || P.amount;
  const trs = readTrades().filter((x) => x.ticker === tk), H = tradesLib.holdings(readTrades()).by.get(tk) || null;
  const total = W.tickers.reduce((a, x) => a + ((W.items[x] && W.items[x].amount) || P.amount), 0) || amount;
  const last = R && R.length ? R[R.length - 1] : null;
  const ex = R && R.length > 80 ? an.expect(R, P, it.strategy || P.strategy, amount) : null;
  const stop = H && H.qty > 0 ? (H.stop ? { price: H.stop, method: 'manual' } : an.stopFor(H.avg, P, R)) : null;
  const nst = last ? { pct: an.stopFor(last.close, P, R, 'pct'), atr: an.stopFor(last.close, P, R, 'atr') } : null;
  const budget = total * P.riskPct / 100;
  const bR = readRows(P.benchmark);
  return {
    ticker: tk, prefs: P, sigInfo: sigInfo(P), amount, strategy: it.strategy || P.strategy, watched: W.tickers.includes(tk), hasData: !!R,
    rows: R ? an.adjRows(R.slice(-760)) : [], hist5: R ? { d: R.slice(-1300).map((r) => r.date), c: R.slice(-1300).map((r) => r.adj) } : null, bench: bR ? bR.slice(-760).map((r) => ({ d: r.date, c: r.adj })) : [],
    last, prev: R && R.length > 1 ? R[R.length - 2] : null, signals: R && R.length >= 70 ? sig.signals(R.map((r) => ({ c: r.adj }))) : null, momSig: R ? momSigAt(momNow(), tk, R) : null,
    expect: ex ? { from: ex.from, to: ex.to, hold: ex.hold, all: Object.fromEntries(['ma', 'rsi', 'bb', 'macd'].map((k) => [k, strip(ex[k])])) } : null,
    trades: trs, holding: H, stop, newStop: nst, budget,
    size: nst ? { pct: an.sizeFor(last.close, nst.pct.price, budget, P), atr: nst.atr && nst.atr.method === 'atr' ? an.sizeFor(last.close, nst.atr.price, budget, P) : null } : null,
    atr: R ? an.atr(R) : null, peek: company.peek(tk), earn: earnSoon(company.peek(tk), P), fx: fxOfFactory()(new Date().toISOString().slice(0, 10)),
    issues: R ? an.checkRows(R) : []
  };
});
ipcMain.handle('an:ensure', async (_e, t, force) => {
  // 종목 상세를 처음 열 때 시세가 없으면 받아요 (보관함에 저장)
  const s = normTicker(t);
  const r = await store.ensure(dataDir(), s, fetchDaily, { force: !!force, full: !!force, historyDays: Math.round(settings().years * 365.25) });
  const P = readPrefs(); const b = symOf(P.benchmark);
  if (b) { try { await store.ensure(dataDir(), b, fetchDaily, { historyDays: Math.round(settings().years * 365.25) }); } catch (e) { /* 비교 지수 실패는 무시 */ } }
  if (readTrades().length) { try { await store.ensure(dataDir(), FX_SYM, fetchDaily, { historyDays: Math.round(settings().years * 365.25) }); } catch (e) { /* 환율 실패는 무시 */ } }
  return { status: r.status, error: r.error || null };
});
ipcMain.handle('sec:get', () => ({ email: readCfg().secEmail || '' }));
ipcMain.handle('sec:set', (_e, email) => { const v = String(email || '').trim(); if (v && !/^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}$/.test(v)) throw new Error('이메일 형식이 올바르지 않아요'); const c = readCfg(); if (v) c.secEmail = v; else delete c.secEmail; writeCfg(c); return { email: v }; });
ipcMain.handle('sec:test', async () => {
  const r = await company.test(); const m1 = secModeBy['www.sec.gov'];
  await company.testData(); const m2 = secModeBy['data.sec.gov'];
  return { ...r, mode: m2, modeLabel: 'www ' + (SEC_MODE_LABEL[m1] || '?') + ' · data ' + (SEC_MODE_LABEL[m2] || '?') };
});
ipcMain.handle('co:get', (_e, t, force) => company.get(String(t), { force: !!force }));
ipcMain.handle('co:peek', (_e, list) => (Array.isArray(list) ? list : []).slice(0, 300).map((t) => company.peek(String(t))));
ipcMain.handle('an:search', () => {
  // Ctrl+K 검색 후보: 관심·매매·보관함·스크리너 종목
  const set = new Map();
  const add = (t, why) => { const k = String(t).toUpperCase().replace(/\.US$/, ''); if (!set.has(k)) set.set(k, why); };
  readWatch().forEach((t) => add(t, '관심')); readTrades().forEach((t) => add(t.ticker, '매매'));
  try { store.list(dataDir()).forEach((x) => add(x.sym, '보관함')); } catch (e) { /* none */ }
  try { JSON.parse(fs.readFileSync(path.join(__dirname, 'assets', 'universe.json'), 'utf8')).stocks.forEach((d) => add(d.t, d.n)); } catch (e) { /* none */ }
  return [...set.entries()].filter(([t]) => t !== FX_SYM).map(([t, why]) => ({ t, why, name: (company.peek(t).line || '').slice(0, 0) }));
});

// ---------- 백테스터 탭 재무 (SEC 공시) ----------
let fundRunning = null;
ipcMain.handle('co:funds', async (e, list, force) => {
  const T = [...new Set((Array.isArray(list) ? list : []).map((t) => String(t).toUpperCase().replace(/\.US$/, '')).filter((t) => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(t)))].slice(0, 600);
  if (fundRunning) await fundRunning.catch(() => {});
  const need = T.filter((t) => force || !company.fresh(t));
  const run = (async () => {
    let fails = 0;
    for (let i = 0; i < need.length; i++) {
      try { e.sender.send('co:progress', { i: i + 1, n: need.length, t: need[i] }); } catch (x) { /* 창이 닫힘 */ }
      let r = null; try { r = await company.get(need[i], { secOnly: true, force: !!force }); } catch (x) { /* 종목별 실패는 건너뜀 */ }
      // 접속 자체가 거절되면 세 번 연속 실패에서 멈춰요 (SEC 요청 한도에 더 걸리지 않게)
      if (r && r.errors && r.errors.some((m) => /SEC가|SEC에 접속|SEC 응답|SEC 요청/.test(m))) { if (++fails >= 3) break; } else fails = 0;
      await sleep(150); // SEC 요청 한도(초당 10번)보다 천천히
    }
  })();
  fundRunning = run; await run; fundRunning = null;
  const out = {}; let failed = 0, firstErr = null;
  for (const t of T) { const R = readRows(t); const last = R && R.length ? R[R.length - 1] : null; out[t] = { ...company.fundOf(t, last ? last.close : null), price: last ? last.close : null, priceDate: last ? last.date : null }; if (out[t].failed) { failed++; if (!firstErr) firstErr = out[t].reason; } }
  return { at: new Date().toISOString(), fetched: need.length, funds: out, failed, error: firstErr, hasEmail: !!readCfg().secEmail };
});

// ---------- 키움 REST API (조회 전용) ----------
const kwFile = () => path.join(app.getPath('userData'), 'kiwoom.key');
function readKw() {
  try { const buf = fs.readFileSync(kwFile()); const txt = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8'); const k = JSON.parse(txt); return k && k.appkey && k.secretkey ? k : null; } catch (e) { return null; }
}
function writeKw(k) {
  if (!k) { try { fs.unlinkSync(kwFile()); } catch (e) { /* none */ } kwApi.reset(); return; }
  const v = { appkey: String(k.appkey || '').trim(), secretkey: String(k.secretkey || '').trim(), mode: k.mode === 'demo' ? 'demo' : 'real' };
  if (!/^[A-Za-z0-9_\-+/=]{8,200}$/.test(v.appkey) || !/^[A-Za-z0-9_\-+/=]{8,300}$/.test(v.secretkey)) throw new Error('앱키·시크릿키 형식이 올바르지 않아요');
  const txt = JSON.stringify(v); fs.writeFileSync(kwFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(txt) : Buffer.from(txt, 'utf8')); kwApi.reset();
}
const kwApi = kwApiLib.create({ fetch: (u, o) => fetch(u, o), keys: () => readKw() });
async function kwSync(full) {
  const c = readCfg(); const today = new Date().toISOString().slice(0, 10);
  const prev = c.kwLast && c.kwLast.to;
  const from = full || !prev ? an.addDays(today, -365) : an.addDays(prev, -7);
  const r = await kwApi.trades(from, today);
  const cur = readTrades(); const keys = new Set(cur.map(kw.tradeKey));
  const sigCache = new Map();
  let MC; const momAt = (t, R) => { if (MC === undefined) { try { MC = momNow(); } catch (e) { MC = null; } } return momSigAt(MC, t.ticker, R, t.date); };
  const reasonsFor = (t) => {
    if (t.side !== 'buy') return [];
    let R = sigCache.get(t.ticker); if (R === undefined) { R = readRows(t.ticker); sigCache.set(t.ticker, R); }
    if (!R) return []; const upto = R.filter((x) => x.date < t.date); if (upto.length < 70) return [];
    const s = sig.signals(upto.map((x) => ({ c: x.adj }))); const L = { ma: '이동평균', rsi: 'RSI', bb: '볼린저', macd: 'MACD', mom: '모멘텀' }; s.mom = momAt(t, R);
    return Object.keys(s).filter((k) => s[k] === 'buy').map((k) => L[k]);
  };
  // 보류 중이거나 건너뛰기로 한 체결은 다시 넣지 않아요
  const c0 = readCfg(), pend0 = c0.kwPending || [], skip = new Set(c0.kwSkip || []);
  for (const p of pend0) keys.add(p.key);
  const fresh = r.trades.filter((t) => !keys.has(kw.tradeKey(t)) && !skip.has(kw.tradeKey(t))).map((t) => tradesLib.normalize({ ...t, reasons: reasonsFor(t) }));
  // 가져온 기간(최근 1년)보다 먼저 산 주식을 판 기록은 '보류'로 빼고 나머지는 저장해요
  const sp = tradesLib.splitOversell(cur, fresh);
  if (sp.error) throw new Error(sp.error);
  const add = sp.keep;
  if (add.length) saveTrades(cur.concat(add));
  const pending = pend0.concat(sp.pending.map((t) => ({ key: kw.tradeKey(t), date: t.date, ticker: t.ticker, side: t.side, qty: t.qty, price: t.price, fee: t.fee, fx: t.fx || null, no: t.no || '', short: t.short })));
  let bal = null, mismatch = [];
  try {
    bal = await kwApi.balance();
    try { const ac = await kwApi.account(); const cA = readCfg(); cA.kwAcct = ac; writeCfg(cA); } catch (e) { /* 잔고 카드는 다음에 */ }
    const mine = new Map([...tradesLib.holdings(readTrades()).by.values()].map((h) => [h.ticker, h.qty]));
    for (const t of new Set([...Object.keys(bal), ...mine.keys()])) {
      const a = +(mine.get(t) || 0).toFixed(6), k = +((bal[t] && bal[t].qty) || 0).toFixed(6);
      if (Math.abs(a - k) > 1e-6) mismatch.push({ ticker: t, app: a, kiwoom: k, avg: bal[t] ? bal[t].avg : null, frac: a > k && a - k < 1 && Math.floor(a + 1e-9) === Math.round(k) });
    }
  } catch (e) { mismatch = null; }
  const c2 = readCfg(); c2.kwPending = pending; c2.kwLast = { time: new Date().toISOString(), from, to: today, added: add.length, addedList: add.slice(-20).map((t) => ({ date: t.date, ticker: t.ticker, side: t.side, qty: t.qty, price: t.price, fee: t.fee, fx: t.fx })), skipped: r.skipped.slice(0, 20), raw: r.raw, mismatch, balanceOk: !!bal }; writeCfg(c2);
  if (add.length) sendAll('lib:changed', { trades: true });
  return c2.kwLast;
}
ipcMain.handle('kwa:status', () => { const k = readKw(); const c = readCfg(); return { hasKeys: !!k, mode: k ? k.mode : 'real', encrypted: safeStorage.isEncryptionAvailable(), auto: c.kwAuto !== false, last: c.kwLast || null, pending: c.kwPending || [] }; });
ipcMain.handle('kwa:set', (_e, k) => { writeKw(k); return { hasKeys: !!readKw() }; });
ipcMain.handle('kwa:clear', () => { writeKw(null); const c = readCfg(); delete c.kwLast; writeCfg(c); return { hasKeys: false }; });
ipcMain.handle('kwa:auto', (_e, on) => { const c = readCfg(); c.kwAuto = !!on; writeCfg(c); return c.kwAuto; });
ipcMain.handle('kwa:test', async () => { const t = await kwApi.token(true); const b = await kwApi.balance(); return { ok: true, expires: new Date(t.exp).toISOString(), holdings: Object.keys(b).length }; });
ipcMain.handle('kwa:sync', (_e, full) => kwSync(!!full));
ipcMain.handle('kwa:pending', () => readCfg().kwPending || []);
// 키움 계좌 잔고 (매매 탭 카드): 저장된 값 / 지금 다시 받기
ipcMain.handle('kwa:account', () => ({ hasKeys: !!readKw(), acct: readCfg().kwAcct || null }));
ipcMain.handle('kwa:accountRefresh', async () => { if (!readKw()) throw new Error('키움 앱키가 없어요. 설정에서 넣어 주세요.'); const ac = await kwApi.account(); const c = readCfg(); c.kwAcct = ac; writeCfg(c); return { hasKeys: true, acct: ac }; });
// 보류한 매도 처리: 그 전 매수 기록(날짜·단가)을 넣고 함께 저장하거나, 건너뛰기
ipcMain.handle('kwa:resolve', (_e, key, o) => {
  const c = readCfg(), P = c.kwPending || [], p = P.find((x) => x.key === key);
  if (!p) throw new Error('보류한 기록을 찾지 못했어요');
  o = o || {};
  if (o.skip) { c.kwPending = P.filter((x) => x.key !== key); c.kwSkip = [...new Set((c.kwSkip || []).concat(key))].slice(-500); writeCfg(c); return { pending: c.kwPending }; }
  const date = String(o.date || ''), price = +o.price;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > p.date) throw new Error('매수일은 매도일(' + p.date + ')보다 같거나 앞이어야 해요');
  if (!(price > 0)) throw new Error('매수 단가를 넣어 주세요 (달러)');
  const start = tradesLib.normalize({ date, ticker: p.ticker, side: 'buy', qty: p.short, price, fee: 0, memo: '키움 가져오기 기간 이전 매수 (직접 입력)', src: 'manual', reasons: [] });
  const sell = tradesLib.normalize({ date: p.date, ticker: p.ticker, side: 'sell', qty: p.qty, price: p.price, fee: p.fee, fx: p.fx, src: 'kiwoom-api', memo: '', no: p.no });
  const r = saveTrades(readTrades().concat([start, sell]));
  const c2 = readCfg(); c2.kwPending = (c2.kwPending || []).filter((x) => x.key !== key); writeCfg(c2);
  sendAll('lib:changed', { trades: true });
  return { pending: c2.kwPending, state: r };
});
// 거래내역 기간보다 먼저 산 주식: 키움 잔고를 ‘시작 잔고’ 매수 기록으로 더해요
ipcMain.handle('kwa:addStart', (_e, list, date) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('날짜가 올바르지 않아요');
  const add = (Array.isArray(list) ? list : []).filter((x) => x.qty > 0 && x.price > 0).map((x) => tradesLib.normalize({ date, ticker: x.ticker, side: 'buy', qty: x.qty, price: x.price, fee: 0, memo: '키움 잔고에서 시작 잔고로 추가', reasons: ['시작 잔고'], src: 'kiwoom-api' }));
  const r = saveTrades(readTrades().concat(add));
  const c = readCfg(); if (c.kwLast && c.kwLast.mismatch) { const done = new Set(add.map((x) => x.ticker)); c.kwLast.mismatch = c.kwLast.mismatch.filter((m) => !done.has(m.ticker)); writeCfg(c); }
  return { ...r, added: add.length };
});

// ---------- 키움 거래내역·잔고 가져오기 ----------
ipcMain.handle('kw:trades', async () => {
  const r = await dialog.showOpenDialog(win, { title: '키움 해외주식 거래내역 파일 선택', filters: [{ name: '엑셀·CSV·텍스트', extensions: ['xlsx', 'xlsm', 'csv', 'txt', 'xls'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0], buf = fs.readFileSync(file);
  const p = kw.parseTrades(buf, file);
  const cur = readTrades(), keys = new Set(cur.map(kw.tradeKey)), P = readPrefs();
  const sigCache = new Map();
  let MC; const momAt = (t, R) => { if (MC === undefined) { try { MC = momNow(); } catch (e) { MC = null; } } return momSigAt(MC, t.ticker, R, t.date); };
  const reasonsFor = (t) => {
    // 그날 켜져 있던 매수 신호를 미리 체크해 줘요 (전날 종가 기준)
    if (t.side !== 'buy') return [];
    let R = sigCache.get(t.ticker); if (R === undefined) { R = readRows(t.ticker); sigCache.set(t.ticker, R); }
    if (!R) return [];
    const upto = R.filter((x) => x.date < t.date); if (upto.length < 70) return [];
    const s = sig.signals(upto.map((x) => ({ c: x.adj }))); const L = { ma: '이동평균', rsi: 'RSI', bb: '볼린저', macd: 'MACD', mom: '모멘텀' }; s.mom = momAt(t, R);
    return Object.keys(s).filter((k) => s[k] === 'buy').map((k) => L[k]);
  };
  return { file: path.basename(file), found: p.found, skipped: p.skipped, rows: p.trades.map((t) => ({ ...t, dup: keys.has(kw.tradeKey(t)), reasons: reasonsFor(t), feeEst: an.fees(t.side, t.qty, t.price, P) })) };
});
ipcMain.handle('kw:holdings', async () => {
  const r = await dialog.showOpenDialog(win, { title: '키움 해외주식 잔고 파일 선택', filters: [{ name: '엑셀·CSV·텍스트', extensions: ['xlsx', 'xlsm', 'csv', 'txt', 'xls'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const k = kw.parseHoldings(fs.readFileSync(r.filePaths[0]), r.filePaths[0]);
  const mine = new Map([...tradesLib.holdings(readTrades()).by.values()].map((h) => [h.ticker, h.qty]));
  const all = [...new Set([...Object.keys(k), ...mine.keys()])].sort();
  return { file: path.basename(r.filePaths[0]), rows: all.map((t) => ({ ticker: t, app: +(mine.get(t) || 0).toFixed(6), kiwoom: +(k[t] || 0).toFixed(6) })).filter((x) => x.app || x.kiwoom) };
});

// ---------- 백업 · 데이터 점검 ----------
const BK_FILES = ['trades.csv', 'watchlist.json', 'prefs.json', 'bt-settings.json', 'forward.json'];
const bkDir = () => path.join(dataDir(), 'backup');
function runBackup(force) {
  const P = readPrefs(); if (!P.backup && !force) return null;
  const today = new Date().toISOString().slice(0, 10), d = path.join(bkDir(), today);
  if (!force && fs.existsSync(d)) return null;
  fs.mkdirSync(d, { recursive: true }); let n = 0;
  for (const f of BK_FILES) { const src = path.join(dataDir(), f); if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(d, f)); n++; } }
  try { const pd = paperDir(); if (fs.existsSync(pd)) { fs.mkdirSync(path.join(d, 'paper'), { recursive: true }); for (const f of fs.readdirSync(pd)) if (/\.(csv|json)$/i.test(f)) { fs.copyFileSync(path.join(pd, f), path.join(d, 'paper', f)); n++; } } } catch (e) { /* 모의 계좌 백업 실패는 건너뛰어요 */ }
  try { const nd = path.join(dataDir(), 'notes'); if (fs.existsSync(nd)) { fs.mkdirSync(path.join(d, 'notes'), { recursive: true }); for (const f of fs.readdirSync(nd)) if (/\.md$/i.test(f)) { fs.copyFileSync(path.join(nd, f), path.join(d, 'notes', f)); n++; } } } catch (e) { /* 노트 백업 실패는 건너뛰어요 */ }
  // 오래된 백업 정리
  const keep = an.addDays(today, -Math.max(1, P.backupDays));
  for (const x of fs.readdirSync(bkDir())) if (/^\d{4}-\d{2}-\d{2}$/.test(x) && x < keep) { try { fs.rmSync(path.join(bkDir(), x), { recursive: true, force: true }); } catch (e) { /* skip */ } }
  const c = readCfg(); c.backupLast = { time: new Date().toISOString(), files: n }; writeCfg(c);
  return { date: today, files: n };
}
ipcMain.handle('bk:list', () => { try { return fs.readdirSync(bkDir()).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort().reverse(); } catch (e) { return []; } });
ipcMain.handle('bk:now', () => runBackup(true));
ipcMain.handle('bk:restore', (_e, day) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) throw new Error('날짜가 올바르지 않아요');
  const d = path.join(bkDir(), day); if (!fs.existsSync(d)) throw new Error('그 날짜의 백업이 없어요');
  runBackup(true); // 되돌리기 전 지금 상태도 백업
  let n = 0; for (const f of BK_FILES) { const src = path.join(d, f); if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(dataDir(), f)); n++; } }
  try { const bn = path.join(d, 'notes'); if (fs.existsSync(bn)) { const nd = path.join(dataDir(), 'notes'); fs.mkdirSync(nd, { recursive: true }); for (const f of fs.readdirSync(bn)) if (/\.md$/i.test(f)) { fs.copyFileSync(path.join(bn, f), path.join(nd, f)); n++; } } } catch (e) { /* skip */ }
  return { restored: n };
});
function checkData(targets) {
  const out = [];
  for (const s of targets || autoTargets(autoCfg())) {
    if (s === FX_SYM || mk.YAHOO[s]) continue;
    let R = null; try { R = store.read(dataDir(), s); } catch (e) { /* skip */ }
    if (!R) continue;
    for (const i of an.checkRows(R)) out.push({ sym: s.replace(/\.US$/, ''), ...i });
  }
  const c = readCfg(); c.dataIssues = { time: new Date().toISOString(), checked: (targets || []).length, issues: out.slice(-40) }; writeCfg(c);
  return c.dataIssues;
}
ipcMain.handle('dc:run', () => checkData(autoTargets(autoCfg())));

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
  const trs = readTrades();
  const want = new Set(readWatch().concat(trs.map((t) => t.ticker), [readPrefs().benchmark]));
  const out = [...want].map((t) => { try { return normTicker(t); } catch (e) { return null; } }).filter(Boolean);
  if (trs.length) out.push(FX_SYM);
  if (readCfg().mkUsed) { for (const s of mk.allSyms()) if (!out.includes(s)) out.push(s); if (!out.includes(FX_SYM)) out.push(FX_SYM); }
  return out;
}
async function autoRefresh(manual) {
  const cfg = autoCfg();
  if (autoRunning || (!cfg.enabled && !manual)) return autoStatus;
  autoRunning = true;
  try {
    const dir = dataDir(), last = store.lastSessionDate();
    const targets = autoTargets(cfg);
    const stale = targets.filter((s) => { try { const r = store.read(dir, s); return !r || !r.length || r[r.length - 1].date < last; } catch (e) { return false; } });
    try { runBackup(false); } catch (e) { /* 백업 실패는 다음에 다시 */ }
    clWrite();
    if (cfg.kwAuto !== false && readKw()) { try { await kwSync(false); } catch (e) { /* 다음에 다시 */ } }
    if (!stale.length) { checkData(targets); if (!readRec()) { try { computeRec('자동 새로고침'); } catch (x) { /* 다음에 */ } } setStatus({ state: 'fresh', session: last, count: targets.length }); return autoStatus; }
    // 다른 컴퓨터가 갱신 중이면 기다려요 (15분 넘은 표시는 무시)
    try { const l = JSON.parse(fs.readFileSync(lockFile(), 'utf8')); if (l.host !== os.hostname() && Date.now() - Date.parse(l.time) < 15 * 60 * 1000) { setStatus({ state: 'other', session: last, host: l.host }); return autoStatus; } } catch (e) { /* no lock */ }
    atomicWrite(lockFile(), JSON.stringify({ host: os.hostname(), time: new Date().toISOString() }));
    let y = 0, e = 0, ok = 0; const fails = [], changed = [];
    try {
      for (let i = 0; i < stale.length; i++) {
        setStatus({ state: 'running', session: last, i: i + 1, n: stale.length, sym: stale[i] });
        try {
          const r = await store.ensure(dir, stale[i], fetchDaily, { force: !!manual, historyDays: Math.round(settings().years * 365.25) });
          if (r.calls) { if (r.src === 'eodhd') e++; else y++; }
          if (r.status === 'stale') fails.push(stale[i]); else { ok++; if (['created', 'updated', 'extended'].includes(r.status)) changed.push(stale[i]); }
        } catch (err) { fails.push(stale[i]); }
      }
    } finally { try { fs.unlinkSync(lockFile()); } catch (x) { /* ignore */ } }
    const c = readCfg(); c.autoLast = { time: new Date().toISOString(), checked: targets.length, updated: ok, failed: fails.length, yahoo: y, eodhd: e }; writeCfg(c);
    checkData(targets);
    setStatus({ state: fails.length && !ok ? 'error' : 'done', session: last, updated: ok, failed: fails.length });
    if (changed.length) { try { computeRec('자동 새로고침'); } catch (x) { /* 다음에 */ } sendAll('lib:changed', { syms: changed }); notifySignals(cfg); }
    return autoStatus;
  } finally { autoRunning = false; }
}
const SIG_LABEL = { ma: '이동평균', rsi: 'RSI', bb: '볼린저', macd: 'MACD', mom: '모멘텀' };
function notifySignals(cfg) {
  readPrefs(); // 전략 숫자(기본·내 숫자)를 맞춰요
  if (!cfg.notify || !Notification.isSupported()) return;
  const dir = dataDir(), c = readCfg(), prev = c.lastSignals || {}, now = {}, buys = [], sells = [];
  let MC = null; try { const trs = readTrades(); MC = momCtx(readWatchAll(), trs, tradesLib.holdings(trs)); } catch (e) { MC = null; }
  for (const t of readWatch()) {
    let s; try { const rows = store.read(dir, normTicker(t)); if (!rows) continue; s = sig.signals(rows.map((r) => ({ c: r.adj }))); const MT = s && MC && MC.M ? MC.M.T[normTicker(t)] : null; if (MT && MT.length === rows.length) s.mom = sig.stateOf(MT); } catch (e) { continue; }
    if (!s) continue;
    const key = Object.entries(s).map(([k, v]) => k + ':' + v).join(',');
    now[t] = key;
    if (prev[t] === key) continue;
    const b = Object.keys(s).filter((k) => s[k] === 'buy'), d = Object.keys(s).filter((k) => s[k] === 'sell');
    if (b.length) buys.push(t + '(' + b.map((k) => SIG_LABEL[k]).join('·') + ')');
    if (d.length) sells.push(t + '(' + d.map((k) => SIG_LABEL[k]).join('·') + ')');
  }
  c.lastSignals = now;
  // 손절선 아래로 마감한 보유 종목 (같은 날짜는 한 번만 알려요)
  const P = readPrefs(), stops = [], sent = c.stopSent || {};
  if (P.stopAlert) for (const h of holdingsNow()) {
    if (!h.stop || !h.last || h.last.close >= h.stop.price) continue;
    if (sent[h.ticker] === h.last.date) continue;
    sent[h.ticker] = h.last.date; stops.push(h.ticker + ' $' + h.last.close.toFixed(2) + ' < 손절선 $' + h.stop.price.toFixed(2));
  }
  const nears = [], nsent = c.nearSent || {};
  if (P.nearAlert) for (const h of holdingsNow(P)) {
    if (!h.stop || !h.last || h.last.close < h.stop.price) continue;
    const gap = h.last.close / h.stop.price - 1; if (gap > P.nearPct / 100 || nsent[h.ticker] === h.last.date) continue;
    nsent[h.ticker] = h.last.date; nears.push(h.ticker + ' $' + h.last.close.toFixed(2) + ' · 손절선 $' + h.stop.price.toFixed(2) + '까지 ' + (gap * 100).toFixed(1) + '%');
  }
  c.nearSent = nsent;
  c.stopSent = sent; writeCfg(c);
  if (nears.length) { const n3 = new Notification({ title: '모의투자 백테스터 · 손절선 근접', body: nears.join('\n') + '\n(종가 기준 · 미리 확인하세요)' }); n3.on('click', () => showWindow('today.html')); n3.show(); }
  if (stops.length) { const n2 = new Notification({ title: '모의투자 백테스터 · 손절선 아래', body: stops.join('\n') + '\n(종가 기준 · 키움에서 확인하세요)' }); n2.on('click', () => showWindow('today.html')); n2.show(); }
  if (!buys.length && !sells.length) return;
  const n = new Notification({ title: '모의투자 백테스터 · 새 신호', body: [buys.length ? '매수 ' + buys.join(', ') : '', sells.length ? '매도 ' + sells.join(', ') : ''].filter(Boolean).join('\n') + '\n(기본 설정 기준, 다음 거래일 시가)' });
  n.on('click', () => showWindow('today.html'));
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
// 마지막 업데이트 상태를 기억해 둬요: 화면을 옮겨도 메뉴 바 버튼이 그대로 보이게
let updState = { status: 'idle' };
let installNow = false; // 메뉴 바 버튼으로 시작하면 내려받은 뒤 묻지 않고 바로 재시작해서 설치
const sendUpd = (status, extra) => {
  const keep = status === 'checking' || status === 'downloading' ? { version: updState.version } : {};
  updState = { status, ...keep, ...(extra || {}), current: app.getVersion(), now: installNow };
  if (win && !win.isDestroyed()) win.webContents.send('update:status', updState);
};
const installUpdate = () => setImmediate(() => { app.isQuitting = true; autoUpdater.quitAndInstall(true, true); });

autoUpdater.on('checking-for-update', () => sendUpd('checking'));
autoUpdater.on('update-not-available', (info) => {
  sendUpd('latest', { version: info && info.version });
  if (manualCheck) dialog.showMessageBox(win, { type: 'info', message: '최신 버전을 쓰고 있어요', detail: '현재 버전 v' + app.getVersion() });
  manualCheck = false;
});
autoUpdater.on('update-available', async (info) => {
  const manual = manualCheck;
  manualCheck = false;
  sendUpd('available', { version: info.version });
  if (installNow) { autoUpdater.downloadUpdate().catch((e) => { installNow = false; sendUpd('error', { message: String(e.message || e) }); }); return; }
  // 자동 확인(시작·6시간마다)에서는 창을 띄우지 않고 메뉴 바 버튼만 보여 줘요
  if (!manual) return;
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
  if (installNow) { installUpdate(); return; }
  const r = await dialog.showMessageBox(win, {
    type: 'info',
    buttons: ['지금 재시작해서 설치', '앱을 닫을 때 설치'],
    defaultId: 0,
    cancelId: 1,
    message: 'v' + info.version + ' 업데이트를 내려받았어요'
  });
  if (r.response === 0) installUpdate();
});
autoUpdater.on('error', (e) => {
  installNow = false;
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
ipcMain.handle('update:get', () => ({ ...updState, current: app.getVersion(), dev: !app.isPackaged }));
// 메뉴 바 ‘업데이트’ 버튼: 내려받기 → 끝나면 바로 재시작해서 설치
ipcMain.handle('update:install', () => {
  if (!app.isPackaged) return { ok: false, reason: 'dev' };
  if (updState.status === 'downloaded') { installUpdate(); return { ok: true }; }
  if (updState.status === 'downloading') { installNow = true; return { ok: true }; }
  installNow = true;
  if (updState.status === 'available') autoUpdater.downloadUpdate().catch((e) => { installNow = false; sendUpd('error', { message: String(e.message || e) }); });
  else autoUpdater.checkForUpdates().catch(() => { /* handled by error event */ });
  return { ok: true };
});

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
  win.loadFile(path.join(__dirname, 'src', 'today.html'));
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
    setInterval(() => { if (!['downloading', 'downloaded'].includes(updState.status)) checkUpdates(false); }, 6 * 60 * 60 * 1000);
    scheduleAuto();
    setTimeout(() => autoRefresh(false).catch(() => {}), 60 * 1000);
  });
  app.on('window-all-closed', () => { if (!(autoCfg().tray && tray)) app.quit(); });
}
