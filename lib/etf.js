'use strict';
// 자주 쓰는 미국 ETF 분류 (분야 칸·종목 상세 소개용). sec는 시장 탭 섹터 흐름과 맞춘 이름이에요.
// [티커들, 분야, 한 줄 소개, 섹터(있으면)]
const L = [
  ['SPY VOO IVV SPLG', 'ETF · S&P 500', '미국 대형주 500개를 시가총액 비율대로 담아요'],
  ['VTI ITOT SCHB', 'ETF · 미국 전체 주식', '미국 상장 주식 거의 전부를 담아요'],
  ['QQQ QQQM', 'ETF · 나스닥 100', '나스닥 대형 기술·성장주 100개를 담아요'],
  ['DIA', 'ETF · 다우 30', '다우존스 산업평균 30개 종목을 담아요'],
  ['IWM VTWO', 'ETF · 미국 소형주', '러셀 2000 소형주를 담아요'],
  ['MDY IJH VO', 'ETF · 미국 중형주', '미국 중형주를 담아요'],
  ['VUG SCHG IWF MGK', 'ETF · 미국 성장주', '이익 성장이 빠른 대형 성장주 위주예요'],
  ['VTV SCHV IWD', 'ETF · 미국 가치주', '저평가된 대형 가치주 위주예요'],
  ['SCHD VIG DGRO NOBL', 'ETF · 배당 성장주', '배당을 꾸준히 늘려 온 회사들을 담아요'],
  ['VYM HDV DVY SPYD SDY', 'ETF · 고배당주', '배당수익률이 높은 회사들을 담아요'],
  ['JEPI JEPQ QYLD XYLD DIVO', 'ETF · 커버드콜 배당', '주식에 옵션 매도를 더해 매달 높은 분배금을 줘요 (오를 때 상승폭은 제한돼요)'],
  ['TQQQ', 'ETF · 레버리지 (나스닥 100 ×3)', '하루 수익률의 3배를 따라가요. 오래 들고 있으면 손실이 커질 수 있어요'],
  ['SQQQ', 'ETF · 인버스 (나스닥 100 ×−3)', '하루 수익률의 반대 3배를 따라가요'],
  ['UPRO SPXL SSO', 'ETF · 레버리지 (S&P 500)', 'S&P 500 하루 수익률의 2~3배를 따라가요'],
  ['SOXL', 'ETF · 레버리지 (반도체 ×3)', '반도체 지수 하루 수익률의 3배를 따라가요', '정보기술'],
  ['SOXS', 'ETF · 인버스 (반도체 ×−3)', '반도체 지수 하루 수익률의 반대 3배를 따라가요', '정보기술'],
  ['SOXX SMH', 'ETF · 반도체', '미국 반도체 회사들을 담아요', '정보기술'],
  ['XLK VGT', 'ETF · 섹터: 기술', '기술(정보기술) 섹터를 담아요', '정보기술'],
  ['XLC VOX', 'ETF · 섹터: 통신', '통신·미디어 섹터를 담아요', '커뮤니케이션'],
  ['XLY VCR', 'ETF · 섹터: 경기소비재', '경기소비재 섹터를 담아요', '경기소비재'],
  ['XLP VDC', 'ETF · 섹터: 필수소비재', '필수소비재 섹터를 담아요', '필수소비재'],
  ['XLF VFH', 'ETF · 섹터: 금융', '금융 섹터를 담아요', '금융'],
  ['XLV VHT', 'ETF · 섹터: 헬스케어', '헬스케어 섹터를 담아요', '헬스케어'],
  ['XBI IBB', 'ETF · 바이오테크', '바이오테크 회사들을 담아요', '헬스케어'],
  ['XLI VIS', 'ETF · 섹터: 산업재', '산업재 섹터를 담아요', '산업재'],
  ['XLE VDE', 'ETF · 섹터: 에너지', '에너지 섹터를 담아요', '에너지'],
  ['XLB VAW', 'ETF · 섹터: 소재', '소재 섹터를 담아요', '소재'],
  ['XLRE VNQ', 'ETF · 섹터: 부동산(리츠)', '부동산 리츠를 담아요', '부동산'],
  ['XLU VPU', 'ETF · 섹터: 유틸리티', '유틸리티 섹터를 담아요', '유틸리티'],
  ['TLT EDV VGLT', 'ETF · 미국 장기 국채', '만기 20년 이상 미국 국채를 담아요 (금리에 민감해요)'],
  ['IEF', 'ETF · 미국 중기 국채', '만기 7~10년 미국 국채를 담아요'],
  ['SHY SGOV BIL', 'ETF · 미국 단기 국채', '만기가 짧은 미국 국채라 값이 크게 움직이지 않아요'],
  ['BND AGG', 'ETF · 미국 채권 종합', '미국 투자등급 채권 전체를 담아요'],
  ['HYG JNK', 'ETF · 하이일드 채권', '신용등급이 낮고 이자가 높은 회사채를 담아요'],
  ['LQD', 'ETF · 투자등급 회사채', '신용등급이 높은 회사채를 담아요'],
  ['TIP', 'ETF · 물가연동 국채', '물가에 따라 원금이 조정되는 국채를 담아요'],
  ['GLD IAU GLDM', 'ETF · 금', '금 가격을 따라가요'],
  ['SLV', 'ETF · 은', '은 가격을 따라가요'],
  ['USO', 'ETF · 원유', 'WTI 원유 선물 가격을 따라가요'],
  ['VEA EFA IEFA', 'ETF · 선진국 주식 (미국 제외)', '유럽·일본 등 선진국 주식을 담아요'],
  ['VWO EEM IEMG', 'ETF · 신흥국 주식', '중국·인도·대만 등 신흥국 주식을 담아요'],
  ['VXUS', 'ETF · 미국 외 전 세계 주식', '미국을 뺀 전 세계 주식을 담아요'],
  ['VT', 'ETF · 전 세계 주식', '미국을 포함한 전 세계 주식을 담아요'],
  ['EWY', 'ETF · 한국 주식', '한국 대형주를 담아요'],
  ['EWJ', 'ETF · 일본 주식', '일본 주식을 담아요'],
  ['FXI MCHI KWEB', 'ETF · 중국 주식', '중국 주식을 담아요'],
  ['INDA', 'ETF · 인도 주식', '인도 주식을 담아요'],
  ['ARKK', 'ETF · 혁신 성장주 (액티브)', '운용사가 고른 혁신 기술주를 담아요'],
  ['IBIT FBTC BITO', 'ETF · 비트코인', '비트코인 가격을 따라가요'],
  ['ICLN TAN', 'ETF · 친환경 에너지', '태양광·친환경 에너지 회사들을 담아요'],
  ['ITA', 'ETF · 항공우주·방산', '항공우주·방위산업 회사들을 담아요', '산업재'],
  ['KRE KBE', 'ETF · 미국 은행', '미국 지역·대형 은행을 담아요', '금융'],
];
const MAP = new Map();
for (const [ts, ind, line, sec] of L) for (const t of ts.split(' ')) MAP.set(t, { ind, line, sec: sec || null });
// Yahoo 펀드 분류(영문) → 한글. 없으면 영문 그대로 써요.
const CAT = { 'Large Blend': '미국 대형주 (혼합)', 'Large Growth': '미국 대형 성장주', 'Large Value': '미국 대형 가치주', 'Mid-Cap Blend': '미국 중형주', 'Mid-Cap Growth': '미국 중형 성장주', 'Mid-Cap Value': '미국 중형 가치주', 'Small Blend': '미국 소형주', 'Small Growth': '미국 소형 성장주', 'Small Value': '미국 소형 가치주',
  Technology: '기술', 'Health': '헬스케어', 'Financial': '금융', 'Real Estate': '부동산(리츠)', 'Utilities': '유틸리티', 'Equity Energy': '에너지', 'Natural Resources': '천연자원', 'Communications': '통신', 'Consumer Cyclical': '경기소비재', 'Consumer Defensive': '필수소비재', 'Industrials': '산업재',
  'Long Government': '미국 장기 국채', 'Intermediate Government': '미국 중기 국채', 'Short Government': '미국 단기 국채', 'Intermediate Core Bond': '미국 채권 종합', 'High Yield Bond': '하이일드 채권', 'Corporate Bond': '회사채', 'Inflation-Protected Bond': '물가연동 국채', 'Ultrashort Bond': '초단기 채권',
  'Commodities Focused': '원자재', 'Foreign Large Blend': '선진국 주식', 'Diversified Emerging Mks': '신흥국 주식', 'China Region': '중국 주식', 'India Equity': '인도 주식', 'Japan Stock': '일본 주식', 'Trading--Leveraged Equity': '레버리지', 'Trading--Inverse Equity': '인버스', 'Derivative Income': '커버드콜 배당', 'Digital Assets': '디지털 자산' };
const CATSEC = { Technology: '정보기술', Health: '헬스케어', Financial: '금융', 'Real Estate': '부동산', Utilities: '유틸리티', 'Equity Energy': '에너지', Communications: '커뮤니케이션', 'Consumer Cyclical': '경기소비재', 'Consumer Defensive': '필수소비재', Industrials: '산업재', 'Natural Resources': '소재' };
// t: 티커, etf: Yahoo에서 받은 {category, family} (없어도 돼요)
function etfInfo(t, etf) {
  const k = MAP.get(String(t || '').toUpperCase().replace(/\.US$/, ''));
  if (k) return { ...k, etf: true };
  if (etf && (etf.category || etf.isEtf)) { const c = etf.category; return { ind: 'ETF' + (c ? ' · ' + (CAT[c] || c) : ''), line: etf.family ? etf.family + ' 운용 ETF' : null, sec: CATSEC[c] || null, etf: true }; }
  return null;
}
module.exports = { etfInfo, MAP };
