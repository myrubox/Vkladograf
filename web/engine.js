'use strict';
// Exact integer kopecks and basis points. A common denominator covers both calendar year lengths.
const DAY=86400000, DEN=10000n*365n*366n;
const ymd=t=>new Date(t).toISOString().slice(0,10);
function stamp(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return NaN;let t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&ymd(t)===s?t:NaN}
function annualDays(t){let y=new Date(t).getUTCFullYear();return (y%4===0&&(y%100!==0||y%400===0))?366:365}
function fixed(v,min,max,msg){const t=typeof v==='string'?v.trim().replace(',','.'):String(v);
 if(!/^-?(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(t)||!Number.isFinite(+t)||+t<min||+t>max)throw Error(msg);
 return BigInt(Math.round(+t*100));
}
const amount=(v,min=0)=>fixed(v,min,1e9,'Проверь сумму: не более двух знаков после запятой.');
const bp=v=>fixed(v,0,100,'Укажи ставку от 0 до 100% с точностью до 0,01.');
const rub=n=>Number(n)/100;
const round=n=>(n+DEN/2n)/DEN;
function calculate(d,ops=[]){
 const a=stamp(d.start),b=stamp(d.end),cap=d.cap,rounding=d.rounding||'payout',timing=d.timing||'after';
 if(!Number.isFinite(a)||!Number.isFinite(b)||b<a||(b-a)/DAY+1>1827||!['none','monthly','daily'].includes(cap)||!['payout','daily'].includes(rounding)||!['before','after'].includes(timing))throw Error('Проверь даты и настройки. Срок расчёта — от 1 до 1 827 дней.');
 let balance=amount(d.amount,.01),net=balance,rate=bp(d.rate),paid=0n,pending=0n,actual=0n;
 const byDay=new Map(),rows=[];
 for(const x of ops){
  const t=stamp(x.date); if(!(t>=a&&t<=b))throw Error('Дата операции должна быть внутри периода начисления.');
  const changes=byDay.get(t)||{delta:0n,rate:null,actual:0n};
  if(x.kind==='rate'){if(changes.rate!==null)throw Error('На '+x.date+' уже задана смена ставки.');changes.rate=bp(x.value);}
  else if(x.kind==='actual'){changes.actual+=amount(x.value,.01);}
  else if(x.kind==='cash'||x.kind==null){const v=amount(x.value??x.delta,-1e9);if(!v)throw Error('Сумма операции не может быть нулевой.');changes.delta+=v;}
  else throw Error('Неизвестный тип операции.');
  byDay.set(t,changes);
 }
 const move=(v,t)=>{balance+=v;net+=v;if(balance<0n)throw Error('На '+ymd(t)+' снятие больше доступного остатка.');};
 for(let t=a;t<=b;t+=DAY){
  const c=byDay.get(t)||{delta:0n,rate:null,actual:0n}; if(c.rate!==null)rate=c.rate;actual+=c.actual;
  if(timing==='before')move(c.delta,t);
  const base=balance, days=annualDays(t);
  let daily=base*rate*(DEN/(10000n*BigInt(days)));
  if(rounding==='daily'||cap==='daily')daily=round(daily)*DEN;
  pending+=daily;
  // No same-day borrowing against interest not actually posted yet.
  if(timing==='after')move(c.delta,t);
  let posted=0n;
  if(cap==='daily'||(cap==='monthly'&&(new Date(t+DAY).getUTCDate()===1||t===b))){
   posted=round(pending);paid+=posted;balance+=posted;pending=0n;
  }
  rows.push({date:ymd(t),base:rub(base),rate:rub(rate),daily:rub(round(daily)),posted:rub(posted),earned:rub(paid+round(pending)),principal:rub(net),balance:rub(balance),delta:rub(c.delta),actual:rub(c.actual),value:rub(balance+round(pending))});
 }
 const interest=paid+round(pending);
 return {rows,days:rows.length,interest:rub(interest),capitalized:rub(paid),actual:rub(actual),unpaid:rub(round(pending)),total:rub(balance+round(pending)),net:rub(net)};
}
function quote(q,start){
 const a=stamp(start),days=Number(q.days);
 if(!Number.isFinite(a)||!Number.isInteger(days)||days<1||days>1827)throw Error('Укажи срок от 1 до 1 827 дней.');
 const cost=amount(q.cost??0);
 const v=calculate({...q,start,end:ymd(a+(days-1)*DAY)});
 const gain=rub(BigInt(Math.round(v.interest*100))-cost);
 const annual=gain>-Number(q.amount)?Math.expm1(Math.log1p(gain/Number(q.amount))*365/days)*100:NaN;
 return {interest:v.interest,total:v.total,gain,annual};
}
if(typeof module!=='undefined')module.exports={calculate,quote,stamp,ymd,DAY};
