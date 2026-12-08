const assert=require('node:assert/strict');
const fs=require('node:fs');const vm=require('node:vm');
const {randomUUID}=require('node:crypto');
const markup=fs.readFileSync('web/index.html','utf8');
const ids=new Map();
const callbacks=[];
function node(tag='stub'){
 return {tag,children:[],dataset:{},style:{},hidden:false,disabled:false,textContent:'',value:'',
  append(...c){this.children.push(...c)},replaceChildren(...c){this.children=c},setAttribute(n,v){this[n]=v},focus(){},click(){if(this.onclick)this.onclick({preventDefault(){},target:this})}};
}
const id=n=>{if(!ids.has(n)){assert.match(markup,new RegExp('id="'+n+'"'));ids.set(n,node(n));}return ids.get(n)};
for (const [_,f] of markup.matchAll(/<form[^>]*id="([^"]+)"/g)) {
 const body=markup.split('id="'+f+'"')[1].split('</form>')[0], controls=new Map();
 for(const [,name] of body.matchAll(/name="([^"]+)"/g)) { const k=node(name); k.type=name==='verified'?'checkbox':'text';controls.set(name,k); }
 id(f).elements={namedItem:n=>controls.get(n),controls};
}
const tabs=[...markup.matchAll(/data-tab="([^"]+)"/g)].map(([,s])=>({...node('tab'),dataset:{tab:s}}));
let disk={version:2,active:'',deposits:[],c:[]},rev=0,download='',marketCalls=0,confirm=true;
const context=vm.createContext({document:{getElementById:id,querySelectorAll:()=>tabs,createElement:t=>{const n=node(t);if(t==='a')n.click=()=>{download=n.download};return n},createDocumentFragment:()=>node('fragment')},
 window:{addEventListener:(n,cb)=>callbacks.push(cb),confirm:()=>confirm},
 setInterval:()=>0,setTimeout:()=>0, crypto:{randomUUID}, URL:{createObjectURL:()=> 'blob:fake',revokeObjectURL:()=>{}},Blob,
 FormData:class{constructor(f){this.f=f;} *[Symbol.iterator](){for(const [k,v] of this.f.elements.controls)if(v.type!=='checkbox'||v.checked)yield [k,v.type==='checkbox'?'yes':v.value]}},
 fetch:async (u,o={})=>{
  if(u==='api/market'){marketCalls++;return {ok:true,json:async()=>({key:{value:14,date:'08.12.2026'},bench:{value:13.325,date:'III.11.2026'},freshKey:true,freshBench:true})}}
  assert.equal(u,'api/state');
  if(o.method==='PUT'){assert.equal(o.headers['If-Match'],String(rev));disk=JSON.parse(o.body);rev++}
  return {ok:true,headers:{get:n=>n==='ETag'?String(rev):'Vkladograf'},json:async()=>structuredClone(disk)}
 }});
for(const f of ['engine','model','app'])vm.runInContext(fs.readFileSync('web/'+f+'.js','utf8'),context);
const idle=()=>new Promise(r=>setImmediate(r)),flush=()=>vm.runInContext('queue',context);
const click=n=>id(n).click();
const fill=(id1,v)=>vm.runInContext('fill('+JSON.stringify(id1)+','+JSON.stringify(v)+')',context);
const submit=n=>id(n).onsubmit({preventDefault(){}});
(async()=>{
 await idle();assert.equal(id('emptyCalc').hidden,false);assert.equal(disk.deposits.length,0);
 click('emptyNew');
 fill('deposit',{name:'Первый',bank:'Тест',note:'Условия',amount:'365000',rate:'10',start:'2026-01-01',end:'2026-01-10',cap:'none',rounding:'payout',timing:'after',verified:''});submit('deposit');await flush();
 assert.equal(disk.deposits.length,1);assert.equal(disk.deposits[0].d.note,'Условия');assert.match(id('kpis').children[1].children[1].textContent,/1\s000,00/);
 fill('movement',{date:'2026-01-06',kind:'cash',value:'36500',note:'пополнение'});submit('movement');await flush();
 assert.equal(disk.deposits[0].m[0].note,'пополнение');assert.match(id('kpis').children[1].children[1].textContent,/1\s040,00/);
 id('movements').children[0].children[1].children[0].click();fill('movement',{value:'-36500'});submit('movement');await flush();
 assert.match(id('kpis').children[1].children[1].textContent,/960,00/);
 fill('movement',{date:'2026-01-10',kind:'actual',value:'900',note:'Банк'});submit('movement');await flush();assert.match(id('calcNote').textContent,/900,00/);
 fill('movement',{date:'2026-01-02',kind:'rate',value:'12.3',note:'Промо'});submit('movement');await flush();
 assert.equal(disk.deposits[0].m[0].kind,'rate');
 click('csv');assert.equal(download,'Vkladograf-daily.csv');click('export');assert.equal(download,'Vkladograf-backup.json');
 const mine=disk.deposits[0].id;
 click('newDeposit');fill('deposit',{name:'Второй',amount:'10000',rate:'12.5',start:'2026-02-01',end:'2026-02-20'});submit('deposit');await flush();assert.equal(disk.deposits.length,2);
 id('portfolio').value=mine;id('portfolio').onchange();await flush();assert.equal(disk.active,mine);assert.equal(disk.deposits[0].m.length,3);
 fill('candidate',{name:'A',amount:'365000',rate:'10',days:'10',cap:'none',cost:'100',condition:'подписка'});submit('candidate');await flush();assert.equal(disk.c[0].condition,'подписка');assert.match(id('comparison').children[1].children[0].children[1].textContent,/900,00/);
 fill('candidate',{name:'B',amount:'365000',rate:'10',days:'30',cap:'none',cost:'0'});submit('candidate');await flush();assert.equal(id('comparison').children.length,4);
 tabs.find(t=>t.dataset.tab==='market').click();await idle();assert.equal(marketCalls,1);assert.match(id('marketStatus').textContent,/Оба показателя/);
 await id('upload').onchange({target:{files:[{size:20,text:async()=>JSON.stringify({version:1,d:{name:'Legacy',amount:365000,rate:10,start:'2026-01-01',end:'2026-01-11',cap:'none'},m:[],c:[]})}],value:''}});
 assert.equal(disk.deposits.length,1);assert.equal(disk.deposits[0].d.end,'2026-01-10');
 click('deleteDeposit');await flush();assert.equal(disk.deposits.length,0);assert.equal(id('emptyCalc').hidden,false);
 console.log('20 app interaction checks passed (DOM fixture, storage protocol stub)');
})().catch(err=>{console.error(err);process.exitCode=1});
