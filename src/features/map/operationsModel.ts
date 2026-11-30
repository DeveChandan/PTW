import type {PermitInfoRecord, GasTestRecord} from '../../core/types/ptw.types';
export interface LocationBinding {client:string;plant:string;functionalLocation:string;locationId:string}
export interface OperationsMarker {locationId:string;permits:number;persons:number;unknownPersons:number;active:boolean;summary?:string;tone?:'done'|'pending'|'due'|'updated'|'unknown'}
export type GasState='pending'|'due'|'updated'|'unknown'|'not-required'|'closed';
export const isClosed=(p:PermitInfoRecord)=>['CLOS','CLSD'].includes(p.Status);
export function gasState(p:PermitInfoRecord,records:GasTestRecord[]|undefined,now=Date.now()):{state:GasState;label:string;nextDue?:number;remaining?:number}{
 if(isClosed(p))return {state:'closed',label:'Done · Closed permit'};
 if(p.Status==='CANC')return {state:'not-required',label:'Cancelled'};
 const required=(p.GasTestRequired||'').trim().toUpperCase();
 if(['N',''].includes(required))return {state:'not-required',label:'Gas not marked required'};
 if(!['X','Y'].includes(required)||!records)return {state:'unknown',label:'Gas evidence unavailable'};
 if(!records.length)return {state:'pending',label:'Gas test pending'};
 // A latest invalid or unsigned sample must not be hidden behind an older valid result.
 if(records.some(r=>!Number.isFinite(gasTimestamp(r))||gasTimestamp(r)>now))return {state:'unknown',label:'Gas timestamp needs review'};
 const latest=[...records].sort((a,b)=>gasTimestamp(b)-gasTimestamp(a)||Number(b.TestSeq)-Number(a.TestSeq))[0];
 if(latest.TesterSigned!=='Y')return {state:'pending',label:'Gas result awaiting signature'};
 const values=[latest.O2Pct,latest.LelPct,latest.CoVal,latest.H2sVal];
 if(values.some(v=>v===null||v===undefined||String(v).trim()===''||!Number.isFinite(Number(v))||Number(v)<0))return {state:'unknown',label:'Gas readings incomplete'};
 const freshness=gasFreshness(latest,p.GasTestFreqHr,now);
 if(freshness.remaining===null)return {state:'unknown',label:freshness.label};
 const nextDue=gasTimestamp(latest)+Number(p.GasTestFreqHr)*3600000;
 return {state:freshness.remaining>0?'updated':'due',label:freshness.remaining>0?'Gas sample updated':'Gas retest due',nextDue,remaining:freshness.remaining};
}
export function annotateMarkers(markers:OperationsMarker[],rows:PermitInfoRecord[],resolve:(p:PermitInfoRecord)=>string|null,evidence:Record<string,GasTestRecord[]>|null,now=Date.now()):OperationsMarker[]{
 return markers.map(marker=>{
  const permits=rows.filter(p=>resolve(p)===marker.locationId),states=permits.map(p=>gasState(p,evidence?.[p.Permit_No],now).state);
  const counts=(state:GasState)=>states.filter(s=>s===state).length;
  const done=counts('closed'),due=counts('due'),pending=counts('pending'),updated=counts('updated'),unknown=counts('unknown');
  const summary=[done?`${done} done`:null,due?`${due} gas due`:null,pending?`${pending} gas pending`:null,updated?`${updated} gas updated`:null,unknown?`${unknown} gas unknown`:null].filter(Boolean).join(' · ');
  const tone=due?'due':pending?'pending':unknown?'unknown':done===permits.length?'done':updated?'updated':undefined;
  return {...marker,summary,tone};
 });
}
export function istToday(now=new Date()) {return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);}
export function daysBefore(day:string,days:number){const d=new Date(`${day}T00:00:00Z`);d.setUTCDate(d.getUTCDate()-days);return d.toISOString().slice(0,10);}
export function validDate(day:string){return /^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;}
export function mapFilter(plant:string,from:string,to:string){
 if(!plant.trim())throw new Error('A SAP plant code is required.');
 if(!validDate(from)||!validDate(to)||from>to)throw new Error('Choose a valid date range.');
 return `Werks eq '${plant.trim().replace(/'/g,"''")}' and ValidFromD le ${to} and ValidToD ge ${from}`;
}
export function locationFor(p:PermitInfoRecord,client:string,bindings:LocationBinding[],ids:Set<string>){
 const matches=bindings.filter(b=>b.client===client&&b.plant===p.Werks?.trim()&&b.functionalLocation===p.Tplnr?.trim()&&ids.has(b.locationId));
 const unique=new Set(matches.map(b=>b.locationId));return unique.size===1?[...unique][0]:null;
}
export function statusLabel(status:string){return ({ACTV:'In progress',APPR:'Approved',ACCP:'Accepted',ISSU:'Issued',ISSD:'Issued',INTD:'Prerequisites pending',CRTD:'Draft',DRAF:'Draft',SUBM:'Submitted',CLOS:'Closed',CLSD:'Closed',SUSP:'Suspended',CANC:'Cancelled',REJT:'Rejected',REJC:'Rejected'} as Record<string,string>)[status]||`Unknown (${status||'missing'})`;}
export function aggregateMarkers(rows:PermitInfoRecord[],resolve:(p:PermitInfoRecord)=>string|null):OperationsMarker[]{
 const groups=new Map<string,OperationsMarker>();
 for(const p of rows){const id=resolve(p);if(!id)continue;const group=groups.get(id)||{locationId:id,permits:0,persons:0,unknownPersons:0,active:false};group.permits++;group.active ||= p.Status==='ACTV';
 const raw=p.PersonsQty,qty=Number(raw);if(raw!==null&&raw!==undefined&&String(raw).trim()!==''&&Number.isInteger(qty)&&qty>=0)group.persons+=qty;else group.unknownPersons++;groups.set(id,group);}
 return [...groups.values()];
}
export function gasTimestamp(g:GasTestRecord){return g.TestDate&&/^\d{2}:\d{2}:\d{2}$/.test(g.TestTime)?Date.parse(`${g.TestDate}T${g.TestTime}+05:30`):NaN;}
export function gasFreshness(g:GasTestRecord|undefined,frequency:string,now=Date.now()){
 if(!g)return {label:'No test recorded',remaining:null};const timestamp=gasTimestamp(g),hours=Number(frequency);
 if(!Number.isFinite(timestamp)||timestamp>now||!Number.isFinite(hours)||hours<=0)return {label:'Retest timing unavailable',remaining:null};
 const remaining=Math.max(0,Math.min(100,100*(timestamp+hours*3600000-now)/(hours*3600000)));
 return {label:remaining>0?'Latest sample within interval':'Retest due',remaining};
}
