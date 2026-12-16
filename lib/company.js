'use strict';
const { etfInfo } = require('./etf');
// 기업 정보: 재무 숫자는 SEC 공시(무료·공식), 분야·영문 소개·실적 발표일은 Yahoo, 한국어 소개는 assets/company-ko.json
// 받은 정보는 보관함 폴더의 company/ 에 저장해서 두 컴퓨터가 같이 쓰고, 같은 정보를 다시 받지 않아요.
const fs = require('fs');
const path = require('path');

// SEC는 자동 요청에 ‘이름 + 연락 이메일’ 식별값을 요구해요. 이메일은 설정에서 받아요.
const secUA = (email) => 'StockPaperTrader ' + (email || 'personal-research');
const DAY = 86400000;
const FINV = 3; // 재무 계산 방식이 바뀌면 올려서 저장된 값을 다시 계산해요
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

function secErrText(status, body) {
  const t = String(body || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (/Rate Threshold|Request Rate/i.test(t) || status === 429) return 'SEC 요청 한도에 걸렸어요(HTTP ' + status + ') — 10분쯤 뒤 다시 확인해 주세요';
  if (status === 403) return 'SEC가 요청을 거절했어요(HTTP 403' + (/Undeclared Automated Tool/i.test(t) ? ', 자동 도구로 분류됨' : '') + ') — 설정의 ‘SEC 연락 이메일’ 저장 후 다시 확인해 주세요' + (t ? ' · SEC 문구: ' + t.slice(0, 120) : '');
  return 'SEC 응답 HTTP ' + status + (t ? ' · ' + t.slice(0, 120) : '');
}
function create({ dir, fetch: f, secFetch, secEmail, yahooFetch }) {
  const cdir = () => path.join(dir(), 'company');
  const readJ = (name) => { try { return JSON.parse(fs.readFileSync(path.join(cdir(), name), 'utf8')); } catch (e) { return null; } };
  const writeJ = (name, v) => { fs.mkdirSync(cdir(), { recursive: true }); const p = path.join(cdir(), name); fs.writeFileSync(p + '.tmp', JSON.stringify(v)); fs.renameSync(p + '.tmp', p); };
  async function secJson(url) {
    let r;
    try { r = await (secFetch || f)(url, { headers: { 'User-Agent': secUA(secEmail && secEmail()), Accept: 'application/json', 'Accept-Encoding': 'gzip, deflate' } }); }
    catch (e) { throw new Error('SEC에 접속하지 못했어요 (' + String(e.message || e).slice(0, 80) + ')'); }
    if (!r.ok) { let body = ''; try { body = await r.text(); } catch (e) { /* 본문 없음 */ } throw new Error(secErrText(r.status, body)); }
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
    if (!force && cached && cached.sec && cached.sec.lastFin && lastFin && cached.sec.lastFin.acc === lastFin.acc && cached.sec.fin && cached.sec.fin.v === FINV) return { ...base, fin: cached.sec.fin, finAt: cached.sec.finAt };
    let facts;
    try { facts = await secJson('https://data.sec.gov/api/xbrl/companyfacts/CIK' + pad + '.json'); }
    catch (e) { if (/HTTP 404/.test(e.message)) return { ...base, none: true, reason: '해당 없음 · 재무 공시가 없는 종목(ETF 등)' }; throw e; }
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
    const url = 'https://query2.finance.yahoo.com/v10/finance/quoteSummary/' + encodeURIComponent(sym) + '?modules=assetProfile,calendarEvents,quoteType,fundProfile&crumb=' + encodeURIComponent(k.c);
    const r = await yahooFetch(url, { headers: { ...k.UA, Cookie: k.cookie } });
    if (r.status === 401 || r.status === 403) { crumb = null; throw new Error('Yahoo 인증이 거부됐어요'); }
    if (!r.ok) throw new Error('Yahoo 응답 ' + r.status);
    const j = await r.json();
    const res = j && j.quoteSummary && j.quoteSummary.result && j.quoteSummary.result[0];
    if (!res) throw new Error('Yahoo에 정보가 없어요');
    const ap = res.assetProfile || {}, ce = res.calendarEvents || {}, er = ce.earnings || {}, qt = res.quoteType || {}, fp = res.fundProfile || {};
    const ed = (er.earningsDate || []).map((x) => x && x.raw).filter(Boolean).map((s) => new Date(s * 1000).toISOString().slice(0, 10));
    return {
      profile: { sector: ap.sector || null, sectorKo: SECTOR_KO[ap.sector] || null, industry: ap.industry || null, summary: ap.longBusinessSummary || null, employees: ap.fullTimeEmployees || null, city: ap.city || null, state: ap.state || null, country: ap.country || null, website: ap.website || null, etf: qt.quoteType === 'ETF' ? { isEtf: true, category: fp.categoryName || null, family: fp.family || null } : null },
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
    const secOk = c.sec && (c.sec.none || (c.sec.fin && c.sec.fin.v === FINV));
    if (opts.force || !c.secAt || now - c.secAt > DAY || !secOk) {
      try { c.sec = await secInfo(t, c, opts.force); c.secAt = now; delete c.secErr; changed = true; } catch (e) { errs.push(e.message); c.secErr = { time: now, msg: e.message }; changed = true; }
    }
    // Yahoo 소개는 30일, 실적 발표일은 하루마다 (재무만 필요할 때는 건너뛰어요)
    if (!opts.secOnly && (opts.force || !c.yAt || now - c.yAt > DAY || (c.profileAt && now - c.profileAt > 30 * DAY))) {
      try { const y = await yahooInfo(t); c.profile = y.profile; c.profileAt = c.profileAt && now - c.profileAt < 30 * DAY ? c.profileAt : now; c.earnings = y.earnings; c.yAt = now; changed = true; } catch (e) { errs.push('Yahoo: ' + e.message); if (!c.yAt) c.yAt = now - DAY + 3 * 3600 * 1000; changed = true; }
    }
    if (changed) { try { writeJ(file, c); } catch (e) { /* 저장 실패는 무시 */ } }
    const ef = etfInfo(t, c.profile && c.profile.etf);
    const sectorKo = (c.profile && c.profile.sectorKo) || (uni && (SECTOR_FIX[uni.s] || uni.s)) || (ef && ef.sec) || null;
    const causes = universe().causes.filter((x) => (x.t || []).includes(t));
    return { ticker: t, name: (uni && uni.n) || (c.sec && c.sec.name) || t, sector: sectorKo, industry: (ko && ko.ind) || (ef && ef.ind) || (c.profile && c.profile.industry) || null, etf: ef || null, ko: ko || (ef && ef.line ? { ind: ef.ind, ko: ef.line } : null), profile: c.profile || null, sec: c.sec || null, earnings: c.earnings || null, causes, errors: errs, at: { sec: c.secAt || null, yahoo: c.yAt || null } };
  }
  // 저장된 것만 빠르게 (표에서 분야만 필요할 때)
  function peek(ticker) {
    const t = String(ticker).toUpperCase().replace(/\.US$/, '');
    const c = readJ(t.replace(/[^A-Z0-9.\-]/g, '_') + '.json') || {};
    const ko = koList().get(t) || null, uni = universe().get(t) || null;
    const ef = etfInfo(t, c.profile && c.profile.etf);
    return { ticker: t, sector: (c.profile && c.profile.sectorKo) || (uni && (SECTOR_FIX[uni.s] || uni.s)) || (ef && ef.sec) || null, industry: (ko && ko.ind) || (ef && ef.ind) || (c.profile && c.profile.industry) || null, line: ko ? ko.ko : (ef ? ef.line : null), etf: !!ef, earnings: c.earnings || null, ttm: c.sec && c.sec.fin ? c.sec.fin.ttm : null };
  }
  // 백테스터 탭 재무 규칙용: 저장된 SEC 재무 + 종가로 8가지 지표
  function fundOf(ticker, price) {
    const t = String(ticker).toUpperCase().replace(/\.US$/, '');
    const c = readJ(t.replace(/[^A-Z0-9.\-]/g, '_') + '.json') || {};
    const f = c.sec && c.sec.fin && c.sec.fin.fund;
    if (!f) return { none: true, failed: !!c.secErr && !(c.sec && c.sec.none), reason: c.sec && c.sec.none ? c.sec.reason : c.secErr ? c.secErr.msg : '아직 받지 않았어요', at: c.secAt || null };
    return { ...metrics(f, price), src: c.sec.lastFin ? c.sec.lastFin.form + ' ' + c.sec.lastFin.date : null, at: c.secAt || null, stale: c.secErr ? c.secErr.msg : null };
  }
  const fresh = (ticker) => { const c = readJ(String(ticker).toUpperCase().replace(/[^A-Z0-9.\-]/g, '_') + '.json'); return !!(c && c.secAt && Date.now() - c.secAt < DAY && c.sec && (c.sec.none || (c.sec.fin && c.sec.fin.v === FINV))); };
  async function test() { const j = await secJson('https://www.sec.gov/files/company_tickers.json'); return { count: Object.keys(j).length }; }
  async function testData() { const j = await secJson('https://data.sec.gov/submissions/CIK0000320193.json'); return { name: j.name }; }
  return { get, peek, fundOf, fresh, test, testData };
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
  // ---------- 재무 규칙용 원재료 ----------
  const eps = flows(F, ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted', 'EarningsPerShareBasic']);
  const dps = flows(F, ['CommonStockDividendsPerShareDeclared', 'CommonStockDividendsPerShareCashPaid']);
  const eq = instant(F, ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest']);
  let liab = instant(F, ['Liabilities']);
  // 부채총계를 따로 공시하지 않는 회사: 부채와 자본 합계 − 자본(비지배지분 포함)
  if (!liab || (eq && liab.end < eq.end)) {
    const le = instant(F, ['LiabilitiesAndStockholdersEquity']);
    const eqAll = instant(F, ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'StockholdersEquity']);
    if (le && eqAll && le.end === eqAll.end) liab = { end: le.end, val: le.val - eqAll.val, form: le.form, derived: true };
  }
  const ca = instant(F, ['AssetsCurrent']), cl = instant(F, ['LiabilitiesCurrent']);
  const dei = (() => { const u = F.dei && F.dei.EntityCommonStockSharesOutstanding && F.dei.EntityCommonStockSharesOutstanding.units; const a = u && u.shares; if (!a || !a.length) return null; const last = a.reduce((m, x) => (x.end > m ? x.end : m), ''); const same = a.filter((x) => x.end === last); const byFiled = same.reduce((m, x) => ((x.filed || '') > m ? x.filed || '' : m), ''); return same.filter((x) => (x.filed || '') === byFiled).reduce((sum, x) => sum + x.val, 0); })();
  const epsFY = eps ? eps.fy.slice(-2).map((x) => ({ end: x.end, val: x.val })) : [];
  const eq4 = eps && eps.q.length ? eps.q[eps.q.length - 1] : null;
  const eqAgo = eq4 ? eps.q.find((x) => Math.abs(days(x.end, eq4.end) - 364) < 25) : null;
  const dpsT = dps ? (() => { const v = ttm(dps, 0); if (v) return v.val; const y = dps.fy[dps.fy.length - 1]; return y && days(y.end, new Date().toISOString().slice(0, 10)) < 550 ? y.val : 0; })() : 0;
  const near = (x) => x && days(x.end, new Date().toISOString().slice(0, 10)) < 550;
  const fund = {
    epsTTM: ttm(eps, 0) ? ttm(eps, 0).val : (epsFY.length ? epsFY[epsFY.length - 1].val : null),
    epsFY, epsQ: eq4 ? { end: eq4.end, val: eq4.val } : null, epsQAgo: eqAgo ? { end: eqAgo.end, val: eqAgo.val } : null,
    niTTM: niT != null ? niT : (ni && ni.fy.length ? ni.fy[ni.fy.length - 1].val : null),
    equity: near(eq) ? eq.val : null, liabilities: near(liab) && eq && liab.end === eq.end ? liab.val : null,
    ca: near(ca) ? ca.val : null, cl: near(cl) && ca && cl.end === ca.end ? cl.val : null,
    dpsTTM: dpsT, shares: dei || (shF ? shF.val : null), asOf: eq ? eq.end : null
  };
  return {
    v: FINV,
    fund,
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

// 지표 (백테스터 탭 재무 CSV와 같은 단위: per·pbr 배, 나머지 %)
function metrics(f, price) {
  const r = (v, d = 1) => (v == null || !isFinite(v) ? null : +v.toFixed(d));
  const p = price > 0 ? price : null;
  const fy = f.epsFY || [];
  return {
    per: p && f.epsTTM ? r(p / f.epsTTM) : null,
    pbr: p && f.equity > 0 && f.shares > 0 ? r(p / (f.equity / f.shares), 2) : null,
    roe: f.niTTM != null && f.equity > 0 ? r(f.niTTM / f.equity * 100) : null,
    eg: fy.length === 2 && fy[0].val > 0 ? r((fy[1].val / fy[0].val - 1) * 100) : null,
    qeg: f.epsQ && f.epsQAgo && f.epsQAgo.val > 0 ? r((f.epsQ.val / f.epsQAgo.val - 1) * 100) : null,
    debt: f.liabilities != null && f.equity > 0 ? r(f.liabilities / f.equity * 100) : null,
    cr: f.ca != null && f.cl > 0 ? r(f.ca / f.cl * 100) : null,
    dy: p && f.dpsTTM != null ? r(f.dpsTTM / p * 100, 2) : null
  };
}

module.exports = { create, finFromFacts, flows, ttm, metrics, SECTOR_KO };
