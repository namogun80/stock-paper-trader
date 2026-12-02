// 모든 화면 공통: 상단 메뉴, 자동 갱신 상태, 업데이트 알림, Ctrl+K 종목 검색, 작은 도우미 함수
(function () {
  const PAGES = [['today', '오늘'], ['watch', '관심'], ['backtester', '추천'], ['screener', '스크리너'], ['settings', '설정']];
  const page = location.pathname.split('/').pop().replace('.html', '');
  const nav = document.getElementById('appnav');
  const U = (window.U = {});
  U.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  U.clean = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  U.usd = (v, d = 2) => (v == null || !isFinite(v) ? '–' : (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
  U.usd0 = (v) => U.usd(v, 0);
  U.sgn = (v, f) => (v == null || !isFinite(v) ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + f(Math.abs(v)));
  U.usdS = (v, d = 0) => U.sgn(v, (x) => '$' + x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
  U.krw = (v) => (v == null || !isFinite(v) ? '–' : (v < 0 ? '−₩' : '₩') + Math.round(Math.abs(v)).toLocaleString('ko-KR'));
  U.pct = (v, d = 1) => U.sgn(v, (x) => (x * 100).toFixed(d) + '%');
  U.cls = (v) => (v == null || !isFinite(v) ? '' : v > 0 ? 'up' : v < 0 ? 'dn' : '');
  U.SIG = { buy: '매수', sell: '매도', hold: '보유', wait: '관망' };
  U.STN = { ma: '이동평균', rsi: 'RSI', bb: '볼린저', macd: 'MACD' };
  U.sg = (s) => `<span class="c ${s}">${U.SIG[s] || '–'}</span>`;
  U.tk = (t) => `<a class="tk" href="stock.html?t=${encodeURIComponent(t)}">${U.esc(t)}</a>`;
  U.qty = (q) => (q == null ? '–' : +(+q).toFixed(4) + '주');
  U.REASONS = ['이동평균', 'RSI', '볼린저', 'MACD', '미너비니', '오닐', '그레이엄', '린치', '그린블라트', '터틀', '안토나치', '직접 판단'];
  U.BOOK_TAG = { minervini: '미너비니', oneil: '오닐', graham: '그레이엄', lynch: '린치', greenblatt: '그린블라트', turtle: '터틀', antonacci: '안토나치' };
  // 추천 탭이 계산해 둔 책 규칙 결과 (같은 앱 안에서 공유)
  U.rec = (t) => { try { const c = JSON.parse(localStorage.getItem('rec_cache') || 'null'); return c && c.out ? { at: c.at, books: c.books, r: c.out[t] || null } : null; } catch (e) { return null; } };
  // 오늘 기준으로 미리 체크할 매매 이유: 켜진 매수 신호 + 규칙을 모두 통과한 책
  U.autoReasons = (t, signals) => {
    const out = [];
    if (signals) for (const k of ['ma', 'rsi', 'bb', 'macd']) if (signals[k] === 'buy') out.push(U.STN[k]);
    const c = U.rec(t);
    if (c && c.r) for (const z of c.r.res || []) if (z.all && U.BOOK_TAG[z.id]) out.push(U.BOOK_TAG[z.id]);
    return out;
  };
  U.today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  if (!nav) return;
  nav.innerHTML = '<span class="appname">모의투자 백테스터</span>' + PAGES.map(([p, l]) => `<a href="${p}.html" data-page="${p}"${p === page || (page === 'stock' && false) ? ' aria-current="page"' : ''}>${l}</a>`).join('') +
    '<button type="button" class="qk" id="qkbtn" title="티커 검색">티커 검색 Ctrl+K</button><span class="autost" id="autost"></span><span class="updbadge" id="updbadge" hidden></span>';
  const css = document.createElement('style');
  css.textContent = '.qkbox{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.35);display:flex;align-items:flex-start;justify-content:center;padding-top:12vh}.qkbox>div{background:var(--card);color:var(--ink);border-radius:12px;width:min(520px,92vw);padding:12px;border:.5px solid var(--line)}.qkbox input{width:100%;min-height:42px;font-size:16px;padding:6px 10px;border:.5px solid var(--line2);border-radius:8px;background:var(--card);color:var(--ink)}.qkbox ul{list-style:none;margin:8px 0 0;padding:0;max-height:50vh;overflow:auto}.qkbox li{padding:8px 10px;border-radius:8px;cursor:pointer;display:flex;justify-content:space-between;gap:8px;font-size:14px}.qkbox li[aria-selected=true],.qkbox li:hover{background:var(--neutralbg)}.qkbox li small{color:var(--mut)}.qkbox p{font-size:12px;color:var(--mut);margin:8px 2px 0}' +
    '.appnav .qk{margin-left:auto;font-size:13px;color:var(--mut);min-height:32px;padding:2px 10px;border:.5px solid var(--line2);border-radius:8px;background:transparent}.appnav .autost{margin-left:8px;font-size:12px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:36vw}';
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
  // ---------- 업데이트·자동 갱신 상태 ----------
  if (window.api && window.api.onUpdate) {
    const b = document.getElementById('updbadge');
    window.api.onUpdate((s) => { const t = { available: '새 버전 v' + s.version, downloading: '업데이트 내려받는 중 ' + (s.percent || 0) + '%', downloaded: '재시작하면 v' + s.version + ' 설치' }[s.status]; if (t) { b.textContent = t; b.hidden = false; } else if (s.status === 'latest' || s.status === 'error') b.hidden = true; });
    b.addEventListener('click', () => window.api.checkUpdate());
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
