'use strict';
// 관심 탭·오늘 탭·종목 상세에 쓰는 계산 (손절선, 살 수량, 종목별 전략 예상, SPY 비교, 세금 추정, 데이터 점검)
const sig = require('./signals');

// ---------- 기본값 (설정에서 바꿀 수 있어요) ----------
const PREF_DEF = {
  amount: 10000,          // 관심 종목 1개당 투자 금액($)
  strategy: 'ma',         // 전략 예상에 쓸 기본 전략
  periodDays: 365,        // 전략 예상 기간: 최근 1년
  stopMethod: 'pct',      // 'pct' = 평균 단가 −stopPct, 'atr' = 평균 단가 − ATR(20)×2
  stopPct: 8,
  nearPct: 3,             // 종가가 손절선 위 이 % 안이면 ‘손절 근접’
  fallDays: 3,            // 이만큼 연속 하락하면 ‘하락 지속’
  fallPct: 5,             // 또는 최근 5거래일 이만큼 떨어지면 ‘하락 지속’
  nearAlert: true,
  atrMult: 2,
  riskPct: 1,             // 1회 손실 한도: 관심 투자 금액 합계의 1%
  stopAlert: true,
  feePct: 0.25,           // 키움증권 미국주식 온라인 기본 수수료
  secFeePct: 0.00206,     // 미국 주식 매도 때 SEC Fee
  slipPct: 0.05,
  benchmark: 'SPY',
  showKrw: true,
  taxRate: 22,
  taxDeduction: 2500000,
  earnWarnDays: 5,
  backup: true,
  backupDays: 30,
  // Claude 뉴스 정리 (예약 작업): 대상과 다시 확인하는 기준
  clDown: true,           // 스크리너에서 ‘우상향인데 고점 대비 하락’으로 걸린 종목
  clWatch: true,          // 관심 종목
  clHold: true,           // 보유 종목
  clDays: 7,              // 정리한 지 며칠이 지나면 다시 확인
  clMovePct: 5,           // 정리한 뒤 주가가 몇 % 이상 움직이면 다시 확인
  clEarn: true,           // 정리한 뒤 실적 발표가 있었으면 다시 확인
  clMax: 15, sigDays: 3,              // 예약 작업 한 번에 정리할 최대 종목 수
  sigParams: 'default'    // 관심·오늘·종목 상세·알림의 전략 숫자: 'default' 기본 숫자 | 'mine' 백테스터에서 바꾼 내 숫자
};
function prefs(p) {
  const o = { ...PREF_DEF, ...(p || {}) };
  for (const k of Object.keys(PREF_DEF)) if (typeof PREF_DEF[k] === 'number' && !Number.isFinite(+o[k])) o[k] = PREF_DEF[k]; else if (typeof PREF_DEF[k] === 'number') o[k] = +o[k];
  if (!['pct', 'atr'].includes(o.stopMethod)) o.stopMethod = 'pct';
  if (!['ma', 'rsi', 'bb', 'macd'].includes(o.strategy)) o.strategy = 'ma';
  if (!['default', 'mine'].includes(o.sigParams)) o.sigParams = 'default';
  o.benchmark = /^[A-Z0-9.\-]{1,12}$/.test(String(o.benchmark || '').toUpperCase()) ? String(o.benchmark).toUpperCase() : 'SPY';
  return o;
}

// rows: pricestore 행 {date, open, high, low, close, adj}. 전략·차트는 수정주가 기준으로 맞춰요.
function adjRows(rows) {
  return rows.map((r) => { const k = r.close ? r.adj / r.close : 1; return { d: r.date, o: r.open * k, h: r.high * k, l: r.low * k, c: r.adj, raw: r.close }; });
}

