import {randomUUID} from 'node:crypto';
const live=pid=>{if(!pid)return false;try{process.kill(pid,0);return true;}catch(e){return e.code==='EPERM';}};
const at=()=>new Date().toISOString();
// An unknown settlement is real spend at the reservation price until a person
// reconciles it; booking it at $0 would re-open budget the provider already used.
const used=request=>request.state==='settled'?request.cost:request.state==='rejected'||request.state==='not_sent'?0:request.amount;
const committedCost=requests=>requests.reduce((n,q)=>n+used(q),0);
export function jobs(store){
 return {
  // Funded or shared jobs may start unpriced, but the first unquoted paid response
 // has no ceiling to check: a provider that omits usage.cost would otherwise be free.
 async create({projectId,sessionId,goal,model,maxUSD=1,mode='plan',allowUnpriced=false,...rest}){
   if(!['chat','plan','build'].includes(mode))throw Error('Mode must be chat, plan or build');if(maxUSD!==null&&(!Number.isFinite(maxUSD)||maxUSD<0||maxUSD>1000))throw Error('Job budget must be finite, between 0 and 1000 USD');await store.getProject(projectId);
   return store.saveRecord('jobs',{...rest,id:randomUUID(),projectId,sessionId,goal:String(goal||'Task').slice(0,100000),model,maxUSD,mode,allowUnpriced:allowUnpriced===true||rest.allowUnpriced===true,status:'queued',createdAt:at()});
  },
  async reserve(jobId,{id=randomUUID(),amount,model,agentId,local=false}){
   if(!Number.isFinite(amount)||amount<0)throw Error('A finite request reservation is required');
   return store.transaction(s=>{const job=s.jobs.find(j=>j.id===jobId);if(!job)throw Error('Job not found');if(['waiting_human','cancelled','needs_attention','over_budget','complete','failed'].includes(job.status))throw Error('Job is '+job.status);if(s.requests.some(r=>r.id===id))throw Error('Request already reserved; do not replay it');const committed=committedCost(s.requests.filter(r=>r.jobId===jobId));if(job.maxUSD!==null&&committed+amount>job.maxUSD+1e-10)throw Error('Shared job budget reached before next request');const row={id,jobId,model,agentId,local,amount,state:'reserved',createdAt:at()};s.requests.push(row);job.status='running';job.activePid=process.pid;job.updatedAt=at();return row;});
  },
  async sent(id){return store.transaction(s=>{const r=s.requests.find(r=>r.id===id);if(!r||r.state!=='reserved')throw Error('Request cannot be sent again');r.state='sent';r.sentAt=at();return r;});},
  async settle(id,cost,{rejected=false,notSent=false,reason}={}){
   return store.transaction(s=>{const r=s.requests.find(r=>r.id===id);if(!r)throw Error('Request not found');if(['settled','estimated','rejected','not_sent'].includes(r.state))return r;
     // A priced reservation settled with no cost means the ceiling could not be checked.
     if(r.amount>0&&!r.local&&(cost===null||cost===undefined))throw Object.assign(Error('The provider reported no cost for a paid request. Reconcile this request with /usage reconcile <id> <USD> before continuing; the turn ceiling cannot be verified.'),{code:'APEX_COST_UNKNOWN'});
    if(cost!==null&&cost!==undefined&&(!Number.isFinite(cost)||cost<0))throw Error('Invalid billed cost');
    r.state=rejected?'rejected':notSent?'not_sent':cost!=null?'settled':'estimated';r.cost=cost??null;r.reason=reason;r.completedAt=at();const job=s.jobs.find(j=>j.id===r.jobId);if(job&&job.maxUSD!==null&&committedCost(s.requests.filter(q=>q.jobId===job.id))>job.maxUSD+1e-10)job.status='over_budget';return r;});
  },
  async unknown(id,reason,{responseReceived=false}={}){
   return store.transaction(s=>{
    const request=s.requests.find(r=>r.id===id);
    if(!request||!['reserved','sent'].includes(request.state))return request;
    request.state='unknown';request.reason=String(reason).slice(0,300);request.completedAt=at();
    const job=s.jobs.find(j=>j.id===request.jobId);
    // A usable response can continue within the remaining budget. An interrupted
    // request still needs billing review when the user cancelled the job.
    if(!responseReceived&&['running','cancelled'].includes(job?.status))job.status='needs_attention';
    return request;
   });
  },
  async summary(id){const job=await store.record('jobs',id);if(!job)throw Error('Job not found');const requests=await store.records('requests',{jobId:id});return {...job,requests,billedUSD:requests.filter(r=>r.state==='settled').reduce((n,r)=>n+r.cost,0),heldUSD:requests.filter(r=>!['settled','rejected','not_sent'].includes(r.state)).reduce((n,r)=>n+r.amount,0),committedUSD:committedCost(requests)};},
  async finish(id,status='complete',result,completion){return store.transaction(s=>{const job=s.jobs.find(j=>j.id===id);if(!job)throw Error('Job not found');if(!['waiting_human','needs_attention','over_budget','cancelled'].includes(job.status))job.status=status;job.activePid=null;job.result=result;if(completion)job.completion=completion;job.updatedAt=at();return job;});},
  async cancel(id){return store.transaction(s=>{const job=s.jobs.find(j=>j.id===id);if(!job)throw Error('Job not found');job.status='cancelled';job.updatedAt=at();return job;});},
  async resume(id){return store.transaction(s=>{const job=s.jobs.find(j=>j.id===id);if(!job)throw Error('Job not found');if(job.status==='waiting_human')throw Error('Use /attention to answer and explicitly resume parked work');if(job.status==='complete'||job.status==='running'&&live(job.workerPid||job.activePid))throw Error('Completed or running job cannot be resumed');if(job.workerPid){try{process.kill(job.workerPid,0);throw Error('Worker is still alive');}catch(e){if(e.code!=='ESRCH')throw e;}}if(s.requests.some(r=>r.jobId===id&&['unknown','sent','reserved'].includes(r.state)))throw Error('Unresolved request; reconcile its billing before resuming. No replay performed.');job.status='queued';return job;});},
  async reconcile(requestId,cost){if(!Number.isFinite(cost)||cost<0)throw Error('Supply the actual reconciled cost');return store.transaction(s=>{const r=s.requests.find(r=>r.id===requestId);if(!r||!['unknown','sent','reserved','estimated'].includes(r.state))throw Error('No unresolved request with that ID');r.state='settled';r.cost=cost;r.reconciledAt=at();return r;});}
 };
}
