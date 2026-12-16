// Claude 뉴스 정리 — 앱과 예약 작업(Claude)이 데이터 폴더의 파일 두 개로 주고받아요.
//  claude-request.json : 앱이 써요. 정리할 종목과 ‘다시 확인할지’ 판단 결과, 기준.
//  claude-news.json    : Claude 예약 작업이 써요. 종목별 악재·호재·앞으로 볼 일정·출처.
// 앱은 claude-news.json을 읽기만 하고, 내용은 화면에 글자로만 보여줘요(HTML로 넣지 않아요).
const fs = require('fs');
const path = require('path');

const REQ = 'claude-request.json', OUT = 'claude-news.json', FLAGS = 'screen-flags.json';
const TK = /^[A-Z0-9][A-Z0-9.\-]{0,11}$/;
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } };
const str = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n) : '');
const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');
const url = (u) => { const s = str(u, 500); return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : ''; };
const pts = (a) => (Array.isArray(a) ? a.slice(0, 6).map((x) => ({ h: str(x && x.h, 120), p: str(x && x.p, 400), d: day(x && x.d) })).filter((x) => x.h || x.p) : []);

function cleanItem(v) {
  const o = {
    at: day(v.at), checked: day(v.checked) || day(v.at), px: Number.isFinite(+v.px) && +v.px > 0 ? +v.px : null,
    summary: str(v.summary, 160), down: pts(v.down), up: pts(v.up),
    watch: (Array.isArray(v.watch) ? v.watch : []).slice(0, 6).map((x) => ({ d: day(x && x.d), h: str(x && x.h, 120) })).filter((x) => x.h),
    src: (Array.isArray(v.src) ? v.src : []).slice(0, 8).map((x) => ({ n: str(x && x.n, 60) || '출처', u: url(x && x.u) })).filter((x) => x.u),
    note: str(v.note, 200),
    history: (Array.isArray(v.history) ? v.history : []).slice(0, 10).map((x) => ({ at: day(x && x.at), summary: str(x && x.summary, 160), down: pts(x && x.down).slice(0, 3), up: pts(x && x.up).slice(0, 3) })).filter((x) => x.at && x.summary),
  };
  return o.at ? o : null;
}
// 예약 작업은 드라이브 연결로 파일 내용을 고칠 수 없어서, 실행할 때마다 claude-news-YYYYMMDD-HHMM.json을 새로 만들어요. 가장 최근 것을 읽어요.
const NEWS_RE = /^claude-news-(\d{8}-\d{4,6})\.json$/;
function newsFiles(dir) {
  let L = []; try { L = fs.readdirSync(dir); } catch (e) { return []; }
  const d = L.filter((f) => NEWS_RE.test(f)).sort();
  return L.includes(OUT) ? [OUT].concat(d) : d; // 오래된 것 → 최근 것
}
function parseFile(dir, f) {
  const j = readJson(path.join(dir, f));
  if (!j || typeof j !== 'object' || !j.items || typeof j.items !== 'object') return null;
  const items = {};
  for (const [k, v] of Object.entries(j.items)) { if (!TK.test(k) || !v || typeof v !== 'object') continue; const c = cleanItem(v); if (c) items[k] = c; }
  const run = j.run && typeof j.run === 'object' ? { at: str(j.run.at, 40), done: (Array.isArray(j.run.done) ? j.run.done : []).filter((t) => TK.test(t)).slice(0, 100), note: str(j.run.note, 300) } : null;
  return { items, updated: str(j.updated, 40) || null, run };
}
// 가장 최근 파일을 기본으로 읽고, 거기 없는 종목은 이전 파일(최근 3개)에서 채워요.
// 예약 작업이 이전 정리를 빠뜨리고 저장해도 화면에서 종목이 사라지지 않게 하는 안전장치예요.
function readNews(dir) {
  const files = newsFiles(dir);
  const out = { items: {}, updated: null, run: null, file: null, filled: [] };
  let latest = null;
  for (let i = files.length - 1; i >= 0; i--) { const p = parseFile(dir, files[i]); if (p) { latest = { f: files[i], p, i }; break; } }
  if (!latest) return out;
  Object.assign(out, { items: { ...latest.p.items }, updated: latest.p.updated, run: latest.p.run, file: latest.f });
  for (let i = latest.i - 1; i >= 0; i--) {
    const p = parseFile(dir, files[i]); if (!p) continue;
    for (const [k, v] of Object.entries(p.items)) if (!out.items[k]) { out.items[k] = v; out.filled.push(k); }
  }
  return out;
}
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
// 다시 정리할지: new(정리 없음) · stale(기준 일수 지남) · moved(주가가 기준 % 이상 움직임) · earnings(정리 뒤 실적 발표) · ok
function needOf(n, rules, price, earnDates, today) {
  if (!n) return 'new';
  const base = n.checked || n.at;
  if (daysBetween(base, today) >= rules.days) return 'stale';
  if (n.px && price && Math.abs(price / n.px - 1) * 100 >= rules.movePct) return 'moved';
  if (rules.earnings && (earnDates || []).some((d) => d > base && d <= today)) return 'earnings';
  return 'ok';
}
const ORDER = { new: 0, earnings: 1, moved: 2, stale: 3, ok: 9 };
function buildRequest({ dir, prefs, watch, holds, priceOf, earnOf, nameOf, today, atomicWrite }) {
  const P = prefs, rules = { days: P.clDays, movePct: P.clMovePct, earnings: !!P.clEarn, max: P.clMax };
  const flags = (readJson(path.join(dir, FLAGS)) || {}).items || [];
  const map = new Map();
  const add = (t, why, extra) => { t = String(t || '').toUpperCase(); if (!TK.test(t)) return; const x = map.get(t) || { t, why: [] }; if (!x.why.includes(why)) x.why.push(why); Object.assign(x, extra || {}); map.set(t, x); };
  if (P.clDown) for (const f of flags) add(f.t, '스크리너 하락', { name: str(f.n, 80) || undefined, screen: { ret: f.r, drawdown: f.d, peak: str(f.pk, 10) } });
  if (P.clHold) for (const t of holds || []) add(t, '보유');
  if (P.clWatch) for (const t of watch || []) add(t, '관심');
  const news = readNews(dir);
  const items = [...map.values()].map((x) => {
    const pr = priceOf(x.t), n = news.items[x.t] || null;
    const need = needOf(n, rules, pr && pr.close, earnOf(x.t), today);
    return { t: x.t, name: x.name || nameOf(x.t) || null, why: x.why, need, price: pr || null, screen: x.screen || null, last: n ? { at: n.at, checked: n.checked, px: n.px } : null };
  }).sort((a, b) => ORDER[a.need] - ORDER[b.need] || (a.why.includes('스크리너 하락') ? -1 : 0) - (b.why.includes('스크리너 하락') ? -1 : 0) || a.t.localeCompare(b.t));
  const counts = { all: items.length }; for (const k of Object.keys(ORDER)) counts[k] = items.filter((x) => x.need === k).length;
  const req = { version: 1, app: 'stock-paper-trader', updated: new Date().toISOString(), today, enabled: !!(P.clDown || P.clWatch || P.clHold), rules, counts, output: 'claude-news-YYYYMMDD-HHMM.json (KST, 실행마다 새 파일)', items };
  atomicWrite(path.join(dir, REQ), JSON.stringify(req, null, 2));
  return { counts, rules, updated: req.updated };
}
function saveFlags(dir, list, mode, atomicWrite) {
  const items = (Array.isArray(list) ? list : []).slice(0, 300).map((x) => ({ t: String(x && x.t || '').toUpperCase(), n: str(x && x.n, 80), r: Number.isFinite(+x.r) ? +x.r : null, d: Number.isFinite(+x.d) ? +x.d : null, pk: str(x && x.pk, 10) })).filter((x) => TK.test(x.t));
  atomicWrite(path.join(dir, FLAGS), JSON.stringify({ updated: new Date().toISOString(), mode: str(mode, 8), items }, null, 2));
  return items.length;
}
function status(dir) {
  const r = readJson(path.join(dir, REQ));
  // 뉴스 탭: 종목별 대상(보유·관심·스크리너 하락)·다시 정리할지·최근 종가
  const items = r && Array.isArray(r.items) ? r.items.filter((x) => x && TK.test(x.t)).map((x) => ({ t: x.t, name: str(x.name, 80) || null, why: (Array.isArray(x.why) ? x.why : []).map((w) => str(w, 20)).slice(0, 4), need: str(x.need, 10), price: x.price && +x.price.close > 0 ? { date: day(x.price.date), close: +x.price.close } : null })) : [];
  return { req: r ? { updated: r.updated, counts: r.counts || {}, rules: r.rules || null, items } : null };
}
module.exports = { REQ, OUT, FLAGS, readNews, buildRequest, saveFlags, status, needOf, cleanItem };