// 다음 날 시가 체결 백테스트 (백테스터 화면과 같은 규칙)
function backtest(R, st, cash0, feeBuy, feeSell, slip) {
  const T = sig.targets(R.map((r) => r.c), st, sig.cur()[st]);
  let cash = cash0, q = 0, cost = 0; const eq = [], tr = [];
  for (let i = 0; i < R.length; i++) {
    if (i > 0) {
      const want = T[i - 1];
      if (want && !q) { const p = R[i].o * (1 + slip), n = Math.floor(cash / (p * (1 + feeBuy))); if (n > 0) { cost = n * p * (1 + feeBuy); cash -= cost; q = n; tr.push({ d: R[i].d, side: 'buy', p, q: n, pnl: null, i }); } }
      else if (!want && q) { const p = R[i].o * (1 - slip), v = q * p * (1 - feeSell); cash += v; tr.push({ d: R[i].d, side: 'sell', p, q, pnl: v - cost, i }); q = 0; }
    }
    eq.push(cash + q * R[i].c);
  }
  const last = T[T.length - 1];
  const state = last && !q ? 'buy' : !last && q ? 'sell' : q ? 'hold' : 'wait';
  return { eq, tr, state, T };
}
function stats(eq, cash0, tr) {
  let pk = -Infinity, mdd = 0;
  for (const v of eq) { pk = Math.max(pk, v); mdd = Math.min(mdd, v / pk - 1); }
  const closed = tr.filter((t) => t.pnl != null), wins = closed.filter((t) => t.pnl > 0).length;
  const fin = eq.length ? eq[eq.length - 1] : cash0;
  return { final: fin, pnl: fin - cash0, ret: fin / cash0 - 1, mdd, win: closed.length ? wins / closed.length : null, trades: tr.length };
}
// 최근 periodDays 동안 amount로 전략을 돌린 예상과, 그냥 보유했을 때
// TX: { mom: 모멘텀 순위로 만든 보유 목표(rowsAll과 같은 길이) } — 있으면 모멘텀도 같은 방식으로 계산해요
function expect(rowsAll, P, st, amount, TX) {
  const R0 = adjRows(rowsAll);
  // 지표 계산용으로 앞쪽 100거래일을 더 붙이고, 손익은 기간 시작부터 세요
  const startDate = addDays(R0.length ? R0[R0.length - 1].d : '2000-01-01', -P.periodDays);
  let s = R0.findIndex((r) => r.d >= startDate); if (s < 0) s = 0;
  const R = R0.slice(Math.max(0, s - 100));
  const off = Math.min(100, s);
  if (R.length - off < 20) return null;
  const fb = P.feePct / 100, fs = (P.feePct + P.secFeePct) / 100, sl = P.slipPct / 100;
  const out = {};
  for (const k of ['ma', 'rsi', 'bb', 'macd'].concat(TX && TX.mom && TX.mom.length === R0.length ? ['mom'] : [])) {
    // 앞쪽 준비 구간에서는 매매하지 않도록, 기간 시작 전 신호는 무시해요
    const T = k === 'mom' ? TX.mom.slice(Math.max(0, s - 100)) : sig.targets(R.map((r) => r.c), k, sig.cur()[k]);
    const sub = R.slice(off), Ts = T.slice(off);
    const bt = runWithTargets(sub, Ts, amount, fb, fs, sl);
    out[k] = { ...stats(bt.eq, amount, bt.tr), tr: bt.tr.map((t) => ({ ...t, d: t.d })), state: sig.stateOf(T), eq: bt.eq };
  }
  const sub = R.slice(off);
  const p0 = sub[0].o * (1 + sl), n = Math.floor(amount / (p0 * (1 + fb))), c0 = amount - n * p0 * (1 + fb);
  const bh = sub.map((r) => c0 + n * r.c);
  out.hold = stats(bh, amount, []);
  out.from = sub[0].d; out.to = sub[sub.length - 1].d;
  return out;
}
function runWithTargets(R, T, cash0, feeBuy, feeSell, slip) {
  let cash = cash0, q = 0, cost = 0; const eq = [], tr = [];
  for (let i = 0; i < R.length; i++) {
    if (i > 0) {
      const want = T[i - 1];
      if (want && !q) { const p = R[i].o * (1 + slip), n = Math.floor(cash / (p * (1 + feeBuy))); if (n > 0) { cost = n * p * (1 + feeBuy); cash -= cost; q = n; tr.push({ d: R[i].d, side: 'buy', p, q: n, pnl: null }); } }
      else if (!want && q) { const p = R[i].o * (1 - slip), v = q * p * (1 - feeSell); cash += v; tr.push({ d: R[i].d, side: 'sell', p, q, pnl: v - cost }); q = 0; }
    }
    eq.push(cash + q * R[i].c);
  }
  return { eq, tr };
}

