import './plantGlass.css';
import {PlantOperationsPanel} from './PlantOperationsPanel';
import type {OperationsMarker} from './operationsModel';
import {useCallback,useEffect,useRef,useState} from 'react';
import {DRAWING,DRAWING_PDF,DrawingLocation} from './drawingMap';
import {DrawingMap2d} from './DrawingMap2d';
import {PlantSceneLoader} from './PlantSceneLoader';
import {PERMIT_ACTIVITY,ActivityId,ActivityMode} from './permitActivity';
const control='plant-glass-control min-h-8 rounded-lg border px-2 text-xs font-semibold';
export function PlantDrawingWorkspace({onBack,onLegacy}:{onBack:()=>void;onLegacy:()=>void}){
 const workspace=useRef<HTMLElement>(null);
 const [fullscreen,setFullscreen]=useState(false);
 useEffect(()=>{
  const sync=()=>setFullscreen(document.fullscreenElement===workspace.current);
  const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){setFullscreen(false);setDirectory(false);}};
  document.addEventListener('fullscreenchange',sync);document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('fullscreenchange',sync);document.removeEventListener('keydown',escape);};
 },[]);
 useEffect(()=>{if(!fullscreen)return;const previous=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{document.body.style.overflow=previous;};},[fullscreen]);
 const toggleFullscreen=async()=>{
  if(fullscreen){if(document.fullscreenElement===workspace.current)await document.exitFullscreen();setFullscreen(false);}
  else {setFullscreen(true);try{await workspace.current?.requestFullscreen?.();}catch{/* Expanded app view is the fallback. */}}
 };
 const [showBadges,setShowBadges]=useState(true);
 const [simulationOpen,setSimulationOpen]=useState(false);
 const [tour,setTour]=useState(false);
 const [activityMode,setActivityMode]=useState<ActivityMode>('hidden');
 const [demoOperations,setDemoOperations]=useState(false);
 const [operations,setOperations]=useState<OperationsMarker[]>([]);
 const [activityId,setActivityId]=useState<ActivityId|null>(null);
 const [selected,setSelected]=useState<DrawingLocation|null>(null),[query,setQuery]=useState(''),[category,setCategory]=useState('All');
 const [mode,setMode]=useState<'3d'|'2d'>('3d'),[directory,setDirectory]=useState(false),[no3d,setNo3d]=useState(false),[imageError,setImageError]=useState(false);
 const [focusRequest,setFocusRequest]=useState(0),[command,setCommand]=useState<{id:number;type:'fit'|'in'|'out'|'top'|'visit'|ActivityId}>({id:0,type:'fit'});
 const items=DRAWING.locations.filter(item=>(category==='All'||item.category===category)&&`${item.name} ${item.sourceLabel}`.toLowerCase().includes(query.toLowerCase().trim()));
 const select=useCallback((item:DrawingLocation)=>{setActivityId(null);setTour(false);setSelected(item);setFocusRequest(n=>n+1);setDirectory(false);},[]);
 useEffect(()=>{if(!tour||!items.length)return;const timer=window.setInterval(()=>{setSelected(current=>items[(items.findIndex(item=>item.id===current?.id)+1)%items.length]);setFocusRequest(n=>n+1);},6500);return()=>clearInterval(timer);},[tour,query,category]);
 const step=(direction:number)=>{const index=items.findIndex(item=>item.id===selected?.id);if(items.length)select(items[(index+direction+items.length)%items.length]);};
 const unavailable=useCallback(()=>{setTour(false);setNo3d(true);setMode('2d');},[]);
 const navigate=(type:typeof command.type)=>{if(!PERMIT_ACTIVITY.some(stage=>stage.id===type))setActivityId(null);setTour(false);setCommand(prev=>({id:prev.id+1,type}));};
 const sceneProps={operations:showBadges?operations:[],selected,focusRequest,command,activityMode,onSelect:select,onError:unavailable,onInteract:()=>setTour(false)};
 return <section ref={workspace} className={`plant-glass-workspace flex min-h-0 flex-col overflow-hidden bg-slate-100 text-slate-800 ${fullscreen?'fixed inset-0 z-[100] h-[100dvh] w-screen':'h-[calc(100dvh-4rem)]'}`}>
  <div className="relative flex min-h-0 flex-1">
   {directory&&<button className="absolute inset-0 z-20 bg-slate-700/20 backdrop-blur-sm" aria-label="Close location directory" onClick={()=>setDirectory(false)}/>}
   <aside id="drawing-directory" className={`${directory?'flex':'hidden'} absolute inset-y-0 left-0 z-30 w-[min(310px,87vw)] flex-col border-r border-slate-200/70 plant-glass-panel`}>
    <div className="space-y-3 border-b border-slate-200/70 p-4"><label htmlFor="drawing-search" className="block text-[10px] font-bold uppercase tracking-[.15em] text-slate-600">Find a location</label><button className="absolute right-4 top-3 text-xs text-slate-700" onClick={()=>setDirectory(false)} aria-label="Close locations">Close</button><input id="drawing-search" type="search" className="w-full rounded-lg border border-slate-300 bg-white/45 px-3 py-2.5 text-sm text-slate-900 focus:outline-cyan-700" placeholder="Plant, utility, storage or gate" value={query} onChange={e=>setQuery(e.target.value)}/><label className="flex items-center justify-between text-xs text-slate-600">Category<select className="rounded-md border border-slate-300 bg-white/45 px-2 py-2 text-slate-800" value={category} onChange={e=>setCategory(e.target.value)}>{['All','Production','Utilities','Storage','Services','Access'].map(c=><option key={c}>{c}</option>)}</select></label></div>
    <div className="flex justify-between px-4 pb-2 pt-4 text-[10px] uppercase tracking-widest text-slate-600"><span>Labeled locations</span><span>{items.length} / {DRAWING.locations.length}</span></div>
    <div className="min-h-0 flex-1 overflow-auto p-2">{!items.length&&<p className="p-4 text-sm text-slate-600">No matching location.</p>}{items.map(item=><button key={item.id} aria-pressed={selected?.id===item.id} onClick={()=>select(item)} className={`mb-1 w-full rounded-xl border p-3 text-left focus-visible:outline-cyan-700 ${selected?.id===item.id?'border-cyan-600 bg-cyan-100/70':'border-transparent hover:bg-white/45'}`}><span className="block text-[10px] uppercase tracking-wider text-cyan-800">{item.category}</span><span className="mt-1 block text-sm leading-5">{item.name}</span></button>)}</div>
    <div className="space-y-2 border-t border-slate-200/70 p-4"><p className="text-[10px] leading-5 text-slate-600">Drawing D1376 · Sheet 1<br/>Layout follows the supplied drawing. Heights and equipment are illustrative.</p><button className={`${control} w-full`} onClick={onLegacy}>Safety-district reference ↗</button></div>
   </aside>
   <div className="relative flex min-w-0 flex-1 flex-col">
    <div className="relative min-h-0 flex-1 overflow-hidden bg-[radial-gradient(ellipse_at_center,#ffffff,#dce8ef)]">
     {imageError?<div role="alert" className="flex h-full items-center justify-center p-6 text-center text-sm">The drawing image could not load. Open the original PDF above.</div>:mode==='3d'?<PlantSceneLoader {...sceneProps}/>:<DrawingMap2d {...sceneProps} onError={()=>setImageError(true)}/>}
     <div className="plant-map-toolbar absolute left-3 right-3 top-3 z-10 flex items-start justify-between gap-2 pointer-events-none">
      <div className="pointer-events-auto flex flex-wrap gap-1 rounded-xl border border-white/70 plant-glass-panel p-1" role="group" aria-label="Map controls">
       <button className={control} onClick={onBack} aria-label="Back to dashboard">←</button>
       <button className={control} onClick={()=>setDirectory(!directory)} aria-expanded={directory} aria-controls="drawing-directory">Locations</button>
       <button className={control} onClick={()=>{setNo3d(false);setImageError(false);setMode(mode==='3d'?'2d':'3d');}}>{mode==='3d'?'2D plan':no3d?'Retry 3D':'3D world'}</button>
       <button className={control} onClick={()=>setShowBadges(v=>!v)} aria-pressed={showBadges}>{showBadges?'Hide badges':'Show badges'}</button>
       <button className={control} onClick={()=>void toggleFullscreen()} aria-pressed={fullscreen}>{fullscreen?'Exit fullscreen':'Fullscreen'}</button>
      </div>
      <div className="pointer-events-auto relative">
       <button className={`${control} plant-glass-panel`} onClick={()=>setSimulationOpen(v=>!v)} aria-expanded={simulationOpen}>Simulation {simulationOpen?'×':'▾'}</button>
       {simulationOpen&&<div className="absolute right-0 top-10 w-[min(270px,80vw)] space-y-2 rounded-xl border border-white/70 plant-glass-panel p-3">
        <div className="flex justify-between text-xs font-semibold"><span>Work scenes</span><button onClick={()=>setSimulationOpen(false)} aria-label="Close simulation controls">×</button></div>
        <label htmlFor="activity-scene" className="block text-[11px]">Illustrative animation · not live permit status</label>
        <select id="activity-scene" className={`${control} w-full`} value={activityId||''} onChange={e=>{const id=e.target.value as ActivityId;if(!id){setActivityId(null);navigate('fit');return;}setMode('3d');setActivityId(id);setActivityMode('playing');navigate(id);}}>
         <option value="">Choose a work scene</option>{PERMIT_ACTIVITY.map(stage=><option key={stage.id} value={stage.id}>{stage.title} / {stage.location}</option>)}
        </select>
        <div className="flex gap-1"><button className={control} onClick={()=>{setMode('3d');setActivityMode(activityMode==='playing'?'paused':'playing');}}>{activityMode==='playing'?'Pause':'Play'}</button><button className={control} onClick={()=>setActivityMode(activityMode==='hidden'?'paused':'hidden')}>{activityMode==='hidden'?'Show crew':'Hide crew'}</button></div>
        <button className={control} disabled={!items.length} aria-pressed={tour} onClick={()=>{setActivityId(null);if(!selected&&items[0])select(items[0]);setTour(!tour);}}>{tour?'Pause tour':'Start tour'}</button>
        <a className="block text-xs text-cyan-800 underline" href={DRAWING_PDF} target="_blank" rel="noopener noreferrer">Original drawing ↗</a>
       </div>}
      </div>
     </div>
     <PlantOperationsPanel selected={selected} focusRequest={focusRequest} onSelect={select} onMarkers={setOperations} onDemoChange={setDemoOperations}/>
     <div className="pointer-events-none absolute right-3 bottom-3 rounded-lg border border-slate-200/70 plant-glass-panel px-3 py-2"><p className="text-[10px] uppercase tracking-wider text-cyan-800">{demoOperations?'DEMO · Synthetic permits':mode==='3d'?'3D plant world':'Plan drawing'}</p></div>
     <div className="absolute right-3 top-28 flex flex-col gap-1" role="group" aria-label="Drawing navigation"><button className={control} onClick={()=>navigate('in')} aria-label="Zoom in">+</button><button className={control} onClick={()=>navigate('out')} aria-label="Zoom out">−</button><button className={control} onClick={()=>navigate('fit')}>Fit</button>{mode==='3d'&&<button className={control} onClick={()=>navigate('top')}>Top</button>}</div>
     <p className="pointer-events-none absolute bottom-14 left-3 hidden sm:block rounded-lg plant-glass-panel px-3 py-2 text-[11px] text-slate-700">{no3d?'3D did not open; use Retry 3D · 2D drawing enabled':mode==='3d'?'Drag to orbit · Right-drag to pan · Scroll to zoom':'Drag to pan · Scroll to zoom'}<span className="hidden sm:inline"> · Click a blue location point</span></p>
    </div>
    <div className="absolute bottom-3 left-3 right-32 flex items-center justify-between gap-2 rounded-xl border border-white/70 plant-glass-panel px-2 py-1" aria-live="polite"><div className="min-w-0"><h2 className="truncate text-xs font-semibold text-slate-900">{activityId?PERMIT_ACTIVITY.find(stage=>stage.id===activityId)?.title:selected?.name||'Explore the plant'}</h2><p className="text-[11px] text-slate-600">{activityId?PERMIT_ACTIVITY.find(stage=>stage.id===activityId)?.location:selected?.category||'Choose a location or work scene'}</p></div><div className="flex flex-wrap justify-end gap-2"><button className={control} disabled={!items.length} onClick={()=>step(-1)} aria-label="Previous location">←</button><button className={control} disabled={!items.length} onClick={()=>step(1)} aria-label="Next location">→</button>{selected&&mode==='3d'&&<button className={`${control} hidden sm:block`} onClick={()=>{setTour(false);navigate('visit');}}>Visit</button>}</div></div>
   </div>
  </div>
 </section>;
}
