(function(root){
'use strict';
const DAY=86400000,SCHEMA=4;
const iso=t=>new Date(t).toISOString().slice(0,10),time=d=>Date.parse(d+'T00:00:00Z');
function date(v){const s=String(v??'').trim();return /^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(time(s))&&iso(time(s))===s?s:null}
function number(v){if(typeof v==='number')return Number.isFinite(v)&&v>=0?v:null;let s=String(v??'').trim().replace(/\s/g,'');if(!s)return null;if(/^\d+,\d{1,2}$/.test(s))s=s.replace(',','.');return /^\d+(\.\d+)?$/.test(s)&&Number.isFinite(+s)?+s:null}
function berlinDay(now=new Date()){const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);return ['year','month','day'].map(k=>p.find(x=>x.type===k).value).join('-')}
function subsystem(value){const s=String(value??'').trim().toUpperCase().replace(/[–—]/g,'-').replace(/\s*-\s*/g,'-');return /^\d{2}-[A-Z0-9]{3}-[A-Z][A-Z0-9]{1,3}$/.test(s)?s:'Unassigned'}
function subKey(columns=[]){const matches=columns.filter(c=>/^subsystem(?:no|number)?$/i.test(String(c.label).replace(/[\s._-]/g,'')));return matches.length===1?matches[0].key:null}
function prepare(rows,columns=[]){
 const groups=new Map();let excluded=0,duplicate=0,unmapped=0;const key=subKey(columns)||'extra_07fc817386d99964';
 for(const r of rows){const source=String(r.source||'').toLowerCase(),raw=r[key]??r.extra?.[key]??r.subsystem;
 if(!['power','ic'].includes(source)||r.retired===true||r.missingFromUpdate===true||/delet|cancel/i.test(r.revisionStatus||'')||/^(deleted|cancelled|canceled)$/i.test(String(raw||'').trim())||!String(r.cable||'').trim()){excluded++;continue}
 const sub=subsystem(raw);if(sub==='Unassigned')unmapped++;const k=source+'|'+String(r.cable).toUpperCase().replace(/\s/g,'');if(!groups.has(k))groups.set(k,[]);groups.get(k).push({...r,source,subsystem:sub});
 }
 const active=[];for(const list of groups.values()){if(list.length!==1){duplicate+=list.length;continue}active.push(list[0])}return {rows:active,excluded,duplicate,unmapped};
}
const fields=['count','pulled','done','fromDone','toDone','bothDone','oneDone','actual','missingActual','undatedLength','undatedPulls','invalidPullDates','invalidEndDates','inferredPulls','designPlan','engineeringPlan','designEarned','engineeringEarned','designKnown','engineeringKnown','designPairedPlan','engineeringPairedPlan','designPairedActual','engineeringPairedActual','designPairedCount','engineeringPairedCount'];
const blank=()=>Object.fromEntries(fields.map(k=>[k,0]));
function build(rows,{columns=[],today=berlinDay(),sources=[]}={}){
 if(!date(today))throw Error('Invalid snapshot date');
 const prepared=prepare(rows,columns),groups=new Map();
 for(const r of prepared.rows){
  const key=r.source+'|'+r.subsystem;if(!groups.has(key))groups.set(key,{source:r.source,subsystem:r.subsystem,...blank(),events:new Map()});
  const g=groups.get(key),rawPull=String(r.pulledDate||'').trim(),pull=date(rawPull),validPull=!!pull&&pull<=today,actual=number(r.actualLength),isPulled=validPull||(!rawPull&&actual>0);
  const event=d=>{if(!g.events.has(d))g.events.set(d,[d,0,0,0,0,0]);return g.events.get(d)};
  g.count++;if(actual!==null)g.actual+=actual;
  if(rawPull&&!validPull)g.invalidPullDates++;
  if(isPulled){g.pulled++;if(!validPull){g.inferredPulls++;g.undatedPulls++}if(!(actual>0))g.missingActual++}
  if(actual>0&&!validPull)g.undatedLength+=actual;
  if(validPull){const e=event(pull);e[1]+=actual||0;e[3]++}
  const ends=[r.fromTermination,r.toTermination].map((v,i)=>{const d=date(v),ok=!!d&&d<=today;if(String(v||'').trim()&&!ok)g.invalidEndDates++;if(ok){g.done++;g[i?'toDone':'fromDone']++;event(d)[2]++}return ok});
  if(ends.every(Boolean))g.bothDone++;else if(ends.some(Boolean))g.oneDone++;
  for(const [index,name]of ['design','engineering'].entries()){
   const p=number(r[name+'Length']);if(!(p>0))continue;
   g[name+'Known']++;g[name+'Plan']+=p;
   if(isPulled){g[name+'Earned']+=p;if(actual>0){g[name+'PairedPlan']+=p;g[name+'PairedActual']+=actual;g[name+'PairedCount']++}}
   if(validPull)event(pull)[4+index]+=p;
  }
 }
 return {schema:SCHEMA,asOf:today,generatedAt:new Date().toISOString(),excluded:prepared.excluded,duplicates:prepared.duplicate,sources:sources.map(s=>({id:s.id,importedAt:s.importedAt||null,rowCount:s.rowCount||0})),groups:[...groups.values()].map(g=>({...g,events:[...g.events.values()].sort((a,b)=>a[0].localeCompare(b[0]))}))};
}
function bucket(d,period){if(period==='month')return d.slice(0,7);const t=new Date(time(d));t.setUTCDate(t.getUTCDate()-(t.getUTCDay()+6)%7);return iso(t)}
function aggregate(snapshot,{source='',subsystem:sub='',baseline='designLength',from,to,period='week',today=snapshot.asOf}={}){
 if(snapshot.schema!==SCHEMA)throw Error('Dashboard snapshot requires an update.');
 if(!date(today)||today<snapshot.asOf)throw Error('Invalid reporting date');
 if(!date(from)||!date(to)||from>to||time(to)-time(from)>732*DAY)throw Error('Choose a valid date range of up to two years.');
 const name=baseline==='engineeringLength'?'engineering':'design',selected=snapshot.groups.filter(g=>(!source||g.source===source)&&(!sub||g.subsystem===sub)),a={...blank(),groups:[],buckets:[],unassigned:0,rateLength:0,rateEnds:0,ratePulls:0};
 const grouped=new Map(),history=new Map(),daily=new Map();
 for(const g of selected){for(const k of fields)a[k]+=g[k];if(g.subsystem==='Unassigned')a.unassigned+=g.count;if(!grouped.has(g.subsystem))grouped.set(g.subsystem,{subsystem:g.subsystem,...blank()});for(const k of fields)grouped.get(g.subsystem)[k]+=g[k];
 for(const ev of g.events){if(!daily.has(ev[0]))daily.set(ev[0],[ev[0],0,0,0,0,0]);for(let i=1;i<6;i++)daily.get(ev[0])[i]+=ev[i]}}
 for(let t=time(from);t<=time(to);t+=DAY){const d=iso(t),k=bucket(d,period);if(!history.has(k))history.set(k,{key:k,length:0,ends:0,pulls:0,days:0});let b=history.get(k);b.days++;const ev=daily.get(d);if(ev){b.length+=ev[1];b.ends+=ev[2];b.pulls+=ev[3]}}
 const rateStart=iso(time(today)-28*DAY),prevStart=iso(time(today)-56*DAY);let prevLength=0,prevEnds=0;
 for(const e of daily.values()){if(e[0]>=rateStart&&e[0]<today){a.rateLength+=e[1]/28;a.rateEnds+=e[2]/28;a.ratePulls+=e[3]/28}else if(e[0]>=prevStart&&e[0]<rateStart){prevLength+=e[1]/28;prevEnds+=e[2]/28}}
 a.lengthChange=prevLength>0?(a.rateLength/prevLength-1)*100:null;a.endsChange=prevEnds>0?(a.rateEnds/prevEnds-1)*100:null;
 a.ends=a.count*2;a.planned=a[name+'Plan'];a.earned=a[name+'Earned'];a.knownPlan=a[name+'Known'];a.missingPlan=a.count-a.knownPlan;a.pairedPlan=a[name+'PairedPlan'];a.pairedActual=a[name+'PairedActual'];a.pairedCount=a[name+'PairedCount'];
 a.groups=[...grouped.values()].sort((x,y)=>x.subsystem.localeCompare(y.subsystem));a.buckets=[...history.values()].map(b=>{const start=period==='month'?b.key+'-01':b.key,end=period==='month'?iso(Date.UTC(+b.key.slice(0,4),+b.key.slice(5,7),0)):iso(time(start)+6*DAY);return {...b,partial:start<from||end>to||end>=today}});
 const forecast=(remaining,rate,blocked)=>!a.count||blocked||remaining>0&&rate<=0?null:iso(time(today)+Math.ceil(Math.max(0,remaining)/Math.max(rate,1e-9))*DAY);
 a.forecastPulls=forecast(a.count-a.pulled,a.ratePulls,a.undatedPulls||a.invalidPullDates);
 a.forecastEnds=forecast(a.ends-a.done,a.rateEnds,a.invalidEndDates);
 return a;
}
const api={SCHEMA,date,number,berlinDay,subsystem,subKey,prepare,build,bucket,aggregate};if(typeof module==='object'&&module.exports)module.exports=api;else root.CableDashboardModel=api;
})(typeof window==='object'?window:globalThis);
