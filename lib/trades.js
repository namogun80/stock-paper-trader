'use strict';
// 내 실제 매매 기록: trades.csv (엑셀로 열어 고칠 수 있게 단순한 CSV)
// 열: id,date,ticker,side,qty,price,fee,memo   side = buy | sell

const HEAD = ['id', 'date', 'ticker', 'side', 'qty', 'price', 'fee', 'memo'];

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
  return { id, date, ticker, side, qty, price, fee, memo: String(t.memo || '').slice(0, 300) };
}

function parse(text) {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const h = splitLine(lines[0]).map((x) => x.trim().toLowerCase());
  const ix = (n, alt) => { let i = h.indexOf(n); if (i < 0 && alt) for (const a of alt) { i = h.indexOf(a); if (i >= 0) break; } return i; };
  const I = { id: ix('id'), date: ix('date', ['날짜']), ticker: ix('ticker', ['종목', 'symbol']), side: ix('side', ['구분']), qty: ix('qty', ['수량', 'quantity']), price: ix('price', ['체결가', '단가']), fee: ix('fee', ['수수료']), memo: ix('memo', ['메모']) };
  if (I.date < 0 || I.ticker < 0 || I.side < 0 || I.qty < 0 || I.price < 0) throw new Error('date, ticker, side, qty, price 열이 필요해요');
  const out = [];
  for (const ln of lines.slice(1)) {
    const c = splitLine(ln);
    const g = (k) => (I[k] >= 0 ? c[I[k]] : '');
    let side = String(g('side')).trim().toLowerCase();
    if (side === '매수') side = 'buy'; else if (side === '매도') side = 'sell';
    try { out.push(normalize({ id: g('id'), date: g('date'), ticker: g('ticker'), side, qty: String(g('qty')).replace(/,/g, ''), price: String(g('price')).replace(/[,$]/g, ''), fee: String(g('fee') || 0).replace(/[,$]/g, ''), memo: g('memo') })); }
    catch (e) { /* 잘못된 줄은 건너뛰어요 */ }
  }
  return out;
}

function serialize(list) {
  return HEAD.join(',') + '\n' + list.map((t) => HEAD.map((k) => cell(t[k])).join(',')).join('\n') + '\n';
}

// 이동평균법 보유 계산. 보유보다 많이 팔면 error를 돌려줘요.
function holdings(list) {
  const by = new Map();
  const sorted = list.map((t, i) => ({ t, i })).sort((a, b) => (a.t.date < b.t.date ? -1 : a.t.date > b.t.date ? 1 : a.i - b.i)).map((x) => x.t);
  for (const t of sorted) {
    const h = by.get(t.ticker) || { ticker: t.ticker, qty: 0, cost: 0, realized: 0, fees: 0, n: 0 };
    h.n++; h.fees += t.fee;
    if (t.side === 'buy') { h.cost += t.qty * t.price + t.fee; h.qty += t.qty; }
    else {
      if (t.qty > h.qty + 1e-9) return { error: `${t.ticker}: ${t.date}에 보유(${+h.qty.toFixed(6)}주)보다 많이 팔았어요`, by };
      const avg = h.qty ? h.cost / h.qty : 0;
      h.realized += t.qty * t.price - t.fee - avg * t.qty;
      h.cost -= avg * t.qty; h.qty -= t.qty;
      if (h.qty < 1e-9) { h.qty = 0; h.cost = 0; }
    }
    by.set(t.ticker, h);
  }
  for (const h of by.values()) h.avg = h.qty ? h.cost / h.qty : null;
  return { by };
}

module.exports = { HEAD, parse, serialize, normalize, holdings, splitLine };
