'use strict';
// 4개 전략의 오늘 신호. 백테스터 화면의 신호판과 같은 규칙이에요.
// 숫자는 기본값(DEF) 또는 설정에서 고른 ‘내 숫자’(백테스터에서 바꾼 숫자)를 써요: use(P)로 바꾸고 cur()로 읽어요.
// rows: [{c}] 오름차순 수정 종가. 결과: { ma, rsi, bb, macd } 각각 'buy' | 'sell' | 'hold' | 'wait'
// tf: 200일 추세 필터 (1이면 종가가 200일 이동평균 위일 때만 보유). mom(모멘텀 순위)은 여러 종목을 함께 줄 세우는 전략이라
// 종목 하나로 내는 오늘 신호(signals·recent)에는 들어가지 않아요. 숫자만 같이 보관해요.

const TF_N = 200;
const DEF = { ma: { short: 20, long: 60, tf: 0 }, rsi: { n: 14, lo: 30, hi: 70, tf: 0 }, bb: { n: 20, k: 2, tf: 0 }, macd: { f: 12, s: 26, g: 9, tf: 0 }, mom: { lb: 126, top: 3, reb: 21, tf: 0 } };
const SK4 = ['ma', 'rsi', 'bb', 'macd'];

let CUR = DEF;
// P: {ma:{short,long}, ...} 중 일부라도 좋아요. 빠지거나 말이 안 되는 값은 기본값을 써요.
function clean(P) {
  const out = {};
  for (const st of Object.keys(DEF)) {
    const x = (P && P[st]) || {}, o = {};
    for (const k of Object.keys(DEF[st])) { const v = parseFloat(x[k]); o[k] = k === 'tf' ? (v === 1 ? 1 : 0) : Number.isFinite(v) && v > 0 && v <= 400 ? (k === 'k' ? v : Math.round(v)) : DEF[st][k]; }
    if ((st === 'ma' && o.short >= o.long) || (st === 'macd' && o.f >= o.s) || (st === 'rsi' && (o.lo >= o.hi || o.hi > 100)) || (st === 'mom' && (o.lb < 20 || o.top > 50))) out[st] = { ...DEF[st], tf: o.tf }; else out[st] = o;
  }
  return out;
}
function use(P) { CUR = P ? clean(P) : DEF; return CUR; }
const cur = () => CUR;
const isDef = (P) => JSON.stringify(P || CUR) === JSON.stringify(DEF);
const sma = (a, n) => { const o = Array(a.length).fill(null); let s = 0; a.forEach((v, i) => { s += v; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; }); return o; };
const ema = (a, n) => { const k = 2 / (n + 1), o = []; a.forEach((v, i) => o.push(i ? v * k + o[i - 1] * (1 - k) : v)); return o; };
function rsi(a, n) {
  const o = Array(a.length).fill(null); let g = 0, l = 0;
  for (let i = 1; i < a.length; i++) {
    const d = a[i] - a[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; o[i] = l ? 100 - 100 / (1 + g / l) : 100; } }
    else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; o[i] = l ? 100 - 100 / (1 + g / l) : 100; }
  }
  return o;
}
function bands(a, n, k) {
  const m = sma(a, n), u = [], lo = [];
  a.forEach((v, i) => { if (m[i] == null) { u.push(null); lo.push(null); return; } let s = 0; for (let j = i - n + 1; j <= i; j++) s += (a[j] - m[i]) ** 2; const sd = Math.sqrt(s / n); u.push(m[i] + k * sd); lo.push(m[i] - k * sd); });
  return { m, u, lo };
}
function targets(c, st, P) {
  const T = [];
  if (st === 'ma') { const a = sma(c, P.short), b = sma(c, P.long); c.forEach((v, i) => T.push(a[i] != null && b[i] != null && a[i] > b[i] ? 1 : 0)); }
  else if (st === 'rsi') { const r = rsi(c, P.n); let s = 0; r.forEach((v) => { if (v != null) { if (v < P.lo) s = 1; else if (v > P.hi) s = 0; } T.push(s); }); }
  else if (st === 'bb') { const b = bands(c, P.n, P.k); let s = 0; c.forEach((v, i) => { if (b.m[i] != null) { if (v < b.lo[i]) s = 1; else if (v > b.m[i]) s = 0; } T.push(s); }); }
  else { const f = ema(c, P.f), s = ema(c, P.s), m = f.map((v, i) => v - s[i]), g = ema(m, P.g); c.forEach((v, i) => T.push(i >= P.s && m[i] > g[i] ? 1 : 0)); }
  return P.tf ? trend(c, T) : T;
}
// 200일 추세 필터: 종가가 200일 이동평균 아래거나 아직 200일이 안 됐으면 보유하지 않아요 (위로 올라오면 원래 신호를 다시 따라가요)
function trend(c, T) { const m = sma(c, TF_N); return T.map((t, i) => (t && m[i] != null && c[i] > m[i] ? 1 : 0)); }
// 다음 날 시가에 체결하는 백테스트와 같은 보유 상태를 따라가요
function stateOf(T) {
  let pos = 0;
  for (let i = 1; i < T.length; i++) { const w = T[i - 1]; if (w && !pos) pos = 1; else if (!w && pos) pos = 0; }
  const last = T[T.length - 1];
  return last && !pos ? 'buy' : !last && pos ? 'sell' : pos ? 'hold' : 'wait';
}
function signals(rows) {
  const c = rows.map((r) => (r.c != null ? r.c : r.adj));
  if (c.length < 70) return null;
  const out = {};
  for (const st of SK4) out[st] = stateOf(targets(c, st, CUR[st]));
  return out;
}
// 최근 days거래일 안에 '매수'가 떴고 지금도 전략이 보유 중인 신호 (오늘 신호는 빼요)
function recentOf(T, days) {
  const out = [];
  if (!T.length || !T[T.length - 1]) return null;
  for (let k = 1; k <= days; k++) { const n = T.length - k; if (n < 2) break; if (stateOf(T.slice(0, n)) === 'buy') return { i: n - 1, ago: k }; }
  return null;
}
function recent(rows, days) {
  const c = rows.map((r) => (r.c != null ? r.c : r.adj));
  if (c.length < 70) return [];
  const out = [];
  for (const st of SK4) { const x = recentOf(targets(c, st, CUR[st]), days); if (x) out.push(Object.assign({ st }, x)); }
  return out;
}
module.exports = { DEF, SK4, TF_N, trend, use, cur, clean, isDef, sma, ema, rsi, bands, targets, stateOf, signals, recentOf, recent };
