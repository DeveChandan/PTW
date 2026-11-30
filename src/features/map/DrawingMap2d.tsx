import {useEffect,useRef,useState} from 'react';
import {DRAWING,DRAWING_IMAGE} from './drawingMap';
import type {DrawingSceneProps} from './DrawingThreeScene';
export function DrawingMap2d({selected,focusRequest,command,onSelect,onError,operations=[]}:DrawingSceneProps){
 const svg=useRef<SVGSVGElement>(null);
 const lastCommand=useRef(command.id);
 const [view,setView]=useState({x:0,y:0,width:DRAWING.width,height:DRAWING.height});
 const drag=useRef<{x:number;y:number;view:typeof view;distance:number;matrix:DOMMatrix}|null>(null);
 const zoom=(factor:number,anchor?:{x:number;y:number})=>setView(v=>{const width=Math.min(DRAWING.width*2,Math.max(180,v.width*factor)),height=width*DRAWING.height/DRAWING.width;const a=anchor||{x:v.x+v.width/2,y:v.y+v.height/2};return {x:a.x-(a.x-v.x)*width/v.width,y:a.y-(a.y-v.y)*height/v.height,width,height};});
 const point=(x:number,y:number)=>{const matrix=svg.current?.getScreenCTM();return matrix?new DOMPoint(x,y).matrixTransform(matrix.inverse()):new DOMPoint(x,y);};
 useEffect(()=>{if(selected){const width=420,height=width*DRAWING.height/DRAWING.width;setView({x:selected.x-width/2,y:selected.y-height/2,width,height});}},[selected,focusRequest]);
 useEffect(()=>{if(command.id===lastCommand.current)return;lastCommand.current=command.id;if(command.type==='fit')setView({x:0,y:0,width:DRAWING.width,height:DRAWING.height});else if(command.type==='in'||command.type==='out')zoom(command.type==='in'?.75:1.33);},[command]);
 useEffect(()=>{const el=svg.current;if(!el)return;const wheel=(e:WheelEvent)=>{e.preventDefault();zoom(e.deltaY<0?.85:1.18,point(e.clientX,e.clientY));};el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);},[]);
 const radius=Math.max(3,view.width/180);
 return <svg ref={svg} className="absolute inset-0 h-full w-full touch-none" viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} role="img" aria-label="GFL A drawing with selectable location points"
 onPointerDown={e=>{if(e.button!==0)return;const p=point(e.clientX,e.clientY);const matrix=svg.current?.getScreenCTM()?.inverse();if(!matrix)return;drag.current={x:p.x,y:p.y,view,distance:0,matrix};e.currentTarget.setPointerCapture(e.pointerId);}}
 onPointerMove={e=>{const d=drag.current;if(!d)return;const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(d.matrix);const dx=p.x-d.x,dy=p.y-d.y;d.distance=Math.max(d.distance,Math.hypot(dx,dy));setView({...d.view,x:d.view.x-dx,y:d.view.y-dy});}}
 onPointerUp={e=>{const d=drag.current;drag.current=null;if(d&&d.distance<radius){const p=point(e.clientX,e.clientY);const nearest=DRAWING.locations.map(item=>({item,d:Math.hypot(item.x-p.x,item.y-p.y)})).sort((a,b)=>a.d-b.d)[0];if(nearest?.d<radius*3)onSelect(nearest.item);}if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}}
 onPointerCancel={()=>{drag.current=null;}}>
 <image href={DRAWING_IMAGE} width={DRAWING.width} height={DRAWING.height} onError={onError}/>
 {DRAWING.locations.map(item=><circle key={item.id} cx={item.x} cy={item.y} r={radius} fill={selected?.id===item.id?'#0369a1':'#0e7490'} fillOpacity={.8} stroke="white" strokeWidth={radius*.2}><title>{item.name}</title></circle>)}
 {operations.map(marker=>{const item=DRAWING.locations.find(l=>l.id===marker.locationId);if(!item)return null;return <g key={item.id} transform={`translate(${item.x+radius*2},${item.y-radius*5})`} role="button" tabIndex={0} aria-label={`${item.name}: ${marker.permits} permits, ${marker.persons} recorded personnel; ${marker.summary||''}${marker.unknownPersons?' plus unknown quantities':''}`} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(item);}}} onPointerDown={e=>e.stopPropagation()} onPointerUp={e=>{e.stopPropagation();onSelect(item);}} style={{cursor:'pointer'}}>
  <rect x={-radius} y={-radius*2} width={radius*10} height={radius*5.5} rx={radius} fill="#ffffff" fillOpacity={.64} stroke={marker.tone==='due'?'#be123c':marker.tone==='pending'?'#b45309':marker.tone==='done'?'#047857':marker.active?'#047857':'#0e7490'} strokeWidth={radius*.2}/>
  <g fill={marker.active?'#047857':'#0e7490'} className={marker.active?'motion-safe:animate-pulse':''}><circle cy={-radius*.3} r={radius*.7}/><path d={`M${-radius} ${radius*2}v${-radius*.5}a${radius} ${radius} 0 0 1 ${radius*2} 0v${radius*.5}z`}/></g>
  <text x={radius*2} y={radius*.8} fill="#0f172a" fontSize={radius*1.5}>{marker.persons}{marker.unknownPersons?'+?':''}</text><text x={radius*5} y={radius*.8} fill="#475569" fontSize={radius}>{`P${marker.permits}`}</text>
  <text x={0} y={radius*2.7} fill={marker.tone==='due'?'#9f1239':marker.tone==='pending'?'#92400e':'#115e59'} fontSize={radius*.9}>{marker.tone==='done'?'✓ Done':marker.tone==='due'?'Gas due':marker.tone==='pending'?'Pending':marker.tone==='updated'?'Updated':marker.tone==='unknown'?'Unknown':marker.active?'Working':'Permit'}</text><title>{item.name} · {marker.permits} permits · {marker.persons} recorded personnel · {marker.summary||'Permit records'}</title>
 </g>;})}
 {selected&&<g pointerEvents="none"><circle cx={selected.x} cy={selected.y} r={radius*2.8} fill="none" stroke="#007fa7" strokeWidth={radius*.5}/><path d={`M${selected.x} ${selected.y-radius*3}v${-radius*6}`} stroke="#007fa7" strokeWidth={radius*.6}/><circle cx={selected.x} cy={selected.y-radius*9} r={radius*1.5} fill="#007fa7"/></g>}
 </svg>;
}
