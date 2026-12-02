'use strict';
// 기업 정보: 재무 숫자는 SEC 공시(무료·공식), 분야·영문 소개·실적 발표일은 Yahoo, 한국어 소개는 assets/company-ko.json
// 받은 정보는 보관함 폴더의 company/ 에 저장해서 두 컴퓨터가 같이 쓰고, 같은 정보를 다시 받지 않아요.
const fs = require('fs');
const path = require('path');

const SEC_UA = 'StockPaperTrader/0.2 (namogun80@users.noreply.github.com)';
const DAY = 86400000;
const SECTOR_KO = { Technology: '정보기술', 'Communication Services': '커뮤니케이션', 'Consumer Cyclical': '경기소비재', 'Consumer Defensive': '필수소비재', 'Financial Services': '금융', Healthcare: '헬스케어', Industrials: '산업재', Energy: '에너지', 'Basic Materials': '소재', 'Real Estate': '부동산', Utilities: '유틸리티' };
const SECTOR_FIX = { IT: '정보기술' };

let KO = null;
function koList() {
  if (KO) return KO;
  KO = new Map();
  try {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'company-ko.json'), 'utf8'));
    for (const [t, ind, ko, biz] of j.list) KO.set(t, { ind, ko, biz });
  } catch (e) { /* 없으면 영문 소개만 */ }
  return KO;
}
let UNI = null;
function universe() {
  if (UNI) return UNI;
  UNI = new Map();
  try { const j = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'universe.json'), 'utf8')); for (const d of j.stocks) UNI.set(d.t, d); UNI.causes = j.causes || []; } catch (e) { UNI.causes = []; }
  return UNI;
}

