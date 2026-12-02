'use strict';
// 키움증권(영웅문) 해외주식 거래내역·잔고 파일 읽기
// - .xlsx, .csv, .txt(탭 구분) 를 읽어요. 한글 파일(EUC-KR/CP949)도 자동으로 알아봐요.
// - 칸 이름으로 날짜·종목·구분·수량·단가·수수료·환율을 찾아요. 칸 이름이 다르면 NAMES에 추가하면 돼요.
const zlib = require('zlib');

// ---------- 아주 작은 xlsx 읽기 (zip + xml) ----------
function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('엑셀(xlsx) 파일을 읽지 못했어요');
  const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16); const files = {};
  for (let k = 0; k < n; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString('utf8');
    files[name] = { method, csize, off };
    p += 46 + nl + el + cl;
  }
  return (name) => {
    const f = files[name]; if (!f) return null;
    const ln = buf.readUInt16LE(f.off + 26), le = buf.readUInt16LE(f.off + 28), s = f.off + 30 + ln + le;
    const raw = buf.slice(s, s + f.csize);
    return (f.method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
  };
}
const xmlText = (s) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, '&');
function readXlsx(buf) {
  const get = unzip(buf);
  const ss = []; const sx = get('xl/sharedStrings.xml');
  if (sx) for (const m of sx.matchAll(/<si>([\s\S]*?)<\/si>/g)) ss.push(xmlText(m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, '')));
  let sheet = get('xl/worksheets/sheet1.xml');
  if (!sheet) { for (let i = 2; i < 10 && !sheet; i++) sheet = get('xl/worksheets/sheet' + i + '.xml'); }
  if (!sheet) throw new Error('엑셀 파일에서 시트를 찾지 못했어요');
  const rows = [];
  for (const rm of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cm of rm[1].matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1], body = cm[2] || '';
      const ref = (attrs.match(/r="([A-Z]+)\d+"/) || [])[1];
      const t = (attrs.match(/t="(\w+)"/) || [])[1];
      let v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      if (t === 's') v = ss[+v]; else if (t === 'inlineStr') v = xmlText((body.match(/<is>([\s\S]*?)<\/is>/) || [])[1] || ''); else if (v != null) v = xmlText(v);
      const col = ref ? [...ref].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1 : row.length;
      row[col] = v == null ? '' : String(v);
    }
    rows.push(Array.from(row, (x) => (x == null ? '' : x)));
  }
  return rows;
}

