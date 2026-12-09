'use strict';
// 시장 흐름: 거시 지표 · 섹터 자금 흐름 · 위험 선호/회피 판단 (참고용)
// 지표는 Yahoo 일별 종가를 가격 보관함(CSV)에 같은 방식으로 저장해요.
// Yahoo 기호(^TNX, CL=F …)는 파일 이름으로 못 써서 보관함 이름을 따로 둬요.

const FX_SYM = 'USDKRW.FX';
// 보관함 이름 → Yahoo 기호
const YAHOO = { 'TNX.IDX': '^TNX', 'IRX.IDX': '^IRX', 'DXY.IDX': 'DX-Y.NYB', 'VIX.IDX': '^VIX', 'CL.FUT': 'CL=F', 'GC.FUT': 'GC=F', 'HG.FUT': 'HG=F', 'BTC.CC': 'BTC-USD' };

const SECTORS = [
  ['XLK', '기술', '정보기술'], ['XLC', '통신', '커뮤니케이션'], ['XLY', '경기소비재', '경기소비재'], ['XLP', '필수소비재', '필수소비재'],
  ['XLF', '금융', '금융'], ['XLV', '헬스케어', '헬스케어'], ['XLI', '산업재', '산업재'], ['XLE', '에너지', '에너지'],
  ['XLB', '소재', '소재'], ['XLRE', '부동산', '부동산'], ['XLU', '유틸리티', '유틸리티'],
];
const STYLE = ['SPY', 'IWM', 'QQQ', 'TLT', 'GLD', 'HYG', 'IEF', 'RSP'];
// 지표를 영역으로 묶어 영역마다 1표만 줘요. 비슷하게 움직이는 지표가 많은 쪽으로 판단이 쏠리지 않게 하려는 거예요.
const GROUPS = [
  { id: 'trend', name: '시장 추세·폭', desc: '시장 자체가 오르는 흐름인지, 많은 종목이 함께 오르는지' },
  { id: 'rate', name: '금리', desc: '돈의 값 · 금리가 내리면 주식에 유리' },
  { id: 'econ', name: '달러·원자재', desc: '달러와 원자재로 본 경기와 물가' },
  { id: 'risk', name: '위험 심리', desc: '투자자들이 위험을 감수하는지' },
  { id: 'ref', name: '참고', desc: '판단에 쓰지 않아요' },
];
const ETFS = [...new Set(SECTORS.map((s) => s[0]).concat(STYLE))];

