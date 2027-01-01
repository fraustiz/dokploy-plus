// Dokploy-managed backups, read with the caller's session. Never returns service credentials.
import { rpc as call } from "./dokploy.mjs";
const rpc = (req, name, input) => call(req, name, input, { timeout: 10000 });
export function summarize(service,kind,project) {
 const backups=[...(service.backups||[]),...(service.volumeBackups||[])];
 return backups.map(b=>{
  const runs=[...(b.deployments||[])].sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt));
  const last=runs[0];const success=runs.find(d=>d.status==='done');
  return {id:b.backupId||b.volumeBackupId,name:service.name,kind,project,enabled:b.enabled,schedule:b.schedule||b.cronExpression||null,destination:b.destination?.name||null,lastStatus:last?.status||null,lastRun:last?.createdAt||null,lastSuccess:success?.createdAt||null};
 });
}
// Dokploy v0.32+ lists every schedule with its last run in one call (and no longer returns runs with
// each service). The run history is only read for schedules whose last run did not succeed.
export async function fromSchedules(req,projects,schedules) {
 const names=new Map(projects.map(p=>[p.projectId,p.name])),errors=[];
 const rows=schedules.map(b=>({id:b.id,name:b.serviceName,kind:b.serviceOwnerType,project:names.get(b.projectId)||'Dokploy',enabled:b.enabled,schedule:b.schedule||null,destination:b.destinationName||null,lastStatus:b.lastRun?.status||null,lastRun:b.lastRun?.createdAt||null,lastSuccess:b.lastRun?.status==='done'?b.lastRun.createdAt:null}));
 const todo=schedules.map((b,i)=>[b,rows[i]]).filter(([b,row])=>b.lastRun&&!row.lastSuccess);let index=0;
 await Promise.all(Array.from({length:Math.min(4,todo.length)},async()=>{while(index<todo.length){const [b,row]=todo[index++];try{const runs=await rpc(req,'deployment.allByType',{id:b.id,type:b.kind});row.lastSuccess=(runs||[]).filter(d=>d.status==='done').map(d=>d.createdAt).sort((a,c)=>new Date(c)-new Date(a))[0]||null;}catch(e){errors.push(`${row.name}: ${e.message}`);}}}));
 return {rows,errors};
}
export async function summary(req) {
 const projects=await rpc(req,'project.all');
 if(!Array.isArray(projects))throw new Error('Unexpected Dokploy project response');
 const schedules=await rpc(req,'overview.backupSchedules').catch(e=>{if(e.upstream===404)return null;throw e;});// 404: Dokploy before v0.32
 if(schedules){const {rows,errors}=await fromSchedules(req,projects,schedules);return {backups:rows,errors,checkedAt:new Date().toISOString(),coverage:'Dokploy-managed backups only'};}
 const jobs=[];for(const p of projects)for(const env of p.environments||[])for(const kind of ['postgres','mysql','mongo','mariadb','libsql','compose','applications'])for(const service of env[kind]||[]){
 const type=kind==='applications'?'application':kind;const id=service[type+'Id'];if(id)jobs.push({type,id,project:p.name});
 }
 const rows=[],errors=[];let index=0;
 await Promise.all(Array.from({length:Math.min(4,jobs.length)},async()=>{while(index<jobs.length){const job=jobs[index++];try{const service=await rpc(req,job.type+'.one',{[job.type+'Id']:job.id});rows.push(...summarize(service||{},job.type,job.project));}catch(e){errors.push(e.message);}}}));
 return {backups:rows,errors,checkedAt:new Date().toISOString(),coverage:'Dokploy-managed backups only'};
}