// ---------- csv / txt ----------
function decode(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.slice(3).toString('utf8');
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.slice(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return new TextDecoder('euc-kr').decode(buf); }
}
function splitDelim(line, d) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === d) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur); return out;
}
function readText(buf) {
  const txt = decode(buf);
  if (/^\s*<(html|table)/i.test(txt)) return readHtmlTable(txt);
  const lines = txt.split(/\r?\n/).filter((l) => l.trim());
  const head = lines.slice(0, 15).join('\n');
  const d = (head.match(/\t/g) || []).length > (head.match(/,/g) || []).length ? '\t' : ',';
  return lines.map((l) => splitDelim(l, d));
}
// 엑셀(.xls)로 저장했지만 실제로는 HTML 표인 파일도 있어요
function readHtmlTable(txt) {
  const rows = [];
  for (const rm of txt.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) rows.push([...rm[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => xmlText(m[1]).replace(/&nbsp;/g, ' ').trim()));
  return rows;
}
function readTable(buf, name) {
  const n = String(name || '').toLowerCase();
  if (buf[0] === 0x50 && buf[1] === 0x4b) return readXlsx(buf);
  if (buf[0] === 0xd0 && buf[1] === 0xcf) throw new Error('예전 엑셀(.xls) 형식이에요. 엑셀에서 열어 ‘다른 이름으로 저장’ → .xlsx 또는 CSV로 저장한 뒤 넣어 주세요.');
  if (/\.(xlsx|xlsm)$/.test(n)) return readXlsx(buf);
  return readText(buf);
}

// ---------- 칸 이름 찾기 ----------
const norm = (s) => String(s || '').replace(/[\s()\[\]/_\-.$₩%:]/g, '').toLowerCase();
const NAMES = {
  date: ['체결일자', '체결일', '매매일자', '매매일', '거래일자', '거래일', '약정일자', '주문일자', '일자', '날짜', 'date', 'tradedate'],
  settle: ['결제일자', '결제일', '정산일자', '결제예정일', 'settledate'],
  ticker: ['종목코드', '종목번호', '티커', '심볼', 'symbol', 'ticker', '종목'],
  name: ['종목명', '종목이름', 'name'],
  side: ['매매구분', '매도매수구분', '매수매도구분', '매도수구분', '거래구분', '주문구분', '매매유형', '구분', 'side'],
  qty: ['체결수량', '거래수량', '매매수량', '수량', 'qty', 'quantity'],
  price: ['체결단가', '체결가', '체결가격', '거래단가', '매매단가', '단가', '외화단가', 'price'],
  fee: ['수수료', '국내수수료', '매매수수료', '외화수수료', 'fee', 'commission'],
  tax: ['제세금', '현지제비용', '해외제비용', '현지수수료', '유관기관제비용', 'secfee', '거래세'],
  fx: ['환율', '적용환율', '체결환율', '매매환율', '결제환율', 'fx', 'rate'],
  hold: ['보유수량', '잔고수량', '잔량', '보유량', '수량']
};
function mapHeader(cells) {
  const H = cells.map(norm); const ix = {};
  for (const [k, names] of Object.entries(NAMES)) {
    let i = -1;
    for (const nm of names) { i = H.findIndex((h, j) => h === norm(nm) && !Object.values(ix).includes(j)); if (i >= 0) break; }
    if (i < 0) for (const nm of names) { if (norm(nm).length < 3) continue; i = H.findIndex((h, j) => h.includes(norm(nm)) && !Object.values(ix).includes(j)); if (i >= 0) break; }
    if (i >= 0) ix[k] = i;
  }
  // 합쳐 쓰는 수수료 칸 (여러 개일 수 있어요)
  ix.taxes = H.map((h, j) => (NAMES.tax.some((nm) => h.includes(norm(nm))) && j !== ix.fee ? j : -1)).filter((j) => j >= 0);
  return ix;
}
function findHeader(rows, need) {
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const ix = mapHeader(rows[i]);
    if (need.every((k) => ix[k] != null)) return { at: i, ix, two: false };
    // 칸 이름이 두 줄로 나뉜 경우
    if (rows[i + 1]) {
      const merged = rows[i].map((c, j) => (c || '') + ' ' + ((rows[i + 1] || [])[j] || ''));
      const both = rows[i].map((c, j) => [c, (rows[i + 1] || [])[j]]);
      const ix2 = mapHeader(both.map((x) => x[1] || x[0]));
      const ix1 = mapHeader(both.map((x) => x[0] || x[1]));
      const ixm = { ...ix1 };
      for (const k of Object.keys(ix2)) if (ixm[k] == null) ixm[k] = ix2[k];
      if (need.every((k) => ixm[k] != null)) return { at: i + 1, ix: ixm, two: true, merged };
    }
  }
  return null;
}
const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/[,$₩원\s]/g, '')); return Number.isFinite(n) ? n : null; };
function toDate(v) {
  let s = String(v || '').trim();
  if (/^\d{5}(\.\d+)?$/.test(s)) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86400000); return d.toISOString().slice(0, 10); }
  s = s.replace(/[년월]/g, '-').replace(/일/g, '').replace(/[./]/g, '-').replace(/\s.*$/, '');
  if (/^\d{8}$/.test(s)) s = s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6);
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  return m ? m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0') : null;
}
function toTicker(v) {
  let s = String(v || '').trim().toUpperCase();
  s = s.replace(/^(NAS|NYS|NYSE|AMS|AMEX|NASDAQ|US)[\s:]+/, '').trim();
  if (/\s/.test(s)) return null;
  if (/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(s)) return { isin: s };
  s = s.replace(/\.(US|O|N|K)$/, '');
  return /^[A-Z][A-Z0-9.\-]{0,9}$/.test(s) ? { t: s.replace(/\//g, '.') } : null;
}

// 거래내역 → 매매 기록 후보
function parseTrades(buf, name) {
  const rows = readTable(buf, name);
  const h = findHeader(rows, ['date', 'side', 'qty', 'price']);
  if (!h) throw new Error('파일에서 체결일자·매매구분·수량·단가 칸을 찾지 못했어요. 칸 이름을 알려 주시면 맞춰 드릴게요.');
  const ix = h.ix, out = [], skipped = [];
  for (let r = h.at + 1; r < rows.length; r++) {
    const c = rows[r]; if (!c || !c.some((x) => String(x).trim())) continue;
    const g = (k) => (ix[k] != null ? c[ix[k]] : '');
    const date = toDate(g('date')), sideRaw = String(g('side'));
    const side = /매수|buy/i.test(sideRaw) ? 'buy' : /매도|sell/i.test(sideRaw) ? 'sell' : null;
    const qty = num(g('qty')), price = num(g('price'));
    const tk = toTicker(g('ticker')) || toTicker(g('name'));
    if (!date || !side || !(qty > 0) || !(price > 0)) { if (date || side) skipped.push({ row: r + 1, why: '날짜·구분·수량·단가 중 빈 칸' }); continue; }
    if (!tk || !tk.t) { skipped.push({ row: r + 1, why: '종목 티커를 알 수 없어요 (' + (g('ticker') || g('name')) + ')' }); continue; }
    let fee = num(g('fee')) || 0; for (const j of ix.taxes) fee += num(c[j]) || 0;
    const fx = num(g('fx'));
    out.push({ date, settle: toDate(g('settle')) || '', ticker: tk.t, side, qty, price, fee: +fee.toFixed(4), fx: fx && fx > 100 ? fx : null, src: 'kiwoom', memo: '' });
  }
  return { trades: out, skipped, header: rows[h.at - (h.two ? 1 : 0)], found: Object.keys(ix).filter((k) => k !== 'taxes' && ix[k] != null) };
}
// 잔고 → { TICKER: 수량 }
function parseHoldings(buf, name) {
  const rows = readTable(buf, name);
  const h = findHeader(rows, ['ticker', 'hold']) || findHeader(rows, ['name', 'hold']) || findHeader(rows, ['ticker', 'qty']) || findHeader(rows, ['name', 'qty']);
  if (!h) throw new Error('잔고 파일에서 종목과 보유수량 칸을 찾지 못했어요.');
  const qi = h.ix.hold != null ? h.ix.hold : h.ix.qty, out = {};
  for (let r = h.at + 1; r < rows.length; r++) {
    const c = rows[r] || []; const tk = toTicker(c[h.ix.ticker]) || toTicker(c[h.ix.name]); const q = num(c[qi]);
    if (tk && tk.t && q != null) out[tk.t] = (out[tk.t] || 0) + q;
  }
  return out;
}
const tradeKey = (t) => [t.date, t.ticker, t.side, +(+t.qty).toFixed(6), (+t.price).toFixed(4)].join('|');

module.exports = { readTable, parseTrades, parseHoldings, tradeKey, toDate, toTicker, NAMES };