// ---------- 손절선·살 수량 ----------
function atr(rows, n = 20) {
  // rows: 원래 가격(수정 전) 기준 {high, low, close}
  if (rows.length < n + 1) return null;
  let s = 0;
  for (let i = rows.length - n; i < rows.length; i++) {
    const r = rows[i], pc = rows[i - 1].close;
    s += Math.max(r.high - r.low, Math.abs(r.high - pc), Math.abs(r.low - pc));
  }
  return s / n;
}
function stopFor(base, P, rows, method) {
  const m = method || P.stopMethod;
  if (!(base > 0)) return null;
  if (m === 'atr') { const a = rows ? atr(rows) : null; if (a) return { price: base - a * P.atrMult, method: 'atr', atr: a }; }
  return { price: base * (1 - P.stopPct / 100), method: 'pct' };
}
// 손절됐을 때 손실(수수료 포함)이 한도를 넘지 않는 최대 수량
// 최근 흐름: 연속 하락 일수, 5거래일 변화, 최근 10일 하루 평균 변동폭
function trendOf(R) {
  if (!R || R.length < 7) return null;
  const c = R.map((r) => r.close), n = c.length;
  let dn = 0; for (let i = n - 1; i > 0 && dn < 20; i--) { if (c[i] < c[i - 1]) dn++; else break; }
  let s = 0, k = 0; for (let i = Math.max(1, n - 10); i < n; i++) { s += Math.abs(c[i] / c[i - 1] - 1); k++; }
  return { dn, d5: c[n - 1] / c[n - 6] - 1, move: k ? s / k : null, c5: c.slice(-6) };
}
function sizeFor(entry, stop, budget, P) {
  if (!(entry > stop) || !(budget > 0)) return { qty: 0, loss: 0, perShare: null };
  const fb = P.feePct / 100, fs = (P.feePct + P.secFeePct) / 100;
  const per = (entry - stop) + entry * fb + stop * fs;
  const qty = Math.floor(budget / per);
  return { qty, loss: qty * per, perShare: per, cost: qty * entry * (1 + fb), lossIfPlus1: (qty + 1) * per };
}
const fees = (side, qty, price, P) => qty * price * (P.feePct + (side === 'sell' ? P.secFeePct : 0)) / 100;

// ---------- 내 계좌 vs 기준 지수 (시간가중 수익률) ----------
// trades: 정렬 안 됨, px: {TICKER: Map(date -> close)}, bench: [{date, adj}]
function twr(trades, px, bench) {
  if (!trades.length || !bench || bench.length < 2) return null;
  const T = trades.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const start = T[0].date;
  const days = bench.filter((b) => b.date >= start).map((b) => b.date);
  if (days.length < 2) return null;
  const pos = new Map(), lastPx = new Map();
  let k = 0, prevV = 0, acc = 1; const series = [], benchSeries = [];
  const b0 = bench.find((b) => b.date >= start).adj;
  const bmap = new Map(bench.map((b) => [b.date, b.adj]));
  for (const d of days) {
    let flow = 0;
    while (k < T.length && T[k].date <= d) {
      const t = T[k++]; const q = pos.get(t.ticker) || 0;
      if (t.side === 'buy') { pos.set(t.ticker, q + t.qty); flow += t.qty * t.price + t.fee; }
      else { pos.set(t.ticker, Math.max(0, q - t.qty)); flow -= t.qty * t.price - t.fee; }
      if (!lastPx.has(t.ticker)) lastPx.set(t.ticker, t.price);
    }
    let V = 0;
    for (const [tk, q] of pos) { if (!q) continue; const m = px[tk]; const c = m && m.get(d); if (c != null) lastPx.set(tk, c); V += q * (lastPx.get(tk) || 0); }
    if (prevV > 0) acc *= (V - flow) / prevV;
    prevV = V;
    series.push({ d, v: acc - 1 }); benchSeries.push({ d, v: bmap.get(d) / b0 - 1 });
  }
  return { from: start, mine: acc - 1, bench: benchSeries[benchSeries.length - 1].v, series, benchSeries };
}

