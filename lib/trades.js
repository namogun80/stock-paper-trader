'use strict';
// 내 실제 매매 기록: trades.csv (엑셀로 열어 고칠 수 있게 단순한 CSV)
// 열: id,date,ticker,side,qty,price,fee,memo,settle,fx,reasons,stop,src   side = buy | sell
// settle: 결제일(세금 연도 기준), fx: 체결 환율(원/달러), reasons: 매매 이유(| 로 구분), stop: 매수 때 정한 손절가

const HEAD = ['id', 'date', 'ticker', 'side', 'qty', 'price', 'fee', 'memo', 'settle', 'fx', 'reasons', 'stop', 'src'];

function splitLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}
const cell = (v) => { const s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

function normalize(t) {
  const date = String(t.date || '').trim();
  const ticker = String(t.ticker || '').trim().toUpperCase();
  const side = String(t.side || '').trim().toLowerCase();
  const qty = +t.qty, price = +t.price, fee = +(t.fee || 0);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('날짜는 2026-12-01 형식이어야 해요');
  if (!/^[A-Z0-9][A-Z0-9.\-]{0,20}$/.test(ticker)) throw new Error('종목 티커가 올바르지 않아요');
  if (side !== 'buy' && side !== 'sell') throw new Error('구분은 매수 또는 매도여야 해요');
  if (!(qty > 0)) throw new Error('수량은 0보다 커야 해요');
  if (!(price > 0)) throw new Error('체결가는 0보다 커야 해요');
  if (!(fee >= 0)) throw new Error('수수료가 올바르지 않아요');
  const id = String(t.id || '').trim() || (Date.now().toString(36) + Math.random().toString(36).slice(2, 7));
  let settle = String(t.settle || '').trim(); if (!/^\d{4}-\d{2}-\d{2}$/.test(settle)) settle = nextBizDay(date);
  const fx = +t.fx > 0 ? +t.fx : null, stop = +t.stop > 0 ? +t.stop : null;
  const reasons = (Array.isArray(t.reasons) ? t.reasons : String(t.reasons || '').split('|')).map((x) => String(x).trim()).filter(Boolean).slice(0, 12);
  return { id, date, ticker, side, qty, price, fee, memo: String(t.memo || '').slice(0, 300), settle, fx, reasons, stop, src: String(t.src || '').slice(0, 20) };
}
// 미국 주식은 체결 다음 영업일에 결제돼요 (T+1, 미국 공휴일은 무시한 근사)
function nextBizDay(d) {
  const x = new Date(d + 'T00:00:00Z');
  do x.setUTCDate(x.getUTCDate() + 1); while (x.getUTCDay() === 0 || x.getUTCDay() === 6);
  return x.toISOString().slice(0, 10);
}

function parse(text) {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const h = splitLine(lines[0]).map((x) => x.trim().toLowerCase());
  const ix = (n, alt) => { let i = h.indexOf(n); if (i < 0 && alt) for (const a of alt) { i = h.indexOf(a); if (i >= 0) break; } return i; };
  const I = { id: ix('id'), date: ix('date', ['날짜']), ticker: ix('ticker', ['종목', 'symbol']), side: ix('side', ['구분']), qty: ix('qty', ['수량', 'quantity']), price: ix('price', ['체결가', '단가']), fee: ix('fee', ['수수료']), memo: ix('memo', ['메모']), settle: ix('settle', ['결제일']), fx: ix('fx', ['환율']), reasons: ix('reasons', ['매매 이유', '이유']), stop: ix('stop', ['손절가']), src: ix('src') };
  if (I.date < 0 || I.ticker < 0 || I.side < 0 || I.qty < 0 || I.price < 0) throw new Error('date, ticker, side, qty, price 열이 필요해요');
  const out = [];
  for (const ln of lines.slice(1)) {
    const c = splitLine(ln);
    const g = (k) => (I[k] >= 0 ? c[I[k]] : '');
    let side = String(g('side')).trim().toLowerCase();
    if (side === '매수') side = 'buy'; else if (side === '매도') side = 'sell';
    try { out.push(normalize({ id: g('id'), date: g('date'), ticker: g('ticker'), side, qty: String(g('qty')).replace(/,/g, ''), price: String(g('price')).replace(/[,$]/g, ''), fee: String(g('fee') || 0).replace(/[,$]/g, ''), memo: g('memo'), settle: g('settle'), fx: String(g('fx') || '').replace(/,/g, ''), reasons: g('reasons'), stop: String(g('stop') || '').replace(/[,$]/g, ''), src: g('src') })); }
    catch (e) { /* 잘못된 줄은 건너뛰어요 */ }
  }
  return out;
}

function serialize(list) {
  return HEAD.join(',') + '\n' + list.map((t) => HEAD.map((k) => cell(k === 'reasons' ? (t.reasons || []).join('|') : t[k])).join(',')).join('\n') + '\n';
}

// 기록 순서대로 따라가며 처음으로 보유보다 많이 판 매도를 찾아요 → {t, short(모자란 수량)}
function firstOversell(list) {
  const q = new Map();
  const sorted = list.map((t, i) => ({ t, i })).sort((a, b) => (a.t.date < b.t.date ? -1 : a.t.date > b.t.date ? 1 : a.i - b.i)).map((x) => x.t);
  for (const t of sorted) {
    const h = q.get(t.ticker) || 0;
    if (t.side === 'buy') q.set(t.ticker, h + t.qty);
    else if (t.qty > h + 1e-9) return { t, short: +(t.qty - h).toFixed(6) };
    else q.set(t.ticker, Math.max(0, h - t.qty));
  }
  return null;
}
// 새로 가져온 기록(add) 중 보유보다 많이 판 매도를 따로 빼요. 기존 기록에 문제가 있으면 error.
function splitOversell(cur, add) {
  const keep = add.slice(), pending = [];
  for (let k = 0; k < 500; k++) {
    const bad = firstOversell(cur.concat(keep));
    if (!bad) return { keep, pending };
    const i = keep.indexOf(bad.t);
    if (i < 0) return { error: `${bad.t.ticker}: ${bad.t.date}에 보유보다 많이 팔았어요 (이미 있던 기록)` };
    pending.push({ ...bad.t, short: bad.short }); keep.splice(i, 1);
  }
  return { keep, pending };
}
// 이동평균법 보유 계산. 보유보다 많이 팔면 error를 돌려줘요.
function holdings(list) {
  const by = new Map();
  const sorted = list.map((t, i) => ({ t, i })).sort((a, b) => (a.t.date < b.t.date ? -1 : a.t.date > b.t.date ? 1 : a.i - b.i)).map((x) => x.t);
  for (const t of sorted) {
    const h = by.get(t.ticker) || { ticker: t.ticker, qty: 0, cost: 0, realized: 0, fees: 0, n: 0, reasons: [], stop: null, since: null, results: [] };
    h.n++; h.fees += t.fee;
    if (t.side === 'buy') {
      if (h.qty < 1e-9) { h.reasons = []; h.stop = null; h.since = t.date; }
      for (const r of t.reasons || []) if (!h.reasons.includes(r)) h.reasons.push(r);
      if (t.stop) h.stop = t.stop;
      h.cost += t.qty * t.price + t.fee; h.qty += t.qty;
    }
    else {
      if (t.qty > h.qty + 1e-9) return { error: `${t.ticker}: ${t.date}에 보유(${+h.qty.toFixed(6)}주)보다 많이 팔았어요`, by };
      const avg = h.qty ? h.cost / h.qty : 0;
      const pnl = t.qty * t.price - t.fee - avg * t.qty;
      h.realized += pnl;
      h.results.push({ date: t.date, ticker: t.ticker, pnl, ret: avg ? pnl / (avg * t.qty) : 0, reasons: (h.reasons.length ? h.reasons : ['이유 없음']).slice() });
      h.cost -= avg * t.qty; h.qty -= t.qty;
      if (h.qty < 1e-9) { h.qty = 0; h.cost = 0; }
    }
    by.set(t.ticker, h);
  }
  for (const h of by.values()) h.avg = h.qty ? h.cost / h.qty : null;
  return { by };
}

module.exports = { firstOversell, splitOversell, HEAD, parse, serialize, normalize, holdings, splitLine, nextBizDay };
