// 종목 선정 기준(대가들의 규칙) — 백테스터 탭과 앱 내부 계산이 같이 써요
(function(root){
const sma=(a,n)=>{const o=Array(a.length).fill(null);let s=0;a.forEach((v,i)=>{s+=v;if(i>=n)s-=a[i-n];if(i>=n-1)o[i]=s/n});return o};
const pctRank=(arr,v)=>{const xs=arr.filter(x=>x!=null);if(xs.length<2||v==null)return null;return xs.filter(x=>x<v).length/(xs.length-1)*100};
function contexts(list,funds){
  const cx=list.map(d=>{const R=d.rows,c=R.map(x=>x.c),n=c.length,L=n-1,s200=sma(c,200),w=R.slice(-252);
    const brk=(k)=>{if(n<k+6)return null;for(let i=L-4;i<=L;i++){let m=-1e18;for(let j=i-k;j<i;j++)m=Math.max(m,R[j].h);if(c[i]>m)return true}return false};
    const f=funds[d.t.toUpperCase()]||null,g=k=>f&&isFinite(f[k])?f[k]:null;
    return{t:d.t,n,last:c[L],s50:sma(c,50)[L],s150:sma(c,150)[L],s200:s200[L],s200m:L>=221?s200[L-21]:null,hi52:n>=200?Math.max(...w.map(x=>x.h)):null,lo52:n>=200?Math.min(...w.map(x=>x.l)):null,
      r12:n>252?c[L]/c[L-252]-1:null,b55:brk(55),b20:brk(20),f,per:g('per'),pbr:g('pbr'),roe:g('roe'),eg:g('eg'),qeg:g('qeg'),debt:g('debt'),cr:g('cr'),dy:g('dy')}});
  const above=cx.filter(x=>x.s200!=null),breadth=above.length?above.filter(x=>x.last>x.s200).length/above.length:null;
  const r12=cx.map(x=>x.r12),ey=cx.map(x=>x.per>0?1/x.per:null),roe=cx.map(x=>x.roe);
  cx.forEach((x,i)=>{x.rs=pctRank(r12,x.r12);x.eyP=pctRank(ey,ey[i]);x.roeP=pctRank(roe,x.roe);x.breadth=breadth});
  const mg=cx.map(x=>x.eyP!=null&&x.roeP!=null?x.eyP+x.roeP:null);cx.forEach((x,i)=>x.mgP=pctRank(mg,mg[i]));
  return cx}
const ok=(...v)=>v.every(x=>x!=null&&isFinite(x));
const q=(cond,...v)=>ok(...v)?cond():null;
const BOOKS=[
 {id:'minervini',t:'초수익 성장주 투자',o:'Trade Like a Stock Market Wizard',a:'마크 미너비니',i:'2단계 상승 추세에 들어선 주도주만 산다는 ‘트렌드 템플릿’ 8가지 조건이에요. 가격 데이터만으로 판단해요.',r:[
  ['주가가 150일·200일 이동평균 위',x=>q(()=>x.last>x.s150&&x.last>x.s200,x.s150,x.s200)],
  ['150일 이동평균이 200일 이동평균 위',x=>q(()=>x.s150>x.s200,x.s150,x.s200)],
  ['200일 이동평균이 1개월 이상 상승 중',x=>q(()=>x.s200>x.s200m,x.s200,x.s200m)],
  ['50일 이동평균이 150일·200일 이동평균 위',x=>q(()=>x.s50>x.s150&&x.s50>x.s200,x.s50,x.s150,x.s200)],
  ['주가가 50일 이동평균 위',x=>q(()=>x.last>x.s50,x.s50)],
  ['52주 최저가보다 30% 이상 높음',x=>q(()=>x.last>=x.lo52*1.3,x.lo52)],
  ['52주 최고가에서 25% 이내',x=>q(()=>x.last>=x.hi52*.75,x.hi52)],
  ['상대강도(RS) 70 이상',x=>q(()=>x.rs>=70,x.rs)]]},
 {id:'oneil',t:'최고의 주식 최적의 타이밍',o:'How to Make Money in Stocks',a:'윌리엄 오닐',i:'CAN SLIM 중 데이터로 확인할 수 있는 C·A·N·L·M 다섯 가지예요. 실적이 급증하고 신고가 근처에 있는 주도주를 고르는 규칙이에요.',r:[
  ['C: 최근 분기 EPS 증가율 25% 이상',x=>q(()=>x.qeg>=25,x.qeg)],
  ['A: 연간 EPS 증가율 25% 이상',x=>q(()=>x.eg>=25,x.eg)],
  ['N: 52주 최고가에서 15% 이내',x=>q(()=>x.last>=x.hi52*.85,x.hi52)],
  ['L: 상대강도(RS) 80 이상',x=>q(()=>x.rs>=80,x.rs)],
  ['M: 시장 상승 추세(올린 종목 과반이 200일선 위)',x=>q(()=>x.breadth>=.5,x.breadth)]]},
 {id:'graham',t:'현명한 투자자',o:'The Intelligent Investor',a:'벤저민 그레이엄',i:'방어적 투자자를 위한 종목 선정 기준이에요. 원래 기준 중 10년 이익 안정성, 20년 배당 기록은 데이터가 없어서 가까운 기준으로 바꿨어요.',r:[
  ['PER 15배 이하',x=>q(()=>x.per>0&&x.per<=15,x.per)],
  ['PBR 1.5배 이하 또는 PER×PBR 22.5 이하',x=>q(()=>x.pbr<=1.5||x.per*x.pbr<=22.5,x.per,x.pbr)],
  ['유동비율 200% 이상',x=>q(()=>x.cr>=200,x.cr)],
  ['배당 지급 중',x=>q(()=>x.dy>0,x.dy)],
  ['이익 성장 중(EPS 증가율 0% 초과)',x=>q(()=>x.eg>0,x.eg)],
  ['부채비율 100% 이하(장기부채 기준의 근사)',x=>q(()=>x.debt<=100,x.debt)]]},
 {id:'lynch',t:'전설로 떠나는 월가의 영웅',o:'One Up on Wall Street',a:'피터 린치',i:'적정 가격의 성장주를 찾는 기준이에요. PER이 이익 성장률보다 낮고, 너무 빠르지 않게 꾸준히 성장하고, 빚이 적은 회사를 골라요.',r:[
  ['PEG(PER ÷ EPS 증가율) 1 이하',x=>q(()=>x.eg>0&&x.per>0&&x.per/x.eg<=1,x.per,x.eg)],
  ['EPS 증가율 20~50%(과열되지 않은 고성장)',x=>q(()=>x.eg>=20&&x.eg<=50,x.eg)],
  ['부채비율 50% 이하',x=>q(()=>x.debt<=50,x.debt)]]},
 {id:'greenblatt',t:'주식시장을 이기는 작은 책',o:'The Little Book That Beats the Market',a:'조엘 그린블라트',i:'‘마법공식’: 싸고(이익수익률 높음) 좋은(자본수익률 높음) 회사를 순위 합산으로 골라요. 이익수익률은 1/PER, 자본수익률은 ROE로 대신했어요.',r:[
  ['이익수익률(1/PER) 상위 절반',x=>q(()=>x.eyP>=50,x.eyP)],
  ['자본수익률(ROE) 상위 절반',x=>q(()=>x.roeP>=50,x.roeP)],
  ['두 순위 합산 상위 3분의 1',x=>q(()=>x.mgP>=66.7,x.mgP)]]},
 {id:'turtle',t:'터틀의 방식',o:'Way of the Turtle',a:'커티스 페이스',i:'터틀 트레이딩의 돌파 진입 규칙이에요. 일정 기간의 최고가를 뚫으면 추세가 시작됐다고 보고 따라 들어가요.',r:[
  ['최근 5거래일 안에 55일 최고가 돌파(시스템 2)',x=>x.b55],
  ['최근 5거래일 안에 20일 최고가 돌파(시스템 1)',x=>x.b20]]},
 {id:'antonacci',t:'듀얼 모멘텀 투자 전략',o:'Dual Momentum Investing',a:'게리 안토나치',i:'오르는 자산(절대 모멘텀) 중에서 가장 강한 것(상대 모멘텀)을 사요. 원래는 국채 수익률과 비교하지만 여기서는 0%를 기준으로 했어요.',r:[
  ['절대 모멘텀: 12개월 수익률 0% 초과',x=>q(()=>x.r12>0,x.r12)],
  ['상대 모멘텀: 12개월 수익률 상위 3분의 1',x=>q(()=>x.rs>=66.7,x.rs)]]}];
// 조건 옆에 보여 줄 실제 값 (규칙 순서와 같아요)
const $f=v=>v==null||!isFinite(v)?'–':'$'+(+v).toFixed(2),$p=(v,d=1)=>v==null||!isFinite(v)?'–':(+v).toFixed(d)+'%',$n=(v,d=0)=>v==null||!isFinite(v)?'–':(+v).toFixed(d),$r=(a,b)=>a&&b?(a/b-1>=0?'+':'')+((a/b-1)*100).toFixed(0)+'%':'–';
const RVAL={
 minervini:[x=>`${$f(x.last)} / ${$f(x.s150)} / ${$f(x.s200)}`,x=>`${$f(x.s150)} / ${$f(x.s200)}`,x=>`${$f(x.s200)} (1개월 전 ${$f(x.s200m)})`,x=>`${$f(x.s50)} / ${$f(x.s150)} / ${$f(x.s200)}`,x=>`${$f(x.last)} / ${$f(x.s50)}`,x=>`최저가 대비 ${$r(x.last,x.lo52)}`,x=>`최고가 대비 ${$r(x.last,x.hi52)}`,x=>`RS 백분위 ${$n(x.rs)}`],
 oneil:[x=>$p(x.qeg),x=>$p(x.eg),x=>`최고가 대비 ${$r(x.last,x.hi52)}`,x=>`RS ${$n(x.rs)}`,x=>`200일선 위 종목 ${x.breadth==null?'–':Math.round(x.breadth*100)+'%'}`],
 graham:[x=>x.per==null?'–':$n(x.per,1)+'배',x=>x.per==null||x.pbr==null?'–':`PBR ${$n(x.pbr,2)}배 · PER×PBR ${$n(x.per*x.pbr,1)}`,x=>$p(x.cr),x=>$p(x.dy,2),x=>$p(x.eg),x=>$p(x.debt)],
 lynch:[x=>x.per>0&&x.eg>0?`PEG ${(x.per/x.eg).toFixed(2)}`:'–',x=>$p(x.eg),x=>$p(x.debt)],
 greenblatt:[x=>x.eyP==null?'–':`백분위 ${Math.round(x.eyP)} (1/PER ${x.per>0?(100/x.per).toFixed(1)+'%':'–'})`,x=>x.roeP==null?'–':`백분위 ${Math.round(x.roeP)} (ROE ${$p(x.roe)})`,x=>x.mgP==null?'–':`백분위 ${Math.round(x.mgP)}`],
 turtle:[x=>'',x=>''],
 antonacci:[x=>x.r12==null?'–':$p(x.r12*100),x=>`RS ${$n(x.rs)}`]};

// 고른 책들로 판정: 통과율 순위 (여러 권이면 70% 이상 추천·50% 이상 관심, 한 권이면 100% 추천·70% 이상 관심)
function evaluate(cx,ids){
  const books=BOOKS.filter(b=>!ids||ids.includes(b.id)),multi=books.length>1;
  return cx.map(x=>{const res=books.map(b=>({b,r:b.r.map(([l,fn])=>{let v=null;try{v=fn(x)}catch(e){}return[l,v]})}));
    const flat=res.flatMap(z=>z.r),known=flat.filter(z=>z[1]!=null),pass=known.filter(z=>z[1]).length,sc=known.length?pass/known.length:null;
    const recT=multi?.7:1,watchT=multi?.5:.7;
    const v=sc==null?['데이터 부족','']:sc>=recT-1e-9?['추천','rec']:sc>=watchT?['관심','watch']:['제외',''];
    return{x,res,sc,pass,known:known.length,total:flat.length,v}}).sort((a,b)=>(b.sc??-1)-(a.sc??-1)||(b.x.rs??0)-(a.x.rs??0));
}
// 화면 공통 표시용: 조건마다 [조건, 통과 여부, 실제 값]
function critOf(o){return{v:o.v,sc:o.sc,pass:o.pass,known:o.known,res:o.res.map(z=>{if(z.rl)return{id:z.b.id,a:z.b.a,rl:z.rl};const V=RVAL[z.b.id]||[];return{id:z.b.id,a:z.b.a,rl:z.r.map((q,i)=>{let v='';try{v=V[i]?V[i](o.x)||'':''}catch(e){}return[q[0],q[1],v]})}})}}
// 저장용 (순위 순서, 종목별)
function toCache(out){const o={},order=[];out.forEach(r=>{const cv=critOf(r);order.push(r.x.t);o[r.x.t]={v:r.v,sc:r.sc,pass:r.pass,known:r.known,rs:r.x.rs??null,res:r.res.map((z,j)=>{const kn=z.r.filter(q=>q[1]!=null).length;return{id:z.b.id,a:z.b.a,p:z.r.filter(q=>q[1]).length,kn,un:z.r.length-kn,bad:z.r.filter(q=>q[1]===false).map(q=>q[0]),all:kn>0&&z.r.every(q=>q[1]===true),rl:cv.res[j].rl}})}});return{order,out:o}}
// 저장된 결과 → 백테스터 탭 표 형식
function fromCache(c){if(!c||!c.out)return null;const ids=new Set();const order=c.order||Object.keys(c.out);
  const out=order.filter(t=>c.out[t]).map(t=>{const r=c.out[t];r.res.forEach(z=>ids.add(z.id));return{x:{t,rs:r.rs},v:r.v,sc:r.sc,pass:r.pass,known:r.known,res:r.res.map(z=>({b:BOOKS.find(b=>b.id===z.id)||{id:z.id,a:z.a},r:(z.rl||[]).map(q=>[q[0],q[1]]),rl:z.rl}))}});
  return{out,books:BOOKS.filter(b=>ids.has(b.id))}}
const API={BOOKS,RVAL,contexts,evaluate,critOf,toCache,fromCache,pctRank};
if(typeof module!=='undefined'&&module.exports)module.exports=API;else root.RULES=API;
})(typeof window!=='undefined'?window:this);
