'use strict';
const $=id=>document.getElementById(id);
const bind=(id,fn)=>$(id).onclick=fn;
const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'});
const nextDay=(date,delta)=>ymd(stamp(date)+DAY*delta);
const dateRu=(date)=>/^\d{4}-\d{2}-\d{2}$/.test(date)?date.split('-').reverse().join('.'):date;
const fmt=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}), nfmt=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:4});
const money=x=>fmt.format(x), num=x=>nfmt.format(x);
const text=(id,v)=>$(id).textContent=v;
const off=(id,v)=>$(id).hidden=v;
const wipe=id=>{const n=$(id);n.replaceChildren();return n};
function el(tag,str,cls){let n=document.createElement(tag);if(str!=null)n.textContent=str;if(cls)n.className=cls;return n}
function button(label,fn,cls){let b=el('button',label,cls);b.type='button';b.onclick=fn;return b}
function link(label,url){let a=el('a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a}
function read(id){return Object.fromEntries(new FormData($(id)))}
function ctl(form,name){return $(form).elements.namedItem(name)}
function fill(form,vals){for(const [n,v] of Object.entries(vals)){const c=ctl(form,n);if(c){if(c.type==='checkbox')c.checked=v==='yes';else c.value=v??''}}}
const defaults=()=>({version:2,active:'',deposits:[],c:[],quoteDate:''});
let state=defaults(),etag='',ready=false,stored=false,queue=Promise.resolve(), revision=0,isNew=false,opEdit=-1,qEdit=-1,last=null,marketRead=false;
const active=()=>state.deposits.find(x=>x.id===state.active);
const compareDate=()=>state.quoteDate||today();
const uid=()=>crypto.randomUUID();
const endpoint=(name,init)=>fetch('api/'+name,init);
function save(){
 if(!ready||!etag){text('saveStatus','Нет доступа к файлу записей');return Promise.resolve(false)}
 const ticket=++revision, body=JSON.stringify(state);
 stored=false;text('saveStatus','Сохраняю…');
 queue=queue.then(async()=>{
  try{
   const r=await endpoint('state',{method:'PUT',headers:{'Content-Type':'application/json','If-Match':etag},body});
   if(!r.ok)throw Error(await r.text());
   etag=r.headers.get('ETag');if(ticket===revision){stored=true;text('saveStatus','Сохранено на этом ПК')};return true;
  }catch(e){if(ticket===revision)text('saveStatus','Не сохранено · скачай копию JSON');text('dataStatus',e.message||'Записи не удалось сохранить.');return false}
 });
 return queue;
}
window.addEventListener('beforeunload',e=>{if(ready&&!stored){e.preventDefault();e.returnValue=''}});
function switchTo(id){
 document.querySelectorAll('.tab').forEach(b=>{b.setAttribute('aria-selected',b.dataset.tab===id?'true':'false');off(b.dataset.tab,b.dataset.tab!==id)});
 if(id==='market'&&!marketRead){marketRead=true;refreshMarket()}
}
document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>switchTo(b.dataset.tab));
function setDefaults(){return {name:'',bank:'',note:'',amount:'',rate:'',cap:'none',rounding:'payout',timing:'after',start:today(),end:nextDay(today(),89),verified:''}}
function resetOp(){opEdit=-1;off('cancelOp',true);fill('movement',{date:active()?.d.start||today(),kind:'cash',value:'',note:''});opLabel();text('movementStatus','')}
function opLabel(){
 const kind=ctl('movement','kind').value,rate=kind==='rate';text('opText',rate?'Новая ставка, % годовых':kind==='actual'?'Фактически зачислено, ₽':'Сумма, ₽ (+ пополнение, − снятие)');
 const f=ctl('movement','value');f.min=rate?'0':kind==='actual'?'.01':'-1000000000';f.max=rate?'100':'1000000000';
}
ctl('movement','kind').onchange=opLabel;
bind('cancelOp',resetOp);
function loadForm(){
 const item=active();
 fill('deposit',item?.d||setDefaults());
 text('formTitle',item?'Условия вклада':'Новый вклад');off('cancelDeposit',!isNew);
 resetOp();
}
function createDraft(){
 if(!ready)return;
 if(state.deposits.length>=50){text('saveStatus','Достигнут лимит в 50 вкладов');return;}
 isNew=true;loadForm();fill('deposit',setDefaults());text('formTitle','Новый вклад');text('depositStatus','');render();ctl('deposit','name').focus();
}
bind('newDeposit',createDraft);bind('emptyNew',createDraft);
bind('cancelDeposit',()=>{isNew=false;loadForm();text('depositStatus','');render()});
$('portfolio').onchange=()=>{
 state.active=$('portfolio').value;isNew=false;loadForm();text('depositStatus','');render();save();
};
bind('deleteDeposit',()=>{
 const a=active();if(!a||isNew||!window.confirm('Удалить «'+a.d.name+'» вместе с операциями? Это действие не отменяется.'))return;
 state.deposits=state.deposits.filter(x=>x.id!==a.id);state.active=state.deposits[0]?.id||'';loadForm();text('depositStatus','');render();save();
});
for(const k of ['bank','amount','rate','start','end','cap','rounding','timing'])ctl('deposit',k).oninput=()=>{ctl('deposit','verified').checked=false};
$('deposit').onsubmit=e=>{
 e.preventDefault();if(!ready)return;
 try{
  const cur=!isNew?active():null,row=cleanDeposit({id:cur?.id||uid(),d:read('deposit'),m:cur?.m||[]});
  if(cur)state.deposits[state.deposits.indexOf(cur)]=row;else state.deposits.push(row);
  state.active=row.id;isNew=false;loadForm();render();text('depositStatus','Расчёт обновлён.');save();
 }catch(e){text('depositStatus',e.message)}
};
$('movement').onsubmit=e=>{
 e.preventDefault();const a=active();if(!a||isNew||!ready)return;
 try{
  const x=read('movement'), m=[...a.m];
  if(opEdit<0)m.push(x);else m[opEdit]=x;
  if(m.length>500)throw Error('Не более 500 операций на вклад.');
  m.sort((x,y)=>x.date.localeCompare(y.date));calculate(a.d,m);if(x.kind==='rate'||(opEdit>=0&&a.m[opEdit]?.kind==='rate')){a.d.verified='';ctl('deposit','verified').checked=false}a.m=m;
  resetOp();render();text('movementStatus','Операция учтена.');save();
 }catch(e){text('movementStatus',e.message)}
};
function draw(rows){
 const w=620,h=240,left=103,right=18,top=16,bottom=37,ww=w-left-right,hh=h-top-bottom,ymax=Math.max(.01,rows.at(-1).earned);
 const pts=[[left,top+hh],...rows.map((r,i)=>[left+(i+1)*ww/rows.length,top+hh-r.earned/ymax*hh])];
 const d=pts.map(([x,y],i)=>(i?'L':'M')+x.toFixed(2)+' '+y.toFixed(2)).join(' ');
 const grid=[0,.25,.5,.75,1].map(f=>{let y=top+hh*(1-f);return '<path d="M'+left+' '+y+'H'+(w-right)+'" stroke="#304058"/><text x="0" y="'+(y+4)+'" class="axis">'+num(ymax*f)+' ₽</text>'}).join('');
 $('chart').innerHTML='<defs><linearGradient id="area" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#72ecc7" stop-opacity=".35"/><stop offset="1" stop-color="#72ecc7" stop-opacity=".015"/></linearGradient></defs>'+grid+'<path class="shade" d="'+d+'L'+(w-right)+' '+(top+hh)+'Z"/><path class="line" d="'+d+'"/><text x="'+left+'" y="'+(h-8)+'" class="axis">'+dateRu(rows[0].date)+'</text><text x="'+(w-right)+'" y="'+(h-8)+'" class="axis" text-anchor="end">'+dateRu(rows.at(-1).date)+'</text>';
}
function render(){
 const a=active(), sel=wipe('portfolio');
 if(!state.deposits.length){sel.append(el('option','Пока нет вкладов'));sel.disabled=true;}else{
  sel.disabled=!ready;for(const x of state.deposits){const o=el('option',x.d.name+(x.d.bank?' · '+x.d.bank:''));o.value=x.id;sel.append(o)}sel.value=state.active;
 }
 $('newDeposit').disabled=!ready;$('emptyNew').disabled=!ready;$('deleteDeposit').disabled=!ready||!a||isNew;
 off('emptyCalc',!!a||isNew);off('activeCalc',!a&&!isNew);
 for(const id of ['resultsPanel','chartCard','ledgerCard','movement'])off(id,!a||isNew);
 if(!a||isNew){last=null;return;}
 const d=a.d;last=calculate(d,a.m);const verified=d.verified==='yes';
 off('termsNote',verified);
 text('termsNote',verified?'':'Сценарий, не сумма от банка. Сверь остаток, договорную ставку, даты и капитализацию. В приложении нет доступа к твоему банку.');
 const k=wipe('kpis');
 for(const [label,value] of [['Остаток на начало',Number(d.amount)],['Доход за период',last.interest],['Расчётный остаток + доход',last.total]]){
  const card=el('div',null,'card kpi');card.append(el('small',label),el('strong',money(value)));k.append(card)
 }
 text('span',last.days+' дн.');
 const actual=last.rows.filter(x=>x.date<today()).at(-1)?.earned??0;
 text('calcNote','Начислено до вчера включительно по модели: '+money(actual)+'. '+(last.actual?'Фактически зачислено по твоим записям: '+money(last.actual)+'. ':'')+(d.rounding==='payout'&&d.cap!=='daily'?'Дневные суммы в таблице округлены для показа. Итог считается без промежуточного округления, поэтому возможна разница в копейках.':'Дневные начисления округляются до копейки.'));
 draw(last.rows);
 const body=wipe('ledger'),frag=document.createDocumentFragment();
 for(const x of last.rows){const tr=el('tr');for(const v of [dateRu(x.date),money(x.base),num(x.rate)+'%',money(x.daily),money(x.posted),money(x.earned)])tr.append(el('td',v));frag.append(tr);}
 body.append(frag);
 const mv=wipe('movements');
 if(!a.m.length)mv.append(el('p','Записей пока нет. Добавь пополнение, снятие или изменение ставки.','muted'));
 a.m.forEach((op,i)=>{
  const div=el('div',null,'entry op spread'), left=el('div'), acts=el('div',null,'row');
  left.append(el('b',dateRu(op.date)+' · '+(op.kind==='rate'?'Ставка '+num(Number(op.value))+'%':op.kind==='actual'?'Зачислено банком '+money(Number(op.value)):money(Number(op.value)))));
  if(op.note)left.append(el('small',op.note));
  acts.append(button('Править',()=>{opEdit=i;fill('movement',op);opLabel();off('cancelOp',false);text('movementStatus','Редактирование операции');ctl('movement','value').focus()}));
  acts.append(button('Удалить',()=>{if(!window.confirm('Удалить операцию за '+dateRu(op.date)+'?'))return;
   const m=a.m.filter((_,k)=>k!==i);try{calculate(a.d,m);if(op.kind==='rate'){a.d.verified='';ctl('deposit','verified').checked=false}a.m=m;resetOp();render();save()}catch(e){text('movementStatus',e.message)}
  },'danger'));div.append(left,acts);mv.append(div);
 });
}
function resetQuote(){qEdit=-1;off('cancelQuote',true);fill('candidate',{name:'',amount:active()?.d.amount||'',rate:'',days:'',cap:'none',cost:0,condition:''});text('candidateStatus','')}
bind('cancelQuote',resetQuote);
$('quoteStart').onchange=()=>{const v=$('quoteStart').value;if(!Number.isFinite(stamp(v))){$('quoteStart').value=compareDate();return;}state.quoteDate=v;comparison();save()};
$('candidate').onsubmit=e=>{
 e.preventDefault();if(!ready)return;
 try{
  const q=read('candidate');quote(q,compareDate());
  if(qEdit<0){if(state.c.length>=50)throw Error('Не более 50 вариантов.');state.c.push(q);}
  else state.c[qEdit]=q;
  resetQuote();comparison();text('candidateStatus','Сравнение обновлено.');save()
 }catch(e){text('candidateStatus',e.message)}
};
function comparison(){
 let base=wipe('comparison');$('quoteStart').value=compareDate();
 if(!state.c.length){base.append(el('div','Пока нет предложений. Добавь свой вариант или начни с «Рынок и ЦБ».','entry muted'));return}
 const groups=new Map();
 state.c.forEach((q,index)=>{const k=money(Number(q.amount))+' · '+q.days+' дн.';if(!groups.has(k))groups.set(k,[]);groups.get(k).push({...q,...quote(q,compareDate()),index})});
 for(const [label,quotes] of groups){
  base.append(el('h3',label,'sp'));const max=Math.max(1,...quotes.map(x=>x.gain));
  for(const x of quotes.sort((a,b)=>b.gain-a.gain)){
   let v=el('div',null,'entry wrap'), h=el('div',null,'spread'), bar=el('div',null,'bar'), ink=el('i'), acts=el('div',null,'row sp');
   h.append(el('h3',x.name),el('b',money(x.gain)));ink.style.width=Math.max(0,x.gain)/max*100+'%';bar.append(ink);
   v.append(h,bar,el('p',num(Number(x.rate))+'% · Проценты '+money(x.interest)+' · Расходы '+money(Number(x.cost)),'muted'));
   if(Number.isFinite(x.annual)&&Math.abs(x.annual)<10000)v.append(el('small','Годовой эквивалент: '+num(x.annual)+'% (не прогноз)'));
   if(x.condition)v.append(el('p',x.condition));
   acts.append(button('Править',()=>{qEdit=x.index;fill('candidate',state.c[qEdit]);off('cancelQuote',false);ctl('candidate','name').focus()}));
   acts.append(button('Удалить',()=>{if(!window.confirm('Удалить вариант сравнения?'))return;state.c.splice(x.index,1);resetQuote();comparison();save()},'danger'));
   v.append(acts);base.append(v);
  }
 }
}
const offers=[
 ['Финуслуги','Вклады по сумме, сроку и городу. Проверяй, что относится к ставке банка, а что к бонусу площадки.','https://finuslugi.ru/vklady','Сравнение рынка'],
 ['Россельхозбанк','Ставка, сроки, доступные пополнения и отдельные правила для новых денег.','https://www.rshb.ru/natural/deposits','Официальные условия'],
 ['Т-Банк','Сверь пополнение, срок и требования к ставке в твоём приложении.','https://www.tbank.ru/savings/deposit/','Официальные условия'],
 ['Альфа-Банк','Для повышенной ставки важно, что банк признаёт новыми деньгами.','https://alfabank.ru/make-money/deposits/','Официальные условия'],
 ['Совкомбанк','Проверь, нужны ли подписка, оборот по карте и выполнение условий весь срок.','https://sovcombank.ru/articles/novosti-kompanii/sovkombank-povisil-stavki-po-vkladam212','Официальные условия'],
];
function market(){
 const div=wipe('offers');
 for(const [title,desc,url,tag] of offers){
  const card=el('article',null,'entry');card.append(el('span',tag,'pill'),el('h3',title,'sp'),el('p',desc,'muted'));
  const r=el('div',null,'row sp');r.append(link('Открыть актуальные условия',url));
  r.append(button('Внести для сравнения',()=>{resetQuote();fill('candidate',{name:title+' · ',amount:active()?.d.amount||''});switchTo('compare');ctl('candidate','rate').focus()}));
  card.append(r);div.append(card)
 }
}
async function refreshMarket(){
 const b=$('refreshMarket');b.disabled=true;text('marketStatus','Запрашиваю открытые данные ЦБ…');
 try{
  const r=await endpoint('market');if(!r.ok)throw Error();const v=await r.json();
  if(v.key){text('keyVal',num(v.key.value)+'%');text('keyDate',v.key.date)}
  if(v.bench){text('benchVal',num(v.bench.value)+'%');text('benchDate',v.bench.date+' · декада')}
  const ok=Number(v.freshKey===true)+Number(v.freshBench===true);
  text('marketStatus',ok===2?'Оба показателя получены с сайта ЦБ. Даты данных рядом с цифрами.':ok===1?'Один показатель обновлён. Для второго оставлено последнее доступное значение.':'ЦБ не ответил. Сохранены последние доступные значения; проверь даты.');
 }catch{text('marketStatus','Не удалось обновить. Показаны последние доступные значения, проверь даты.')}
 finally{b.disabled=false}
}
bind('refreshMarket',refreshMarket);
function file(name,body,type){const u=URL.createObjectURL(new Blob([body],{type})),a=el('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),3500)}
bind('csv',()=>{if(!last)return;file('Vkladograf-daily.csv','\uFEFFДата;База ₽;Ставка %;Операции ₽;Дневные ₽;Капитализация ₽;Фактически зачислено ₽;Доход всего ₽;Итог с начислениями ₽\n'+last.rows.map(o=>[o.date,...[o.base,o.rate,o.delta,o.daily,o.posted,o.actual,o.earned,o.value].map(n=>n.toFixed(2).replace('.',','))].join(';')).join('\n'),'text/csv;charset=utf-8')});
bind('export',()=>{if(!ready)return;file('Vkladograf-backup.json',JSON.stringify(state,null,2),'application/json')});
bind('import',()=>$('upload').click());
$('upload').onchange=async e=>{
 try{
  if(!ready)throw Error('Сначала дождись загрузки хранилища.');
  let f=e.target.files[0];if(!f)return;if(f.size>2e6)throw Error('Файл резервной копии слишком большой.');
  const raw=JSON.parse(await f.text()),next=clean(raw);
  if(!window.confirm('Импорт заменит все вклады и сравнения в этом издании. Продолжить?'))return;
  state=next;isNew=false;loadForm();resetQuote();comparison();render();switchTo('calc');
  const ok=await save();
  if(ok)text('dataStatus',raw.version===1?'Старая копия импортирована: исключавшаяся дата заменена предыдущим днём, чтобы сохранить расчёт. Проверь дату возврата по договору.':'Копия восстановлена.');
 }catch(err){text('dataStatus','Не удалось импортировать. '+err.message)}finally{e.target.value=''}
};
async function init(){
 render();market();
 try{
  const r=await endpoint('state');if(!r.ok)throw Error();const data=clean(await r.json());
  etag=r.headers.get('ETag');state=data;ready=true;stored=true;
  text('editionLabel','Windows · данные на этом ПК');
  loadForm();resetQuote();comparison();render();text('saveStatus','Данные на этом ПК');
  setInterval(()=>{endpoint('ping').catch(()=>text('saveStatus','Приложение отключено · скачай копию JSON'))},45000);
 }catch{text('saveStatus','Не удалось загрузить записи');text('dataStatus','Файл не изменён. Закрой приложение и попробуй открыть его снова.')}
}
init();
