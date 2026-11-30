import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import {build} from 'esbuild';
const result=await build({stdin:{contents:"export * from './src/features/map/demoOperations'; export * from './src/features/map/operationsModel'; export * from './src/features/map/operationsApi'; export {odataClient} from './src/core/api/odataClient';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs',define:{'import.meta.env':'{}'}});
const compiled={exports:{}};
new Function('require','module','exports',result.outputFiles[0].text)(createRequire(import.meta.url),compiled,compiled.exports);
const {istToday,daysBefore,mapFilter,locationFor,aggregateMarkers,gasFreshness,statusLabel,loadMapPermits,odataClient}=compiled.exports;
test('IST midnight and seven calendar days',()=>{
 assert.equal(istToday(new Date('2026-11-08T18:30:00Z')),'2026-11-09');
 assert.equal(daysBefore('2026-11-09',6),'2026-11-03');
 assert.equal(daysBefore('2026-03-02',6),'2026-02-24');
});
test('strict validity overlap and escaped plant scope',()=>{
 assert.equal(mapFilter("10'0",'2026-11-03','2026-11-09'),"Werks eq '10''0' and ValidFromD le 2026-11-09 and ValidToD ge 2026-11-03");
 assert.throws(()=>mapFilter('','2026-11-03','2026-11-09'));
 assert.throws(()=>mapFilter('1000','2026-02-30','2026-11-09'));
 assert.throws(()=>mapFilter('1000','2026-11-09','2026-11-03'));
});
test('only unambiguous client and plant scoped exact location bindings place permits',()=>{
 const p={Werks:'1000',Tplnr:'LOC-001'},b={client:'200',plant:'1000',functionalLocation:'LOC-001',locationId:'A'},ids=new Set(['A','B']);
 assert.equal(locationFor(p,'200',[b],ids),'A');
 assert.equal(locationFor(p,'100',[b],ids),null);
 assert.equal(locationFor({...p,Tplnr:'001'},'200',[b],ids),null);
 assert.equal(locationFor(p,'200',[b,{...b,locationId:'B'}],ids),null);
 assert.equal(locationFor(p,'200',[{...b,locationId:'missing'}],ids),null);
});
test('avatars aggregate quantities and retain unknown counts without invented people',()=>{
 const markers=aggregateMarkers([{PersonsQty:7,Status:'ACTV'},{PersonsQty:3,Status:'APPR'},{PersonsQty:null},{PersonsQty:-2},{PersonsQty:0}],()=> 'A');
 assert.deepEqual(markers,[{locationId:'A',persons:10,unknownPersons:2,active:true,permits:5}]);
 assert.deepEqual(aggregateMarkers([{PersonsQty:7}],()=>null),[]);
});
test('gas freshness distinguishes missing, future, invalid and due readings',()=>{
 const now=Date.parse('2026-11-09T10:00:00+05:30');
 assert.equal(gasFreshness(undefined,'01',now).label,'No test recorded');
 assert.equal(gasFreshness({TestDate:'2026-11-09',TestTime:'09:30:00'},'01',now).remaining,50);
 assert.equal(gasFreshness({TestDate:'2026-11-09',TestTime:'09:00:00'},'01',now).label,'Retest due');
 assert.equal(gasFreshness({TestDate:'2026-11-09',TestTime:'11:00:00'},'01',now).remaining,null);
 assert.equal(gasFreshness({TestDate:'2026-11-09',TestTime:'09:30:00'},'',now).remaining,null);
});
test('approval, cancellation and unknown statuses do not become active or closed',()=>{
 assert.equal(statusLabel('APPR'),'Approved');assert.equal(statusLabel('CANC'),'Cancelled');assert.equal(statusLabel('CUSTOM'),'Unknown (CUSTOM)');
});
test('pagination follows complete counts without dropping the date filter',async()=>{
 const original=odataClient.get;const requests=[];
 odataClient.get=async(_url,{params})=>{requests.push(params);return {data:{value:params.$skip===0?[{Permit_No:'1'}]:[{Permit_No:'2'}],'@odata.count':2,'@odata.nextLink':params.$skip===0?'next':undefined}};};
 try{const rows=await loadMapPermits('1000','200','2026-11-03','2026-11-09');assert.equal(rows.length,2);assert.equal(requests[1].$skip,1);assert.equal(requests[0].$filter,requests[1].$filter);}finally{odataClient.get=original;}
});
test('incomplete responses and duplicate paging fail explicitly',async()=>{
 const original=odataClient.get;
 try{
  odataClient.get=async()=>({data:{value:[{Permit_No:'1'}],'@odata.count':2}});
  await assert.rejects(()=>loadMapPermits('1000','200','2026-11-03','2026-11-09'),/incomplete/);
  odataClient.get=async()=>({data:{value:[{Permit_No:'1'}],'@odata.count':2,'@odata.nextLink':'next'}});
  await assert.rejects(()=>loadMapPermits('1000','200','2026-11-03','2026-11-09'),/paging changed/);
 }finally{odataClient.get=original;}
});

const {demoPermits,demoInRange,demoBindings,DEMO_CLIENT}=compiled.exports;
test('demo today has known map positions, aggregated personnel and an explicit unmapped example',()=>{
 const now=new Date('2026-11-09T10:00:00+05:30'),all=demoPermits(now);
 const rows=demoInRange(all,'2026-11-09','2026-11-09');
 assert.equal(rows.length,6);
 const ids=new Set(['D1376-313','D1376-263','D1376-103','D1376-102']);
 const resolve=p=>locationFor(p,DEMO_CLIENT,demoBindings,ids);
 const markers=aggregateMarkers(rows,resolve);
 assert.equal(markers.length,4);
 assert.equal(markers.find(m=>m.locationId==='D1376-313').persons,10);
 assert.equal(markers.find(m=>m.locationId==='D1376-313').permits,2);
 assert.equal(markers.find(m=>m.locationId==='D1376-313').active,true);
 assert.equal(rows.filter(p=>!resolve(p)).length,1);
 assert.ok(all.every(p=>p.Permit_No.startsWith('DEMO-')&&p.Werks==='DEMO'));
 assert.ok(rows.every(p=>locationFor(p,'200',demoBindings,ids)===null));
});
test('demo date filters add only the intended history and gas examples cover fresh and due',()=>{
 const now=new Date('2026-11-09T00:05:00+05:30'),all=demoPermits(now);
 assert.equal(demoInRange(all,'2026-11-03','2026-11-09').length,7);
 assert.equal(demoInRange(all,'2026-10-31','2026-11-09').length,8);
 assert.equal(demoInRange(all,'2026-11-10','2026-11-11').length,0);
 assert.equal(gasFreshness(all[0]._GasTest[0],'01',now.getTime()).remaining,75);
 assert.equal(gasFreshness(all[1]._GasTest[0],'01',now.getTime()).label,'Retest due');
 assert.equal(all[0]._GasTest[0].TestDate,'2026-11-08');
});

const {gasState,annotateMarkers,loadMapGas,updateDemoGas}=compiled.exports;
test('two-hour sample status stays distinct from clearance and handles pending / read failure',()=>{
 const now=new Date('2026-11-09T10:00:00+05:30'),rows=demoPermits(now);
 assert.equal(gasState(rows[0],rows[0]._GasTest,now.getTime()).remaining,87.5);
 assert.equal(gasState(rows[1],rows[1]._GasTest,now.getTime()).state,'due');
 assert.equal(gasState(rows[2],[],now.getTime()).state,'pending');
 assert.equal(gasState(rows[2],undefined,now.getTime()).state,'unknown');
 assert.equal(gasState(rows[7],undefined,now.getTime()).state,'closed');
 assert.equal(gasState({...rows[0],GasTestFreqHr:''},rows[0]._GasTest,now.getTime()).state,'unknown');
 assert.equal(gasState(rows[0],[{...rows[0]._GasTest[0],TesterSigned:'N'}],now.getTime()).state,'pending');
 const changed=updateDemoGas(rows,now),state=gasState(changed[1],changed[1]._GasTest,now.getTime());
 assert.equal(state.state,'updated');assert.equal(state.remaining,100);assert.equal(state.nextDue,now.getTime()+7200000);
 assert.equal(gasState(changed[1],changed[1]._GasTest,now.getTime()+7200000).state,'due');
 assert.equal(rows[1]._GasTest.length,1);
});
test('map summaries keep overdue and updated permits visible together and show done areas',()=>{
 const now=new Date('2026-11-09T10:00:00+05:30'),rows=demoInRange(demoPermits(now),'2026-11-09','2026-11-09');
 const resolve=p=>locationFor(p,DEMO_CLIENT,demoBindings,new Set(demoBindings.map(b=>b.locationId)));
 const evidence=Object.fromEntries(rows.map(p=>[p.Permit_No,p._GasTest]));
 const markers=annotateMarkers(aggregateMarkers(rows,resolve),rows,resolve,evidence,now.getTime());
 assert.equal(markers.find(m=>m.locationId==='D1376-313').summary,'1 gas due · 1 gas updated');
 assert.equal(markers.find(m=>m.locationId==='D1376-313').tone,'due');
 assert.equal(markers.find(m=>m.locationId==='D1376-102').summary,'1 done');
 assert.equal(markers.find(m=>m.locationId==='D1376-263').summary,'1 gas pending');
});
test('gas reads remain scoped, paged and distinguish missing evidence from incomplete responses',async()=>{
 const original=odataClient.get,rows=demoPermits(new Date('2026-11-09T10:00:00+05:30'));
 const requests=[];
 try{
  odataClient.get=async(_url,{params})=>{requests.push(params);return {data:{value:[], '@odata.count':0}};};
  const evidence=await loadMapGas(rows,'200');
  assert.deepEqual(evidence['DEMO-03'],[]);
  assert.equal(evidence['DEMO-08'],undefined);
  assert.ok(requests[0].$filter.includes("PermitNo eq 'DEMO-03'"));
  assert.equal(requests[0]['sap-client'],'200');
  odataClient.get=async()=>({data:{value:[], '@odata.count':1}});
  await assert.rejects(()=>loadMapGas(rows,'200'),/incomplete/);
  odataClient.get=async()=>({data:{value:[{PermitNo:'UNRELATED',TestSeq:'1'}],'@odata.count':1}});
  await assert.rejects(()=>loadMapGas(rows,'200'),/inconsistent/);
 }finally{odataClient.get=original;}
});
