'use strict';
// 종목별 일봉 CSV 보관함
// 파일 형식: Date,Open,High,Low,Close,Adjusted_close,Volume  (날짜 오름차순)
// - 처음에는 최근 1년(무료 플랜 한도)을 받고, 다음부터는 마지막 날짜 7일 전부터만 받아 덧붙여요.
// - 겹치는 날짜의 수정주가가 달라졌으면(배당·분할) 예전 행의 Adjusted_close를 같은 비율로 다시 맞춰요.

const fs = require('fs');
const path = require('path');

const HEAD = 'Date,Open,High,Low,Close,Adjusted_close,Volume';
const SYM_RE = /^[A-Z0-9][A-Z0-9.\-_]{0,30}$/;

function fileFor(dir, sym) {
  if (!SYM_RE.test(sym)) throw new Error('파일 이름으로 쓸 수 없는 티커예요: ' + sym);
  return path.join(dir, sym + '.csv');
}

function num(v) {
  const n = parseFloat(String(v).replace(/[",]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function parseCsv(text) {
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const h = lines[0].toLowerCase().split(',').map((s) => s.trim().replace(/"/g, ''));
  const ix = (...names) => h.findIndex((x) => names.includes(x));
  const di = ix('date'), oi = ix('open'), hi = ix('high'), li = ix('low'), ci = ix('close'), ai = ix('adjusted_close', 'adj close', 'adj_close'), vi = ix('volume');
  if (di < 0 || ci < 0) throw new Error('Date와 Close 열이 없는 CSV예요');
  const rows = [];
  for (const ln of lines.slice(1)) {
    const c = ln.split(',');
    const close = num(c[ci]);
    const date = String(c[di] || '').replace(/"/g, '').trim();
    if (close == null || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const adj = ai >= 0 && num(c[ai]) != null ? num(c[ai]) : close;
    const open = oi >= 0 && num(c[oi]) != null ? num(c[oi]) : close;
    rows.push({
      date,
      open,
      high: hi >= 0 && num(c[hi]) != null ? num(c[hi]) : Math.max(open, close),
      low: li >= 0 && num(c[li]) != null ? num(c[li]) : Math.min(open, close),
      close,
      adj,
      vol: vi >= 0 && num(c[vi]) != null ? num(c[vi]) : 0
    });
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  // 같은 날짜가 두 번 있으면 뒤의 것을 남겨요
  const out = [];
  for (const r of rows) { if (out.length && out[out.length - 1].date === r.date) out[out.length - 1] = r; else out.push(r); }
  return out;
}

const r6 = (x) => (Number.isInteger(x) ? String(x) : String(+x.toFixed(6)));
function toCsv(rows) {
  return HEAD + '\n' + rows.map((r) => [r.date, r6(r.open), r6(r.high), r6(r.low), r6(r.close), r6(r.adj), Math.round(r.vol || 0)].join(',')).join('\n') + '\n';
}

function read(dir, sym) {
  const f = fileFor(dir, sym);
  if (!fs.existsSync(f)) return null;
  return parseCsv(fs.readFileSync(f, 'utf8'));
}

function write(dir, sym, rows) {
  fs.mkdirSync(dir, { recursive: true });
  const f = fileFor(dir, sym);
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, toCsv(rows), 'utf8');
  fs.renameSync(tmp, f);
}

// EODHD JSON 행 → 보관 형식
function fromEod(list) {
  return (list || []).map((x) => ({
    date: String(x.date),
    open: +x.open, high: +x.high, low: +x.low, close: +x.close,
    adj: Number.isFinite(+x.adjusted_close) ? +x.adjusted_close : +x.close,
    vol: +x.volume || 0
  })).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && Number.isFinite(r.close) && r.close > 0);
}

function merge(old, neu) {
  if (!old || !old.length) return { rows: neu.slice(), rescaled: false, gap: false };
  if (!neu.length) return { rows: old.slice(), rescaled: false, gap: false };
  const byDate = new Map(neu.map((r) => [r.date, r]));
  let ratio = null;
  for (let i = old.length - 1; i >= 0; i--) {
    const n = byDate.get(old[i].date);
    if (n && old[i].adj > 0) { ratio = n.adj / old[i].adj; break; }
  }
  const rescaled = ratio != null && Math.abs(ratio - 1) > 0.0005;
  const start = neu[0].date;
  const kept = old.filter((r) => r.date < start).map((r) => (rescaled ? { ...r, adj: r.adj * ratio } : r));
  return { rows: kept.concat(neu), rescaled, gap: ratio == null, ratio };
}

// 미국 동부 기준으로 마지막으로 끝난 거래일(주말만 고려, 공휴일은 무시)
function lastSessionDate(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false })
    .formatToParts(now).map((p) => [p.type, p.value]));
  const d = new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day));
  if (+parts.hour < 17) d.setUTCDate(d.getUTCDate() - 1);   // 장 마감(16:00) + 1시간 데이터 반영 전이면 전날 (한국 아침 7시, 서머타임 6시)
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

function isFresh(dir, sym, rows, now = new Date()) {
  if (!rows || !rows.length) return false;
  if (rows[rows.length - 1].date >= lastSessionDate(now)) return true;
  // 공휴일이나 데이터 반영이 늦을 때를 위해, 25분 안에 확인했으면 다시 묻지 않아요 (자동 확인은 30분마다)
  try { return now - fs.statSync(fileFor(dir, sym)).mtimeMs < 25 * 60 * 1000; } catch (e) { return false; }
}

/**
 * 보관함을 최신으로 맞추고 행을 돌려줘요.
 * fetchFn(sym, from) → EODHD 일봉 JSON 배열
 */
async function ensure(dir, sym, fetchFn, opts = {}) {
  const now = opts.now || new Date();
  const old = read(dir, sym);
  const today = now.toISOString().slice(0, 10);
  // minFrom: 이 날짜까지 거슬러 올라간 기록이 필요할 때 (예: 50개월 판정용 5년 치)
  const minFrom = /^\d{4}-\d{2}-\d{2}$/.test(opts.minFrom || '') ? opts.minFrom : null;
  const short = !!(old && old.length && minFrom && old[0].date > addDays(minFrom, 30));
  if (old && !opts.force && !short && isFresh(dir, sym, old, now)) return { sym, status: 'fresh', calls: 0, rows: old };
  // full: 분할 미반영 같은 문제가 의심될 때 처음부터 다시 받아 통째로 바꿔요
  const from = opts.full ? (old && old.length ? old[0].date : addDays(today, -(opts.historyDays || 400))) : short ? minFrom
    : old && old.length ? addDays(old[old.length - 1].date, -7)
    : (minFrom || addDays(today, -(opts.historyDays || 400)));
  let neu, src = null;
  try {
    const got = await fetchFn(sym, from);
    if (got && !Array.isArray(got) && Array.isArray(got.rows)) { neu = fromEod(got.rows); src = got.src || null; } else neu = fromEod(got);
  } catch (e) {
    if (old && old.length) return { sym, status: 'stale', calls: 1, rows: old, error: String(e.message || e), src: e.src || null };
    throw e;
  }
  const m = opts.full && neu && neu.length > 20 ? { rows: neu, rescaled: true } : merge(old, neu);
  if (!m.rows.length) throw new Error('받은 데이터가 없어요');
  write(dir, sym, m.rows);
  if (old && m.rows.length === old.length && !m.rescaled) {
    // 새 행이 없어도 확인 시각을 남겨요
    const f = fileFor(dir, sym); const t = new Date(); fs.utimesSync(f, t, t);
  }
  return { sym, status: short ? 'extended' : old ? 'updated' : 'created', calls: 1, src, added: m.rows.length - (old ? old.length : 0), rescaled: m.rescaled, gap: m.gap, rows: m.rows };
}

function list(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /\.csv$/i.test(f) && SYM_RE.test(f.replace(/\.csv$/i, ''))).map((f) => {
    const sym = f.replace(/\.csv$/i, '');
    try {
      const rows = parseCsv(fs.readFileSync(path.join(dir, f), 'utf8'));
      const st = fs.statSync(path.join(dir, f));
      return { sym, rows: rows.length, first: rows[0] && rows[0].date, last: rows.length ? rows[rows.length - 1].date : null, checked: st.mtimeMs };
    } catch (e) {
      return { sym, rows: 0, error: String(e.message || e) };
    }
  }).sort((a, b) => (a.sym < b.sym ? -1 : 1));
}

// 백테스터 형식 (수정주가 기준 OHLC)
function toBacktest(rows) {
  return rows.map((r) => { const k = r.close ? r.adj / r.close : 1; return { d: r.date, o: r.open * k, h: r.high * k, l: r.low * k, c: r.adj }; });
}

module.exports = { HEAD, fileFor, parseCsv, toCsv, read, write, fromEod, merge, lastSessionDate, isFresh, ensure, list, toBacktest, addDays };
