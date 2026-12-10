/* NGL 3.0 data layer. Deliberately retains the V2 storage identity. */
(function(global){
'use strict';
const TIERS=['S','A','B','C','D','E','U'], STATUS={unplayed:'Not Played',playing:'Have Played',active:'Currently Playing',played:'Finished',dropped:'Stopped'};
const KEY='ngl-user-state-v1', LEGACY=['ngl-state-v21','ngl-state-v2','ngl-state-v1'];
const MAPS=['overrides','wishlist','journal','custom','stamps'];
const clone=x=>JSON.parse(JSON.stringify(x));
const record=x=>x&&typeof x==='object'&&!Array.isArray(x);
const safeKey=k=>typeof k==='string'&&k.length>0&&k.length<=160&&!['__proto__','prototype','constructor'].includes(k);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const num=x=>x!==null&&x!==undefined&&x!==''&&Number.isFinite(Number(x))?Number(x):null;
const uid=()=>global.crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`;
const cleanMap=x=>Object.fromEntries(Object.entries(record(x)?x:{}).filter(([k])=>safeKey(k)));
const blank=()=>({overrides:{},tierOrder:Object.fromEntries(TIERS.map(t=>[t,[]])),customGames:[],recent:[],wishlist:{},journal:{},custom:{},shortlist:[],stamps:{},preferences:{},schema:4});
function validateBase(games,tiers){
 if(!Array.isArray(games)||games.length===0)throw Error('Game database missing or invalid');
 const ids=games.map(g=>String(g?.id??''));
 if(ids.some(i=>!safeKey(i))||new Set(ids).size!==ids.length||games.some(g=>!g.title||typeof g.title!=='string'))throw Error('Invalid or duplicate game IDs');
 if(!record(tiers)||TIERS.some(t=>!Array.isArray(tiers[t])))throw Error('Tier database invalid');
 return true;
}
function migrate(input, initialTier, ids=[]){
 const x=record(input)?input:{};const s=blank();
 s.overrides=Object.fromEntries(Object.entries(cleanMap(x.overrides)).filter(([,v])=>record(v)).map(([k,v])=>[k,cleanMap(v)]));
 s.custom=cleanMap(x.custom);for(const g of Array.isArray(x.customGames)?x.customGames:[]){const id=String(g?.id??'');if(safeKey(id)&&g.title&&!Object.hasOwn(s.custom,id))s.custom[id]=g;}
 s.wishlist=cleanMap(x.wishlist);s.journal=cleanMap(x.journal);s.stamps=cleanMap(x.stamps);s.preferences=cleanMap(x.preferences);
 s.shortlist=Array.isArray(x.shortlist)?[...new Set(x.shortlist.map(String).filter(safeKey))]:[];
 s.recent=Array.isArray(x.recent)?x.recent.map(String).filter(safeKey).slice(0,20):[];
 const source=record(x.tierOrder)?x.tierOrder:initialTier||s.tierOrder;const seen=new Set();
 for(const t of TIERS)for(const k of Array.isArray(source[t])?source[t]:[]){const id=String(k);if(safeKey(id)&&!seen.has(id)){s.tierOrder[t].push(id);seen.add(id)}}
 // Retain unknown IDs and edits: a stale/offline master must never silently delete data.
 for(const id of [...ids.map(String),...Object.keys(s.custom).filter(k=>s.custom[k])])if(safeKey(id)&&!seen.has(id)){s.tierOrder.U.push(id);seen.add(id)}
 s.customGames=Object.values(s.custom).filter(g=>record(g)&&g.title);return s;
}
function parseBackup(obj,initialTier,ids){
 if(!record(obj))throw Error('Invalid backup');const x=obj.state||obj;
 if(!record(x)||!record(x.overrides)||!record(x.tierOrder)||TIERS.some(t=>!Array.isArray(x.tierOrder[t])))throw Error('Invalid NGL backup structure');
 const all=TIERS.flatMap(t=>x.tierOrder[t].map(String));if(all.some(i=>!safeKey(i))||new Set(all).size!==all.length)throw Error('Backup contains invalid/duplicate tier IDs');
 return migrate(x,initialTier,ids);
}
function stamp(s,path){let t=Date.now();const old=Number(s.stamps[path])||0;s.stamps[path]=Math.max(t,old+1);return s.stamps[path]}
function setField(s,id,key,val){id=String(id);if(!safeKey(id)||!safeKey(key))throw Error('Invalid key');s.overrides[id]??={};if(val===undefined)delete s.overrides[id][key];else s.overrides[id][key]=val;stamp(s,`o:${id}:${key}`)}
function setItem(s,map,id,value){if(!['custom','wishlist','journal'].includes(map)||!safeKey(id))throw Error('Invalid record');if(value===undefined)delete s[map][id];else s[map][id]=value;stamp(s,`${map}:${id}`);s.customGames=Object.values(s.custom).filter(Boolean)}
function move(s,id,t,before=null){if(!TIERS.includes(t))throw Error('Invalid tier');id=String(id);for(const k of TIERS)s.tierOrder[k]=s.tierOrder[k].filter(x=>x!==id);const ix=before===null?-1:s.tierOrder[t].indexOf(String(before));if(ix<0)s.tierOrder[t].push(id);else s.tierOrder[t].splice(ix,0,id);stamp(s,'tierOrder')}
function setShortlist(s,ids){s.shortlist=[...new Set(ids.map(String))];stamp(s,'shortlist')}
function merge(a,b,{prefer='incoming',ids=[]}={}){
 a=migrate(a,null,ids);b=migrate(b,null,ids);const out=clone(a);const conflicts=[];
 const choose=(path,av,bv,ah,bh)=>{
  const at=Number(a.stamps[path])||0,bt=Number(b.stamps[path])||0;
  // Untouched/absent legacy field is not a deletion. Stamped absence is an explicit reset.
  const ae=ah||at>0,be=bh||bt>0;let useB;
  if(!ae&&be)useB=true;else if(ae&&!be)useB=false;else if(bt!==at)useB=bt>at;else if(equal(av,bv)&&ah===bh)useB=false;else{conflicts.push(path);useB=prefer==='incoming'}
  const t=Math.max(at,bt);if(t)out.stamps[path]=t;
  return useB?{has:bh,val:bv}:{has:ah,val:av};
 };
 const keys=new Set([...Object.keys(a.overrides),...Object.keys(b.overrides)]);
 for(const path of [...Object.keys(a.stamps),...Object.keys(b.stamps)])if(path.startsWith('o:'))keys.add(path.split(':')[1]);
 for(const id of keys){const x=a.overrides[id]||{},y=b.overrides[id]||{},fields=new Set([...Object.keys(x),...Object.keys(y)]);for(const path of [...Object.keys(a.stamps),...Object.keys(b.stamps)])if(path.startsWith(`o:${id}:`))fields.add(path.slice(`o:${id}:`.length));out.overrides[id]={};for(const f of fields){const z=choose(`o:${id}:${f}`,x[f],y[f],Object.hasOwn(x,f),Object.hasOwn(y,f));if(z.has)out.overrides[id][f]=clone(z.val)}if(!Object.keys(out.overrides[id]).length)delete out.overrides[id]}
 for(const map of ['wishlist','journal','custom']){const keys=new Set([...Object.keys(a[map]),...Object.keys(b[map])]);for(const p of [...Object.keys(a.stamps),...Object.keys(b.stamps)])if(p.startsWith(map+':'))keys.add(p.slice(map.length+1));out[map]={};for(const k of keys){const z=choose(`${map}:${k}`,a[map][k],b[map][k],Object.hasOwn(a[map],k),Object.hasOwn(b[map],k));if(z.has)out[map][k]=clone(z.val)}}
 for(const f of ['tierOrder','shortlist']){const z=choose(f,a[f],b[f],true,true);out[f]=clone(z.val)}
 out.customGames=Object.values(out.custom).filter(Boolean);
 out.recent=[...new Set([...b.recent,...a.recent])].slice(0,20);
 return {state:migrate(out,null,ids),conflicts};
}
function effective(base,s,tags={}){
 const raw=[...base,...Object.values(s.custom).filter(g=>record(g)&&g.title)];const map=new Map();let rank=0;const tierInfo=new Map();const known=new Set(raw.map(g=>String(g.id)));
 for(const tier of TIERS){let n=0;for(const id of s.tierOrder[tier])if(known.has(id)){n++;tierInfo.set(id,{tier,tierRank:tier==='U'?null:n,overallRank:tier==='U'?null:++rank})}}
 for(const g of raw){const id=String(g.id);if(map.has(id))continue;const ov=s.overrides[id]||{};const merged={...g,...ov,id,...(tierInfo.get(id)||{tier:'U',tierRank:null,overallRank:null})};merged.genres=Array.isArray(merged.genres)?merged.genres:tags[id]?.genres||[];merged.mechanics=Array.isArray(merged.mechanics)?merged.mechanics:tags[id]?.mechanics||[];merged.collector=Object.hasOwn(ov,'collector')?{...(ov.collector||{})}:{...(g.collector||{})};map.set(id,merged)}
 return [...map.values()];
}
const SWITCH_GROUP='switch-family';
const platformMatches=(g,p)=>!p||(p===SWITCH_GROUP?['NS','NS2'].includes(g.platformCode)||['Nintendo Switch','Nintendo Switch 2'].includes(g.platform):g.platform===p);
const MOODS={adventure:['Exploration','Permanent progression','Adventure','Metroidvania'],platforming:['Platforming','Precision platforming','3D platforming','Metroidvania'],relaxing:['Cozy','Low pressure','Simulation','Puzzle'],story:['Story','Atmosphere','Narrative','RPG'],action:['Combat','Action','Boss fights'],puzzle:['Puzzle','Strategy'],any:[]};
function recommend(games,{mood='any',max=0,platform='',excludeRuns=true,shortlist=[],includeStarted=false}={}){
 const pref={};const rated=games.filter(g=>num(g.score)!==null||g.status==='dropped'||['S','A','D','E'].includes(g.tier));
 for(const g of rated){const score=num(g.score),w=score===null?(g.status==='dropped'?-0.7:({S:1,A:.5,D:-.5,E:-.8}[g.tier]||0)):Math.max(-1,Math.min(1,(score-75)/20));for(const tag of new Set([...g.genres,...g.mechanics])){const v=pref[tag]||{sum:0,n:0};v.sum+=w;v.n++;pref[tag]=v}}
 const desired=MOODS[mood]||[];
 return games.filter(g=>g.status==='unplayed'||(includeStarted&&['playing','active'].includes(g.status))).filter(g=>platformMatches(g,platform)).filter(g=>!excludeRuns||!g.mechanics.includes('Run-based')).filter(g=>!max||(num(g.mainExtra)!==null&&num(g.mainExtra)>0&&num(g.mainExtra)<=max)).map(g=>{
  const tags=[...new Set([...g.genres,...g.mechanics])];const hits=tags.filter(t=>desired.includes(t));const affinity=tags.map(t=>({tag:t,w:pref[t]?pref[t].sum/(pref[t].n+3):0})).sort((a,b)=>b.w-a.w);const fav=affinity.filter(x=>x.w>.08).slice(0,3);const aff=affinity.length?affinity.reduce((a,x)=>a+x.w,0)/Math.sqrt(affinity.length):0;const meta=num(g.metaScore);const score=50+(meta===null?0:(meta-75)*.35)+aff*28+hits.length*9+(shortlist.includes(g.id)?5:0)-(desired.length&&!hits.length?20:0);
  return {game:g,score,reasons:[hits.length?`Matches your mood: ${hits.join(', ')}`:null,fav.length?`Similar to games you rate highly: ${fav.map(x=>x.tag).join(', ')}`:null,meta!==null?`Metacritic ${meta}`:null,tags.length?null:'Tags not yet added'].filter(Boolean)};
 }).sort((a,b)=>b.score-a.score||a.game.title.localeCompare(b.game.title));
}
const localDate=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const api={TIERS,STATUS,KEY,LEGACY,blank,migrate,parseBackup,validateBase,merge,effective,move,setShortlist,setField,setItem,stamp,recommend,MOODS,SWITCH_GROUP,platformMatches,num,uid,clone,equal,localDate};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else global.NGLCore=api;
})(globalThis);
