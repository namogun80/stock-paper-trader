'use strict';
// 키움증권 REST API (미국주식) — 조회 전용
// 공식 샘플(Kiwoom-Securities/Kiwoom-REST-API)의 형식을 따라요:
//   토큰: POST {base}/oauth2/token  {grant_type:'client_credentials', appkey, secretkey} → {token, expires_dt}
//   호출: POST {base}{path}  헤더 api-id, authorization: Bearer, (연속 조회) cont-yn, next-key
//   업무 오류도 HTTP 200으로 오고 본문 return_code(0이 정상)로 알려 줘요.
// 이 파일에는 주문·정정·취소·환전 API를 넣지 않아요.
const kw = require('./kiwoom');

const BASE = { real: 'https://api.kiwoom.com', demo: 'https://mockapi.kiwoom.com' };
const ALLOWED = new Set(['ust21100', 'ust21070', 'ust21150', 'ust21530']); // 거래내역, 원장잔고, 일별 체결, 실현손익
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ymd = (d) => d.replace(/-/g, '');
const iso = (s) => { const x = String(s || '').replace(/[^0-9]/g, ''); return x.length === 8 ? x.slice(0, 4) + '-' + x.slice(4, 6) + '-' + x.slice(6) : null; };
const num = (v) => { if (v == null) return null; const n = parseFloat(String(v).replace(/[,+\s]/g, '')); return Number.isFinite(n) ? n : null; };

function create({ fetch: f, keys }) {
  let tok = null; const last = {};
  async function token(force) {
    const k = keys(); if (!k) throw new Error('키움 앱키가 없어요. 설정에서 넣어 주세요.');
    if (!force && tok && tok.mode === k.mode && tok.exp - Date.now() > 10 * 60 * 1000) return tok;
    const r = await f(BASE[k.mode] + '/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/json;charset=UTF-8' }, body: JSON.stringify({ grant_type: 'client_credentials', appkey: k.appkey, secretkey: k.secretkey }) });
    let j = null; try { j = await r.json(); } catch (e) { /* 빈 응답 */ }
    if (!r.ok || !j || (j.return_code != null && +j.return_code !== 0) || !j.token) throw new Error('키움 인증 실패' + (j && j.return_msg ? ': ' + j.return_msg : ' (HTTP ' + r.status + ')') + ' · 앱키·시크릿키, 실전/모의 선택, 허용 IP 등록을 확인해 주세요');
    const e = String(j.expires_dt || ''); const exp = e.length >= 12 ? new Date(+e.slice(0, 4), +e.slice(4, 6) - 1, +e.slice(6, 8), +e.slice(8, 10), +e.slice(10, 12)).getTime() : Date.now() + 12 * 3600 * 1000;
    tok = { t: j.token, exp, mode: k.mode };
    return tok;
  }
  async function call(apiId, path, body, maxPages = 20) {
    if (!ALLOWED.has(apiId)) throw new Error('이 앱은 조회 API만 써요: ' + apiId);
    const out = []; let next = null, retried = false;
    for (let page = 0; page < maxPages; page++) {
      const w = 1100 - (Date.now() - (last[apiId] || 0)); if (w > 0) await sleep(w); // 같은 API는 1초에 1번
      last[apiId] = Date.now();
      const k = keys(), t = await token();
      const h = { 'Content-Type': 'application/json;charset=UTF-8', 'api-id': apiId, authorization: 'Bearer ' + t.t };
      if (next) { h['cont-yn'] = 'Y'; h['next-key'] = next; }
      const r = await f(BASE[k.mode] + path, { method: 'POST', headers: h, body: JSON.stringify(body || {}) });
      let j = null; try { j = await r.json(); } catch (e) { /* 빈 응답 */ }
      const code = j && j.return_code != null ? +j.return_code : 0;
      if ((r.status === 401 || code === 8005 || code === 3) && !retried) { retried = true; await token(true); page--; continue; }
      if (!r.ok || code !== 0) throw new Error('키움 ' + apiId + ' 오류' + (j && j.return_msg ? ': ' + j.return_msg : ' (HTTP ' + r.status + ')'));
      out.push(j);
      const cy = r.headers.get('cont-yn'), nk = r.headers.get('next-key');
      if (cy === 'Y' && nk) next = nk; else break;
    }
    return out;
  }
  // 거래내역(매매) → 매매 기록 후보
  async function trades(from, to) {
    const rows = [];
    // 기간을 90일씩 나눠서 받아요
    let a = new Date(from + 'T00:00:00Z'); const end = new Date(to + 'T00:00:00Z');
    while (a <= end) {
      const b = new Date(Math.min(end.getTime(), a.getTime() + 89 * 86400000));
      const pages = await call('ust21100', '/api/us/acnt', { strt_dt: ymd(a.toISOString().slice(0, 10)), end_dt: ymd(b.toISOString().slice(0, 10)), tp: '3', stex_tp: '', stk_cd: '', krw_repl_skip_yn: 'N' });
      for (const p of pages) for (const x of p.result_list || []) rows.push(x);
      a = new Date(b.getTime() + 86400000);
    }
    const out = [], skipped = [];
    for (const x of rows) {
      const kind = String(x.deal_kind_nm || '') + ' ' + String(x.rmrk_nm || '');
      const side = /매수/.test(kind) && !/환전/.test(kind) ? 'buy' : /매도/.test(kind) && !/환전/.test(kind) ? 'sell' : null;
      const date = iso(x.deal_dt), qty = num(x.deal_qty), famt = num(x.fc_deal_amt), kamt = num(x.deal_amt);
      const tk = kw.toTicker(x.stk_cd) || kw.toTicker(x.stk_nm);
      if (!side || !date || !(qty > 0)) { if (side) skipped.push({ why: '날짜·수량 없음', raw: kind }); continue; }
      if (!tk || !tk.t) { skipped.push({ why: '티커를 알 수 없어요 (' + (x.stk_cd || x.stk_nm) + ')' }); continue; }
      const price = famt > 0 ? famt / qty : num(x.uv_exrt);
      if (!(price > 0)) { skipped.push({ why: '체결가 없음 (' + tk.t + ')' }); continue; }
      const fee = (num(x.fc_cmsn) || 0) + (num(x.fc_deal_tax) || 0);
      const fx = kamt > 0 && famt > 0 && kamt / famt > 500 && kamt / famt < 3000 ? +(kamt / famt).toFixed(2) : null;
      out.push({ date, ticker: tk.t, side, qty, price: +price.toFixed(4), fee: +fee.toFixed(4), fx, src: 'kiwoom-api', memo: '', no: x.deal_no || '' });
    }
    return { trades: out, skipped, raw: rows.length };
  }
  // 원장잔고 → { TICKER: {qty, avg} }
  async function balance() {
    const pages = await call('ust21070', '/api/us/acnt', { stex_tp: '', stk_cd: '' });
    const o = {};
    for (const p of pages) for (const x of p.result_list || []) {
      const tk = kw.toTicker(x.stk_cd); const q = num(x.poss_qty != null ? x.poss_qty : x.qty);
      if (tk && tk.t && q != null) o[tk.t] = { qty: (o[tk.t] ? o[tk.t].qty : 0) + q, avg: num(x.frgn_stk_book_uv), fx: num(x.exch_rate) };
    }
    return o;
  }
  return { token, call, trades, balance, reset: () => { tok = null; } };
}

module.exports = { create, BASE, ALLOWED };