// 지표 정의. rule(x) → 'on'(선호) | 'off'(회피) | 'mid'(중립) | 'info'(판단에 안 씀)
// x = { last, chg1m(비율), d1m(차이), ma50, ma200 }
const IND = [
  { id: 'TREND', grp: 'trend', sym: null, name: 'S&P 500 추세 (200일선)', unit: 'usd', cmp: 'QQQ', keys: ['SPY', '200일', '추세', '이동평균'],
    rule: (x) => (x.ma200 == null ? 'mid' : x.last < x.ma200 ? 'off' : x.ma50 != null && x.ma50 > x.ma200 ? 'on' : 'mid'),
    crit: 'SPY가 200일 평균 위이고 50일 평균도 200일 위면 선호 · 200일 평균 아래면 회피',
    why: { on: '시장이 장기 상승 추세 위에 있어요', off: '시장이 200일 평균 아래 · 장기 추세가 꺾였어요', mid: '200일 평균 위지만 50일 평균이 아직 아래예요' },
    tip: { on: '시장 상승 추세', off: '시장 장기 추세 이탈' } },
  { id: 'BREADTH', grp: 'trend', sym: null, name: '시장 폭 (동일가중 RSP vs SPY)', unit: 'ratio', cmp: 'SPY', keys: ['RSP', '시장 폭', '동일가중'],
    rule: (x) => (x.chg1m >= 0.005 ? 'on' : x.chg1m <= -0.01 ? 'off' : 'mid'),
    crit: 'RSP/SPY 1개월 +0.5% 이상 선호(많은 종목이 함께 오름) · −1% 이하 회피(소수 대형주만 오름)',
    why: { on: '많은 종목이 함께 오르고 있어요', off: '소수 대형주만 오르고 나머지는 약해요', mid: '대형주와 나머지가 비슷하게 움직여요' },
    tip: { on: '넓은 상승', off: '소수 대형주 쏠림' } },
  { id: 'TNX', grp: 'rate', sym: 'TNX.IDX', name: '미 10년물 금리', unit: 'pct', diff: true, cmp: 'QQQ', keys: ['^TNX', 'TNX', '금리', '국채'],
    rule: (x) => (x.d1m <= -0.15 ? 'on' : x.d1m >= 0.15 ? 'off' : 'mid'),
    crit: '1개월 −0.15%p 이하 선호 · +0.15%p 이상 회피',
    why: { on: '금리가 내려가 성장주에 유리해요', off: '금리가 올라 성장주에 부담이에요', mid: '금리가 크게 움직이지 않았어요' },
    tip: { on: '금리 하락', off: '금리 상승' } },
  { id: 'SPREAD', grp: 'rate', sym: null, name: '장단기 금리차 (10년−3개월)', unit: 'pp', diff: true, cmp: 'XLF', keys: ['^TNX', '^IRX', '장단기', '금리차'],
    rule: (x) => (x.last < 0 ? 'off' : x.d1m >= 0 ? 'on' : 'mid'),
    crit: '플러스이면서 1개월간 넓어지면 선호 · 마이너스(역전)면 회피',
    why: { on: '금리차가 플러스이고 넓어지고 있어요', off: '장단기 금리가 역전돼 침체 신호예요', mid: '플러스지만 좁아지고 있어요' },
    tip: { on: '장단기 금리차 확대', off: '장단기 금리 역전' } },
  { id: 'DXY', grp: 'econ', sym: 'DXY.IDX', name: '달러 인덱스', unit: 'num', cmp: 'SPY', keys: ['DX-Y.NYB', 'DXY', '달러'],
    rule: (x) => (x.chg1m <= -0.01 ? 'on' : x.chg1m >= 0.01 ? 'off' : 'mid'),
    crit: '1개월 −1% 이하 선호 · +1% 이상 회피',
    why: { on: '달러 약세 · 해외 매출 기업과 신흥국에 유리', off: '달러 강세 · 위험 회피 쪽 신호', mid: '달러가 크게 움직이지 않았어요' },
    tip: { on: '달러 약세', off: '달러 강세' } },
  { id: 'KRW', grp: 'ref', sym: FX_SYM, name: '원/달러', unit: 'krw', cmp: 'SPY', keys: ['KRW=X', 'USDKRW', '원달러', '환율'],
    rule: () => 'info', crit: '판단에 쓰지 않아요 (원화로 본 내 수익에 영향)',
    why: { info: '오르면 원화로 본 내 미국 주식 수익이 늘어요' } },
  { id: 'WTI', grp: 'econ', sym: 'CL.FUT', name: 'WTI 유가', unit: 'usd', cmp: 'XLE', keys: ['CL=F', 'WTI', '유가', '원유'],
    rule: (x) => (x.chg1m >= 0.10 ? 'off' : x.chg1m <= -0.10 ? 'on' : 'mid'),
    crit: '1개월 +10% 이상 회피(물가 부담) · −10% 이하 선호',
    why: { on: '유가 하락 · 물가 부담이 줄어요', off: '유가 급등 · 물가와 금리 부담', mid: '에너지주와 운송·항공 비용에 영향' },
    tip: { on: '유가 하락', off: '유가 급등' } },
  { id: 'GOLD', grp: 'ref', sym: 'GC.FUT', name: '금', unit: 'usd0', cmp: 'SPY', keys: ['GC=F', 'GLD', '금'],
    rule: () => 'info', crit: '판단에 쓰지 않아요 (안전자산 수요 참고)',
    why: { info: '불안하거나 실질금리가 내려갈 때 올라요' } },
  { id: 'COPPER', grp: 'econ', sym: 'HG.FUT', name: '구리', unit: 'usd', cmp: 'XLI', keys: ['HG=F', '구리'],
    rule: (x) => (x.chg1m >= 0.03 && (x.ma200 == null || x.last > x.ma200) ? 'on' : x.chg1m <= -0.03 ? 'off' : 'mid'),
    crit: '1개월 +3% 이상이고 200일 평균 위면 선호 · −3% 이하 회피',
    why: { on: '경기 확장 신호', off: '경기 둔화 신호', mid: '경기 신호가 뚜렷하지 않아요' },
    tip: { on: '구리 상승', off: '구리 하락' } },
  { id: 'VIX', grp: 'risk', sym: 'VIX.IDX', name: 'VIX (공포지수)', unit: 'num', diff: true, cmp: 'SPY', keys: ['^VIX', 'VIX', '변동성'],
    rule: (x) => (x.last < 20 ? 'on' : x.last >= 25 ? 'off' : 'mid'),
    crit: '20 아래 선호 · 25 이상 회피',
    why: { on: '20 아래 · 시장이 차분해요', off: '25 이상 · 시장이 불안해요', mid: '20~25 · 조금 긴장한 상태' },
    tip: { on: '낮은 VIX', off: '높은 VIX' } },
  { id: 'HY', grp: 'risk', sym: null, name: '하이일드 채권 (HYG vs 국채)', unit: 'ratio', cmp: 'SPY', keys: ['HYG', 'IEF', '하이일드', '신용'],
    rule: (x) => (x.chg1m >= 0.003 ? 'on' : x.chg1m <= -0.005 ? 'off' : 'mid'),
    crit: 'HYG/IEF 1개월 +0.3% 이상 선호 · −0.5% 이하 회피',
    why: { on: '신용 위험 걱정이 적어요', off: '신용 위험 걱정이 커지고 있어요', mid: '신용 시장은 조용해요' },
    tip: { on: '안정적인 신용 시장', off: '하이일드 채권 약세' } },
  { id: 'BTC', grp: 'risk', sym: 'BTC.CC', name: '비트코인', unit: 'usd0', cmp: 'QQQ', keys: ['BTC-USD', 'BTC', '비트코인'],
    rule: (x) => (x.chg1m >= 0.05 ? 'on' : x.chg1m <= -0.05 ? 'off' : 'mid'),
    crit: '1개월 +5% 이상 선호 · −5% 이하 회피 (보조 지표)',
    why: { on: '위험 선호 보조 지표 · 강해짐', off: '위험 선호 보조 지표 · 약해짐', mid: '위험 선호 보조 지표 · 보합' },
    tip: { on: '비트코인 강세', off: '비트코인 약세' } },
];
const PHASES = [
  { k: '회복기', d: '금리 낮음, 경기 바닥 통과', s: ['XLF', 'XLY', 'XLRE'] },
  { k: '확장기', d: '이익 증가, 금리 서서히 상승', s: ['XLK', 'XLI', 'XLB'] },
  { k: '과열·둔화기', d: '물가↑, 원자재↑', s: ['XLE', 'XLB', 'XLV'] },
  { k: '침체기', d: '금리 인하 시작, 이익 감소', s: ['XLP', 'XLU', 'XLV'] },
];

