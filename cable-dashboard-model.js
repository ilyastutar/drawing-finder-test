(function(root){
'use strict';
const DAY=86400000,iso=d=>new Date(d).toISOString().slice(0,10),time=d=>Date.parse(d+'T00:00:00Z');
function date(v){const s=String(v||'').trim();return /^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(time(s))&&iso(time(s))===s?s:null}
function number(v){if(typeof v==='number')return Number.isFinite(v)&&v>=0?v:null;let s=String(v??'').trim().replace(/\s/g,'');if(!s)return null;if(/^\d+,\d{1,2}$/.test(s))s=s.replace(',','.');return /^\d+(\.\d+)?$/.test(s)&&Number.isFinite(+s)?+s:null}
function bucket(d,period){if(period==='month')return d.slice(0,7);if(period==='day')return d;const t=new Date(time(d));t.setUTCDate(t.getUTCDate()-(t.getUTCDay()+6)%7);return iso(t)}
function prepare(rows){const groups=new Map();let excluded=0;for(const r of rows){if(r.retired||r.missingFromUpdate||/delet|cancel/i.test(r.revisionStatus||'')){excluded++;continue}const k=JSON.stringify([r.source,String(r.cable||'').trim().toUpperCase()]);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r)}const active=[];let duplicate=0;for(const group of groups.values()){if(group.length>1){duplicate+=group.length;continue}active.push(group[0])}return {rows:active,excluded,duplicate}}
function aggregate(rows,{baseline='designLength',subsystemKey='',today,from,to,period='week'}={}){
 if(!date(today)||!date(from)||!date(to)||from>to||time(to)-time(from)>732*DAY)throw Error('Choose a valid date range of up to two years.');
 const result={count:rows.length,planned:0,actual:0,pulled:0,ends:rows.length*2,done:0,missingPlan:0,missingActual:0,undatedLength:0,invalidDates:0,pairedPlan:0,pairedActual:0,pairedCount:0,rateLength:0,rateEnds:0,groups:[],buckets:[]};
 const groups=new Map(),history=new Map(),rateFrom=iso(time(today)-28*DAY),rateTo=iso(time(today)-DAY);
 for(let t=time(from);t<=time(to);t+=DAY){const d=iso(t),k=bucket(d,period);if(!history.has(k))history.set(k,{key:k,length:0,ends:0,days:0});history.get(k).days++}
 const add=(d,metric,value)=>{if(!d)return;if(d>=from&&d<=to)history.get(bucket(d,period))[metric]+=value;if(d>=rateFrom&&d<=rateTo)result[metric==='length'?'rateLength':'rateEnds']+=value};
 for(const row of rows){const plan=number(row[baseline]),actual=number(row.actualLength),pull=date(row.pulledDate),ends=[row.fromTermination,row.toTermination].map(date),sub=subsystemKey?String(row[subsystemKey]||'').trim()||'Unassigned':'Unassigned';
  if(!groups.has(sub))groups.set(sub,{subsystem:sub,count:0,pulled:0,planned:0,actual:0,ends:0,done:0,missingPlan:0});const g=groups.get(sub);g.count++;g.ends+=2;
  if(plan===null){result.missingPlan++;g.missingPlan++}else{result.planned+=plan;g.planned+=plan}if(actual!==null){result.actual+=actual;g.actual+=actual}
  if(actual>0||pull&&pull<=today){result.pulled++;g.pulled++}if(pull&&pull<=today&&!(actual>0))result.missingActual++;
  if(actual>0&&(!pull||pull>today))result.undatedLength+=actual;
  if(plan!==null&&actual>0){result.pairedPlan+=plan;result.pairedActual+=actual;result.pairedCount++}
  if(pull&&pull<=today&&actual!==null)add(pull,'length',actual);
  for(const d of ends)if(d&&d<=today){result.done++;g.done++;add(d,'ends',1)}
  for(const key of ['pulledDate','fromTermination','toTermination'])if(row[key]&&(!date(row[key])||date(row[key])>today))result.invalidDates++;
 }
 result.rateLength/=28;result.rateEnds/=28;result.groups=[...groups.values()].sort((a,b)=>a.subsystem.localeCompare(b.subsystem));result.buckets=[...history.values()];
 const forecast=(remaining,rate,blocked)=>blocked||rate<=0?null:iso(time(today)+Math.ceil(Math.max(0,remaining)/rate)*DAY);
 result.forecastLength=forecast(result.planned-result.actual,result.rateLength,result.missingPlan||result.missingActual||result.undatedLength||result.invalidDates||result.actual>result.planned);
 result.forecastEnds=forecast(result.ends-result.done,result.rateEnds,result.invalidDates);
 return result;
}
const api={date,number,bucket,prepare,aggregate};if(typeof module==='object'&&module.exports)module.exports=api;else root.CableDashboardModel=api;
})(typeof window==='object'?window:globalThis);