function create({ dir, fetch: f, yahooFetch }) {
  const cdir = () => path.join(dir(), 'company');
  const readJ = (name) => { try { return JSON.parse(fs.readFileSync(path.join(cdir(), name), 'utf8')); } catch (e) { return null; } };
  const writeJ = (name, v) => { fs.mkdirSync(cdir(), { recursive: true }); const p = path.join(cdir(), name); fs.writeFileSync(p + '.tmp', JSON.stringify(v)); fs.renameSync(p + '.tmp', p); };
  async function secJson(url) {
    const r = await f(url, { headers: { 'User-Agent': SEC_UA, Accept: 'application/json' } });
    if (!r.ok) throw new Error('SEC 응답 ' + r.status);
    return r.json();
  }
  async function cikOf(t) {
    let m = readJ('_sec_tickers.json');
    if (!m || Date.now() - m.at > 30 * DAY) {
      const j = await secJson('https://www.sec.gov/files/company_tickers.json');
      m = { at: Date.now(), map: {} };
      for (const v of Object.values(j)) m.map[String(v.ticker).toUpperCase()] = v.cik_str;
      writeJ('_sec_tickers.json', m);
    }
    return m.map[t] || m.map[t.replace(/\./g, '-')] || null;
  }

  // ---------- SEC 재무 ----------
  async function secInfo(t, cached, force) {
    const cik = await cikOf(t);
    if (!cik) return { none: true, reason: 'SEC에 등록된 미국 회사가 아니에요' };
    const pad = String(cik).padStart(10, '0');
    const sub = await secJson('https://data.sec.gov/submissions/CIK' + pad + '.json');
    const R = sub.filings && sub.filings.recent;
    const filings = [];
    if (R) for (let i = 0; i < R.form.length && filings.length < 12; i++) if (/^(10-K|10-Q|8-K|20-F|6-K|40-F)/.test(R.form[i])) filings.push({ form: R.form[i], date: R.filingDate[i], acc: R.accessionNumber[i], doc: R.primaryDocument[i] });
    const lastFin = filings.find((x) => /^(10-K|10-Q|20-F|40-F)/.test(x.form));
    const base = { cik, name: sub.name, sic: sub.sic, sicDesc: sub.sicDescription, fyEnd: sub.fiscalYearEnd, state: sub.stateOfIncorporation, filings, lastFin };
    if (!force && cached && cached.sec && cached.sec.lastFin && lastFin && cached.sec.lastFin.acc === lastFin.acc && cached.sec.fin) return { ...base, fin: cached.sec.fin, finAt: cached.sec.finAt };
    const facts = await secJson('https://data.sec.gov/api/xbrl/companyfacts/CIK' + pad + '.json');
    return { ...base, fin: finFromFacts(facts), finAt: Date.now() };
  }

  // ---------- Yahoo: 분야·소개·실적 발표일 ----------
  let crumb = null;
  async function getCrumb() {
    if (crumb && Date.now() - crumb.at < 3600 * 1000) return crumb;
    const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36' };
    const r1 = await f('https://fc.yahoo.com', { headers: UA, redirect: 'manual' });
    const sc = typeof r1.headers.getSetCookie === 'function' ? r1.headers.getSetCookie() : [r1.headers.get('set-cookie') || ''];
    const cookie = sc.map((c) => String(c).split(';')[0]).filter(Boolean).join('; ');
    const r2 = await f('https://query2.finance.yahoo.com/v1/test/getcrumb', { headers: { ...UA, Cookie: cookie } });
    const c = (await r2.text()).trim();
    if (!r2.ok || !c || c.length > 40 || /[<{ ]/.test(c)) throw new Error('Yahoo 인증값을 받지 못했어요');
    crumb = { c, cookie, UA, at: Date.now() };
    return crumb;
  }
  async function yahooInfo(t) {
    const k = await getCrumb();
    const sym = t.replace(/\./g, '-');
    const url = 'https://query2.finance.yahoo.com/v10/finance/quoteSummary/' + encodeURIComponent(sym) + '?modules=assetProfile,calendarEvents&crumb=' + encodeURIComponent(k.c);
    const r = await yahooFetch(url, { headers: { ...k.UA, Cookie: k.cookie } });
    if (r.status === 401 || r.status === 403) { crumb = null; throw new Error('Yahoo 인증이 거부됐어요'); }
    if (!r.ok) throw new Error('Yahoo 응답 ' + r.status);
    const j = await r.json();
    const res = j && j.quoteSummary && j.quoteSummary.result && j.quoteSummary.result[0];
    if (!res) throw new Error('Yahoo에 정보가 없어요');
    const ap = res.assetProfile || {}, ce = res.calendarEvents || {}, er = ce.earnings || {};
    const ed = (er.earningsDate || []).map((x) => x && x.raw).filter(Boolean).map((s) => new Date(s * 1000).toISOString().slice(0, 10));
    return {
      profile: { sector: ap.sector || null, sectorKo: SECTOR_KO[ap.sector] || null, industry: ap.industry || null, summary: ap.longBusinessSummary || null, employees: ap.fullTimeEmployees || null, city: ap.city || null, state: ap.state || null, country: ap.country || null, website: ap.website || null },
      earnings: { dates: ed, estimate: er.isEarningsDateEstimate ? true : !!(er.earningsCallDate == null && ed.length > 1), eps: er.earningsAverage && er.earningsAverage.raw != null ? er.earningsAverage.raw : null }
    };
  }

  async function get(ticker, opts = {}) {
    const t = String(ticker).toUpperCase().replace(/\.US$/, '');
    const file = t.replace(/[^A-Z0-9.\-]/g, '_') + '.json';
    const c = readJ(file) || {};
    const ko = koList().get(t) || null, uni = universe().get(t) || null;
    const errs = [];
    const now = Date.now();
    let changed = false;
    // SEC: 하루 한 번 새 공시가 있는지 보고, 있을 때만 재무를 다시 받아요
    if (opts.force || !c.secAt || now - c.secAt > DAY) {
      try { c.sec = await secInfo(t, c, opts.force); c.secAt = now; changed = true; } catch (e) { errs.push('SEC: ' + e.message); }
    }
    // Yahoo 소개는 30일, 실적 발표일은 하루마다
    if (opts.force || !c.yAt || now - c.yAt > DAY || (c.profileAt && now - c.profileAt > 30 * DAY)) {
      try { const y = await yahooInfo(t); c.profile = y.profile; c.profileAt = c.profileAt && now - c.profileAt < 30 * DAY ? c.profileAt : now; c.earnings = y.earnings; c.yAt = now; changed = true; } catch (e) { errs.push('Yahoo: ' + e.message); if (!c.yAt) c.yAt = now - DAY + 3 * 3600 * 1000; changed = true; }
    }
    if (changed) { try { writeJ(file, c); } catch (e) { /* 저장 실패는 무시 */ } }
    const sectorKo = (c.profile && c.profile.sectorKo) || (uni && (SECTOR_FIX[uni.s] || uni.s)) || null;
    const causes = universe().causes.filter((x) => (x.t || []).includes(t));
    return { ticker: t, name: (uni && uni.n) || (c.sec && c.sec.name) || t, sector: sectorKo, industry: (ko && ko.ind) || (c.profile && c.profile.industry) || null, ko, profile: c.profile || null, sec: c.sec || null, earnings: c.earnings || null, causes, errors: errs, at: { sec: c.secAt || null, yahoo: c.yAt || null } };
  }
  // 저장된 것만 빠르게 (표에서 분야만 필요할 때)
  function peek(ticker) {
    const t = String(ticker).toUpperCase().replace(/\.US$/, '');
    const c = readJ(t.replace(/[^A-Z0-9.\-]/g, '_') + '.json') || {};
    const ko = koList().get(t) || null, uni = universe().get(t) || null;
    return { ticker: t, sector: (c.profile && c.profile.sectorKo) || (uni && (SECTOR_FIX[uni.s] || uni.s)) || null, industry: (ko && ko.ind) || (c.profile && c.profile.industry) || null, line: ko ? ko.ko : null, earnings: c.earnings || null, ttm: c.sec && c.sec.fin ? c.sec.fin.ttm : null };
  }
  return { get, peek };
}

// ---------- companyfacts → 연간 5년, 최근 4분기 합 ----------
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
function flows(facts, names) {
  // 가장 최근 값이 있는 이름을 골라요
  let best = null;
  for (const n of names) {
    const u = facts && facts['us-gaap'] && facts['us-gaap'][n] && facts['us-gaap'][n].units;
    const arr = u && (u.USD || u['USD/shares']);
    if (!arr || !arr.length) continue;
    const last = arr.reduce((m, x) => (x.end > m ? x.end : m), '');
    if (!best || last > best.last) best = { n, arr, last };
  }
  if (!best) return null;
  const Q = new Map(), FY = new Map(), M9 = [];
  const ok = (x) => /^(10-K|10-Q|20-F|40-F)/.test(x.form || '') && x.start && x.end;
  for (const x of best.arr) {
    if (!ok(x)) continue;
    const d = days(x.start, x.end);
    const put = (m, k) => { const o = m.get(k); if (!o || (x.filed || '') >= (o.filed || '')) m.set(k, x); };
    if (d >= 80 && d <= 100) put(Q, x.end);
    else if (d >= 350 && d <= 380) put(FY, x.end);
    else if (d >= 260 && d <= 290) M9.push(x);
  }
  // 4분기 = 연간 − 9개월 누적
  for (const [end, y] of FY) {
    if (Q.has(end)) continue;
    const m9 = M9.filter((m) => m.start === y.start && m.end < end).sort((a, b) => (a.filed < b.filed ? 1 : -1))[0];
    if (m9) Q.set(end, { val: y.val - m9.val, end, start: m9.end, derived: true });
  }
  const q = [...Q.values()].sort((a, b) => (a.end < b.end ? -1 : 1));
  const fy = [...FY.values()].sort((a, b) => (a.end < b.end ? -1 : 1));
  return { name: best.n, q, fy };
}
function ttm(f, back = 0) {
  if (!f || f.q.length < 4 + back) return null;
  const s = f.q.slice(f.q.length - 4 - back, f.q.length - back);
  if (days(s[0].end, s[3].end) > 300) return null; // 빠진 분기가 있으면 계산하지 않아요
  return { val: s.reduce((a, x) => a + x.val, 0), end: s[3].end };
}
function instant(facts, names) {
  let best = null;
  for (const n of names) {
    const u = facts && facts['us-gaap'] && facts['us-gaap'][n] && facts['us-gaap'][n].units;
    const arr = u && u.USD; if (!arr) continue;
    for (const x of arr) if (/^(10-K|10-Q|20-F|40-F)/.test(x.form || '') && (!best || x.end > best.end)) best = { ...x, n };
  }
  return best;
}
function finFromFacts(facts) {
  const F = facts.facts || {};
  const rev = flows(F, ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'RevenuesNetOfInterestExpense']);
  const op = flows(F, ['OperatingIncomeLoss']);
  const ni = flows(F, ['NetIncomeLoss', 'ProfitLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic']);
  const ocf = flows(F, ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations']);
  const capex = flows(F, ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets']);
  const shF = (() => { const u = F['us-gaap'] && F['us-gaap'].WeightedAverageNumberOfDilutedSharesOutstanding && F['us-gaap'].WeightedAverageNumberOfDilutedSharesOutstanding.units; const a = u && u.shares; if (!a) return null; const q = a.filter((x) => x.start && days(x.start, x.end) >= 80 && days(x.start, x.end) <= 100).sort((x, y) => (x.end < y.end ? -1 : 1)); return q.length ? q[q.length - 1] : null; })();
  const cash = instant(F, ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents']);
  const sti = instant(F, ['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent']);
  const ltd = instant(F, ['LongTermDebt']);
  const ltdN = instant(F, ['LongTermDebtNoncurrent']), ltdC = instant(F, ['LongTermDebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent']);
  const annual = (rev ? rev.fy : []).slice(-5).map((y) => {
    const pick = (f) => (f ? (f.fy.find((x) => x.end === y.end) || {}).val : undefined);
    return { fy: 'FY' + y.end.slice(0, 4), end: y.end, rev: y.val, op: pick(op) ?? null, ni: pick(ni) ?? null };
  });
  const T = (f, b) => { const v = ttm(f, b); return v ? v.val : null; };
  const revT = T(rev, 0), revP = T(rev, 4), opT = T(op, 0), niT = T(ni, 0), ocfT = T(ocf, 0), capT = T(capex, 0);
  const sameDate = (a, b) => a && b && Math.abs(days(a.end, b.end)) < 40;
  const debt = ltd && (!ltdN || ltd.end >= ltdN.end) ? ltd.val : ltdN ? ltdN.val + (sameDate(ltdN, ltdC) ? ltdC.val : 0) : null;
  const cashV = cash ? cash.val + (sameDate(cash, sti) ? sti.val : 0) : null;
  const t4 = ttm(rev, 0);
  return {
    revName: rev && rev.name,
    annual,
    ttm: {
      end: t4 ? t4.end : (annual.length ? annual[annual.length - 1].end : null),
      rev: revT, revGrowth: revT != null && revP ? revT / revP - 1 : null,
      opMargin: revT && opT != null ? opT / revT : null, op: opT, ni: niT,
      fcf: ocfT != null && capT != null ? ocfT - capT : null,
      cash: cashV, debt, netCash: cashV != null && debt != null ? cashV - debt : null,
      dilutedShares: shF ? shF.val : null
    }
  };
}

module.exports = { create, finFromFacts, flows, ttm, SECTOR_KO };
