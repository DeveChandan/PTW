import {DEMO_CLIENT,demoBindings,demoPermits,demoInRange,updateDemoGas} from './demoOperations';
import {useEffect,useMemo,useState} from 'react';
import {useSapAuth} from '../../core/auth/sapAuthContext';
import {sitePermitApi} from '../../core/api/modules/sitePermit.api';
import type {PermitInfoRecord,PermitDeepInsertResponse,GasTestRecord} from '../../core/types/ptw.types';
import {DRAWING,DrawingLocation} from './drawingMap';
import bindingsJson from './locationBindings.json';
import {aggregateMarkers,annotateMarkers,gasState,isClosed,daysBefore,gasTimestamp,istToday,locationFor,statusLabel} from './operationsModel';
import type {LocationBinding,OperationsMarker} from './operationsModel';
import {loadMapPermits,loadMapGas} from './operationsApi';
const field='plant-glass-field w-full rounded-lg border border-slate-300/80 bg-white/45 p-2 text-xs text-slate-900';
const ids=new Set(DRAWING.locations.map(l=>l.id));
const bindings=bindingsJson as LocationBinding[];
export function PlantOperationsPanel({selected,focusRequest,onSelect,onMarkers,onDemoChange}:{focusRequest:number;selected:DrawingLocation|null;onSelect:(l:DrawingLocation)=>void;onMarkers:(m:OperationsMarker[])=>void;onDemoChange:(demo:boolean)=>void}){
 const [demo,setDemo]=useState(false);
 const [demoStarted,setDemoStarted]=useState(Date.now),[demoUpdatedAt,setDemoUpdatedAt]=useState<number|null>(null);
 const [gasEvidence,setGasEvidence]=useState<Record<string,GasTestRecord[]>|null>(null),[gasError,setGasError]=useState('');
 const [gasFilter,setGasFilter]=useState('all');
 const {user}=useSapAuth();const [plant,setPlant]=useState(user?.plant||'');
 const [today,setToday]=useState(istToday()),[range,setRange]=useState('today'),[from,setFrom]=useState(istToday()),[to,setTo]=useState(istToday());
 const [rows,setRows]=useState<PermitInfoRecord[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(false),[updated,setUpdated]=useState(''),[refresh,setRefresh]=useState(0);
 const [search,setSearch]=useState(''),[status,setStatus]=useState('all'),[scope,setScope]=useState('all'),[open,setOpen]=useState(false);
 const [permit,setPermit]=useState(''),[liveDetail,setDetail]=useState<PermitDeepInsertResponse|null>(null),[detailError,setDetailError]=useState('');
 const demoRecords=useMemo(()=>{const records=demoPermits(new Date(demoStarted));return demoUpdatedAt?updateDemoGas(records,new Date(demoUpdatedAt)):records;},[demoStarted,demoUpdatedAt]);
 const evidence=useMemo(()=>demo?Object.fromEntries(demoRecords.map(p=>[p.Permit_No,p._GasTest||[]])):gasEvidence,[demo,demoRecords,gasEvidence]);
 const now=Date.now();
 const detail=demo?demoRecords.find(p=>p.Permit_No===permit)||null:liveDetail;
 const activeBindings=demo?demoBindings:bindings;
 const activeClient=demo?DEMO_CLIENT:user?.client||'';
 const start=range==='today'?today:range==='week'?daysBefore(today,6):from,end=range==='custom'?to:today;
 const displayRows=useMemo(()=>demo?demoInRange(demoRecords,start,end):rows,[demo,demoRecords,start,end,rows]);
 const switchMode=()=>{const next=!demo;setDemo(next);setDemoStarted(Date.now());setDemoUpdatedAt(null);setGasFilter('all');setGasEvidence(null);setGasError('');onDemoChange(next);setPermit('');setDetail(null);setDetailError('');setScope('all');setStatus('all');setSearch('');setRange('today');setRows([]);setError('');setUpdated('');setLoading(false);};
 useEffect(()=>{if(selected){setScope('selected');setOpen(true);}},[selected,focusRequest]);
 useEffect(()=>{const timer=setInterval(()=>{setToday(istToday());if(!document.hidden)setRefresh(n=>n+1);},60000);return()=>clearInterval(timer);},[]);
 useEffect(()=>{setRows([]);setUpdated('');setPermit('');},[plant,user?.client,start,end]);
 useEffect(()=>{if(demo)return;const controller=new AbortController();setLoading(true);setError('');setGasEvidence(null);setGasError('');
  loadMapPermits(plant,user?.client||'',start,end,controller.signal).then(data=>{if(!controller.signal.aborted){setRows(data);setUpdated(new Date().toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata'}));}}).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Permit read failed.');}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();
 },[plant,user?.client,start,end,refresh,demo]);
 useEffect(()=>{setDetail(null);setDetailError('');if(!permit||demo)return;const c=new AbortController();sitePermitApi.read(permit,c.signal).then(d=>{if(!c.signal.aborted)setDetail(d);}).catch(()=>{if(!c.signal.aborted)setDetailError('Full permit or gas evidence could not be loaded. Retry refresh.');});return()=>c.abort();},[permit,refresh,demo]);
 useEffect(()=>{if(demo)return;const c=new AbortController();setGasEvidence(null);setGasError('');if(!rows.length)return;
  loadMapGas(rows,user?.client||'',c.signal).then(data=>{if(!c.signal.aborted)setGasEvidence(data);}).catch(()=>{if(!c.signal.aborted)setGasError('Gas evidence could not be refreshed. Gas status is unknown; retry Refresh.');});return()=>c.abort();
 },[rows,demo,user?.client]);
 const resolve=(p:PermitInfoRecord)=>locationFor(p,activeClient,activeBindings,ids);
 const filtered=useMemo(()=>displayRows.filter(p=>(status==='all'||p.Status===status)&&(gasFilter==='all'||gasState(p,evidence?.[p.Permit_No],now).state===gasFilter)&&`${p.Permit_No} ${p.JobDesc} ${p.Tplnr} ${p.Aufnr} ${p.Qmnum}`.toLowerCase().includes(search.toLowerCase())),[displayRows,status,search,gasFilter,evidence,refresh,demoUpdatedAt]);
 const markers=useMemo(()=>annotateMarkers(aggregateMarkers(filtered,p=>locationFor(p,activeClient,activeBindings,ids)),filtered,p=>locationFor(p,activeClient,activeBindings,ids),evidence,now),[filtered,activeClient,activeBindings,evidence,refresh,demoUpdatedAt]);
 useEffect(()=>onMarkers(markers),[markers,onMarkers]);
 const unmapped=filtered.filter(p=>!resolve(p));
 const visible=filtered.filter(p=>scope==='unmapped'?!resolve(p):scope==='selected'?selected&&resolve(p)===selected.id:true);
 const tests=[...(detail?._GasTest||[])].sort((a,b)=>(gasTimestamp(b)||0)-(gasTimestamp(a)||0));const gas=tests[0];
 return <aside className={`plant-operations-panel absolute left-3 top-16 z-10 flex max-h-[calc(100%-8rem)] ${open?'w-[min(300px,calc(100%-5rem))]':'w-auto'} flex-col overflow-hidden plant-glass-panel rounded-xl border border-white/70 text-slate-800`} aria-label="Permit operations">
  <button className="flex min-h-9 items-center justify-between gap-3 px-3 py-2 text-xs font-semibold" onClick={()=>setOpen(v=>!v)} aria-expanded={open}>Permits · {filtered.length} <span>{open?'×':'▾'}</span></button>
  {open&&<div className="space-y-2 overflow-auto px-2 pb-3">
   <button className="w-full rounded-lg border border-amber-300/80 bg-amber-50/60 p-2 text-xs font-semibold text-amber-900" onClick={switchMode}>{demo?'Exit demo · Return to SAP':'Try demo · Test mapped permits'}</button>
   <details className="rounded-lg border border-white/60 p-2"><summary className="cursor-pointer text-xs font-semibold">Filters, gas status & demo controls</summary><div className="mt-2 space-y-2">   <p className="text-[11px] text-cyan-800">GFL A coverage · {demo?'DEMO — synthetic test records':'Current SAP status'} · IST</p>
   {demo&&<p role="status" className="rounded-lg border border-amber-300/80 bg-amber-50/60 p-2 text-xs text-amber-900">Demo only · No SAP changes. Today has 6 permits: PTPTFE is done; A-PTFE has a pending gas test; D-PTFE has updated and overdue samples on a 2-hour cycle. One permit is intentionally unmapped. Select a location to see the originating permits and orders.</p>}
   {demo&&<button className="plant-glass-control w-full rounded-lg border p-2 text-xs" onClick={()=>{setDemoUpdatedAt(Date.now());setGasFilter('all');setStatus('all');setSearch('');setScope('all');setPermit('DEMO-02');}}>Simulate gas update · DEMO-02</button>}
   {!demo&&<label className="block text-xs">SAP plant code<input className={field} value={plant} onChange={e=>setPlant(e.target.value.trim())} placeholder="Enter verified Dahej plant code"/></label>}
   <label className="block text-xs">Permit validity overlaps<select className={field} value={range} onChange={e=>setRange(e.target.value)}><option value="today">Today</option><option value="week">Last 7 days</option><option value="custom">Custom dates</option></select></label>
   {range==='custom'&&<div className="flex gap-2"><label className="min-w-0 text-xs">From<input className={field} type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label className="min-w-0 text-xs">To<input className={field} type="date" value={to} onChange={e=>setTo(e.target.value)}/></label></div>}
   <p className="text-[11px]">{start} — {end}</p>
   <input className={field} aria-label="Search permits" placeholder="Permit, order, notification, functional location" value={search} onChange={e=>setSearch(e.target.value)}/>
   <select className={field} aria-label="Permit status" value={status} onChange={e=>setStatus(e.target.value)}><option value="all">All statuses</option>{[...new Set(displayRows.map(p=>p.Status))].sort().map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}</select>
   <select className={field} aria-label="Gas and completion filter" value={gasFilter} onChange={e=>setGasFilter(e.target.value)}><option value="all">All gas / completion states</option><option value="closed">Done / Closed</option><option value="pending">Gas test pending</option><option value="due">Gas retest due</option><option value="updated">Gas sample updated</option><option value="unknown">Gas evidence unknown</option></select>
   <p className="text-[11px] text-slate-700">✓ Done = closed permit · Amber = pending · Red = retest due · Teal = sample updated. Sample status is not gas clearance. Refreshes every minute while visible.</p>
   <div className="flex flex-wrap gap-2 text-xs"><span>{filtered.length} permits</span><span>· {filtered.filter(p=>p.Status==='ACTV').length} in progress</span><span>· {filtered.filter(isClosed).length} done</span><span>· {unmapped.length} unmapped</span></div>
   <p className="text-[11px] text-slate-600">Avatar counts show recorded permit personnel, not live presence; people on multiple permits may be counted more than once.</p>
   {!demo&&!bindings.length&&<p className="rounded-lg border border-amber-300/80 bg-amber-50/60 p-2 text-xs text-amber-900">Location bindings are pending. Live permits remain in the list until SAP functional locations are verified against the drawing.</p>}
   <div className="flex items-center justify-between text-[11px]"><span role="status">{demo?'Demo preview · Synthetic data':loading?'Refreshing…':updated?`Last success ${updated} IST`:'Not synchronized'}</span><button className="rounded border border-slate-300 px-2 py-1" onClick={()=>setRefresh(n=>n+1)} disabled={loading}>Refresh</button></div>
   {gasError&&!demo&&<p role="alert" className="text-xs text-amber-800">{gasError}</p>}
   {error&&<p role="alert" className="text-xs text-amber-800">{error} {updated?'Showing stale data from the last successful refresh.':''}</p>}
   <select className={field} aria-label="Location scope" value={scope} onChange={e=>setScope(e.target.value)}><option value="all">All matching permits</option><option value="unmapped">Unmapped permits</option><option value="selected">Selected location: {selected?.name||'select a map point'}</option></select>
</div></details>
   <div className="max-h-64 space-y-2 overflow-auto">{!loading&&!error&&!visible.length&&<p className="text-xs">No permits match this view.</p>}{visible.map(p=><button key={p.Permit_No} className={`w-full rounded-lg border p-2 text-left text-[11px] ${permit===p.Permit_No?'border-cyan-600 bg-cyan-50/60':'border-slate-200 bg-white/40 hover:bg-white/95'}`} onClick={()=>{setPermit(p.Permit_No);const location=DRAWING.locations.find(l=>l.id===resolve(p));if(location)onSelect(location);}}><span className="font-semibold">{p.Permit_No} · {statusLabel(p.Status)}</span><span className="mt-1 block truncate" title={p.JobDesc}>{p.JobDesc}</span><span className="mt-1 block text-slate-600">{p.Tplnr||'No functional location'} · {resolve(p)?'Mapped':'Unmapped'}</span><span className="mt-1 block">Personnel: {p.PersonsQty??'Unknown'} · {p.Aufnr?`Order ${p.Aufnr}`:`Notification ${p.Qmnum||'—'}`}</span><GasStatusSummary permit={p} records={evidence?.[p.Permit_No]} now={now} compact/></button>)}</div>
   {permit&&<section className="space-y-3 border-t border-slate-200 pt-3"><div className="flex justify-between"><h2 className="text-sm font-semibold">Permit {permit}</h2><button aria-label="Close permit details" onClick={()=>setPermit('')}>×</button></div>{detailError?<p role="alert" className="text-xs text-amber-800">{detailError}</p>:!detail?<p className="text-xs">Loading full permit…</p>:<>
    <p className="text-xs">{statusLabel(detail.Status)} · {detail.PersonsQty??'Unknown'} recorded personnel</p>
    <h3 className="text-xs font-semibold">Gas evidence</h3><GasStatusSummary permit={detail} records={detail._GasTest} now={now}/>
    {gas&&<><p className="text-[11px]">Latest sample: {gas.TestDate} {gas.TestTime} IST · {gas.SampleLevel} · {gas.TestLocation}<br/>Tester: {gas.TestedBy} · Signed: {gas.TesterSigned||'Unknown'} · Meter: {gas.MeterId||'Unknown'}</p>
    <div className="grid grid-cols-2 gap-2">{[['O₂',gas.O2Pct,'%'],['LEL',gas.LelPct,'% LEL'],['H₂S',gas.H2sVal,'ppm'],['CO',gas.CoVal,'ppm'],...(gas.OtherGas?[[gas.OtherGas,gas.OtherVal,gas.OtherUnit]]:[])].map(([name,value,unit])=><div key={String(name)} className="rounded-lg border border-slate-200 bg-white/40 p-2 text-xs"><span>{name}</span><strong className="block text-lg">{value===null||value===undefined?'Unknown':value} <small className="text-xs font-normal">{unit}</small></strong></div>)}</div></>}
    <p className="text-[11px] text-amber-900">Approved gas limits and required sample sets are pending. Sample recency does not establish gas clearance.</p>
    <details className="text-xs"><summary className="cursor-pointer">Full permit data and gas history</summary><dl className="mt-2 space-y-2">{Object.entries(detail).filter(([key])=>!key.startsWith('@')).map(([key,value])=><div key={key} className="break-words border-b border-slate-200/70 pb-2"><dt className="font-semibold text-cyan-800">{key}</dt><dd className="whitespace-pre-wrap">{typeof value==='object'?JSON.stringify(value,null,2):String(value??'Not recorded')}</dd></div>)}</dl></details>
   </>}</section>}
  </div>}
 </aside>;
}

function GasStatusSummary({permit,records,now,compact=false}:{permit:PermitInfoRecord;records:GasTestRecord[]|undefined;now:number;compact?:boolean}){
 const state=gasState(permit,records,now);
 const tone=state.state==='closed'?'done':state.state;
 return <span className="mt-2 block space-y-1"><span className={`plant-status plant-status-${tone}`}>{state.state==='closed'?'✓ ':''}{state.label}</span>{!compact&&['X','Y'].includes((permit.GasTestRequired||'').trim().toUpperCase())&&!isClosed(permit)&&<span className="block text-[11px] text-slate-700">Retest interval: {Number(permit.GasTestFreqHr)>0?`${Number(permit.GasTestFreqHr)} hours`:'not configured'}{state.nextDue&&<> · Due {new Date(state.nextDue).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})} IST</>}</span>}{!compact&&state.remaining!==undefined&&<span className="block text-[11px]">Retest time remaining · {Math.max(0,Math.ceil(((state.nextDue||now)-now)/60000))} min<progress aria-label="Retest time remaining" className="block h-1.5 w-full accent-cyan-700" max={100} value={state.remaining}/></span>}</span>;
}
