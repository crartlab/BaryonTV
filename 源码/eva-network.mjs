import {setTimeout as sleep} from 'node:timers/promises';

// A plain ECONNRESET can also mean a lost response to an accepted job.
// Only the initial, non-redirecting HTTPS connection can prove no POST was sent.
function beforeSend(cause) {
  if(!cause)return false;
  if(cause.code==='ECONNRESET')
    return cause.message==='Client network socket disconnected before secure TLS connection was established';
  if(cause.code==='EAI_AGAIN')return cause.syscall==='getaddrinfo';
  if(cause.code==='UND_ERR_CONNECT_TIMEOUT')return true;
  return cause.syscall==='connect'&&['ETIMEDOUT','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH'].includes(cause.code);
}

const retryCodes=new Set(['ECONNRESET','EPIPE','UND_ERR_SOCKET','ETIMEDOUT','UND_ERR_HEADERS_TIMEOUT']);
const backoff=[400,1100,2400];

// All POSTs use redirect:error. Never replay an HTTP response or an ambiguous
// submission. The numbered chunk PUT has a stable URL and identical bytes.
export async function evaFetch(url,init,{stage,active,chunk=false,createsJob=false}){
  const read=(init.method||'GET')==='GET';
  for(let attempt=0;;attempt++){
    if(attempt)active?.();
    try{
      return await fetch(url,init);
    }catch(error){
      const cause=error.cause;
      const unsent=(read||init.redirect==='error')&&beforeSend(cause);
      const timeout=error.name==='TimeoutError';
      const transient=unsent||timeout||retryCodes.has(cause?.code);
      if(!transient&&error.name!=='TypeError')throw error;
      if(!init.signal?.aborted&&attempt<backoff.length&&(unsent||((read||chunk)&&transient))){
        await sleep(backoff[attempt]);
        continue;
      }
      const code=unsent||retryCodes.has(cause?.code)?cause.code:(timeout?'TIMEOUT':'NETWORK');
      const reason=unsent?'连接尚未建立':timeout?'连接超时':'网络连接中断';
      const notSubmitted=!read&&(!createsJob||unsent);
      const tail=notSubmitted?'，未提交生成任务':createsJob?'，平台是否收到尚未确认':'';
      throw Object.assign(Error('EVA · '+stage+' · '+reason+'（'+code+'）'+tail),{transient:read,notSubmitted});
    }
  }
}
