'use strict';
const str=(v,n)=>String(v??'').slice(0,n);
const idOK=v=>typeof v==='string'&&/^[\w-]{1,60}$/.test(v);
const decimal=v=>Number(String(v).trim().replace(',','.'));
function cleanDeposit(row){
 if(!row?.d||!Array.isArray(row.m)||row.m.length>500)throw Error('Некорректная запись вклада или слишком много операций.');
 const x=row.d,d={name:str(x.name,80)||'Вклад',bank:str(x.bank,80),note:str(x.note,1500),amount:x.amount,rate:x.rate,cap:x.cap,rounding:x.rounding||'payout',timing:x.timing||'after',start:x.start,end:x.end,verified:x.verified==='yes'?'yes':''};
 const m=row.m.map(y=>({date:y.date,kind:y.kind??'cash',value:y.value??y.delta,note:str(y.note,300)}));
 calculate(d,m);
 d.amount=decimal(d.amount);d.rate=decimal(d.rate);for(const x of m)x.value=decimal(x.value);
 return {id:row.id,d,m};
}
function clean(v){
 if(v?.version===1){
  const legacyEnd=stamp(v.d?.end);
  if(!Number.isFinite(legacyEnd))throw Error('Не найдена дата окончания предыдущей копии.');
  v={version:2,active:'imported',deposits:[{id:'imported',d:{...v.d,end:ymd(legacyEnd-DAY),timing:'before',verified:''},m:v.m}],c:v.c};
 }
 
 if(v?.version!==2||!Array.isArray(v.deposits)||v.deposits.length>50||!Array.isArray(v.c)||v.c.length>50)throw Error('Это не поддерживаемая копия Вкладографа.');
 const keys=new Set();
 const deposits=v.deposits.map(x=>{if(!idOK(x?.id)||keys.has(x.id))throw Error('Некорректный идентификатор вклада.');keys.add(x.id);return cleanDeposit(x);});
 const c=v.c.map(x=>{
  const q={name:str(x.name,80)||'Предложение',condition:str(x.condition,400),amount:x.amount,rate:x.rate,days:Number(x.days),cost:x.cost,cap:x.cap,rounding:x.rounding||'payout'};
  quote(q,'2026-01-01');q.amount=decimal(q.amount);q.rate=decimal(q.rate);q.cost=decimal(q.cost??0);return q;
 });
 return {version:2,active:keys.has(v.active)?v.active:(deposits[0]?.id||''),deposits,c,quoteDate:Number.isFinite(stamp(v.quoteDate))?v.quoteDate:''};
}
