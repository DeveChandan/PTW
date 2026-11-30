import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {test} from 'node:test';
import {build} from 'esbuild';
const bundle=await build({stdin:{contents:"export * from './src/features/map/roadGeometry'; export {buildPlantWorld} from './src/features/map/buildPlantWorld';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs'});
const compiled={exports:{}};
new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),compiled,compiled.exports);
const {roadSegments,segmentJunction,buildRoadSurfaces,buildPlantWorld}=compiled.exports;
const world=JSON.parse(readFileSync('src/features/map/plantWorld.json','utf8'));
const segments=roadSegments(world.roads,world.roadWidths);
const surfaces=buildRoadSurfaces(world.roads,world.roadWidths);

test('road networks connect internally while preserving the external GIDC access separation',()=>{
 const parents=world.roads.map((_,i)=>i);const root=i=>parents[i]===i?i:(parents[i]=root(parents[i]));
 for(const a of segments)for(const b of segments)if(a.road!==b.road&&segmentJunction(a,b))parents[root(a.road)]=root(b.road);
 const groups=Object.values(Object.groupBy(parents.map((_,i)=>i),i=>root(i)));
 assert.equal(groups.length,3,JSON.stringify(groups));
 assert.deepEqual(groups.find(g=>g.includes(20)),[20]); // Separate external access road.
 assert.deepEqual(groups.find(g=>g.includes(21)),[21,22,23,24,29]); // Southern loop and boundary-notch bypass.
});

function distance(p,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy)));return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);}
function inside(p,polygon){let yes=false;polygon.forEach((a,i)=>{const b=polygon[(i+1)%polygon.length];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])yes=!yes;});return yes;}
test('road centerlines and rounded shoulders stay outside raised facility footprints',()=>{
 for(const segment of segments)for(const shape of world.structures.filter(s=>s.kind!=='yard')){
  assert.ok(!inside(segment.a,shape.points)&&!inside(segment.b,shape.points),`Inside ${shape.id}`);
  for(let i=0;i<shape.points.length;i++){
   const a=shape.points[i],b=shape.points[(i+1)%shape.points.length];
   assert.equal(segmentJunction(segment,{a,b,width:0,road:-1,offset:0}),null,`Crossing ${shape.id}`);
   const clearance=Math.min(distance(a,segment.a,segment.b),distance(b,segment.a,segment.b),distance(segment.a,a,b),distance(segment.b,a,b));
   assert.ok(clearance>=segment.width/2+.3,`Shoulder overlaps ${shape.id}`);
  }
 }
});

test('joined road mesh has finite upward-facing triangles and three render surfaces',()=>{
 for(const vertices of [surfaces.shoulder,surfaces.asphalt,surfaces.markings]){
  assert.equal(vertices.length%6,0);assert.ok(vertices.every(Number.isFinite));
  for(let i=0;i<vertices.length;i+=6){const [ax,ay,bx,by,cx,cy]=vertices.slice(i,i+6);assert.ok((bx-ax)*(cy-ay)-(by-ay)*(cx-ax)<=1e-7);}
 }
 const scene=buildPlantWorld();assert.equal(scene.children.filter(c=>c.userData.roadSurface).length,3);
 scene.traverse(o=>{o.geometry?.dispose();for(const m of Array.isArray(o.material)?o.material:o.material?[o.material]:[]){m.map?.dispose();m.dispose();}});
});

test('lane markings leave intersections clear and narrow corridors unmarked',()=>{
 const sample=buildRoadSurfaces([[[0,50],[100,50]],[[50,0],[50,100]]],[[12],[12]]);
 for(let i=0;i<sample.markings.length;i+=6){const v=sample.markings.slice(i,i+6);assert.ok(Math.hypot((v[0]+v[2]+v[4])/3-50,(v[1]+v[3]+v[5])/3-50)>10);}
 assert.equal(buildRoadSurfaces([[[0,0],[100,0]]],[[3]]).markings.length,0);
});

// Optional plan QA uses precisely the same triangles as the actual Three.js renderer.
if(process.env.ROAD_QA_OUTPUT)writeFileSync(process.env.ROAD_QA_OUTPUT,JSON.stringify(surfaces));
