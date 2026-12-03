'use strict';
// 투자 노트: 데이터 폴더의 notes/ 안에 노트 1개당 .md 파일 1개
// 파일 맨 위에 --- 로 감싼 머리말(title, tags, links, created, updated)이 있고, 그 아래가 본문이에요.

const fs = require('fs');
const path = require('path');

const ID_RE = /^[a-z0-9-]{1,60}$/;
const list2 = (v) => (Array.isArray(v) ? v : String(v || '').split(','))
  .map((x) => String(x).trim()).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, 40);

function parse(text, fallbackTitle) {
  let t = String(text || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const meta = {};
  const m = t.match(/^---\n([\s\S]*?)\n---\n?/);
  if (m) {
    for (const line of m[1].split('\n')) {
      const k = line.match(/^\s*([A-Za-z가-힣]+)\s*:\s*(.*)$/);
      if (k) meta[k[1].toLowerCase()] = k[2].trim();
    }
    t = t.slice(m[0].length);
  }
  let title = meta.title || meta['제목'] || '';
  if (!title) { const h = t.match(/^#\s+(.+)$/m); if (h) { title = h[1].trim(); t = t.replace(h[0], '').replace(/^\n+/, ''); } }
  return {
    title: title || fallbackTitle || '제목 없음',
    tags: list2(meta.tags || meta['태그']),
    links: list2(meta.links || meta['연결']),
    created: meta.created || null,
    updated: meta.updated || null,
    body: t.replace(/^\n+/, '').replace(/\s+$/, ''),
  };
}
function serialize(n) {
  const one = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
  return `---\ntitle: ${one(n.title)}\ntags: ${list2(n.tags).join(', ')}\nlinks: ${list2(n.links).join(', ')}\ncreated: ${one(n.created)}\nupdated: ${one(n.updated)}\n---\n\n${String(n.body || '').replace(/\r\n/g, '\n').trim()}\n`;
}

function create({ dir, atomicWrite }) {
  const nd = () => path.join(dir(), 'notes');
  const file = (id) => { if (!ID_RE.test(id)) throw new Error('노트 이름이 올바르지 않아요'); return path.join(nd(), id + '.md'); };
  const write = (p, s) => (atomicWrite ? atomicWrite(p, s) : fs.writeFileSync(p, s, 'utf8'));
  function seed() {
    if (fs.existsSync(nd())) return false;
    fs.mkdirSync(nd(), { recursive: true });
    const t0 = Date.now();
    DEFAULTS.forEach((n, i) => { const t = new Date(t0 - i * 1000).toISOString(); write(file(n.id), serialize({ ...n, created: t, updated: t })); });
    return true;
  }
  function list() {
    seed();
    const out = [];
    for (const f of fs.readdirSync(nd())) {
      const id = f.replace(/\.md$/i, '');
      if (!/\.md$/i.test(f) || !ID_RE.test(id)) continue;
      try {
        const p = path.join(nd(), f), st = fs.statSync(p);
        const n = parse(fs.readFileSync(p, 'utf8'), id);
        out.push({ id, ...n, updated: n.updated || st.mtime.toISOString(), created: n.created || st.mtime.toISOString() });
      } catch (e) { /* 깨진 파일은 건너뛰어요 */ }
    }
    return out.sort((a, b) => (a.updated < b.updated ? 1 : -1));
  }
  function newId() { return 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
  function save(n) {
    seed();
    n = n || {};
    const title = String(n.title || '').trim();
    if (!title) throw new Error('제목을 써 주세요');
    const id = n.id && ID_RE.test(n.id) ? n.id : newId();
    const now = new Date().toISOString();
    let created = now;
    try { created = parse(fs.readFileSync(file(id), 'utf8')).created || now; } catch (e) { /* 새 노트 */ }
    const rec = { title, tags: list2(n.tags), links: list2(n.links), body: String(n.body || ''), created, updated: now };
    write(file(id), serialize(rec));
    return { id, ...rec };
  }
  function remove(id) { fs.unlinkSync(file(id)); return true; }
  function importFiles(paths) {
    seed(); let n = 0;
    for (const p of paths || []) {
      try {
        const name = path.basename(p).replace(/\.(md|markdown|txt)$/i, '');
        const x = parse(fs.readFileSync(p, 'utf8'), name);
        save({ ...x }); n++;
      } catch (e) { /* skip */ }
    }
    return n;
  }
  function exportTo(dest) {
    let n = 0;
    for (const x of list()) {
      const safe = x.title.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 60) || x.id;
      let p = path.join(dest, safe + '.md'), k = 2;
      while (fs.existsSync(p)) p = path.join(dest, `${safe} (${k++}).md`);
      fs.writeFileSync(p, serialize(x), 'utf8'); n++;
    }
    return n;
  }
  return { dir: nd, list, save, remove, importFiles, exportTo, seed };
}

const DEFAULTS = [
  { id: 'default-macro', title: '주가를 움직이는 외부 요인', tags: ['거시', '금리', '달러', '원자재'], links: ['^TNX', 'DX-Y.NYB', 'KRW=X', 'CL=F', 'GC=F', 'HG=F', '^VIX', 'HYG', 'BTC-USD'],
    body: `돈은 먼저 '위험을 감수할지, 피할지'를 정하고, 그다음 그에 맞는 종목·자산으로 옮겨 가요.

- **금리** (미 기준금리, 10년물 국채금리): 오르면 미래 이익의 현재 가치가 줄어 성장주·기술주가 특히 약해요. 은행은 이자 마진이 늘어 유리한 편이에요. 10년물과 단기 금리 차가 뒤집히면 경기 침체 신호로 봐요.
- **달러** (달러 인덱스, 원/달러): 달러가 강하면 미국 다국적 기업의 해외 매출이 줄어 보이고 신흥국에서 돈이 빠져요. 원/달러는 원화로 본 내 수익에 바로 영향을 줘요.
- **유가 (WTI)**: 오르면 에너지주는 좋아지지만 항공·운송·소비재는 비용 부담이 커요. 물가를 올려 금리 인상 우려로 이어지기도 해요.
- **금**: 불안할 때, 실질금리(금리 − 물가)가 떨어질 때 올라요. 안전자산 수요를 보여 줘요.
- **구리**: 공장·건설에 두루 쓰여 '닥터 코퍼'라고 불러요. 오르면 경기 확장 신호예요.
- **변동성·신용** (VIX, 하이일드 채권): VIX가 오르고 하이일드 채권이 약해지면 시장이 위험을 피하고 있다는 뜻이에요.
- **경제 지표**: 물가(CPI·PCE), 고용(비농업 고용·실업률), 경기 심리(ISM). 발표일에 지수 전체가 크게 움직여요.
- **유동성**: 연준 자산 규모와 통화량(M2)이 늘면 시장에 돈이 풀려 주식에 유리해요.
- **이벤트**: 실적 시즌, FOMC, 관세·정책, 지정학 위험, 옵션 만기일.
- **비트코인**: 위험 선호를 빠르게 보여 주는 보조 지표로 쓰기도 해요.` },
  { id: 'default-rotation', title: '경기 국면별 섹터 순환', tags: ['섹터', '경기', '순환'], links: ['XLF', 'XLY', 'XLRE', 'XLK', 'XLI', 'XLB', 'XLE', 'XLV', 'XLP', 'XLU', 'TLT', 'GLD'],
    body: `경기 국면에 따라 돈이 옮겨 가는 순서예요. 딱 맞는 규칙이 아니라 경향이에요.

| 국면 | 특징 | 강한 섹터 |
|---|---|---|
| 회복기 | 금리 낮음, 경기 바닥 통과 | 금융, 경기소비재, 부동산 |
| 확장기 | 이익 증가, 금리 서서히 상승 | 기술, 산업재, 소재 |
| 과열·둔화기 | 물가↑, 원자재↑ | 에너지, 소재, 헬스케어 |
| 침체기 | 금리 인하 시작, 이익 감소 | 필수소비재, 유틸리티, 헬스케어, 국채·금 |` },
  { id: 'default-flow', title: '돈이 어디로 가는지 확인하는 법', tags: ['섹터', '자금 흐름'], links: ['SPY', 'IWM', 'QQQ', 'XLP', 'XLU'],
    body: `- 섹터 ETF 11개(XLK 기술, XLF 금융, XLE 에너지, XLV 헬스케어 등)를 S&P 500(SPY)과 비교해요. 최근 1개월·3개월 동안 SPY보다 강한 섹터가 지금 돈이 들어가는 곳이에요.
- 1개월은 강한데 3개월은 약하면 '돈이 막 들어오기 시작', 3개월은 강한데 1개월이 약하면 '빠지기 시작'으로 봐요.
- 소형주(IWM)가 대형주(SPY)보다 강하면 위험 선호, 방어주(XLP·XLU)가 성장주(QQQ)보다 강하면 위험 회피 쪽이에요.` },
  { id: 'default-caution', title: '주의할 점', tags: ['주의'], links: [],
    body: `- 지표와 주가의 관계는 경향일 뿐, 항상 맞지 않아요. 예를 들어 2022년에는 금리가 급등하면서 주식과 채권이 함께 떨어졌어요.
- 지표 하나보다 여러 개를 함께 보세요. 앱의 '위험 선호/회피' 판단도 참고용이에요.
- 거시 흐름은 몇 주~몇 달 단위로 바뀌어요. 하루 신호로 매매를 바꾸기보다 큰 방향을 확인하는 데 쓰세요.` },
];

module.exports = { create, parse, serialize, DEFAULTS };
