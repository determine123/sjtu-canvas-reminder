// Optional phone push. All keys stay in local extension storage; only the
// services explicitly enabled by the user are contacted, once per alert.
(function(root){
  const origins=['https://www.pushplus.plus/*','https://sctapi.ftqq.com/*','https://api.telegram.org/*'];
  const keys=['pushplusToken','serverchanSendKey','telegramBotToken','telegramChatId'];
  function normalize(input){
    const raw=input&&typeof input==='object'?input:{},out={mobilePush:Boolean(raw.mobilePush)};
    for(const key of keys)out[key]=String(raw[key]??'').replace(/[\r\n\t]/g,'').trim().slice(0,300);
    return out;
  }
  function jobs(settings,title,text){
    const out=[];
    if(Boolean(settings.telegramBotToken)!==Boolean(settings.telegramChatId))out.push({name:'Telegram',error:'配置不完整，请同时填写 Bot Token 和会话 ID'});
    if(settings.pushplusToken)out.push({name:'PushPlus',url:'https://www.pushplus.plus/send',body:{token:settings.pushplusToken,title,content:text,template:'txt'},accepted:d=>d?.code===200,code:d=>d?.code});
    if(settings.serverchanSendKey)out.push({name:'Server酱',url:`https://sctapi.ftqq.com/${encodeURIComponent(settings.serverchanSendKey)}.send`,body:{title,desp:text},accepted:d=>d?.code===0,code:d=>d?.code});
    if(settings.telegramBotToken&&settings.telegramChatId)out.push({name:'Telegram',url:`https://api.telegram.org/bot${encodeURIComponent(settings.telegramBotToken)}/sendMessage`,body:{chat_id:settings.telegramChatId,text:title+'\n'+text},accepted:d=>d?.ok===true,code:d=>d?.error_code});
    return out;
  }
  async function send(settings,title,text,{permissions,fetchFn,onResult,timeout=12000}={}){
    if(!settings?.mobilePush)return [];
    const queue=jobs(settings,title,text),results=[];
    for(const item of queue){
      let message;
      if(item.error)message=item.name+'：'+item.error;
      else try{
        const origin=new URL(item.url).origin+'/*';
        if(permissions&&!await permissions.contains({origins:[origin]}))throw Error('permission');
        const fetchImpl=fetchFn||globalThis.fetch;
        if(typeof fetchImpl!=='function')throw Error('fetch');
        const response=await fetchImpl(item.url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(item.body),signal:AbortSignal.timeout(timeout)});
        let data;try{data=await response.json();}catch{throw Error('response');}
        const accepted=response.ok&&item.accepted(data),apiCode=item.code(data),code=Number.isSafeInteger(apiCode)?apiCode:response.status;
        message=item.name+(accepted?'：接口已接受（不代表已送达）':'：拒绝，错误码 '+String(code));
      }catch{message=item.name+'：发送失败，请检查网络与授权';}
      results.push({name:item.name,message});if(onResult)await onResult(message);
    }
    return results;
  }
  root.Push={origins,normalize,jobs,send};
  if(typeof module!=='undefined')module.exports=root.Push;
})(globalThis);
