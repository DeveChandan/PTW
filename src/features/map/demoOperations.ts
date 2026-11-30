import type {GasTestRecord,PermitDeepInsertResponse} from '../../core/types/ptw.types';
import type {LocationBinding} from './operationsModel';
import {daysBefore,istToday,validDate} from './operationsModel';

// Explicit preview fixtures only. Never persisted, sent to SAP or used as a read fallback.
export const DEMO_CLIENT='DEMO';
export const DEMO_PLANT='DEMO';
export const demoBindings:LocationBinding[]=[
 {client:DEMO_CLIENT,plant:DEMO_PLANT,functionalLocation:'DEMO-D-PTFE',locationId:'D1376-313'},
 {client:DEMO_CLIENT,plant:DEMO_PLANT,functionalLocation:'DEMO-A-PTFE',locationId:'D1376-263'},
 {client:DEMO_CLIENT,plant:DEMO_PLANT,functionalLocation:'DEMO-PTFE',locationId:'D1376-103'},
 {client:DEMO_CLIENT,plant:DEMO_PLANT,functionalLocation:'DEMO-PTPTFE',locationId:'D1376-102'},
];
export function demoPermits(now=new Date()):PermitDeepInsertResponse[]{
 const today=istToday(now);
 const sample=(minutesAgo:number):GasTestRecord=>{
  const instant=new Date(now.getTime()-minutesAgo*60000);
  return {PermitNo:'',TestSeq:'1',TestType:'RETEST',TestDate:istToday(instant),TestTime:new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(instant),TestLocation:'Demo sample location',SampleLevel:'MID',TestedBy:'DEMO TESTER',Cert:'DEMO',MeterType:'Demo meter',MeterId:'DEMO-METER',CalibDate:today,BumpTestOk:'Y',LelPct:0,O2Pct:20.9,CoVal:0,H2sVal:0,OtherGas:'',OtherVal:0,OtherUnit:'',TesterSigned:'Y',Remarks:'Synthetic UI test sample; not measured site conditions.'};
 };
 const make=(id:string,location:string,quantity:number,status:string,description:string,day=today,gas?:GasTestRecord):PermitDeepInsertResponse=>({
  Auart:'',PersonResp:'',PlannerGroup:'',PmBasicStartD:null,PmBasicFinishD:null,PmFinalDueD:null,Revision:'',Priority:'',Assembly:'',Equnr:'',Arbpl:'',ExecAgency:'',ExecDept:'',SupvName:'',SupvPhone:'',SafetyOfficer:'',Shift:'',RefPermitNo:'',LotoRequired:'N',LotoCertNo:'',IsolationRequired:'N',IsolationRefType:'',IsolationNo:'',IsolationStatus:'',PermitIssuer:'',SuspendReason:status==='SUSP'?'Demo suspension':'',CancelReason:'',Ernam:'DEMO',Erdat:day,Erzet:'00:00:00',CreatorComment:'Synthetic preview only',VerifiedBy:'',VerifiedDate:null,VerifiedTime:'',VerifierComment:'',ApprovedBy:'',ApprovedDate:null,ApprovedTime:'',ApproverComment:'',IssuedBy:'',IssuedDate:null,IssuedTime:'',IssuerComment:'',Aenam:'',Aedat:null,Aezet:'',LastChangedAt:null,
  Permit_No:id,Werks:DEMO_PLANT,Tplnr:location,PersonsQty:quantity,Status:status,JobDesc:`DEMO · ${description}`,PermitType:'COLD',Aufnr:`DEMO-ORDER-${id.slice(-2)}`,Qmnum:'',AreaLoc:location,ValidFromD:day,ValidFromT:'00:00:00',ValidToD:day,ValidToT:'23:59:59',GasTestRequired:gas?'Y':'N',GasTestFreqHr:gas?'02':'',_GasTest:gas?[{...gas,PermitNo:id}]:[],_Worker:[],_Approval:[],_HazardControl:[],
 });
 return [
  make('DEMO-01','DEMO-D-PTFE',7,'ACTV','Seven-person maintenance crew',today,sample(15)),
  make('DEMO-02','DEMO-D-PTFE',3,'ACTV','Three-person inspection crew at the same location',today,sample(150)),
  {...make('DEMO-03','DEMO-A-PTFE',4,'INTD','Gas test pending before release'),GasTestRequired:'Y',GasTestFreqHr:'02'},
  make('DEMO-04','DEMO-PTFE',2,'SUSP','Suspended work'),
  make('DEMO-05','DEMO-UNMAPPED',1,'INTD','Deliberately unmapped test permit'),
  make('DEMO-06','DEMO-PTFE',5,'CLOS','Closed work from three days ago',daysBefore(today,3)),
  make('DEMO-07','DEMO-A-PTFE',6,'CLOS','Closed work from nine days ago',daysBefore(today,9)),
  make('DEMO-08','DEMO-PTPTFE',3,'CLOS','Completed permit at PTPTFE today'),
 ];
}

export function updateDemoGas(records:PermitDeepInsertResponse[],now:Date){
 return records.map(p=>p.Permit_No!=='DEMO-02'?p:{...p,_GasTest:[...(p._GasTest||[]),{...p._GasTest![0],TestSeq:'2',TestDate:istToday(now),TestTime:new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(now),Remarks:'New synthetic sample for testing the two-hour countdown.'}]});
}
export function demoInRange(records:PermitDeepInsertResponse[],from:string,to:string){
 if(!validDate(from)||!validDate(to)||from>to)return [];
 return records.filter(p=>p.ValidFromD&&p.ValidToD&&p.ValidFromD<=to&&p.ValidToD>=from);
}
