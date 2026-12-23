/* NGL 3.2.0: private physical-product inventory and valuation history.
 * Uses an opaque reserved override ID so existing V3 backups and sync preserve it.
 * No valuation data, personal region information, or API keys ship in public files.
 */
(function(global){
'use strict';
const STORE_ID='ngl-collection-value-v1';
const MAX_PRODUCTS=2500, MAX_PRICE=100000000, MAX_TEXT=240;
const PLATFORMS={NS:'Nintendo Switch',NS2:'Nintendo Switch 2',GC:'Nintendo GameCube',WII:'Nintendo Wii',WIIU:'Nintendo Wii U',SNES:'Super Nintendo',GB:'Game Boy'};
const REGIONS={US:'United States',JP:'Japan',ASIA:'Asia / English',UK:'United Kingdom',AUS:'Australia',NZ:'New Zealand',PAL:'Europe / PAL','MIDDLE EAST':'Middle East',OTHER:'Other'};
const METHODS={pricecharting_export:'PriceCharting · imported',pricecharting_researched:'PriceCharting · researched',used_asking:'Used asking price',local_market_estimate:'AU / NZ market estimate',regional_or_edition_proxy:'Regional / edition proxy',new_retail_benchmark:'New retail benchmark',manual:'Manual estimate',unpriced:'Not priced'};
const ESC=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=s=>String(s??'').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g,'');
const platform=s=>String(s??'').toUpperCase();
const dateOK=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const safeText=(v,max=MAX_TEXT)=>String(v??'').trim().slice(0,max);
const safeId=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(s)&&!['__proto__','constructor','prototype'].includes(s);
const object=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
const finiteCents=v=>Number.isSafeInteger(v)&&v>=0&&v<=MAX_PRICE;
const validRate=v=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=100;
const clone=x=>JSON.parse(JSON.stringify(x));
const nzd=c=>c===null||c===undefined?'—':'NZ$'+(c/100).toLocaleString('en-NZ',{minimumFractionDigits:2,maximumFractionDigits:2});
const shortNZ=c=>c===null||c===undefined?'—':'NZ$'+Math.round(c/100).toLocaleString('en-NZ');
const formatDate=d=>dateOK(d)?new Date(d+'T12:00:00').toLocaleDateString('en-NZ',{day:'numeric',month:'short',year:'numeric'}):'Not recorded';
const isSpecial=p=>/collector|deluxe|premium|special edition|abyss|limited edition|mirror edition|first press|anniversary edition/i.test(p.edition+' '+p.title);
const urlSafe=x=>{try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password?u.href.slice(0,2000):null}catch{return null}};
const validCoverData=x=>typeof x==='string'&&x.length<=400000&&/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(x)?x:null;
const currencyOK=c=>['USD','NZD','JPY','EUR','AUD'].includes(c);
function titleKey(t,p){const n=norm(t);const p1=platform(p);if(p1==='NS2'&&n==='hollowknightsilksongnintendoswitch2edition')return 'hollowknightsilksong';if(p1==='NS'&&n==='inkonbinionestoremanystories')return 'inkonbini';return n}
function cleanLink(l){
 if(!object(l))return null;
 const title=safeText(l.title),p=platform(l.platform??l.platformCode);
 if(!title||!Object.hasOwn(PLATFORMS,p))return null;
 return {title,platform:p,...(safeId(l.gameId)?{gameId:l.gameId}:{})};
}
function normalizedPrice(v){
 if(!object(v))return null;
 const method=Object.hasOwn(METHODS,v.method)?v.method:'unpriced';
 const cents=v.amount_nzd_cents===null?null:v.amount_nzd_cents;
 if(cents!==null&&!finiteCents(cents))throw Error('Invalid NZD amount in valuation file.');
 if(cents===null||method==='unpriced')return {cents:null,method:'unpriced',provisional:false,date:null,notes:safeText(v.notes,1000),url:urlSafe(v.source_url)};
 return {cents,method,provisional:!!v.provisional||!['pricecharting_export','pricecharting_researched'].includes(method),date:dateOK(v.source_observed_on)?v.source_observed_on:null,notes:safeText(v.notes,1000),url:urlSafe(v.source_url),sourceAmount:Number.isFinite(v.source_amount)&&v.source_amount>=0?v.source_amount:null,sourceCurrency:currencyOK(v.source_currency)?v.source_currency:null,fx:typeof v.fx_nzd_per_unit==='number'&&v.fx_nzd_per_unit>0&&Number.isFinite(v.fx_nzd_per_unit)?v.fx_nzd_per_unit:null};
}
function normalizedReplacement(v){
 if(v==null)return null;
 if(!object(v)||!finiteCents(v.amount_nzd_cents)||!finiteCents(v.base_nzd_cents)||!finiteCents(v.shipping_nzd_cents)||!finiteCents(v.gst_nzd_cents)||v.amount_nzd_cents!==v.base_nzd_cents+v.shipping_nzd_cents+v.gst_nzd_cents||!['high','medium','low'].includes(v.confidence)||!dateOK(v.observed_on))throw Error('Invalid replacement value in valuation file.');
 return {cents:v.amount_nzd_cents,baseCents:v.base_nzd_cents,shippingCents:v.shipping_nzd_cents,gstCents:v.gst_nzd_cents,confidence:v.confidence,provisional:v.confidence!=='high',method:safeText(v.source_type,100),date:v.observed_on,notes:safeText(v.note,1200),url:urlSafe(v.source_url),sourceAmount:Number.isFinite(v.source_amount)?v.source_amount:null,sourceCurrency:safeText(v.source_currency,8),fx:Number.isFinite(v.fx_nzd_per_unit)?v.fx_nzd_per_unit:null};
}
const emptyReplacement=()=>({cents:null,method:'unpriced',provisional:false,date:null});
function priceFor(p,mode='market'){return mode==='replacement'?(p.replacement||emptyReplacement()):p.price}
function importInventory(raw){
 if(!object(raw)||raw.schema_version!=='ngl-valuation-1'||!Array.isArray(raw.physical_items)||!raw.physical_items.length||raw.physical_items.length>MAX_PRODUCTS)throw Error('Select an NGL valuation JSON file, not a game backup or PriceCharting CSV.');
 const meta=raw.valuation_snapshot;
 if(!object(meta)||meta.display_currency!=='NZD'||!dateOK(meta.snapshot_date))throw Error('Invalid snapshot date or display currency. This app requires NZD valuations.');
 const ids=new Set(),pids=new Set(),products=raw.physical_items.map(x=>{
  if(!object(x)||!safeId(x.physical_id)||ids.has(x.physical_id))throw Error('Duplicate or invalid physical product ID.');
  ids.add(x.physical_id);
  const title=safeText(x.catalogue_title),p=platform(x.platform),region=safeText(x.actual_region,60).toUpperCase(),condition=String(x.condition).toLowerCase()==='sealed'?'Sealed':String(x.condition).toUpperCase()==='CIB'?'CIB':null;
  const qty=Number(x.quantity);
  if(!title||!Object.hasOwn(PLATFORMS,p)||!region||!condition||!Number.isInteger(qty)||qty<1||qty>99)throw Error('Invalid title, platform, region, condition or quantity: '+title);
  const pc=x.pricecharting_product_id==null?null:String(x.pricecharting_product_id);
  if(pc!==null&&(!/^\d{1,12}$/.test(pc)||pids.has(pc)))throw Error('Duplicate or invalid PriceCharting product ID: '+title);
  if(pc)pids.add(pc);
  const price=normalizedPrice(x.valuation);
  if(!price)throw Error('Missing valuation: '+title);
  const links=(Array.isArray(x.game_links)?x.game_links:[]).map(cleanLink).filter(Boolean);
  return {id:x.physical_id,title,platform:p,region,condition,quantity:qty,edition:safeText(x.edition_notes),pcId:pc,pcTitle:safeText(x.pricecharting_catalogue_title),pcPlatform:safeText(x.pricecharting_platform),pcURL:urlSafe(x.pricecharting_url),regionNote:safeText(x.region_matching,500),review:!!x.monthly_update?.requires_edition_review,pricePolicy:x.monthly_update?.price_policy==='local_market'?'local_market':'pricecharting',coverURL:urlSafe(x.artwork?.url),coverData:validCoverData(x.artwork?.data),artworkSource:urlSafe(x.artwork?.source_url),links,price,replacement:normalizedReplacement(x.replacement_valuation)};
 });
 const rate=Number(meta.fx?.USD?.nzd_per_unit);
 const inv={schema:1,snapshotDate:meta.snapshot_date,rate:validRate(rate)?rate:null,productCount:products.length,products};
 validateInventory(inv);
 return inv;
}
function validateInventory(inv){
 if(!object(inv)||inv.schema!==1||!dateOK(inv.snapshotDate)||!Array.isArray(inv.products)||inv.products.length>MAX_PRODUCTS)throw Error('Invalid stored collection valuation.');
 let ids=new Set(),pids=new Set();
 for(const p of inv.products){
  if(!object(p)||!safeId(p.id)||ids.has(p.id)||typeof p.title!=='string'||!p.title.trim()||p.title.length>MAX_TEXT||!Object.hasOwn(PLATFORMS,p.platform)||typeof p.region!=='string'||!p.region.trim()||p.region.length>60||!['CIB','Sealed'].includes(p.condition)||!Number.isInteger(p.quantity)||p.quantity<1||p.quantity>99||!Array.isArray(p.links)||p.links.length>30||p.links.some(l=>!cleanLink(l))||!object(p.price)||!Object.hasOwn(METHODS,p.price.method)||!(p.price.cents===null||finiteCents(p.price.cents))||(p.price.cents===null)!==(p.price.method==='unpriced')||(p.price.date!==null&&!dateOK(p.price.date)))throw Error('Invalid physical product record.');
  if(p.replacement!=null){const r=p.replacement;if(!object(r)||!finiteCents(r.cents)||!finiteCents(r.baseCents)||!finiteCents(r.shippingCents)||!finiteCents(r.gstCents)||r.cents!==r.baseCents+r.shippingCents+r.gstCents||!['high','medium','low'].includes(r.confidence)||!dateOK(r.date))throw Error('Invalid replacement price record.');}
  ids.add(p.id);if(p.pcId!==null&&p.pcId!==undefined){if(typeof p.pcId!=='string'||!/^\d{1,12}$/.test(p.pcId)||pids.has(p.pcId))throw Error('Duplicate or invalid PriceCharting ID.');pids.add(String(p.pcId))}
 }
 return inv;
}
function stats(products,mode='market'){
 let total=0,priced=0,unknown=0,provisional=0,provisionalCount=0,pc=0,pcCount=0,lowCount=0,values=[];
 for(const p of products){const price=priceFor(p,mode);if(price.cents===null){unknown+=p.quantity;continue}const amount=price.cents*p.quantity;total+=amount;priced+=p.quantity;if(price.provisional){provisional+=amount;provisionalCount+=p.quantity}if(price.confidence==='low')lowCount+=p.quantity;if(['pricecharting_export','pricecharting_researched'].includes(price.method)){pc+=amount;pcCount+=p.quantity}for(let q=0;q<p.quantity;q++)values.push(price.cents)}
 values.sort((a,b)=>a-b);const median=values.length?Math.round((values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2):null;
 return {total,priced,unknown,provisional,provisionalCount,pc,pcCount,count:priced+unknown,average:priced?Math.round(total/priced):null,median,lowCount};
}
function grouped(products,key,mode='market'){const groups=new Map();for(const p of products){const k=p[key];if(!groups.has(k))groups.set(k,[]);groups.get(k).push(p)}return [...groups].map(([key,items])=>({key,...stats(items,mode)})).sort((a,b)=>b.total-a.total||a.key.localeCompare(b.key))}
function parseCSV(text){
 if(typeof text!=='string'||text.length>5*1024*1024)throw Error('CSV is too large.');
 // RFC 4180: BOM, CRLF, quoted commas, escaped quotes and quoted line breaks.
 const s=text.replace(/^\uFEFF/,'');let q=false,field='',fields=[],rows=[];
 for(let i=0;i<s.length;i++){const c=s[i];if(q){if(c==='"'){if(s[i+1]==='"'){field+='"';i++}else q=false}else field+=c;continue}if(c==='"'&&field===''){q=true;continue}if(c===','){fields.push(field);field='';continue}if(c==='\n'||c==='\r'){if(c==='\r'&&s[i+1]==='\n')i++;fields.push(field);if(fields.some(x=>x!==''))rows.push(fields);field='';fields=[];continue}field+=c}
 if(q)throw Error('CSV contains an unterminated quoted field.');fields.push(field);if(fields.some(x=>x!==''))rows.push(fields);
 if(rows.length<2)throw Error('CSV is empty.');
 const header=rows.shift().map(x=>x.trim().toLowerCase()),required=['id','product-name','console-name','price-in-pennies','condition-id','quantity'];
 if(new Set(header).size!==header.length||required.some(k=>!header.includes(k)))throw Error('This is not the PriceCharting collection CSV format. Unzip the export first.');
 if(rows.length>10000)throw Error('Too many CSV rows.');
 return rows.map((r,i)=>{
  if(r.length!==header.length)throw Error('Malformed CSV row '+(i+2)+'.');
  const get=k=>r[header.indexOf(k)]?.trim();
  const id=get('id'),amount=get('price-in-pennies'),condition=get('condition-id'),qty=get('quantity');
  if(!/^\d{1,12}$/.test(id)||!/^(?:\d+)?$/.test(amount)||!/^\d+$/.test(condition)||!/^\d+$/.test(qty))throw Error('Invalid ID, price, quantity or condition in row '+(i+2)+'.');
  const cents=amount===''?0:Number(amount),quantity=Number(qty);
  if(!finiteCents(cents)||!Number.isInteger(quantity)||quantity<1||quantity>99)throw Error('Invalid value in row '+(i+2)+'.');
  return {id,title:safeText(get('product-name')),console:safeText(get('console-name')),cents,condition:Number(condition),quantity};
 });
}
function refreshFromCSV(current,rows,{date,currency,rate}){
 validateInventory(current);
 if(!dateOK(date)||date<current.snapshotDate)throw Error('Snapshot date must be on or after the current valuation date.');
 if(!['USD','NZD'].includes(currency))throw Error('Select the export currency explicitly.');
 if(currency==='USD'&&!validRate(rate))throw Error('Enter the NZD amount for one USD, e.g. 1.8622.');
 if(currency==='NZD')rate=1;
 const groups=new Map();for(const r of rows){if(!groups.has(r.id))groups.set(r.id,[]);groups.get(r.id).push(r)}
 const updated=clone(current);updated.snapshotDate=date;updated.rate=currency==='USD'?rate:current.rate;updated.lastImport={date,currency,rate};
 const used=new Set(),issues=[],changes=[];let count=0;
 for(const p of updated.products){
  if(!p.pcId){issues.push({title:p.title,reason:'No approved PriceCharting ID'});continue}
  const list=groups.get(String(p.pcId));
  if(!list){issues.push({title:p.title,reason:'Missing from export'});continue}
  used.add(String(p.pcId));
  if(list.length!==1){issues.push({title:p.title,reason:'Duplicate product ID in export'});continue}
  const r=list[0],expected=p.condition==='Sealed'?2:3;
  if(r.condition!==expected){issues.push({title:p.title,reason:'Export condition differs from owned copy'});continue}
  if(r.quantity!==p.quantity){issues.push({title:p.title,reason:'Export quantity differs from owned copies'});continue}
  if(p.pricePolicy==='local_market'){issues.push({title:p.title,reason:'Local AU/NZ market estimate protected; retained previous estimate'});continue}
  if(p.review){issues.push({title:p.title,reason:'Edition review required; retained previous estimate'});continue}
  if(p.pcPlatform&&norm(r.console)!==norm(p.pcPlatform)){issues.push({title:p.title,reason:'Catalogue platform differs'});continue}
  if(r.cents<=0){issues.push({title:p.title,reason:'No valid export price'});continue}
  const cents=Math.round(r.cents*rate);if(!finiteCents(cents)){issues.push({title:p.title,reason:'Converted price exceeds supported range'});continue}
  const previous=p.price.cents;const palProxy=['AUS','NZ','UK'].includes(p.region)&&/PAL/i.test(r.console);
  p.price={cents,method:'pricecharting_export',provisional:palProxy,date,notes:'Matched approved product ID, condition and quantity.'+(palProxy?' PAL catalogue may pool regional packaging.':''),url:p.pcURL||'https://www.pricecharting.com/offers?product='+p.pcId,sourceAmount:r.cents/100,sourceCurrency:currency,fx:rate};
  count++;if(previous!==cents)changes.push({title:p.title,before:previous,after:cents});
 }
 const unmatched=rows.filter(r=>!used.has(r.id));
 validateInventory(updated);
 return {inventory:updated,updated:count,issues,changes,unmatched,before:stats(current.products),after:stats(updated.products)};
}
function resolveLinks(product,games){
 const found=new Map();
 for(const link of product.links){
  const sameTitle=g=>platform(g.platformCode)===link.platform&&titleKey(g.title,g.platformCode)===titleKey(link.title,link.platform);
  let exact=link.gameId?games.find(g=>String(g.id)===link.gameId&&sameTitle(g)):null;
  if(!exact){const candidates=games.filter(sameTitle);if(candidates.length===1)exact=candidates[0]}
  if(exact)found.set(String(exact.id),exact);
 }
 return [...found.values()];
}
const pure={STORE_ID,importInventory,validateInventory,stats,grouped,parseCSV,refreshFromCSV,resolveLinks,isSpecial,nzd,priceFor,normalizedReplacement};
if(typeof module!=='undefined'&&module.exports){module.exports=pure;return}
let A=null;
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>Array.from(r.querySelectorAll(s));
const h=ESC;
let filter={query:'',platform:'',region:'',edition:'',source:'',sort:'value',page:1};
let preview=null;
let viewMode='market';
const activePrice=p=>priceFor(p,viewMode);
const shownTotal=s=>s.priced?nzd(s.total):'—';
const store=()=>A?.state()?.overrides?.[STORE_ID]||{};
function current(){const x=store().inventory;try{return x?validateInventory(x):null}catch{return null}}
function history(){return Object.entries(store()).filter(([k,v])=>k.startsWith('history_')&&object(v)&&dateOK(v.date)&&Number.isSafeInteger(v.total)&&v.total>=0).map(([,v])=>v).sort((a,b)=>a.date.localeCompare(b.date))}
function commitInventory(next,reason,priorHistory=[]){
 validateInventory(next);
 if(!A.safety('Before '+reason))throw Error('Could not create a safety snapshot. Export your NGL backup first.');
 const previous=clone(A.state().overrides?.[STORE_ID]||{});
 const previousStamps=clone(A.state().stamps);
 const s=stats(next.products);
 for(const v of priorHistory.slice(0,1500))if(object(v)&&dateOK(v.date)&&Number.isSafeInteger(v.total)&&v.total>=0&&Number.isSafeInteger(v.count)&&v.count>=0&&Number.isSafeInteger(v.priced)&&v.priced>=0&&v.priced<=v.count&&!Object.hasOwn(store(),'history_'+v.date)&&v.date<next.snapshotDate)A.saveField('history_'+v.date,{date:v.date,total:v.total,count:v.count,priced:v.priced,provisional:Number.isSafeInteger(v.provisional)?v.provisional:0,unknown:v.count-v.priced});
 A.saveField('inventory',next);
 A.saveField('history_'+next.snapshotDate,{date:next.snapshotDate,total:s.total,priced:s.priced,count:s.count,provisional:s.provisional,unknown:s.unknown});
 if(!A.persist()){
  if(Object.keys(previous).length)A.state().overrides[STORE_ID]=previous;else delete A.state().overrides[STORE_ID];
  A.state().stamps=previousStamps;throw Error('Could not save valuation. Export a backup or free local storage and retry.');
 }
 closeDialog();A.render();A.toast('Collection valuation saved');
}
function closeDialog(){const d=$('#valueDialog');if(d?.open)d.close();preview=null}
function dialog(html){const el=$('#valueDialog');$('#valueDialogContent').innerHTML=html; if(!el.open)el.showModal();A.bindImages(el);return $('#valueDialogContent')}
const action=(name,txt,classes='ghost',id='')=>'<button type="button" class="'+classes+'" data-value-action="'+name+'"'+(id?' data-value-id="'+h(id)+'"':'')+'>'+h(txt)+'</button>';
const hrefLink=(url,label)=>urlSafe(url)?'<a class="value-source-link" href="'+h(urlSafe(url))+'" target="_blank" rel="noopener noreferrer">'+h(label)+'</a>':'';
const tag=(txt,cl='')=>'<span class="value-tag '+cl+'">'+h(txt)+'</span>';
function coverFor(p){
 const fallback='<div class="value-cover-placeholder" aria-label="No linked game cover">'+h(p.platform)+'</div>';
 const custom=validCoverData(p.coverData);if(custom)return '<img loading="lazy" decoding="async" src="'+h(custom)+'" data-fallback="icons/icon-512.png" alt="'+h(p.title)+'">';
 const g=resolveLinks(p,A.games()).find(g=>g.cover||g.coverData);if(g)return A.image(g);
 const wished=Object.values(A.state()?.wishlist||{}).find(w=>w&&(w.cover||w.coverData)&&platform(w.platformCode)===p.platform&&(titleKey(w.title,w.platformCode)===titleKey(p.title,p.platform)||p.links.some(l=>l.platform===p.platform&&titleKey(l.title,l.platform)===titleKey(w.title,w.platformCode))));
 if(wished)return A.image(wished,false);
 const url=urlSafe(p.coverURL);if(url)return '<img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="'+h(url)+'" data-fallback="icons/icon-512.png" alt="'+h(p.title)+'">';
 return g?A.image(g):fallback;
}
function home(){const el=$('#homeValue');if(!el)return;const inv=current();if(!inv){el.innerHTML='<div><p class="value-overline">Collection value</p><h2>Track your collection</h2><p class="muted small-copy">Import your private valuation in NZD.</p></div>'+action('goto','Set up','primary');return}const m=stats(inv.products),r=stats(inv.products,'replacement');el.innerHTML='<div class="value-home-amount"><p class="value-overline">Market value · NZD</p><strong>'+shownTotal(m)+'</strong><p class="value-replacement-home">Replacement: <b>'+shownTotal(r)+'</b>'+(r.priced!==r.count?' · '+r.priced+'/'+r.count+' priced':'')+'</p><p class="muted small-copy">'+m.priced+' of '+m.count+' physical products priced</p></div>'+action('goto','View value','primary')}
function barGroup(label,groups,total,map){return '<section class="panel value-breakdown"><h2 class="section-title">'+h(label)+'</h2>'+groups.map(g=>'<div class="value-bar-row"><div><span>'+h(map[g.key]||g.key)+'</span><small>'+g.priced+'/'+g.count+' priced</small></div><strong>'+shownTotal(g)+'</strong><div class="value-bar"><i style="width:'+(total?Math.min(100,100*g.total/total):0).toFixed(2)+'%"></i></div></div>').join('')+'</section>'}
function historyHTML(points){
 if(!points.length)return '<div class="empty">No valuation snapshots yet.</div>';
 const last=points[points.length-1],first=points[0],change=last.total-first.total;
 if(points.length===1)return '<div class="value-history-empty"><span class="value-dot"></span><div><strong>'+nzd(last.total)+'</strong><p class="muted small-copy">'+h(formatDate(last.date))+' · First recorded snapshot</p></div></div><p class="muted small-copy">Import next month’s CSV to start the history chart.</p>';
 const series=points.slice(-36);
 const min=Math.min(...series.map(p=>p.total)),max=Math.max(...series.map(p=>p.total)),span=Math.max(max-min,10000);
 const start=Date.parse(series[0].date),end=Date.parse(series.at(-1).date),duration=Math.max(end-start,86400000);
 const xs=p=>28+(Date.parse(p.date)-start)/duration*544,ys=p=>146-(p.total-min)/span*106;
 const line=series.map(p=>xs(p).toFixed(2)+','+ys(p).toFixed(2)).join(' ');
 return '<div class="value-history-summary"><strong>'+nzd(last.total)+'</strong><span class="'+(change<0?'value-down':'value-up')+'">'+(change>=0?'+':'−')+nzd(Math.abs(change))+' since first snapshot</span></div><div class="value-chart"><svg viewBox="0 0 600 174" role="img" aria-label="Estimated NZD collection value history">'+[44,95,146].map(y=>'<line x1="28" x2="572" y1="'+y+'" y2="'+y+'" class="value-gridline"/>').join('')+'<polyline points="'+line+'" class="value-chart-line"/>'+series.map(p=>'<circle cx="'+xs(p)+'" cy="'+ys(p)+'" r="4" class="value-chart-point"><title>'+h(formatDate(p.date)+' — '+nzd(p.total))+'</title></circle>').join('')+'</svg><div class="value-chart-labels"><span>'+h(formatDate(series[0].date))+'</span><span>'+h(formatDate(series.at(-1).date))+'</span></div></div><details class="value-history-details"><summary>All '+points.length+' snapshots</summary>'+points.slice().reverse().map(p=>'<div class="value-history-row"><span>'+h(formatDate(p.date))+' <small class="muted">'+p.priced+'/'+p.count+' priced</small></span><strong>'+nzd(p.total)+'</strong></div>').join('')+'</details><p class="muted small-copy">Includes changes in the collection, market prices and exchange rates; not an investment return.</p>'
}
function opt(list,current,first,map={}){return (first!==null?'<option value="">'+h(first)+'</option>':'')+list.map(v=>'<option value="'+h(v)+'" '+(current===v?'selected':'')+'>'+h(map[v]||v)+'</option>').join('')}
function screen(){
 const root=$('#valueContent');if(!root)return;
 const inv=current();
 if(!inv){root.innerHTML='<section class="panel value-setup"><h2>Import your collection valuation</h2><p class="muted">Load your prepared NGL valuation JSON once. It contains the physical editions, region, condition and estimated prices. Digital games are excluded.</p><label class="primary value-file">Import valuation JSON<input id="valueInitialFile" type="file" accept=".json,application/json"></label><p class="muted small-copy">Your file stays in local NGL data and is included in NGL backups. If private sync is enabled, it syncs with your existing account. Do not upload it to GitHub.</p></section>';return}
 const ps=inv.products,m=stats(ps),r=stats(ps,'replacement'),s=stats(ps,viewMode),replacementMode=viewMode==='replacement';
 const byPlatform=grouped(ps,'platform',viewMode),byRegion=grouped(ps,'region',viewMode);
 const top=ps.filter(p=>activePrice(p).cents!==null).sort((a,b)=>activePrice(b).cents*b.quantity-activePrice(a).cents*a.quantity).slice(0,6);
 const unlinked=ps.filter(p=>!resolveLinks(p,A.games()).length).length;
 const stale=ps.filter(p=>activePrice(p).date&&activePrice(p).date<inv.snapshotDate).length;
 const latestReplacement=ps.map(p=>p.replacement?.date||'').sort().at(-1);
 root.innerHTML='<section class="panel value-hero"><div class="value-hero-head"><div><p class="value-overline">Physical collection · NZD</p><div class="value-dual-cards"><button class="value-mode-card '+(!replacementMode?'selected':'')+'" type="button" data-value-action="market-mode" aria-pressed="'+(!replacementMode)+'"><small>Market value</small><strong>'+shownTotal(m)+'</strong><span>'+m.priced+'/'+m.count+' priced</span></button><button class="value-mode-card '+(replacementMode?'selected':'')+'" type="button" data-value-action="replacement-mode" aria-pressed="'+replacementMode+'"><small>Replacement value</small><strong>'+shownTotal(r)+'</strong><span>'+r.priced+'/'+r.count+' estimated</span></button></div><p class="muted small-copy">'+(replacementMode?'Latest replacement research '+h(formatDate(latestReplacement)):'Market snapshot '+h(formatDate(inv.snapshotDate)))+'</p></div><div class="value-hero-actions">'+action('csv','Update market from CSV','primary')+action('add','Add physical product')+'</div></div><div class="value-coverage"><i style="width:'+(s.count?s.priced/s.count*100:0)+'%"></i></div><div class="value-kpis"><div><strong>'+nzd(s.average)+'</strong><small>Average (priced)</small></div><div><strong>'+nzd(s.median)+'</strong><small>Median (priced)</small></div><div><strong>'+s.unknown+'</strong><small>Unpriced</small></div></div><p class="muted small-copy">'+(replacementMode?'Indicative landed costs: equivalent edition, condition, postage and applicable GST. '+s.lowCount+' low-confidence estimates; '+s.provisionalCount+' medium or low confidence. Not an insurance appraisal.':'Includes '+s.provisionalCount+' provisional market prices, such as retail benchmarks or regional proxies. '+(stale?stale+' item prices predate this snapshot. ':''))+' Bundles count once; digital games are excluded.</p></section>'+
 (replacementMode?'<section class="panel"><h2 class="section-title">Replacement estimates</h2><p class="muted small-copy">This mode shows the most recently researched replacement costs. It is not updated by PriceCharting CSV imports. Review sources and landed-cost assumptions in each product. Market history is available in Market value mode.</p></section>':'<section class="panel"><div class="section-head"><h2>Market value history</h2>'+tag('NZD')+'</div>'+historyHTML(history())+'</section>')+
 '<div class="value-break-grid">'+barGroup('By platform',byPlatform,s.total,PLATFORMS)+barGroup('By region',byRegion,s.total,REGIONS)+'</div>'+
 '<section class="panel"><div class="section-head"><h2>Most valuable products</h2>'+action('top','All products','link-btn')+'</div><div class="value-top-grid">'+top.map(p=>'<button type="button" class="value-top-card" data-value-action="detail" data-value-id="'+h(p.id)+'">'+coverFor(p)+'<span><b>'+h(p.title)+'</b><small>'+h(p.region)+' · '+h(p.platform)+'</small><strong>'+nzd(activePrice(p).cents*p.quantity)+'</strong></span></button>').join('')+'</div></section>'+
 '<section class="panel" id="valueInventory"><div class="section-head"><h2>Physical products</h2><span class="muted small-copy" id="valueResultCount"></span></div><div class="value-filter-grid"><input id="valueSearch" type="search" placeholder="Search title or edition" aria-label="Search physical products" value="'+h(filter.query)+'"><select id="valuePlatform" aria-label="Filter platform">'+opt(['switch-family',...byPlatform.map(g=>g.key)],filter.platform,'All platforms',{'switch-family':'Switch & Switch 2',...PLATFORMS})+'</select><select id="valueRegion" aria-label="Filter region">'+opt(byRegion.map(g=>g.key),filter.region,'All regions',REGIONS)+'</select><select id="valueEdition" aria-label="Filter editions">'+opt(['special','standard','sealed'],filter.edition,'All editions',{special:'Collector / special',standard:'Other editions',sealed:'Sealed'})+'</select><select id="valueSource" aria-label="Filter pricing sources">'+opt(replacementMode?['high','medium','low','unpriced','unlinked']:['pricecharting','provisional','unpriced','unlinked'],filter.source,'All price sources',{pricecharting:'PriceCharting',provisional:'Provisional estimates',high:'High confidence',medium:'Medium confidence',low:'Low confidence',unpriced:'Not priced',unlinked:'Not linked to game'})+'</select><select id="valueSort" aria-label="Sort products">'+opt(['value','low','title','recent'],filter.sort,null,{value:'Highest value',low:'Lowest value',title:'Title A–Z',recent:'Recently valued'})+'</select></div><p class="muted small-copy">'+(unlinked?unlinked+' products are not yet linked to a game in this app. Their values are still included. ':'')+'Tap a product to see source, edition, condition and linked games.</p><div id="valueRows"></div><div id="valuePages" class="value-pagination"></div></section>'+
 '<section class="panel value-tools"><div class="section-head"><h2>Manage valuation data</h2></div><div class="row-actions">'+action('export','Export private valuation')+action('replace','Replace with valuation JSON')+'</div><p class="muted small-copy">Your existing NGL backup includes this valuation and history. This separate export contains only valuation records, for safekeeping.</p></section>';
 A.bindImages(root);renderRows();
}
function filteredProducts(inv){let list=inv.products.filter(p=>{
 const q=norm(filter.query);
 return (!q||norm(p.title+' '+p.edition+' '+p.pcTitle).includes(q))&&(!filter.platform||(filter.platform==='switch-family'?['NS','NS2'].includes(p.platform):p.platform===filter.platform))&&(!filter.region||filter.region===p.region)&&(!filter.edition||(filter.edition==='special'?isSpecial(p):filter.edition==='sealed'?p.condition==='Sealed':!isSpecial(p)))&&(!filter.source||(filter.source==='pricecharting'?['pricecharting_export','pricecharting_researched'].includes(p.price.method):filter.source==='provisional'?activePrice(p).provisional:['high','medium','low'].includes(filter.source)?activePrice(p).confidence===filter.source:filter.source==='unpriced'?activePrice(p).cents===null:!resolveLinks(p,A.games()).length));
 });const total=p=>activePrice(p).cents===null?null:activePrice(p).cents*p.quantity;
 return list.sort((a,b)=>{if(filter.sort==='title')return a.title.localeCompare(b.title);if(filter.sort==='recent')return (activePrice(b).date||'').localeCompare(activePrice(a).date||'')||a.title.localeCompare(b.title);const av=total(a),bv=total(b);if(av===null)return bv===null?a.title.localeCompare(b.title):1;if(bv===null)return -1;return (filter.sort==='low'?av-bv:bv-av)||a.title.localeCompare(b.title)})
}
function methodTag(p){
 if(viewMode==='replacement'){const r=activePrice(p);return r.cents===null?tag('Unpriced','value-muted'):tag(r.confidence[0].toUpperCase()+r.confidence.slice(1)+' confidence',r.confidence==='high'?'value-pricecharting':'value-provisional');}
 if(p.price.cents===null)return tag('Unpriced','value-muted');
 if(p.price.provisional)return tag(METHODS[p.price.method]||'Provisional','value-provisional');
 return tag(METHODS[p.price.method]||'Estimate','value-pricecharting');
}
function renderRows(){
 const inv=current(),root=$('#valueRows');if(!inv||!root)return;
 const list=filteredProducts(inv),pageSize=30,pages=Math.max(1,Math.ceil(list.length/pageSize));filter.page=Math.max(1,Math.min(pages,filter.page));
 const chunk=list.slice((filter.page-1)*pageSize,filter.page*pageSize),subtotal=stats(list,viewMode);
 $('#valueResultCount').textContent=list.length+' products · '+shownTotal(subtotal);
 root.innerHTML=chunk.length?chunk.map(p=>'<button type="button" class="value-product-row" data-value-action="detail" data-value-id="'+h(p.id)+'">'+coverFor(p)+'<span class="value-row-copy"><b>'+h(p.title)+'</b><small>'+h(PLATFORMS[p.platform])+' · '+h(p.region)+' · '+h(p.condition)+(p.quantity>1?' · ×'+p.quantity:'')+'</small>'+(p.edition?'<small class="value-edition">'+h(p.edition)+'</small>':'')+'<span class="value-row-tags">'+methodTag(p)+(viewMode==='market'&&p.price.date&&p.price.date<inv.snapshotDate?tag('Older price','value-muted'):'')+'</span></span><span class="value-row-price"><strong>'+nzd(activePrice(p).cents===null?null:activePrice(p).cents*p.quantity)+'</strong><small>'+h(activePrice(p).date?formatDate(activePrice(p).date):'No price')+'</small></span></button>').join(''):'<div class="empty">No matching products.</div>';
 $('#valuePages').innerHTML=pages>1?'<button type="button" class="ghost" data-value-action="prev" '+(filter.page===1?'disabled':'')+'>Previous</button><span>Page '+filter.page+' of '+pages+'</span><button type="button" class="ghost" data-value-action="next" '+(filter.page===pages?'disabled':'')+'>Next</button>':'';
 A.bindImages(root);
}
function gameDetails(g){
 const inv=current();if(!inv||g.format==='Digital')return '';
 const found=inv.products.filter(p=>resolveLinks(p,A.games()).some(x=>String(x.id)===String(g.id)));
 if(!found.length)return '<div class="value-game-detail"><span class="muted small-copy">No linked physical valuation</span>'+action('add-linked','Add edition','link-btn',String(g.id))+'</div>';
 return '<div class="value-game-detail"><p class="value-overline">Physical collection value</p>'+found.map(p=>'<button class="value-game-product" type="button" data-value-action="detail" data-value-id="'+h(p.id)+'"><span><b>'+h(p.title)+'</b><small>'+h(p.region)+' · '+h(p.condition)+(p.edition?' · '+h(p.edition):'')+(p.links.length>1?' · Shared physical bundle':'')+'</small></span><span class="value-game-prices"><small>Market</small><strong>'+nzd(p.price.cents===null?null:p.price.cents*p.quantity)+'</strong><small>Replacement</small><strong>'+nzd(p.replacement?p.replacement.cents*p.quantity:null)+'</strong></span></button>').join('')+'<p class="muted small-copy">Product estimates in NZD. Shared bundles are counted once in the collection total.</p></div>';
}
function help(){dialog('<h2>Collection valuation</h2><p>Your estimates are for owned physical products, including multiple editions of one game. Digital games are excluded and physical bundles are counted once.</p><ul class="value-help"><li><b>PriceCharting:</b> matched by approved catalogue product ID, condition and quantity.</li><li><b>Provisional estimates:</b> alternate regional or edition prices, used asking prices and new retail benchmarks. These are not completed-sale CIB prices.</li><li><b>Monthly update:</b> download your collection CSV, unzip it, select its currency and enter the exchange rate if USD. Preview and confirm before saving. Missing, zero, duplicate, wrong-condition or wrong-quantity prices stay unchanged. Protected local AU/NZ estimates stay unchanged until manually reviewed.</li><li><b>Replacement:</b> estimated cost to obtain equivalent physical editions delivered to NZ, including indicative freight and GST where applicable. Current listings or explicitly marked proxies; not a guaranteed quote. The market CSV never overwrites replacement prices.</li><li><b>Privacy:</b> valuations and history are stored with your private NGL data, not the published master library. Your existing private sync includes them.</li><li><b>History:</b> the same date updates one snapshot; later dates create new entries. No live pricing service or paid API is connected.</li></ul><p class="muted small-copy">Estimated values only; not appraisals. Price sources may be cached and actual values vary with packaging and condition.</p>'+action('close','Close','primary'))}
function replacementDetails(p){
 const r=p.replacement;if(!r)return '<section class="value-replacement-detail"><h3>Replacement value</h3><p class="muted small-copy">Not yet estimated.</p></section>';
 return '<section class="value-replacement-detail"><h3>Replacement value · '+nzd(r.cents*p.quantity)+'</h3>'+tag(r.confidence+' item-price confidence',r.confidence==='high'?'value-pricecharting':'value-provisional')+'<div class="value-detail-list"><div><span>Item benchmark (per copy)</span><b>'+nzd(r.baseCents)+'</b></div>'+(r.sourceAmount!==null&&r.sourceAmount!==undefined?'<div><span>Original source price</span><b>'+h(r.sourceCurrency)+' '+h(r.sourceAmount)+'</b></div>':'')+'<div><span>Estimated freight / handling</span><b>'+nzd(r.shippingCents)+'</b></div><div><span>Estimated NZ GST</span><b>'+nzd(r.gstCents)+'</b></div><div><span>Research date</span><b>'+h(formatDate(r.date))+'</b></div></div><p class="muted small-copy">'+h(r.notes||'Indicative replacement price.')+'</p>'+hrefLink(r.url,'Open replacement source')+'</section>';
}
function detail(id){
 const p=current()?.products.find(x=>x.id===id);if(!p)return;
 if($('#gameDialog')?.open)$('#gameDialog').close();
 const games=resolveLinks(p,A.games());
 dialog('<div class="value-detail-head">'+coverFor(p)+'<div><p class="value-overline">'+h(PLATFORMS[p.platform])+' · '+h(p.region)+'</p><h2>'+h(p.title)+'</h2><p class="value-overline">Market value</p><div class="value-detail-price">'+nzd(p.price.cents===null?null:p.price.cents*p.quantity)+'</div>'+tag(METHODS[p.price.method]||'Market estimate',p.price.provisional?'value-provisional':'value-pricecharting')+'</div></div><div class="value-detail-list"><div><span>Condition</span><b>'+h(p.condition)+'</b></div><div><span>Edition</span><b>'+h(p.edition||'Standard / unspecified')+'</b></div><div><span>Quantity</span><b>'+p.quantity+'</b></div><div><span>Price observed</span><b>'+h(formatDate(p.price.date))+'</b></div><div><span>PriceCharting ID</span><b>'+h(p.pcId||'Not linked')+'</b></div></div><p class="muted small-copy">'+h(p.price.notes||'No source note.')+'</p>'+hrefLink(p.price.url||p.pcURL,'Open price source')+(p.pricePolicy==='local_market'?'<p class="note">Local AU/NZ market estimate is protected from monthly PriceCharting CSV updates. Review it manually when local evidence changes.</p>':p.review?'<p class="note">Catalogue edition needs review before CSV updates can replace this price.</p>':'')+(p.artworkSource?'<p class="muted small-copy">'+hrefLink(p.artworkSource,'Artwork source')+'</p>':'')+replacementDetails(p)+'<h3>Linked games</h3>'+(games.length?games.map(g=>action('open-game',g.title,'ghost',String(g.id))).join(' '):'<p class="muted">No matching game in the current NGL library yet.</p>')+(p.links.length>1?'<p class="muted small-copy">This is one physical product containing multiple games.</p>':'')+'<div class="dialog-actions">'+action('remove','Remove product','ghost danger-text',p.id)+action('close','Close')+action('edit','Edit product','primary',p.id)+'</div>');
}
function field(label,inside){return '<label class="value-field"><span>'+h(label)+'</span>'+inside+'</label>'}
function edit(id='',linkGameId=''){
 const inv=current();if(!inv){A.navigate('value');return}
 const old=inv.products.find(p=>p.id===id),g=linkGameId?A.gameById(linkGameId):null;
 if($('#gameDialog')?.open)$('#gameDialog').close();
 const region=old?.region||'US',plat=old?.platform||platform(g?.platformCode)||'NS';
 const games=A.games().filter(g=>g.format!=='Digital').slice().sort((a,b)=>a.title.localeCompare(b.title));const links=old?.links||[];
 const regionOptions=[...new Set([...Object.keys(REGIONS),region])];
 const selectLinks=games.map(g=>'<option value="'+h(String(g.id))+'" '+((linkGameId&&String(g.id)===linkGameId)?'selected':'')+'>'+h(g.title+' · '+g.platformCode)+'</option>').join('');
 dialog('<h2>'+(old?'Edit physical product':'Add physical product')+'</h2><form id="valueEditForm"><div class="value-edit-grid">'+field('Title','<input name="title" required maxlength="240" value="'+h(old?.title||g?.title||'')+'">')+field('Platform','<select name="platform">'+opt(Object.keys(PLATFORMS),plat,null,PLATFORMS)+'</select>')+field('Region','<select name="region">'+opt(regionOptions,region,null,REGIONS)+'</select>')+field('Edition / notes','<input name="edition" maxlength="240" value="'+h(old?.edition||'')+'" placeholder="Collector’s edition, etc.">')+field('Condition','<select name="condition">'+opt(['CIB','Sealed'],old?.condition||'CIB',null,{CIB:'Complete in box (unsealed)',Sealed:'Sealed'})+'</select>')+field('Quantity','<input name="quantity" type="number" min="1" max="99" step="1" required value="'+(old?.quantity||1)+'">')+field('PriceCharting product ID (optional)','<input name="pcId" inputmode="numeric" pattern="[0-9]{1,12}" value="'+h(old?.pcId||'')+'">')+field('Estimated unit value (NZD)','<input name="amount" type="number" min="0" max="1000000" step="0.01" value="'+(old?.price.cents!=null?(old.price.cents/100).toFixed(2):'')+'" placeholder="Leave blank if unknown">')+field('Replacement amount (landed NZD)','<input name="replacementAmount" type="number" min="0.01" max="1000000" step="0.01" value="'+(old?.replacement?(old.replacement.cents/100).toFixed(2):'')+'" placeholder="Leave blank if unknown">')+field('Replacement source / note','<input name="replacementNote" maxlength="1200" value="'+h(old?.replacement?.notes||'')+'">')+field('Replacement source URL (HTTPS)','<input name="replacementURL" type="url" value="'+h(old?.replacement?.url||'')+'">')+field('Price source / note','<input name="note" maxlength="1000" value="'+h(old?.price.notes||'')+'">')+field('Source URL (optional, HTTPS)','<input name="url" type="url" value="'+h(old?.price.url||'')+'">')+'</div><label class="check"><input type="checkbox" name="review"  '+(old?.review?'checked':'')+'> Require edition review before CSV can overwrite price</label><label class="check"><input type="checkbox" name="localMarket" '+(old?.pricePolicy==='local_market'?'checked':'')+'> Protect local AU/NZ market estimate from CSV updates</label><p class="muted small-copy">Changing the estimate records a manual NZD price. Leave the existing price unchanged to preserve its source. A changed product ID or edition must be verified before enabling automatic updates.</p><h3>Link a game (optional)</h3><p class="muted small-copy">'+(links.length?'Existing links: '+h(links.map(l=>l.title).join(', ')):'Link a physical game to show its estimate on the game details page. Keep this blank if the game is not in NGL yet.')+'</p><select name="link"><option value="">'+(old?'Keep existing links':'No explicit link')+'</option>'+selectLinks+'</select>'+(old?'<label class="check"><input type="checkbox" name="clearLinks"> Clear existing links</label>':'')+'<h3>Product artwork</h3>'+field('Optional cover image file (stored privately)','<input name="coverFile" type="file" accept="image/*">')+field('Optional HTTPS cover image URL','<input name="coverURL" type="url" value="'+h(old?.coverURL||'')+'">')+'<label class="check"><input type="checkbox" name="clearCover"> Remove uploaded cover (use linked game or URL)</label><div class="dialog-actions">'+action('close','Cancel')+'<button type="submit" class="primary">Save product</button></div></form>');
 const f=$('#valueEditForm');f.onsubmit=async e=>{e.preventDefault();const button=f.querySelector('button[type=submit]');button.disabled=true;try{
  const latest=current();if(!latest)throw Error('Valuation no longer available.');
  const d=new FormData(f),title=safeText(d.get('title')),p=String(d.get('platform')),region=safeText(d.get('region'),60),condition=String(d.get('condition')),edition=safeText(d.get('edition')),qty=Number(d.get('quantity')),pcId=safeText(d.get('pcId'))||null,amount=safeText(d.get('amount')),cents=amount===''?null:Math.round(Number(amount)*100),note=safeText(d.get('note'),1000),url=urlSafe(d.get('url'));
  if(!title||!PLATFORMS[p]||!region||!['CIB','Sealed'].includes(condition)||!Number.isInteger(qty)||qty<1||qty>99||cents!==null&&!finiteCents(cents))throw Error('Check title, condition, quantity and price.');
  if(d.get('url')&&!url)throw Error('Source URL must use HTTPS.');
  if(pcId&&(!/^\d{1,12}$/.test(pcId)||latest.products.some(x=>x.id!==id&&x.pcId===pcId)))throw Error('PriceCharting ID must be numeric and unique.');
  const changedSource=old?(old.price.cents!==cents||old.price.notes!==note||old.price.url!==url):true;
  const identityChanged=old&&(old.title!==title||old.pcId!==pcId||old.edition!==edition||old.region!==region||old.platform!==p||old.condition!==condition);
  let linked=d.has('clearLinks')?[]:clone(old?.links||[]);const add=A.gameById(d.get('link'));
  if(add){const link={title:add.title,platform:platform(add.platformCode),gameId:String(add.id)};if(!linked.some(l=>titleKey(l.title,l.platform)===titleKey(link.title,link.platform)&&l.platform===link.platform))linked.push(link)}
  if(!linked.length&&!d.has('clearLinks'))linked=[{title,platform:p}];
  const date=A.today()<latest.snapshotDate?latest.snapshotDate:A.today();
  const preservePrice=old&&!changedSource&&!identityChanged;
  const price=preservePrice?old.price:{cents,method:cents===null?'unpriced':d.has('localMarket')?'local_market_estimate':'manual',provisional:cents!==null,date:cents===null?null:date,notes:note||'Owner-entered NZD estimate.',url,sourceAmount:cents===null?null:cents/100,sourceCurrency:'NZD',fx:1};
  // Do not implicitly reuse the previous condition's market estimate.
  if(identityChanged&&cents!==null&&!changedSource&&!confirm('The edition, region, condition or catalogue ID changed. Keep this amount as a provisional manual estimate?'))return;
  let coverData=d.has('clearCover')?null:validCoverData(old?.coverData);
  const coverFile=d.get('coverFile');
  if(coverFile?.size){if(!A.localCover)throw Error('Cover image upload is unavailable.');coverData=validCoverData(await A.localCover(coverFile));if(!coverData)throw Error('Could not prepare the cover image.')}
  const coverURL=urlSafe(d.get('coverURL'));if(d.get('coverURL')&&!coverURL)throw Error('Cover URL must use HTTPS.');
  const ra=safeText(d.get('replacementAmount')),rc=ra===''?null:Math.round(Number(ra)*100),rn=safeText(d.get('replacementNote'),1200),ru=urlSafe(d.get('replacementURL'));
  if(rc!==null&&(!finiteCents(rc)||rc===0))throw Error('Check replacement amount.');
  if(d.get('replacementURL')&&!ru)throw Error('Replacement URL must use HTTPS.');
  let replacement=null;
  if(rc!==null){const unchanged=old?.replacement&&old.replacement.cents===rc&&old.replacement.notes===rn&&old.replacement.url===ru;if(unchanged&&!identityChanged)replacement=old.replacement;else if(!unchanged||!identityChanged||confirm('The product identity changed. Retain this replacement amount as a low-confidence manual estimate?'))replacement={cents:rc,baseCents:rc,shippingCents:0,gstCents:0,confidence:'low',provisional:true,method:'Owner-entered landed estimate',date,notes:rn||'Owner-entered landed cost; item, freight and GST not separately specified.',url:ru};}
  const item={id:old?.id||('local-'+(global.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2))),title,platform:p,region,condition,quantity:qty,edition,pcId,pcTitle:old?.pcId===pcId?old?.pcTitle||'':'',pcPlatform:old?.pcId===pcId?old?.pcPlatform||'':'',pcURL:pcId?'https://www.pricecharting.com/offers?product='+pcId:null,regionNote:old?.regionNote||'',review:d.has('review')||!!identityChanged||(!old&&!!pcId),pricePolicy:d.has('localMarket')?'local_market':'pricecharting',coverData,coverURL,artworkSource:old?.coverURL===coverURL?old?.artworkSource||null:null,links:linked,price,replacement};
  const next=clone(latest);next.snapshotDate=date;next.products=next.products.filter(x=>x.id!==item.id);next.products.push(item);next.productCount=next.products.length;commitInventory(next,'editing physical product');
 }catch(err){alert(err.message)}finally{button.disabled=false}};
}
function csvDialog(){
 const inv=current();if(!inv)return;
 dialog('<h2>Monthly valuation update</h2><form id="valueCsvForm">'+field('PriceCharting collection CSV','<input name="csv" type="file" accept=".csv,text/csv" required>')+field('Snapshot date','<input name="date" type="date" required min="'+h(inv.snapshotDate)+'" value="'+h(A.today()<inv.snapshotDate?inv.snapshotDate:A.today())+'">')+field('CSV price currency','<select name="currency" required><option value="">Choose export currency</option><option value="USD">USD (usual PriceCharting export)</option><option value="NZD">NZD (only if confirmed)</option></select>')+'<div id="valueRateGroup" class="hidden">'+field('NZD per 1 USD','<input name="rate" type="number" min="0.000001" max="100" step="any" placeholder="e.g. 1.8622">')+'<p class="muted small-copy">Check the exchange rate for the snapshot date. '+(inv.rate?'Previous USD rate: '+h(inv.rate)+'. ':'')+hrefLink('https://www.xe.com/currencyconverter/convert/?Amount=1&From=USD&To=NZD','Check USD/NZD rate')+'</p></div><p class="muted small-copy">Export your collection from PriceCharting, unzip the download and select the CSV. No API key is required; the file is processed locally. Manual estimates and unmatched prices are retained.</p><div class="dialog-actions">'+action('close','Cancel')+'<button type="submit" class="primary">Preview update</button></div></form>');
 const form=$('#valueCsvForm');form.elements.currency.onchange=()=>{$('#valueRateGroup').classList.toggle('hidden',form.elements.currency.value!=='USD');form.elements.rate.required=form.elements.currency.value==='USD'};
 form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button[type=submit]');b.disabled=true;try{const d=new FormData(form),file=d.get('csv');if(!file?.size||file.size>5*1024*1024)throw Error('Choose a PriceCharting CSV under 5 MB.');const original=current();const rows=parseCSV(await file.text());const result=refreshFromCSV(original,rows,{date:String(d.get('date')),currency:String(d.get('currency')),rate:Number(d.get('rate'))});preview={result,base:JSON.stringify(original)};showPreview(result)}catch(err){alert(err.message);b.disabled=false}};
}
function showPreview(r){
 const delta=r.after.total-r.before.total;
 dialog('<h2>Review price update</h2><div class="value-compare"><div><small>Current snapshot</small><strong>'+nzd(r.before.total)+'</strong></div><div><small>Proposed snapshot</small><strong>'+nzd(r.after.total)+'</strong><small class="'+(delta<0?'value-down':'value-up')+'">'+(delta>=0?'+':'−')+nzd(Math.abs(delta))+'</small></div></div><div class="value-preview-stats"><b>'+r.updated+' matched prices</b><span>'+r.issues.length+' retained / unpriced</span><span>'+r.unmatched.length+' unrelated export rows ignored</span></div><p class="muted small-copy">No games, scores, tiers, replacement costs or purchase details will be changed.</p>'+(r.changes.length?'<details open><summary>'+r.changes.length+' price changes</summary><div class="value-issue-list">'+r.changes.map(x=>'<div><span>'+h(x.title)+'</span><b>'+nzd(x.before)+' → '+nzd(x.after)+'</b></div>').join('')+'</div></details>':'')+(r.issues.length?'<details><summary>Retained or missing prices</summary><div class="value-issue-list">'+r.issues.map(x=>'<div><span>'+h(x.title)+'</span><small>'+h(x.reason)+'</small></div>').join('')+'</div></details>':'')+(r.unmatched.length?'<details><summary>Ignored export rows</summary><div class="value-issue-list">'+r.unmatched.map(x=>'<div><span>'+h(x.title)+'</span><small>'+h(x.console)+' · ID '+h(x.id)+'</small></div>').join('')+'</div></details>':'')+'<div class="dialog-actions">'+action('csv','Back')+action('close','Cancel')+'<button class="primary" type="button" data-value-action="apply-csv" '+(r.updated?'':'disabled')+'>Apply update</button></div>');
}
async function initialFile(file){
 if(!file)return;
 try{
  if(file.size>10*1024*1024)throw Error('Valuation JSON exceeds 10 MB.');
  const raw=JSON.parse(await file.text());
  let next;
  // Full source valuation or app's portable valuation-only export.
  if(raw?.app==='NGL private valuation'&&raw?.version===1){next=validateInventory(raw.inventory);if(!Array.isArray(raw.history))throw Error('Invalid valuation history.');}
  else next=importInventory(raw);
  const old=current();
  if(old&&next.snapshotDate<old.snapshotDate)throw Error('This valuation is older than the current inventory. Use an NGL safety backup if you intend to restore a previous state.');
  if(old&&next.products.every(p=>!p.replacement)&&old.products.some(p=>p.replacement)){
   const byId=new Map(old.products.map(p=>[p.id,p]));
   for(const p of next.products){const prev=byId.get(p.id);if(prev?.replacement&&['title','platform','region','condition','edition','pcId'].every(k=>prev[k]===p[k]))p.replacement=clone(prev.replacement)}
  }

  if(old&&!confirm('Replace existing physical valuation inventory with this file? Your games, scores, tiers and historical snapshots are retained. Any separately added or edited physical valuation records may be overwritten. Export a backup first.'))return;
  const s=stats(next.products),r=stats(next.products,'replacement');
  if(!confirm('Import '+s.count+' physical products? Market '+shownTotal(s)+'; replacement '+shownTotal(r)+' ('+r.priced+' priced). No games or rankings will be changed.'))return;
  // Portable history is retained only when valid, and never overrides an existing date.
  const prev=raw?.app==='NGL private valuation'?raw.history:[];
  commitInventory(next,'importing valuation JSON',prev);
 }catch(err){alert(err.message)}
}
function exportPrivate(){
 const inv=current();if(!inv)return;
 const blob=new Blob([JSON.stringify({app:'NGL private valuation',version:1,inventory:inv,history:history()},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='NGL-private-valuation-'+A.today()+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);A.toast('Private valuation exported');
}
function init(adapter){
 A=adapter;
 document.addEventListener('click',e=>{const b=e.target.closest('[data-value-action]');if(!b||b.disabled)return;e.preventDefault();const act=b.dataset.valueAction,id=b.dataset.valueId;try{
  switch(act){
   case'market-mode':case'replacement-mode':viewMode=act==='market-mode'?'market':'replacement';filter.source='';filter.page=1;screen();break;case'goto':A.navigate('value');break;case'help':help();break;case'close':closeDialog();break;case'detail':detail(id);break;case'edit':edit(id);break;case'add':edit();break;case'add-linked':edit('',id);break;case'csv':csvDialog();break;case'open-game':closeDialog();A.openGame(id);break;
   case'apply-csv':if(!preview)throw Error('No preview available.');if(JSON.stringify(current())!==preview.base)throw Error('Collection changed after preview. Run the CSV preview again.');commitInventory(preview.result.inventory,'applying monthly CSV');break;
   case'prev':filter.page--;renderRows();$('#valueInventory').scrollIntoView({block:'start'});break;
   case'next':filter.page++;renderRows();$('#valueInventory').scrollIntoView({block:'start'});break;
   case'top':filter={query:'',platform:'',region:'',edition:'',source:'',sort:'value',page:1};screen();$('#valueInventory').scrollIntoView({block:'start'});break;
   case'replace':dialog('<h2>Replace valuation inventory</h2><p>Use a prepared NGL valuation JSON or a valuation-only export. Game rankings, journal, wishlist and existing history remain unchanged.</p><label class="primary value-file">Choose valuation JSON<input id="valueInitialFile" type="file" accept=".json,application/json"></label><div class="dialog-actions">'+action('close','Cancel')+'</div>');break;
   case'export':exportPrivate();break;
   case'remove':{const inv=current(),p=inv?.products.find(x=>x.id===id);if(!p||!confirm('Remove '+p.title+' from the valuation inventory only? This does not delete the game or any ranking.'))return;const next=clone(inv);next.products=next.products.filter(x=>x.id!==id);next.productCount=next.products.length;next.snapshotDate=A.today()<next.snapshotDate?next.snapshotDate:A.today();commitInventory(next,'removing physical product');break}
  }
 }catch(err){alert(err.message)}});
 document.addEventListener('input',e=>{if(e.target.id==='valueSearch'){filter.query=e.target.value;filter.page=1;renderRows()}});
 const selectMap={valuePlatform:'platform',valueRegion:'region',valueEdition:'edition',valueSource:'source',valueSort:'sort'};
 document.addEventListener('change',e=>{if(e.target.id==='valueInitialFile'){const f=e.target.files?.[0];e.target.value='';initialFile(f);return}const key=selectMap[e.target.id];if(key){filter[key]=e.target.value;filter.page=1;renderRows()}});
}
global.NGLValue={...pure,init,home,screen,gameDetails};
})(globalThis);