const etfSym = (t) => t + '.US';
function allSyms() { return IND.filter((i) => i.sym).map((i) => i.sym).concat(['IRX.IDX'], ETFS.map(etfSym)); }

// rows: [{date, close, adj}] 오름차순
const val = (r) => (r.adj != null ? r.adj : r.close);
function lastOn(R, d) { let lo = 0, hi = R.length - 1, a = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (R[m].date <= d) { a = m; lo = m + 1; } else hi = m - 1; } return a; }
function addDays(d, n) { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
// 달력 기준 n일 전 값 (주말·휴장 상관없이 같은 기준)
function back(R, days) { if (!R || !R.length) return null; const i = lastOn(R, addDays(R[R.length - 1].date, -days)); return i >= 0 ? R[i] : null; }
function ret(R, days) { const a = back(R, days); return a && R.length ? val(R[R.length - 1]) / val(a) - 1 : null; }
function ma(R, n) { if (!R || R.length < n) return null; let s = 0; for (let i = R.length - n; i < R.length; i++) s += R[i].close; return s / n; }
// 두 시리즈를 날짜로 맞춰 a/b 또는 a−b
function combine(A, B, op) {
  if (!A || !B) return null; const out = [];
  for (const r of A) { const j = lastOn(B, r.date); if (j < 0) continue; const b = B[j]; const v = op === '-' ? r.close - b.close : val(r) / val(b); out.push({ date: r.date, close: v, adj: v }); }
  return out;
}

// ---------- 과거 분위기: SPY 거래일마다 지표 8개 판단을 다시 계산 ----------
// 영역 점수 = (선호 − 회피) ÷ 그 영역에서 판단한 지표 수 (−1 ~ +1). 합계(−4 ~ +4)가 +1 이상이면 위험 선호, −1 이하면 위험 회피.
const moodOf = (sc) => (sc >= 1 ? 'on' : sc <= -1 ? 'off' : 'mid');
const VOTE = GROUPS.filter((g) => g.id !== 'ref').map((g) => g.id);
const leanOf = (v) => (v == null ? null : v >= 0.34 ? 'on' : v <= -0.34 ? 'off' : 'mid');
function groupScore(stateOf) {
  // stateOf(ind) → 1 | 0 | -1 | null
  const gs = {}; let tot = 0, ng = 0;
  for (const g of VOTE) {
    let a = 0, b = 0, n = 0;
    for (const d of IND) { if (d.grp !== g) continue; const v = stateOf(d); if (v == null) continue; n++; if (v > 0) a++; else if (v < 0) b++; }
    const sc = n ? (a - b) / n : null; gs[g] = { on: a, off: b, n, score: sc };
    if (sc != null) { tot += sc; ng++; }
  }
  return { groups: gs, total: ng >= 3 ? Math.round(tot * 100) / 100 : null, ng };
}
function history(S, derived) {
  const spy = S[etfSym('SPY')]; if (!spy || spy.length < 60) return null;
  const dates = spy.map((r) => r.date);
  const code = { on: 1, mid: 0, off: -1 };
  const states = {}, counted = IND.filter((d) => d.rule && d.grp !== 'ref');
  for (const d of IND) {
    const R = d.sym ? S[d.sym] : derived[d.id]; const out = new Array(dates.length).fill(null); states[d.id] = out;
    if (!R || R.length < 25) continue;
    const ps = [0]; for (const r of R) ps.push(ps[ps.length - 1] + r.close);
    const maN = (i, n) => (i + 1 >= n ? (ps[i + 1] - ps[i + 1 - n]) / n : null);
    let i = -1;
    for (let k = 0; k < dates.length; k++) {
      while (i + 1 < R.length && R[i + 1].date <= dates[k]) i++;
      if (i < 0) continue;
      if (dates[k] > addDays(R[i].date, 7)) continue; // 지표 값이 오래됐으면 비워요
      const j = lastOn(R, addDays(dates[k], -30)); if (j < 0) continue;
      const x = { last: R[i].close, chg1m: R[i].close / R[j].close - 1, d1m: R[i].close - R[j].close, ma50: maN(i, 50), ma200: maN(i, 200) };
      out[k] = code[d.rule(x)] ?? null; if (d.grp === 'ref') out[k] = null;
    }
  }
  const on = [], off = [], score = [], gsc = Object.fromEntries(VOTE.map((g) => [g, []]));
  for (let k = 0; k < dates.length; k++) {
    let a = 0, b = 0; for (const d of counted) { const v = states[d.id][k]; if (v == null) continue; if (v > 0) a++; else if (v < 0) b++; }
    const G = groupScore((d) => (d.grp === 'ref' ? null : states[d.id][k]));
    on.push(a); off.push(b); score.push(G.total);
    for (const g of VOTE) gsc[g].push(G.groups[g].score == null ? null : Math.round(G.groups[g].score * 100) / 100);
  }
  // 판단 점검: 그 뒤 21거래일(약 1개월) SPY 수익률
  const st = { on: [], mid: [], off: [] };
  for (let k = 0; k + 21 < dates.length; k++) { if (score[k] == null) continue; st[moodOf(score[k])].push(spy[k + 21].adj / spy[k].adj - 1); }
  const allR = []; for (let k = 0; k + 21 < dates.length; k++) allR.push(spy[k + 21].adj / spy[k].adj - 1);
  const agg = (a) => (a.length ? { n: a.length, avg: a.reduce((x, y) => x + y, 0) / a.length, win: a.filter((x) => x > 0).length / a.length } : { n: 0, avg: null, win: null });
  const check = { on: agg(st.on), mid: agg(st.mid), off: agg(st.off), all: agg(allR), from: dates[0], to: dates[dates.length - 22] || null };
  // 지표별·영역별 점검: 선호였던 날과 회피였던 날 뒤 1개월 SPY 평균의 차이
  const fwd = (k) => (k + 21 < dates.length ? spy[k + 21].adj / spy[k].adj - 1 : null);
  const split = (arr, isOn, isOff) => { const A = [], B = []; for (let k = 0; k + 21 < dates.length; k++) { const v = arr[k]; if (v == null) continue; if (isOn(v)) A.push(fwd(k)); else if (isOff(v)) B.push(fwd(k)); } const a = agg(A), b = agg(B); return { on: a, off: b, diff: a.avg != null && b.avg != null ? a.avg - b.avg : null }; };
  const indCheck = counted.map((d) => ({ id: d.id, name: d.name, grp: d.grp, ...split(states[d.id], (v) => v > 0, (v) => v < 0) }));
  const grpCheck = VOTE.map((g) => ({ id: g, name: GROUPS.find((x) => x.id === g).name, ...split(gsc[g], (v) => v >= 0.34, (v) => v <= -0.34) }));
  // 변화 요약: 지금 분위기가 며칠째인지, 1주 전, 최근 20거래일 안에 바뀐 지표
  const L = dates.length - 1, cur = score[L] == null ? null : moodOf(score[L]);
  let streak = 0; for (let k = L; k >= 0 && score[k] != null && moodOf(score[k]) === cur; k--) streak++;
  const prevK = L - 5 >= 0 ? L - 5 : null;
  let before = null; for (let k = L - streak; k >= 0; k--) if (score[k] != null) { before = { mood: moodOf(score[k]), date: dates[k] }; break; }
  const flips = [];
  for (const d of counted) { const s = states[d.id]; for (let k = L; k > L - 20 && k > 0; k--) { if (s[k] != null && s[k - 1] != null && s[k] !== s[k - 1]) { flips.push({ id: d.id, name: d.name, date: dates[k], from: s[k - 1], to: s[k] }); break; } } }
  flips.sort((a, b) => (a.date < b.date ? 1 : -1));
  return { dates, score, on, off, states, gsc, spy: spy.map((r) => r.adj), ids: counted.map((d) => d.id), check, indCheck, grpCheck,
    change: { mood: cur, streak, since: dates[L - streak + 1], before, week: prevK != null && score[prevK] != null ? { date: dates[prevK], on: on[prevK], off: off[prevK], mood: moodOf(score[prevK]) } : null, flips } };
}

function compute(get, ctx = {}) {
  // get(sym) → rows | null
  const S = {}; for (const s of allSyms().concat([FX_SYM])) S[s] = get(s) || null;
  const E = (t) => S[etfSym(t)];
  const series = {}; // 화면 그래프용 {d:[], c:[]}
  const pack = (R) => (R ? { d: R.map((r) => r.date), c: R.map((r) => +r.close.toFixed(4)) } : null);
  const derived = { SPREAD: combine(S['TNX.IDX'], S['IRX.IDX'], '-'), HY: combine(E('HYG'), E('IEF'), '/'), TREND: E('SPY') ? E('SPY').map((r) => ({ date: r.date, close: r.adj != null ? r.adj : r.close, adj: r.adj })) : null, BREADTH: combine(E('RSP'), E('SPY'), '/') };
  const missing = [];
  const ind = IND.map((d) => {
    const R = d.sym ? S[d.sym] : derived[d.id];
    if (!R || R.length < 25) { missing.push(d.name); return { id: d.id, grp: d.grp, name: d.name, unit: d.unit, missing: true, keys: d.keys, cmp: d.cmp, crit: d.crit }; }
    const L = R[R.length - 1], b = back(R, 30);
    const x = { last: L.close, chg1m: b ? L.close / b.close - 1 : null, d1m: b ? L.close - b.close : null, ma50: ma(R, 50), ma200: ma(R, 200) };
    const st = d.rule(x);
    let lo = Infinity, hi = -Infinity; for (const r of R.slice(-252)) { lo = Math.min(lo, r.close); hi = Math.max(hi, r.close); }
    series[d.id] = pack(R);
    return { id: d.id, grp: d.grp, name: d.name, unit: d.unit, diff: !!d.diff, date: L.date, ...x, lo52: lo, hi52: hi, state: st, why: d.why[st] || '', crit: d.crit, cmp: d.cmp, keys: d.keys, sym: d.sym ? (YAHOO[d.sym] || (d.sym === FX_SYM ? 'KRW=X' : d.sym)) : { SPREAD: '^TNX − ^IRX', HY: 'HYG ÷ IEF', TREND: 'SPY', BREADTH: 'RSP ÷ SPY' }[d.id] };
  });
  for (const t of ETFS) series[t] = pack(E(t));
  const counted = ind.filter((i) => !i.missing && i.state !== 'info');
  const n = { on: counted.filter((i) => i.state === 'on').length, mid: counted.filter((i) => i.state === 'mid').length, off: counted.filter((i) => i.state === 'off').length };
  const code = { on: 1, mid: 0, off: -1 };
  const G = groupScore((d) => { const i = ind.find((x) => x.id === d.id); return !i || i.missing || i.state === 'info' ? null : code[i.state]; });
  const groups = GROUPS.map((g) => ({ ...g, ...(G.groups[g.id] || {}), lean: G.groups[g.id] ? leanOf(G.groups[g.id].score) : null, ids: IND.filter((d) => d.grp === g.id).map((d) => d.id) }));
  const score = G.total;
  const mood = score == null ? null : moodOf(score);
  const tipOf = (st) => counted.filter((i) => i.state === st).map((i) => (IND.find((d) => d.id === i.id).tip || {})[st]).filter(Boolean);
  const ons = tipOf('on'), offs = tipOf('off');
  const J = (a) => a.join('·');
  let text = '';
  if (mood === 'on') text = `${J(ons)} 덕분에 성장주·경기민감주에 돈이 들어오기 좋은 환경이에요.` + (offs.length ? ` 다만 ${J(offs)} 쪽은 지켜봐야 해요.` : '');
  else if (mood === 'off') text = `${J(offs)} 때문에 방어주·안전자산으로 돈이 옮겨 가기 쉬운 환경이에요.` + (ons.length ? ` 그래도 ${J(ons)} 쪽은 좋은 신호예요.` : '');
  else if (mood === 'mid') text = '좋은 신호와 나쁜 신호가 섞여 방향이 뚜렷하지 않아요.' + (ons.length ? ` 좋은 신호: ${J(ons)}.` : '') + (offs.length ? ` 지켜볼 점: ${J(offs)}.` : '');

  // 섹터 흐름 (SPY 대비)
  const spy = E('SPY'), r1s = ret(spy, 30), r3s = ret(spy, 91);
  const sectors = SECTORS.map(([t, n, ko]) => {
    const R = E(t); const a = ret(R, 30), b = ret(R, 91);
    const rel1 = a != null && r1s != null ? a - r1s : null, rel3 = b != null && r3s != null ? b - r3s : null;
    const stage = rel1 == null || rel3 == null ? null : rel1 > 0 && rel3 > 0 ? 'lead' : rel1 > 0 ? 'in' : rel3 > 0 ? 'out' : 'weak';
    return { t, name: n, ko, rel1, rel3, stage, date: R && R.length ? R[R.length - 1].date : null };
  });
  const rr = (t, days) => ret(E(t), days);
  const style = [];
  { const a = rr('IWM', 30); if (a != null && r1s != null) style.push({ id: 'size', name: '소형주 vs 대형주 (IWM / SPY)', v: a - r1s, label: a - r1s >= 0 ? '소형주 강함' : '대형주 강함', note: a - r1s >= 0 ? '위험 선호 신호' : '위험 회피 신호', cmp: ['IWM', 'SPY'] }); }
  { const q = rr('QQQ', 30), p = rr('XLP', 30), u = rr('XLU', 30); if (q != null && p != null && u != null) { const v = q - (p + u) / 2; style.push({ id: 'growth', name: '성장주 vs 방어주 (QQQ / XLP·XLU)', v, label: v >= 0 ? '성장주 강함' : '방어주 강함', note: v >= 0 ? '위험 선호 신호' : '위험 회피 신호', cmp: ['QQQ', 'XLP'] }); } }
  { const v = rr('TLT', 30); if (v != null) style.push({ id: 'tlt', name: '미 장기 국채 (TLT)', v, label: null, note: v >= 0 ? '금리 하락을 반영' : '금리 상승을 반영', cmp: ['TLT'] }); }
  { const g = rr('GLD', 30); if (g != null && r1s != null) { const v = g - r1s; style.push({ id: 'gld', name: '금 ETF (GLD) vs SPY', v, label: Math.abs(v) < 0.01 ? '비슷' : v > 0 ? '금 강함' : '주식 강함', note: v > 0.02 ? '안전자산으로 쏠림' : '안전자산 쏠림은 없음', cmp: ['GLD', 'SPY'] }); } }
  const strong = new Set(sectors.filter((s) => s.rel1 != null && s.rel1 > 0).map((s) => s.t));
  const rel1Of = (t) => { const x = sectors.find((s) => s.t === t); return x && x.rel1 != null ? x.rel1 : 0; };
  const phases = PHASES.map((p) => ({ ...p, hit: p.s.filter((t) => strong.has(t)).length, avg: p.s.reduce((a, t) => a + rel1Of(t), 0) / p.s.length }));
  // 겹치는 수가 같으면 그 섹터들의 평균 상대 수익률이 높은 쪽 하나만
  const top = phases.filter((p) => p.hit > 0).sort((a, b) => b.hit - a.hit || b.avg - a.avg)[0];
  phases.forEach((p) => { p.best = p === top; });
  // 내 종목
  const byKo = Object.fromEntries(sectors.map((s) => [s.ko, s]));
  const mine = (ctx.mine || []).map((m) => ({ ...m, etf: byKo[m.sector] ? byKo[m.sector].t : null, stage: byKo[m.sector] ? byKo[m.sector].stage : null }));
  let hist = null; try { hist = history(S, derived); } catch (e) { hist = null; }
  return { hist, asof: spy && spy.length ? spy[spy.length - 1].date : null, ind, mood, count: n, score, groups, text, sectors, style, phases, mine, series, missing };
}

module.exports = { YAHOO, IND, GROUPS, SECTORS, ETFS, PHASES, allSyms, compute, etfSym };