// ---------- 매매 이유별 성적표 ----------
function reasonStats(results) {
  const m = new Map();
  for (const r of results) for (const k of r.reasons) {
    const s = m.get(k) || { reason: k, n: 0, wins: 0, sum: 0, pnl: 0 };
    s.n++; if (r.pnl > 0) s.wins++; s.sum += r.ret; s.pnl += r.pnl; m.set(k, s);
  }
  return [...m.values()].map((s) => ({ ...s, win: s.wins / s.n, avg: s.sum / s.n })).sort((a, b) => b.n - a.n || b.avg - a.avg);
}

// ---------- 해외주식 양도소득세 추정 (결제일 연도, 원화, 선입선출) ----------
// fxOf(date) → 원/달러. 각 기록의 fx가 있으면 그걸 써요.
function tax(trades, year, P, fxOf) {
  const T = trades.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const lots = new Map(); let gain = 0, fee = 0, sellKrw = 0, missingFx = 0; const rows = [];
  for (const t of T) {
    let fx = t.fx || fxOf(t.settle || t.date);
    if (!fx) { missingFx++; fx = null; }
    const q = lots.get(t.ticker) || [];
    if (t.side === 'buy') { q.push({ qty: t.qty, krwPer: fx ? (t.price * t.qty + t.fee) * fx / t.qty : null }); lots.set(t.ticker, q); continue; }
    let left = t.qty, cost = 0, costKnown = true;
    while (left > 1e-9 && q.length) { const l = q[0], take = Math.min(left, l.qty); if (l.krwPer == null) costKnown = false; else cost += take * l.krwPer; l.qty -= take; left -= take; if (l.qty < 1e-9) q.shift(); }
    lots.set(t.ticker, q);
    if ((t.settle || t.date).slice(0, 4) !== String(year)) continue;
    if (!fx || !costKnown) continue;
    const proceeds = (t.qty * t.price - t.fee) * fx;
    const g = proceeds - cost;
    gain += g; fee += t.fee * fx; sellKrw += t.qty * t.price * fx;
    rows.push({ date: t.date, settle: t.settle, ticker: t.ticker, qty: t.qty, gain: g });
  }
  const base = Math.max(0, gain - P.taxDeduction);
  return { year, gain, feeKrw: fee, sellKrw, deduction: P.taxDeduction, base, tax: Math.round(base * P.taxRate / 100), left: Math.max(0, P.taxDeduction - gain), missingFx, rows };
}

// ---------- 데이터 점검 ----------
function checkRows(rows) {
  const out = [];
  if (!rows || rows.length < 2) return out;
  const from = rows.length > 1300 ? rows.length - 1300 : 1; // 최근 5년쯤만 봐요
  for (let i = from; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    const gap = bizDaysBetween(a.date, b.date) - 1;
    if (gap >= 3) out.push({ type: 'gap', date: b.date, from: a.date, days: gap });
    const ch = b.close / a.close - 1, cha = b.adj / a.adj - 1;
    if (Math.abs(ch) > 0.4 && Math.abs(cha) > 0.4) out.push({ type: 'jump', date: b.date, change: ch });
  }
  return out.slice(-5);
}
function bizDaysBetween(a, b) {
  let n = 0; const d = new Date(a + 'T00:00:00Z'), e = new Date(b + 'T00:00:00Z');
  while (d < e) { d.setUTCDate(d.getUTCDate() + 1); const w = d.getUTCDay(); if (w && w < 6) n++; }
  return n;
}
function addDays(d, n) { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }

module.exports = { trendOf, PREF_DEF, prefs, adjRows, backtest, stats, expect, atr, stopFor, sizeFor, fees, twr, reasonStats, tax, checkRows, bizDaysBetween, addDays };
