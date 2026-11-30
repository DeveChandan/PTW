import odataClient from '../../core/api/odataClient';
import {ODATA_ENTITIES} from '../../core/api/odataEndpoints';
import type {PermitInfoRecord,GasTestRecord} from '../../core/types/ptw.types';
import {mapFilter} from './operationsModel';
export async function loadMapPermits(plant:string,client:string,from:string,to:string,signal?:AbortSignal){
 const rows:PermitInfoRecord[]=[],seen=new Set<string>();const filter=mapFilter(plant,from,to);
 for(let skip=0;skip<100000;skip=rows.length){
  const response=await odataClient.get<{value:PermitInfoRecord[];'@odata.count'?:number;'@odata.nextLink'?:string}>(ODATA_ENTITIES.PERMIT_INFO,{signal,params:{$filter:filter,$orderby:'Permit_No asc',$top:250,$skip:skip,$count:true,...(client?{'sap-client':client}:{})}});
  const page=response.data.value;if(!Array.isArray(page))throw new Error('SAP returned an invalid permit list.');
  for(const row of page){if(!row.Permit_No||seen.has(row.Permit_No))throw new Error('Permit paging changed during refresh. Refresh again.');seen.add(row.Permit_No);rows.push(row);}
  const count=response.data['@odata.count'];
  if(typeof count==='number'&&rows.length>=count)return rows;
  if(!response.data['@odata.nextLink']&&page.length<250){if(typeof count==='number'&&rows.length<count)throw new Error('SAP returned an incomplete permit list.');return rows;}
  if(!page.length)throw new Error('SAP returned an incomplete permit list.');
 }
 throw new Error('Too many permits. Narrow the date range.');
}

/** Fetch evidence only for these authorized permits, in bounded groups with complete paging. */
export async function loadMapGas(permits:PermitInfoRecord[],client:string,signal?:AbortSignal):Promise<Record<string,GasTestRecord[]>>{
 const required=permits.filter(p=>['X','Y'].includes((p.GasTestRequired||'').trim().toUpperCase())&&!['CLOS','CLSD','CANC'].includes(p.Status));
 const result:Record<string,GasTestRecord[]>={};for(const p of required)result[p.Permit_No]=[];
 for(let offset=0;offset<required.length;offset+=25){
  const group=required.slice(offset,offset+25),allowed=new Set(group.map(p=>p.Permit_No)),seen=new Set<string>();let complete=false;
  for(let skip=0;skip<100000;){
   const response=await odataClient.get<{value:GasTestRecord[];'@odata.count'?:number;'@odata.nextLink'?:string}>(ODATA_ENTITIES.GAS_TEST,{signal,params:{$filter:group.map(p=>`PermitNo eq '${p.Permit_No.replace(/'/g,"''")}'`).join(' or '),$top:250,$skip:skip,$count:true,$orderby:'PermitNo asc,TestSeq asc',...(client?{'sap-client':client}:{})}});
   const page=response.data.value;if(!Array.isArray(page))throw new Error('Gas evidence could not be read.');
   for(const record of page){const key=`${record.PermitNo}:${record.TestSeq}`;if(!allowed.has(record.PermitNo)||!record.TestSeq||seen.has(key))throw new Error('Gas evidence paging is inconsistent.');seen.add(key);result[record.PermitNo].push(record);}
   skip+=page.length;const count=response.data['@odata.count'];
   if(typeof count==='number'&&skip>=count){complete=true;break;}
   if(!response.data['@odata.nextLink']&&page.length<250){if(typeof count==='number'&&skip<count)throw new Error('Gas evidence is incomplete.');complete=true;break;}
   if(!page.length)throw new Error('Gas evidence is incomplete.');
  }
  if(!complete)throw new Error('Gas evidence exceeds the supported result size. Narrow the date range.');
 }
 return result;
}
