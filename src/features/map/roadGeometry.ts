type Point=number[];
export interface RoadSegment {a:Point;b:Point;width:number;road:number;offset:number}
export function roadSegments(roads:number[][][],widths:number[][]):RoadSegment[]{
 return roads.flatMap((road,index)=>{let offset=0;return road.slice(1).map((b,i)=>{const a=road[i],segment={a,b,width:widths[index][i],road:index,offset};offset+=Math.hypot(b[0]-a[0],b[1]-a[1]);return segment;});});
}
const cross=(a:Point,b:Point)=>a[0]*b[1]-a[1]*b[0];
export function segmentJunction(a:RoadSegment,b:RoadSegment):Point|null{
 const r=[a.b[0]-a.a[0],a.b[1]-a.a[1]],s=[b.b[0]-b.a[0],b.b[1]-b.a[1]],q=[b.a[0]-a.a[0],b.a[1]-a.a[1]],den=cross(r,s);
 if(Math.abs(den)>.00001){const t=cross(q,s)/den,u=cross(q,r)/den;
  // Rounded world coordinates can differ by a few hundredths at shared joins.
  const tolerance=.04/Math.max(1,Math.min(Math.hypot(...r),Math.hypot(...s)));
  if(t>=-tolerance&&t<=1+tolerance&&u>=-tolerance&&u<=1+tolerance)return [a.a[0]+t*r[0],a.a[1]+t*r[1]];
 }
 for(const p of [a.a,a.b])for(const q of [b.a,b.b])if(Math.hypot(p[0]-q[0],p[1]-q[1])<.04)return p;
 return null;
}

/** Shared plan geometry for the renderer and geometric QA. No automatic road snapping. */
export function buildRoadSurfaces(roads:number[][][],widths:number[][]){
 const segments=roadSegments(roads,widths),shoulder:number[]=[],asphalt:number[]=[],markings:number[]=[];
 const junctions:{point:Point;radius:number}[]=[];
 for(let i=0;i<segments.length;i++)for(let j=i+1;j<segments.length;j++){
  const point=segmentJunction(segments[i],segments[j]);if(point)junctions.push({point,radius:Math.max(segments[i].width,segments[j].width)*.85});
 }
 const triangle=(out:number[],a:Point,b:Point,c:Point)=>{
  if(cross([b[0]-a[0],b[1]-a[1]],[c[0]-a[0],c[1]-a[1]])>0)[b,c]=[c,b];
  out.push(a[0],a[1],b[0],b[1],c[0],c[1]);
 };
 const strip=(out:number[],a:Point,b:Point,width:number)=>{
  const length=Math.hypot(b[0]-a[0],b[1]-a[1]);if(length<.001)return;
  const dx=-(b[1]-a[1])/length*width/2,dy=(b[0]-a[0])/length*width/2;
  const p=[a[0]+dx,a[1]+dy],q=[b[0]+dx,b[1]+dy],r=[b[0]-dx,b[1]-dy],s=[a[0]-dx,a[1]-dy];triangle(out,p,q,r);triangle(out,p,r,s);
 };
 const cap=(out:number[],point:Point,radius:number)=>{for(let i=0;i<20;i++)triangle(out,point,[point[0]+Math.cos(i*Math.PI/10)*radius,point[1]+Math.sin(i*Math.PI/10)*radius],[point[0]+Math.cos((i+1)*Math.PI/10)*radius,point[1]+Math.sin((i+1)*Math.PI/10)*radius]);};
 for(const segment of segments){
  const {a,b,width,offset}=segment,length=Math.hypot(b[0]-a[0],b[1]-a[1]);
  const pavedWidth=Math.max(width*.65,width-2);
  strip(shoulder,a,b,width);strip(asphalt,a,b,pavedWidth);
  for(const p of [a,b]){cap(shoulder,p,width/2);cap(asphalt,p,pavedWidth/2);}
  if(pavedWidth<5)continue;
  const at=(t:number)=>[a[0]+(b[0]-a[0])*t/length,a[1]+(b[1]-a[1])*t/length];
  for(let t=((6-offset)%18+18)%18;t+6<length;t+=18){
   if(t<width/2||t+6>length-width/2)continue;
   const mid=at(t+3);
   if(junctions.some(j=>Math.hypot(mid[0]-j.point[0],mid[1]-j.point[1])<j.radius+3))continue;
   strip(markings,at(t),at(t+6),.6);
  }
 }
 return {shoulder,asphalt,markings,junctions};
}
