// 모든 화면 공통: 상단 메뉴, 자동 갱신 상태, 업데이트 알림, Ctrl+K 종목 검색, 작은 도우미 함수
(function () {
  // 색 방식: kr(빨강 상승·파랑 하락, 기본) | us(초록 상승·빨강 하락)
try { document.documentElement.dataset.color = localStorage.getItem('colorMode') === 'us' ? 'us' : 'kr'; } catch (e) { /* 기본 */ }
const PAGES = [['today', '오늘'], ['market', '시장'], ['watch', '관심'], ['trade', '매매'], ['backtester', '백테스터'], ['screener', '스크리너'], ['news', '뉴스'], ['data', '데이터'], ['notes', '노트'], ['settings', '설정']];
  const page = location.pathname.split('/').pop().replace('.html', '');
  const nav = document.getElementById('appnav');
  const U = (window.U = {});
  U.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  U.clean = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  // ---------- 종목 선정 기준 (추천·종목 상세·관심 탭 공통) ----------
  // r: 추천 결과 {v, sc, pass, known, res:[{id, a, rl:[[조건, true|false|null, 값]]}]}
  let RXA = false; try { RXA = localStorage.getItem('bt_rxall') === '1'; } catch (e) { /* 기본: 접기 */ }
  const RXO = new Set();
  U.critView = (r, o = {}) => {
    const key = o.key || '';
    if (!r || !r.res) return '';
    const head = `<div class="rxbar"><span>${o.title === false ? '' : '<b>종목 선정 기준</b> '}${r.v ? `<span class="vb ${U.esc(r.v[1] || '')}">${U.esc(r.v[0])}</span> ` : ''}<span class="mut">통과율 ${r.sc == null ? '–' : Math.round(r.sc * 100) + '%'} (${r.pass}/${r.known})${o.at ? ` · ${U.esc(String(o.at).slice(0, 16).replace('T', ' '))} 백테스터 탭 분석` : ''}</span></span><button type="button" class="sm rxall" data-rxall="1">${RXA ? '모든 조건 접기' : '모든 조건 펼치기'}</button></div>`;
    const old = r.res.some((z) => !z.rl);
    const body = r.res.map((z) => {
      const k = key + '|' + z.id, ex = RXA ? !RXO.has(k) : RXO.has(k);
      if (!z.rl) return `<div class="cb ex"><div class="rxh nt">${U.esc(z.a)} ${z.p}/${z.kn}${z.un ? ` (판단 불가 ${z.un})` : ''}</div>${(z.bad || []).map((x) => `<div class="x">✕ ${U.esc(x)}</div>`).join('')}${z.all ? '<div class="ok">✓ 모두 통과</div>' : ''}</div>`;
      const kn = z.rl.filter((q) => q[1] != null).length, p = z.rl.filter((q) => q[1] === true).length, un = z.rl.length - kn;
      const line = (q) => { const vs = q[2] ? ` <span class="rv">· ${U.esc(q[2])}</span>` : ''; return q[1] === true ? `<div class="ok okl">✓ ${U.esc(q[0])}${vs}</div>` : q[1] === false ? `<div class="x">✕ ${U.esc(q[0])}${vs}</div>` : `<div class="u">– ${U.esc(q[0])}${kn ? '' : ' (재무 데이터 없음)'}</div>`; };
      return `<div class="cb${ex ? ' ex' : ''}" data-rk="${U.esc(k)}"><button type="button" class="rxh">${U.esc(z.a)} ${p}/${kn}${un ? ` (판단 불가 ${un})` : ''}</button>${z.rl.map(line).join('')}${p ? `<button type="button" class="rxmore">통과 ${p}개 보기 ▸</button>` : ''}</div>`;
    }).join('');
    return `<div class="crit">${head}<div class="detg">${body}</div>${old ? '<p class="note" style="margin-top:6px">조건별 값은 백테스터 탭에서 한 번 더 분석하면 보여요.</p>' : ''}</div>`;
  };
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('.crit [data-rxall], .crit .rxh, .crit .rxmore');
    if (!t || t.classList.contains('nt')) return;
    e.stopPropagation(); e.preventDefault();
    if (t.dataset.rxall) {
      RXA = !RXA; RXO.clear(); try { localStorage.setItem('bt_rxall', RXA ? '1' : '0'); } catch (x) { /* none */ }
      document.querySelectorAll('.crit .cb[data-rk]').forEach((b) => b.classList.toggle('ex', RXA));
      document.querySelectorAll('.crit [data-rxall]').forEach((b) => { b.textContent = RXA ? '모든 조건 접기' : '모든 조건 펼치기'; });
      return;
    }
    const b = t.closest('.cb'); if (!b || !b.dataset.rk) return;
    const k = b.dataset.rk; RXO.has(k) ? RXO.delete(k) : RXO.add(k);
    b.classList.toggle('ex');
  }, true);

  // ---------- 노트 ----------
  // 섹터(한글) → 섹터 ETF
  U.SECTOR_ETF = { 정보기술: 'XLK', 커뮤니케이션: 'XLC', 경기소비재: 'XLY', 필수소비재: 'XLP', 금융: 'XLF', 헬스케어: 'XLV', 산업재: 'XLI', 에너지: 'XLE', 소재: 'XLB', 부동산: 'XLRE', 유틸리티: 'XLU' };
  // keys 중 하나라도 노트의 연결·태그와 같으면 관련 노트 (대소문자 무시)
  U.notesFor = (list, keys) => { const K = new Set((keys || []).filter(Boolean).map((k) => String(k).toUpperCase())); return (list || []).filter((n) => (n.links || []).concat(n.tags || []).some((x) => K.has(String(x).toUpperCase()))); };
  // 가벼운 마크다운: # 제목, - 목록, 1. 목록, | 표 |, **굵게**, *기울임*, `코드`, [글](https://주소), ---
  U.md = (src) => {
    const inl = (t) => U.esc(t)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
      .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, (m, a, u) => `<a href="#" data-ext="${u}">${a}</a>`);
    const L = String(src || '').replace(/\r\n/g, '\n').split('\n'); let o = '', i = 0;
    const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    while (i < L.length) {
      const l = L[i];
      if (!l.trim()) { i++; continue; }
      let m;
      if ((m = l.match(/^(#{1,4})\s+(.*)$/))) { const h = Math.min(6, m[1].length + 2); o += `<h${h}>${inl(m[2])}</h${h}>`; i++; continue; }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { o += '<hr>'; i++; continue; }
      if (/^\s*\|/.test(l) && L[i + 1] && /^\s*\|?\s*:?-{2,}/.test(L[i + 1])) {
        const head = cells(l); i += 2; const rows = [];
        while (i < L.length && /^\s*\|/.test(L[i])) rows.push(cells(L[i++]));
        o += `<div class="scroll"><table class="t"><thead><tr>${head.map((c) => `<th>${inl(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inl(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; continue;
      }
      if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
        const ol = /^\s*\d/.test(l), it = [];
        while (i < L.length && /^\s*([-*•]|\d+[.)])\s+/.test(L[i])) { let t = L[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, ''); while (i < L.length && /^\s{2,}\S/.test(L[i]) && !/^\s*([-*•]|\d+[.)])\s+/.test(L[i])) t += ' ' + L[i++].trim(); it.push(t); }
        o += `<${ol ? 'ol' : 'ul'}>${it.map((t) => `<li>${inl(t)}</li>`).join('')}</${ol ? 'ol' : 'ul'}>`; continue;
      }
      const p = []; while (i < L.length && L[i].trim() && !/^(#{1,4}\s|\s*([-*•]|\d+[.)])\s+|\s*\|)/.test(L[i])) p.push(L[i++]);
      if (!p.length) { o += `<p>${inl(L[i++])}</p>`; continue; }
      o += `<p>${p.map(inl).join('<br>')}</p>`;
    }
    return o;
  };
  document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[data-ext]'); if (!a) return; e.preventDefault(); if (window.api && window.api.openExternal) window.api.openExternal(a.dataset.ext); });

  // ---------- 통화 (상단 USD | KRW) ----------
  U.FX = null; // {date, rate}
  U.ccy = () => { try { return localStorage.getItem('ccy') === 'KRW' ? 'KRW' : 'USD'; } catch (e) { return 'USD'; } };
  U.isKrw = () => U.ccy() === 'KRW' && U.FX && U.FX.rate > 0;
  // 달러 그대로 (주문가·체결가처럼 키움에 그대로 넣는 값)
  U.usdRaw = (v, d = 2) => (v == null || !isFinite(v) ? '–' : (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
  // 선택한 통화로 (KRW면 최신 환율로 환산)
  U.usd = (v, d = 2) => (U.isKrw() && v != null && isFinite(v) ? U.krw(v * U.FX.rate) : U.usdRaw(v, d));
  U.usd0 = (v) => U.usd(v, 0);
  U.short = (v) => { if (v == null || !isFinite(v)) return '–'; if (!U.isKrw()) return U.usdRaw(v, 0); const k = v * U.FX.rate, a = Math.abs(k), sg = k < 0 ? '−' : ''; return a >= 1e12 ? sg + '₩' + (a / 1e12).toFixed(2) + '조' : a >= 1e8 ? sg + '₩' + (a / 1e8).toFixed(2) + '억' : a >= 1e4 ? sg + '₩' + (a / 1e4).toFixed(a >= 1e6 ? 0 : 1) + '만' : U.krw(k); };
  U.cur = () => (U.isKrw() ? '₩' : '$');
  U.sgn = (v, f) => (v == null || !isFinite(v) ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + f(Math.abs(v)));
  U.usdS = (v, d = 0) => (U.isKrw() && v != null && isFinite(v) ? U.sgn(v * U.FX.rate, (x) => '₩' + Math.round(x).toLocaleString('ko-KR')) : U.sgn(v, (x) => '$' + x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })));
  U.shortS = (v) => (v == null || !isFinite(v) ? '–' : (v > 0 ? '+' : '') + U.short(v));
  // 숫자를 3자리마다 콤마로 (소수 d자리)
  U.num = (v, d = 0) => (v == null || !isFinite(v) ? '–' : (+v).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d }));
  // 금액 입력칸(data-money): 화면에는 1,000,000처럼 콤마를 넣고, 코드에서 읽는 .value는 콤마 없는 숫자로 돌려줘요
  (() => {
    const D = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    const strip = (s) => String(s == null ? '' : s).replace(/,/g, '');
    const fmt = (s) => { s = strip(s).replace(/[^\d.]/g, ''); const i = s.indexOf('.'); if (i >= 0) s = s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, ''); const [a, b] = s.split('.'); const ia = a.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ','); return b != null ? ia + '.' + b : ia; };
    const up = (el) => {
      if (el.__money) return; el.__money = true;
      el.type = 'text'; el.inputMode = 'decimal'; el.autocomplete = 'off'; el.spellcheck = false;
      const raw = D.get.call(el);
      Object.defineProperty(el, 'value', { configurable: true, get() { return strip(D.get.call(el)); }, set(v) { const t = v == null || v === '' ? '' : (typeof v === 'number' && isFinite(v) ? String(+v.toFixed(6)) : String(v)); D.set.call(el, fmt(t)); } });
      el.value = raw;
      el.addEventListener('input', () => {
        const cur = D.get.call(el), pos = el.selectionStart == null ? cur.length : el.selectionStart, digits = cur.slice(0, pos).replace(/[^\d.]/g, '').length, nx = fmt(cur);
        if (nx === cur) return; D.set.call(el, nx);
        let k = 0, p = 0; while (p < nx.length && k < digits) { if (/[\d.]/.test(nx[p])) k++; p++; }
        try { el.setSelectionRange(p, p); } catch (e) { /* 일부 입력칸은 커서 위치를 못 바꿔요 */ }
      }, true);
    };
    const scan = (root) => { if (!root || !root.querySelectorAll) return; if (root.matches && root.matches('input[data-money]')) up(root); root.querySelectorAll('input[data-money]').forEach(up); };
    U.moneyScan = scan;
    const start = () => { scan(document.body); new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(scan))).observe(document.body, { childList: true, subtree: true }); };
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  })();
  // Claude 뉴스 정리: 악재(▼)·호재(▲)·앞으로 볼 일정·출처. 글자는 모두 esc로 넣어요
  U.clNews = (n, o = {}) => {
    if (!n) return '';
    const E = U.esc, d5 = (s) => (s ? String(s).slice(5) : '');
    const li = (a) => a.map((x) => `<li>${x.h ? `<b>${E(x.h)}</b>` : ''}${x.h && x.p ? ' — ' : ''}${E(x.p || '')}${x.d ? ` <span class="mut">(${E(d5(x.d))})</span>` : ''}</li>`).join('');
    const col = (cls, t, a) => (a && a.length ? `<div class="cln-${cls}"><div class="cln-h">${t}</div><ul>${li(o.short ? a.slice(0, 2) : a)}</ul></div>` : '');
    const hist = !o.short && n.history && n.history.length ? `<details class="cln-old"><summary>지난 정리 ${n.history.length}개</summary>${n.history.map((h) => `<div><span class="mut">${E(h.at)}</span> ${E(h.summary)}</div>`).join('')}</details>` : '';
    return `<div class="cln">${n.summary && !o.noSum ? `<p class="cln-s">${E(n.summary)}</p>` : ''}<div class="cln-cols">${col('dn', '▼ 악재 · 내린 이유', n.down)}${col('up', '▲ 호재 · 오를 수 있는 이유', n.up)}</div>
      ${!o.short && n.watch && n.watch.length ? `<div class="cln-w"><span class="cln-h">앞으로 볼 일정</span> ${n.watch.map((w) => `<span class="c h">${w.d ? E(d5(w.d)) + ' ' : ''}${E(w.h)}</span>`).join(' ')}</div>` : ''}
      <div class="cln-src">${n.src && n.src.length ? '출처: ' + n.src.slice(0, o.short ? 3 : 8).map((s) => `<a href="#" data-ext="${E(s.u)}">${E(s.n)}</a>`).join(' · ') + ' · ' : ''}Claude 정리 ${E(d5(n.at))}${n.checked && n.checked !== n.at ? ` · 다시 확인 ${E(d5(n.checked))}` : ''}${n.note ? ` · ${E(n.note)}` : ''}</div>${hist}</div>`;
  };
  U.krw = (v) => (v == null || !isFinite(v) ? '–' : (v < 0 ? '−₩' : '₩') + Math.round(Math.abs(v)).toLocaleString('ko-KR'));
  // 날짜별 환율: 지난 기록은 그날 환율로. U.fxLoad(날짜들)로 받아 두면 U.usdAt이 써요
  U.fxd = U.fxd || {};
  U.fxLoad = async (dates) => {
    const need = [...new Set((dates || []).filter((d) => d && !(d in U.fxd)))];
    if (!need.length || !window.api || !window.api.trPrices) return false;
    try { const r = await window.api.trPrices([], null, need); need.forEach((d) => { U.fxd[d] = (r && r.fxd && r.fxd[d]) || null; }); return true; } catch (e) { return false; }
  };
  U.rateAt = (d, fx) => fx || (d && U.fxd[d]) || (U.FX && U.FX.rate) || null;
  // 지난 금액: 원화면 ‘₩ (작게 $)’, 달러면 $
  U.usdAt = (v, d, fx, dg = 2) => { if (v == null || !isFinite(v)) return '–'; const r = U.rateAt(d, fx); return U.isKrw() && r ? `${U.krw(v * r)} <span class="mut" style="font-size:.85em">(${U.usdRaw(v, dg)})</span>` : U.usdRaw(v, dg); };
  // 지금 금액(최신 환율)인데 달러도 함께 보여 줄 때
  U.usdNow = (v, dg = 2) => U.usdAt(v, null, null, dg);
  // 키움에 그대로 넣는 가격(지정가·손절가): 달러 그대로, 원화면 옆에 ≈₩
  U.px = (v, dg = 2) => (v == null || !isFinite(v) ? '–' : U.isKrw() && U.FX && U.FX.rate ? `${U.usdRaw(v, dg)} <span class="mut" style="font-size:.85em">(≈${U.krw(v * U.FX.rate)})</span>` : U.usdRaw(v, dg));
  // 큰 금액(매출·이익): 원화면 조·억, 달러면 B·M
  U.big = (v) => { if (v == null || !isFinite(v)) return '–'; const sg = v < 0 ? '−' : ''; if (U.isKrw() && U.FX && U.FX.rate) { const k = Math.abs(v) * U.FX.rate; return sg + '₩' + (k >= 1e12 ? (k / 1e12).toFixed(1) + '조' : k >= 1e8 ? Math.round(k / 1e8).toLocaleString('ko-KR') + '억' : Math.round(k / 1e4).toLocaleString('ko-KR') + '만'); } const a = Math.abs(v); return sg + '$' + (a >= 1e9 ? (a / 1e9).toFixed(1) + 'B' : (a / 1e6).toFixed(0) + 'M'); };
  U.pct = (v, d = 1) => U.sgn(v, (x) => (x * 100).toFixed(d) + '%');
  // 등락 표시: ▲ 빨강(상승) · ▼ 파랑(하락), 색을 못 봐도 알 수 있게 기호를 같이 써요
  U.chg = (v, d = 1) => (v == null || !isFinite(v) ? '–' : (v > 0 ? '▲ ' : v < 0 ? '▼ ' : '') + (Math.abs(v) * 100).toFixed(d) + '%');
  // 고점 대비 (v0.2.43): d=날짜 배열, c=종가 배열(같은 길이). 1년 최고와 보관 데이터 전체(최대 5년) 최고를 봐요.
  U.DD_STAGE = [[-0.05, '고점 근처'], [-0.10, '소폭 조정'], [-0.20, '조정'], [-0.35, '약세'], [-Infinity, '큰 폭 하락']];
  U.dd = (d, c) => {
    if (!d || !c || c.length < 2) return null;
    const N = c.length, last = c[N - 1], ld = d[N - 1], t = new Date(ld + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - 365);
    const from = t.toISOString().slice(0, 10);
    let hi = -Infinity, hiI = -1, hiA = -Infinity, hiAI = -1;
    for (let i = 0; i < N; i++) { const v = c[i]; if (v == null || !isFinite(v)) continue; if (v >= hiA) { hiA = v; hiAI = i; } if (d[i] >= from && v >= hi) { hi = v; hiI = i; } }
    if (hiI < 0 || !(hi > 0)) return null;
    const pct = last / hi - 1, days = Math.round((Date.parse(ld + 'T00:00:00Z') - Date.parse(d[hiI] + 'T00:00:00Z')) / 864e5);
    const stage = U.DD_STAGE.find(([k]) => pct >= k)[1];
    const o = { pct, hi, hiDate: d[hiI], days, need: pct < 0 ? hi / last - 1 : 0, stage, first: d[0] };
    if (hiAI >= 0 && d[hiAI] < from && hiA > hi) { o.hiAll = hiA; o.hiAllDate = d[hiAI]; o.pctAll = last / hiA - 1; }
    return o;
  };
  U.ddDays = (n) => (n <= 0 ? '오늘' : n + '일 전');
  U.cls = (v) => (v == null || !isFinite(v) ? '' : v > 0 ? 'up' : v < 0 ? 'dn' : '');
  U.SIG = { buy: '매수', sell: '매도', hold: '보유', wait: '관망' };
  U.STN = { ma: '이동평균', rsi: 'RSI', bb: '볼린저', macd: 'MACD', mom: '모멘텀' };
  U.sg = (s) => `<span class="c ${s}">${U.SIG[s] || '–'}</span>`;
  U.tk = (t) => `<a class="tk" href="stock.html?t=${encodeURIComponent(t)}">${U.esc(t)}</a>`;
  U.kwFrac = (m) => m && m.app > m.kiwoom && m.app - m.kiwoom < 1 && Math.floor(m.app + 1e-9) === Math.round(m.kiwoom);
  U.kwMis = (l) => (l && l.mismatch ? l.mismatch.filter((m) => !U.kwFrac(m)) : l ? l.mismatch : null);
  U.qty = (q) => (q == null ? '–' : +(+q).toFixed(4) + '주');
  U.REASONS = ['이동평균', 'RSI', '볼린저', 'MACD', '모멘텀', '미너비니', '오닐', '그레이엄', '린치', '그린블라트', '터틀', '안토나치', '직접 판단'];
  U.BOOK_TAG = { minervini: '미너비니', oneil: '오닐', graham: '그레이엄', lynch: '린치', greenblatt: '그린블라트', turtle: '터틀', antonacci: '안토나치' };
  // 백테스터 탭이 계산해 둔 종목 선정 기준 결과 (같은 앱 안에서 공유)
  // 추천 결과: 앱이 저장한 rec.json을 먼저, 없으면 이 PC에 남은 값
  U._REC = null;
  U.recAll = () => { if (U._REC) return U._REC; try { return JSON.parse(localStorage.getItem('rec_cache') || 'null'); } catch (e) { return null; } };
  U.rec = (t) => { const c = U.recAll(); return c && c.out ? { at: c.at, books: c.books, r: c.out[t] || null } : null; };
  U.recLoad = async () => { try { const r = await window.api.recGet(); if (r && r.out) { U._REC = r; try { localStorage.setItem('rec_cache', JSON.stringify(r)); } catch (e) { /* 용량 */ } } } catch (e) { /* none */ } document.dispatchEvent(new Event('recready')); };
  if (window.api && window.api.recGet) { U.recLoad(); if (window.api.onRecChanged) window.api.onRecChanged(() => U.recLoad()); }
  // 오늘 기준으로 미리 체크할 매매 이유: 켜진 매수 신호 + 규칙을 모두 통과한 책
  U.autoReasons = (t, signals) => {
    const out = [];
    if (signals) for (const k of ['ma', 'rsi', 'bb', 'macd', 'mom']) if (signals[k] === 'buy') out.push(U.STN[k]);
    const c = U.rec(t);
    if (c && c.r) for (const z of c.r.res || []) if (z.all && U.BOOK_TAG[z.id]) out.push(U.BOOK_TAG[z.id]);
    return out;
  };
  // 4개 전략 설명 (관심 탭·백테스터 탭 공통)
  // 지금 쓰는 전략 숫자 (기본 숫자 또는 백테스터에서 바꾼 내 숫자). 화면이 받은 sigInfo로 U.setSig(info)
  // tf = 200일 추세 필터(1 켬). mom = 모멘텀 순위 (lb 지난 거래일 수익률로 줄 세워 top종목, reb거래일마다 교체)
  U.SIGD = { ma: { short: 20, long: 60, tf: 0 }, rsi: { n: 14, lo: 30, hi: 70, tf: 0 }, bb: { n: 20, k: 2, tf: 0 }, macd: { f: 12, s: 26, g: 9, tf: 0 }, mom: { lb: 126, top: 3, reb: 21, tf: 0 } };
  U.SIGP = U.SIGD; U.SIGI = null;
  U.setSig = (info) => { U.SIGI = info || null; U.SIGP = (info && info.P) || U.SIGD; };
  U.sigNums = (P, st) => { P = P || U.SIGP; const x = P[st] || U.SIGD[st]; return (st === 'ma' ? `${x.short}·${x.long}` : st === 'rsi' ? `${x.n}·${x.lo}·${x.hi}` : st === 'bb' ? `${x.n}·${x.k}` : st === 'mom' ? `${x.lb}일·${x.top}종목·${x.reb}일마다` : `${x.f}·${x.s}·${x.g}`) + (x.tf ? ' +200일 필터' : ''); };
  U.sigNote = () => `${U.SIGI && U.SIGI.mode === 'mine' ? '내 숫자' : '기본 숫자'} (${U.sigLine()}) · 메뉴 바에서 바꿔요`;
  U.sigLine = (P) => ['ma', 'rsi', 'bb', 'macd', 'mom'].filter((k) => !P || P[k]).map((k) => `${U.STN[k]} ${U.sigNums(P, k)}`).join(' · ');
  Object.defineProperty(U, 'STRAT_TIP', { get: () => { const P = U.SIGP; return { ma: `${P.ma.short}일 평균이 ${P.ma.long}일 평균 위로 올라서면 매수, 아래로 내려가면 매도`, rsi: `${P.rsi.n}일 RSI가 ${P.rsi.lo} 아래로 떨어지면 매수, ${P.rsi.hi} 위로 오르면 매도`, bb: `종가가 아래 밴드 밑이면 매수, 가운데 선(${P.bb.n}일 평균) 위로 돌아오면 매도`, macd: 'MACD선이 시그널선 위로 올라서면 매수, 아래로 내려가면 매도', mom: `${(P.mom || U.SIGD.mom).reb}거래일마다 최근 ${(P.mom || U.SIGD.mom).lb}거래일 수익률 상위 ${(P.mom || U.SIGD.mom).top}종목을 보유` }; } });
  // 전략 숫자 모드 (상단 ‘기본 숫자 | 내 숫자’). 보관함 폴더 prefs.json에 저장돼서 두 컴퓨터·알림이 같이 써요
  U.sigMode = () => { try { return localStorage.getItem('sigp') === 'mine' ? 'mine' : 'default'; } catch (e) { return 'default'; } };
  U.STRAT_HELP = () => { const P = { ...U.SIGD, ...U.SIGP }; return `<details class="shelp"><summary>전략 설명</summary><div class="shelp-b">
<p class="note" style="margin:0 0 10px">신호는 전날 종가로 계산하고, 매수·매도는 <b>다음 거래일 시가 주문</b>이에요. 보유 = 산 뒤 팔 신호가 아직 없는 상태, 관망 = 가지고 있지 않고 살 신호도 없는 상태예요. 숫자는 ${U.SIGI && U.SIGI.mode === 'mine' ? '백테스터에서 바꾼 내 숫자' : '앱의 기본 숫자'}예요.</p>
<div class="shelp-g">
<div><b>이동평균 교차</b> <small>${P.ma.short}일 · ${P.ma.long}일 · 추세 따라가기</small><div><span class="c buy">매수</span> 최근 ${P.ma.short}일 평균 가격이 ${P.ma.long}일 평균 위로 올라설 때 (골든크로스)</div><div><span class="c sell">매도</span> ${P.ma.short}일 평균이 ${P.ma.long}일 평균 아래로 내려갈 때 (데드크로스)</div><div class="mut">잘 맞는 장: 한 방향으로 길게 오르는 장 · 약점: 옆으로 오르내리는 장에서 자주 속고, 신호가 늦어요</div></div>
<div><b>RSI 과매도·과매수</b> <small>${P.rsi.n}일 · ${P.rsi.lo}/${P.rsi.hi} · 반대로 사고팔기</small><div><span class="c buy">매수</span> 최근 ${P.rsi.n}일 오른 폭과 내린 폭으로 계산한 RSI(0~100)가 ${P.rsi.lo} 아래로 떨어질 때 — 너무 많이 빠졌다고 봐요</div><div><span class="c sell">매도</span> RSI가 ${P.rsi.hi} 위로 올라갈 때 — 너무 많이 올랐다고 봐요</div><div class="mut">잘 맞는 장: 일정한 범위 안에서 오르내리는 장 · 약점: 강하게 떨어지는 장에서는 더 빠지고, 강하게 오르는 장에서는 너무 일찍 팔아요</div></div>
<div><b>볼린저 밴드 역추세</b> <small>${P.bb.n}일 · ${P.bb.k}배 · 평균으로 돌아오기</small><div><span class="c buy">매수</span> 종가가 아래 밴드(${P.bb.n}일 평균 − 표준편차 ${P.bb.k}배) 밑으로 내려갈 때</div><div><span class="c sell">매도</span> 종가가 가운데 선(${P.bb.n}일 평균) 위로 돌아올 때</div><div class="mut">잘 맞는 장: 출렁이다 평균으로 돌아오는 장 · 약점: 나쁜 소식으로 계속 빠지는 종목을 일찍 사고, 큰 상승은 중간에 팔아요</div></div>
<div><b>MACD 교차</b> <small>${P.macd.f} · ${P.macd.s} · ${P.macd.g} · 흐름의 힘</small><div><span class="c buy">매수</span> MACD선(${P.macd.f}일 지수평균 − ${P.macd.s}일 지수평균)이 그 ${P.macd.g}일 평균인 시그널선 위로 올라설 때</div><div><span class="c sell">매도</span> MACD선이 시그널선 아래로 내려갈 때</div><div class="mut">잘 맞는 장: 흐름이 바뀌는 초입 · 약점: 이동평균보다 빠르지만 그만큼 헛신호가 많아요</div></div>
<div><b>모멘텀 순위</b> <small>${P.mom.lb}일 · 상위 ${P.mom.top}종목 · ${P.mom.reb}거래일마다 · 여러 종목 함께</small><div><span class="c buy">매수</span> ${P.mom.reb}거래일마다 분석 대상 종목을 최근 ${P.mom.lb}거래일 수익률로 줄 세워 상위 ${P.mom.top}종목을 사요</div><div><span class="c sell">매도</span> 다음 교체일에 상위 ${P.mom.top}종목에서 빠진 종목을 팔아요</div><div class="mut">잘 맞는 장: 강한 종목이 계속 강한 장 · 약점: 급반전 때 늦게 바꾸고, 종목 수가 적으면(5개 미만) 효과가 작아요. 종목 하나로는 신호를 낼 수 없어 백테스터·전략 최적화·포워드 테스트에서만 써요</div></div>
<div><b>200일 추세 필터</b> <small>전략마다 켜고 끄기</small><div>종가가 200일 이동평균 <b>위</b>일 때만 그 전략의 매수·보유 신호를 따르고, <b>아래</b>로 내려가면 팔고 쉬어요. 다시 올라오면 원래 신호로 돌아가요</div><div class="mut">큰 하락장을 피하는 데 도움이 돼요 · 약점: 200일 데이터가 쌓이기 전에는 사지 않고, 바닥에서 반등할 때 늦게 들어가요</div></div>
</div>
<p class="note" style="margin:10px 0 0">추세를 따라가는 전략(이동평균·MACD)과 반대로 사고파는 전략(RSI·볼린저)은 같은 날 서로 반대 신호를 내는 일이 많아요. 요약이 ‘엇갈림’이면 한쪽 전략만 믿기보다 그 종목의 전략 예상 성적을 같이 보세요.</p></div></details>`; };
  U.sum = (s) => { if (!s) return '–'; const v = Object.values(s), nb = v.filter((x) => x === 'buy').length, ns = v.filter((x) => x === 'sell').length, nh = v.filter((x) => x === 'hold').length; return nb && ns ? '엇갈림' : [nb ? '매수 ' + nb : '', ns ? '매도 ' + ns : '', nh ? '보유 ' + nh : ''].filter(Boolean).join(' · ') || '관망'; };
  U.today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  if (!nav) return;
  nav.innerHTML = '<span class="appname">모의투자 백테스터</span><span class="verbox"><button type="button" class="ver" id="verbtn" hidden></button><button type="button" class="updbtn" id="updbtn" hidden></button></span>' + PAGES.map(([p, l]) => `<a href="${p}.html" data-page="${p}"${p === page || ((page === 'optimize' || page === 'forward') && p === 'backtester') ? ' aria-current="page"' : ''}>${l}</a>`).join('') +
    '<span class="ccy sgp" role="group" aria-label="전략 숫자" id="sgp"><button type="button" data-sigp="default">기본 숫자</button><button type="button" data-sigp="mine">내 숫자</button></span><span class="ccy" role="group" aria-label="통화"><button type="button" data-ccy="USD">USD</button><button type="button" data-ccy="KRW">KRW</button></span><span class="fxr" id="fxr"></span><button type="button" class="qk" id="qkbtn" title="티커 검색">티커 검색 Ctrl+K</button><span class="autost" id="autost"></span>';
  const css = document.createElement('style');
  css.textContent = '.qkbox{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.35);display:flex;align-items:flex-start;justify-content:center;padding-top:12vh}.qkbox>div{background:var(--card);color:var(--ink);border-radius:12px;width:min(520px,92vw);padding:12px;border:.5px solid var(--line)}.qkbox input{width:100%;min-height:42px;font-size:16px;padding:6px 10px;border:.5px solid var(--line2);border-radius:8px;background:var(--card);color:var(--ink)}.qkbox ul{list-style:none;margin:8px 0 0;padding:0;max-height:50vh;overflow:auto}.qkbox li{padding:8px 10px;border-radius:8px;cursor:pointer;display:flex;justify-content:space-between;gap:8px;font-size:14px}.qkbox li[aria-selected=true],.qkbox li:hover{background:var(--neutralbg)}.qkbox li small{color:var(--mut)}.qkbox p{font-size:12px;color:var(--mut);margin:8px 2px 0}' +
    '.shelp{margin-top:12px}.shelp summary{cursor:pointer;font-size:14px;color:var(--mut);min-height:30px}.shelp-b{font-size:14px;padding-top:6px}.shelp-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}.shelp-g>div>div{margin-top:4px}.shelp-g small{font-size:12px;color:var(--mut);font-weight:400}.shelp-g .mut{font-size:13px;color:var(--mut)}.shelp .c{font-size:12px;padding:2px 8px;border-radius:8px;white-space:nowrap;display:inline-block}.shelp .c.buy{background:var(--accbg);color:var(--buy)}.shelp .c.sell{background:var(--dangerbg);color:var(--acc)}' +
    '.appnav .sgp+.ccy{margin-left:8px!important}.appnav .sgp button:disabled{opacity:.45;cursor:default}.appnav .ccy{margin-left:auto;display:inline-flex;border:.5px solid var(--line2);border-radius:8px;overflow:hidden}.appnav .ccy button{border:none;border-radius:0;min-height:30px;padding:2px 10px;font-size:13px;background:transparent;color:var(--ink);cursor:pointer}.appnav .ccy button[aria-pressed=true]{background:var(--ink);color:var(--card)}.appnav .fxr{font-size:12px;color:var(--mut);margin:0 8px;white-space:nowrap}.appnav a .nb{margin-left:5px;font-size:11px;line-height:1;padding:3px 6px;border-radius:9px;background:var(--up);color:#fff;font-weight:500}' +
    '.appnav .verbox{display:inline-flex;align-items:center;gap:6px;margin-right:12px}.appnav .ver{border:.5px solid var(--line2);background:transparent;color:var(--mut);font-size:12px;min-height:26px;padding:2px 8px;border-radius:8px;cursor:pointer;font-variant-numeric:tabular-nums}.appnav .ver:hover{background:var(--neutralbg)}.appnav .updbtn{position:relative;overflow:hidden;border:none;background:var(--link);color:light-dark(#fff,#1c1c1b);font-size:13px;font-weight:500;min-height:28px;padding:3px 12px;border-radius:8px;cursor:pointer;white-space:nowrap}.appnav .updbtn:hover{filter:brightness(1.08)}.appnav .updbtn[disabled]{cursor:default;filter:none}.appnav .updbtn .bar{position:absolute;left:0;top:0;bottom:0;background:rgba(255,255,255,.22);transition:width .3s}.appnav .updbtn span{position:relative}.appnav .updbtn.err{background:var(--warn)}' +
    '.appnav .qk{font-size:13px;color:var(--mut);min-height:32px;padding:2px 10px;border:.5px solid var(--line2);border-radius:8px;background:transparent}.appnav .autost{margin-left:8px;font-size:12px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:36vw}';
  css.textContent += '.crit .rxbar{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin:2px 0 8px;font-size:13px}.crit .detg{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;font-size:13px}.crit .detg div{overflow-wrap:anywhere}.crit .ok{color:var(--up)}.crit .x{color:var(--down)}.crit .u{color:var(--mut)}.crit .vb{display:inline-block;padding:1px 8px;border-radius:6px;font-size:12px;background:var(--neutralbg);color:var(--mut)}.crit .vb.rec{background:var(--upbg);color:var(--up)}.crit .vb.watch{background:var(--linkbg);color:var(--link)}.crit .rv{color:var(--mut)}.crit .rxh{display:block;margin-bottom:2px;border:none;background:none;padding:0;min-height:0;font:inherit;font-weight:500;color:var(--ink);cursor:pointer;text-align:left}.crit .rxh:not(.nt)::after{content:" ▸"}.crit .cb.ex .rxh::after{content:" ▾"}.crit .rxh.nt{cursor:default}.crit .cb:not(.ex) .okl{display:none}.crit .cb.ex .rxmore{display:none}.crit .rxmore{display:block;border:none;background:none;color:var(--mut);padding:0;margin-top:2px;min-height:0;font-size:12px;cursor:pointer}';
  document.head.appendChild(css);
  // ---------- Ctrl+K ----------
  let box = null, cands = null, sel = 0;
  async function openQK() {
    if (box) return;
    if (!cands && window.api && window.api.anSearch) { try { cands = await window.api.anSearch(); } catch (e) { cands = []; } }
    box = document.createElement('div'); box.className = 'qkbox';
    box.innerHTML = '<div role="dialog" aria-label="티커 검색"><input id="qkin" placeholder="티커 입력 (예: MU)" spellcheck="false" autocomplete="off"><ul id="qkl" role="listbox"></ul><p>Enter로 종목 상세 열기 · Esc로 닫기 · 목록에 없는 티커도 입력하면 시세를 받아 열어요</p></div>';
    document.body.appendChild(box);
    const inp = box.querySelector('#qkin'), ul = box.querySelector('#qkl');
    const draw = () => {
      const q = inp.value.trim().toUpperCase();
      let L = (cands || []).filter((c) => !q || c.t.startsWith(q) || c.t.includes(q)).slice(0, 12);
      if (q && /^[A-Z0-9.\-]{1,12}$/.test(q) && !L.some((c) => c.t === q)) L = [{ t: q, why: '새 종목' }].concat(L);
      sel = Math.min(sel, Math.max(0, L.length - 1));
      ul.innerHTML = L.map((c, i) => `<li role="option" data-t="${U.esc(c.t)}" aria-selected="${i === sel}"><b>${U.esc(c.t)}</b><small>${U.esc(c.why || '')}</small></li>`).join('') || '<li><small>티커를 입력하세요</small></li>';
    };
    const go = (t) => { if (t) location.href = 'stock.html?t=' + encodeURIComponent(t); };
    inp.addEventListener('input', () => { sel = 0; draw(); });
    inp.addEventListener('keydown', (e) => {
      const items = [...ul.querySelectorAll('li[data-t]')];
      if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); draw(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
      else if (e.key === 'Enter') { const it = items[sel]; go(it ? it.dataset.t : inp.value.trim().toUpperCase()); }
      else if (e.key === 'Escape') closeQK();
    });
    ul.addEventListener('click', (e) => { const li = e.target.closest('li[data-t]'); if (li) go(li.dataset.t); });
    box.addEventListener('mousedown', (e) => { if (e.target === box) closeQK(); });
    draw(); inp.focus();
  }
  function closeQK() { if (box) { box.remove(); box = null; } }
  document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); openQK(); } else if (e.key === 'Escape') closeQK(); });
  document.getElementById('qkbtn').addEventListener('click', openQK);
  // ---------- 통화 선택 ----------
  const drawCcy = () => { nav.querySelectorAll('[data-ccy]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.ccy === U.ccy())); const f = document.getElementById('fxr'); f.textContent = U.FX ? `${U.FX.rate.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}원/$ · ${U.FX.date.slice(5)}` : (U.ccy() === 'KRW' ? '환율 불러오는 중…' : ''); f.title = '원/달러 일별 종가 (Yahoo, 보관함에 저장)'; };
  const fire = () => document.dispatchEvent(new CustomEvent('ccychange', { detail: { ccy: U.ccy() } }));
  // ---------- 전략 숫자 (상단 기본 숫자 | 내 숫자): 바꾸면 모든 탭의 신호·전략 예상·알림이 그 숫자로 ----------
  let SGM = null; // 백테스터 공유 설정의 내 숫자 {pm, at, host}
  const sgClean = (pm) => { const D = U.SIGD, o = {}; for (const st of Object.keys(D)) { const x = (pm && pm[st]) || {}, q = {}; for (const k of Object.keys(D[st])) { const v = parseFloat(x[k]); q[k] = k === 'tf' ? (v === 1 ? 1 : 0) : isFinite(v) && v > 0 ? (k === 'k' ? v : Math.round(v)) : D[st][k]; } o[st] = (st === 'ma' && q.short >= q.long) || (st === 'macd' && q.f >= q.s) || (st === 'rsi' && q.lo >= q.hi) || (st === 'mom' && q.lb < 20) ? { ...D[st], tf: q.tf } : q; } return o; };
  U.sigMine = () => (SGM && SGM.pm ? sgClean(SGM.pm) : null);
  const drawSgp = () => {
    const m = U.sigMode(), mine = U.sigMine(), has = !!(mine && JSON.stringify(mine) !== JSON.stringify(U.SIGD));
    if (!U.SIGI) U.SIGP = m === 'mine' && mine ? mine : U.SIGD;
    nav.querySelectorAll('[data-sigp]').forEach((b) => { b.setAttribute('aria-pressed', b.dataset.sigp === m); if (b.dataset.sigp === 'mine') b.disabled = !has && m !== 'mine'; });
    const box = document.getElementById('sgp'); if (box) box.title = `신호·전략 예상·알림에 쓸 숫자 (모든 탭)\n기본 숫자: ${U.sigLine(U.SIGD)}\n내 숫자: ${has ? U.sigLine(mine) + ' (백테스터에서 바꾼 숫자)' : '아직 없어요. 백테스터·전략 최적화에서 숫자를 바꾸면 고를 수 있어요'}`;
  };
  nav.querySelector('#sgp').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-sigp]'); if (!b || b.disabled || b.dataset.sigp === U.sigMode()) return;
    try { localStorage.setItem('sigp', b.dataset.sigp); } catch (x) { /* none */ }
    U.SIGI = null; drawSgp();
    try { if (window.api && window.api.pfSet) await window.api.pfSet({ sigParams: b.dataset.sigp }); } catch (x) { /* 다음에 다시 */ }
    document.dispatchEvent(new CustomEvent('sigchange', { detail: { mode: b.dataset.sigp } }));
  });
  const sgLoad = async () => {
    if (!window.api) { drawSgp(); return; }
    try { const [pf, bt] = await Promise.all([window.api.pfGet ? window.api.pfGet() : null, window.api.btGet ? window.api.btGet() : null]);
      SGM = bt && bt.s ? { pm: bt.s.pm, at: bt.at, host: bt.host } : null;
      const m = pf && pf.prefs && pf.prefs.sigParams === 'mine' ? 'mine' : 'default', was = U.sigMode();
      try { localStorage.setItem('sigp', m); } catch (x) { /* none */ }
      drawSgp(); if (m !== was) document.dispatchEvent(new CustomEvent('sigchange', { detail: { mode: m } }));
    } catch (x) { drawSgp(); }
  };
  drawSgp(); sgLoad(); window.addEventListener('focus', sgLoad);
  nav.querySelector('.ccy:not(.sgp)').addEventListener('click', (e) => { const b = e.target.closest('[data-ccy]'); if (!b) return; try { localStorage.setItem('ccy', b.dataset.ccy); } catch (x) { /* none */ } drawCcy(); fire(); });
  drawCcy();
  if (window.api && window.api.fxLatest) window.api.fxLatest().then((r) => { if (r) { U.FX = r; drawCcy(); if (U.ccy() === 'KRW') fire(); } else drawCcy(); }).catch(() => {});
  // ---------- 뉴스 탭: 아직 안 본 새 정리 수 ----------
  // news_seen = { 티커: 마지막으로 본 정리일 }. 처음엔 가장 최근 정리에서 바뀐 종목만 ‘새 소식’으로 봐요
  U.newsSeen = () => { try { return JSON.parse(localStorage.getItem('news_seen') || 'null'); } catch (e) { return null; } };
  U.newsSeenSave = (m) => { try { localStorage.setItem('news_seen', JSON.stringify(m)); } catch (e) { /* 용량 */ } U.newsBadge(); };
  U.newsInit = (r) => { let m = U.newsSeen(); if (m) return m; m = {}; const done = new Set((r.run && r.run.done) || []); for (const [t, n] of Object.entries(r.items || {})) if (!done.has(t)) m[t] = n.at; U.newsSeenSave(m); return m; };
  U.newsIsNew = (t, n, m) => !!n && (!m[t] || n.at > m[t]);
  U.newsBadge = (r) => { if (r) U._NEWS = r; r = U._NEWS; const a = nav.querySelector('a[data-page=news]'); if (!a || !r) return; const m = U.newsInit(r), k = Object.entries(r.items || {}).filter(([t, n]) => U.newsIsNew(t, n, m)).length; let b = a.querySelector('.nb'); if (!k) { if (b) b.remove(); return; } if (!b) { b = document.createElement('span'); b.className = 'nb'; a.appendChild(b); } b.textContent = k; a.title = `새로 정리된 종목 ${k}개`; };
  if (window.api && window.api.clGet && page !== 'news') window.api.clGet().then((r) => U.newsBadge(r)).catch(() => {});
  // ---------- 업데이트·자동 갱신 상태 ----------
  // 메뉴 바: 현재 버전 + 새 버전이 있으면 ‘업데이트’ 버튼 (누르면 내려받고 바로 재시작해서 설치)
  if (window.api && window.api.updateGet) {
    const vb = document.getElementById('verbtn'), ub = document.getElementById('updbtn');
    let st = { status: 'idle' };
    const draw = (s) => {
      st = s || st; const cur = st.current ? 'v' + st.current : '', nv = st.version ? 'v' + st.version : '';
      vb.hidden = !cur;
      vb.textContent = st.status === 'checking' ? cur + ' · 확인 중…' : cur;
      vb.title = { latest: '최신 버전이에요 · 누르면 다시 확인해요', dev: '개발 모드라 업데이트를 확인하지 않아요' }[st.status] || '누르면 새 버전을 확인해요';
      const t = {
        available: [`⬆ ${nv}로 업데이트`, `새 버전 ${nv}이 나왔어요. 누르면 내려받은 뒤 앱이 다시 시작되며 설치돼요.`],
        downloading: [`${nv} 내려받는 중 ${st.percent || 0}%`, st.now ? '다 받으면 바로 재시작해서 설치해요' : '내려받는 중이에요'],
        downloaded: [st.now ? '재시작하는 중…' : `↻ 재시작해서 ${nv} 설치`, '누르면 앱이 다시 시작되며 설치돼요'],
        error: nv ? ['업데이트 실패 · 다시 시도', String(st.message || '')] : null
      }[st.status];
      ub.hidden = !t; ub.classList.toggle('err', st.status === 'error');
      if (!t) return;
      ub.disabled = st.status === 'downloading' || (st.status === 'downloaded' && st.now);
      ub.title = t[1];
      ub.innerHTML = (st.status === 'downloading' ? `<i class="bar" style="width:${st.percent || 0}%"></i>` : '') + `<span>${U.esc(t[0])}</span>`;
    };
    window.api.updateGet().then(draw).catch(() => {});
    window.api.onUpdate((s) => draw(s));
    vb.addEventListener('click', () => { if (st.status !== 'checking') window.api.checkUpdate(); });
    ub.addEventListener('click', () => {
      if (ub.disabled) return;
      draw(Object.assign({}, st, st.status === 'downloaded' ? { now: true } : { status: 'downloading', percent: 0, now: true }));
      window.api.updateInstall().catch(() => {});
    });
  }
  if (window.api && window.api.autoGet) {
    const el = document.getElementById('autost'); let cfg = null, next = null;
    const hm = (iso) => { if (!iso) return ''; const d = new Date(iso); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
    const show = (s) => { if (cfg && !cfg.enabled) { el.textContent = '자동 갱신 꺼짐'; return; } const n = s.next || next;
      el.textContent = { fresh: `데이터 ${s.session || ''} 기준 · 최신`, running: `데이터 받는 중 ${s.i}/${s.n}`, done: `데이터 ${s.session || ''} 기준 · ${s.updated}종목 갱신${s.failed ? ` · 실패 ${s.failed}` : ''}`, other: `다른 컴퓨터(${s.host})가 갱신 중`, error: '자동 갱신 실패 · 설정에서 확인' }[s.state] || '자동 갱신 대기';
      if (n && s.state !== 'running') el.textContent += ` · 다음 확인 ${hm(n)}`; };
    window.api.autoGet().then((r) => { cfg = r.cfg; next = r.next; show(Object.assign({ session: r.session }, r.status)); }).catch(() => {});
    window.api.onAuto((s) => { if (s.next) next = s.next; show(s); });
  }
})();
