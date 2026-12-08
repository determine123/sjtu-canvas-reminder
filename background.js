importScripts('core.js','auto-sign.js','hint-policy.js','hint-background.js','push.js');
const signControllers=new Map();
const manualControllers=new Map();
const cancelledSignTabs=new Set();let autoSigningPaused=false;
let queue=Promise.resolve(),audioCreation;
const local=chrome.storage.local,session=chrome.storage.session;
async function config(){const d=await local.get(['settings','courses','lessons']);return {settings:Core.settings(d.settings),courses:d.courses||[],lessons:d.lessons||[]};}
async function log(kind,message){const {logs=[]}=await local.get('logs');await local.set({logs:[{time:Date.now(),kind,message},...logs].slice(0,150)});}
const typeLabels={radar:'雷达签到',number:'数字签到',qr:'二维码签到',unknown:'签到方式未知'};
const typeLabel=type=>typeLabels[type]||typeLabels.unknown;
async function bump(field){
  const {stats={}}=await session.get('stats');const now=Date.now();
  if(!Number.isFinite(stats.startedAt))stats.startedAt=now;
  stats[field]=(Number(stats[field])||0)+1;
  await session.set({stats});
}
async function sound(play){
  if(play){if(!await chrome.offscreen.hasDocument()){audioCreation ||= chrome.offscreen.createDocument({url:'offscreen.html',reasons:['AUDIO_PLAYBACK'],justification:'Play the local attendance reminder sound for up to 30 seconds'}).finally(()=>audioCreation=null);await audioCreation;}}
  if(await chrome.offscreen.hasDocument()){const r=await chrome.runtime.sendMessage({type:'audio',play});if(!r?.ok)throw Error('音频页面没有确认');}
}
async function badge(){const {pending={}}=await session.get('pending');const n=Object.keys(pending).length;await chrome.action.setBadgeText({text:n?String(n):''});await chrome.action.setBadgeBackgroundColor({color:'#11776e'});}
async function notify(id,title,message,target){
  const {pending={}}=await session.get('pending');pending[id]={title,message,time:Date.now(),...target};await session.set({pending});await badge();
  try{await chrome.notifications.create(id,{type:'basic',iconUrl:'icons/128.png',title,message,requireInteraction:true,buttons:[{title:'打开查看'},{title:'已收到'}]});}catch{await log('error','系统通知不可用，请检查 Windows 通知设置');}
  const settings=(await config()).settings;
  if(settings.sound)try{await sound(true);}catch{await log('error','提示音未能播放，请使用测试提醒检查');}
  await log(target.kind,message);
  if(settings.mobilePush&&['table','lesson','qr','test'].includes(target.kind)){
    await Push.send(settings,title,message,{permissions:chrome.permissions,onResult:entry=>log('push',entry.message)}).catch(()=>log('push','手机推送处理失败'));
  }
}
async function requireLogin(course,state){
  state.status='需要登录';if(state.loginAlerted)return;state.loginAlerted=true;
  await notify('login:'+course.id,'学校登录已过期 · '+course.name,'课程监控已暂停；点击打开课程页，重新登录后会自动恢复。',{kind:'login',url:course.url});
}
async function monitorHealth(course,state,status,message){
  state.status=status;if(state.healthAlerted)return;state.healthAlerted=true;
  await notify('health:'+course.id,'课程监控需要检查 · '+course.name,message,{kind:'monitor',url:course.url});
}
async function ack(...requested){
  const {pending={}}=await session.get('pending');const ids=requested.length?requested.flat():Object.keys(pending);
  for(const key of ids){delete pending[key];await chrome.notifications.clear(key);}
  await session.set({pending});await badge();let stopped=true;
  if(!Object.keys(pending).length)try{await sound(false);}catch{stopped=false;await log('error','停止音频失败，请重新加载插件');}
  return stopped;
}
async function openTarget(id){
  const {pending={}}=await session.get('pending');const item=pending[id];if(!item)throw Error('这条提醒已处理');
  let url=item.url;
  if(item.kind==='qr'){const data=(await session.get('qr:'+item.tabId))['qr:'+item.tabId];if(!Core.fresh(data))throw Error('二维码入口已过期，请回到课堂重新扫描');url=Core.qr(data.url).url;}
  if(url)await chrome.tabs.create({url});await ack(id);
}
async function plan(){
  for(const alarm of await chrome.alarms.getAll())if(alarm.name==='poll'||alarm.name==='plan'||alarm.name.startsWith('lesson:'))await chrome.alarms.clear(alarm.name);
  const {settings:s,lessons}=await config();
  if(s.coursesEnabled)await chrome.alarms.create('poll',{periodInMinutes:s.interval/60});
  const due={},now=Date.now();const {sentLessons={}}=await local.get('sentLessons');
  for(const key of Object.keys(sentLessons))if(Date.now()-sentLessons[key]>90*86400000)delete sentLessons[key];
  if(s.lessonPauseUntil&&s.lessonPauseUntil<=now){s.lessonPauseUntil=0;await local.set({settings:s});}
  if(s.lessonsEnabled){
    if(s.lessonPauseUntil>now)await chrome.alarms.create('lesson:resume',{when:s.lessonPauseUntil});
    else for(const row of lessons){const event=Core.nextLesson(row,now,sentLessons,s.lessonLeadMinutes);if(event){due['lesson:'+row.id]={...event,row};await chrome.alarms.create('lesson:'+row.id,{when:event.when});}}
    await chrome.alarms.create('plan',{periodInMinutes:60});
  }
  await local.set({due,sentLessons});
}
async function remindLesson(name){
  const {settings:s}=await config();const {due={},sentLessons={}}=await local.get(['due','sentLessons']);const event=due[name];
  if(!s.lessonsEnabled||s.lessonPauseUntil>Date.now()||!event||event.classAt<=Date.now()||sentLessons[event.key]){await plan();return;}
  if(event.when>Date.now()){await chrome.alarms.create(name,{when:event.when});return;}
  sentLessons[event.key]=Date.now();await local.set({sentLessons});
  const minutes=Math.max(1,Math.ceil((event.classAt-Date.now())/60000));
  const lessonTime=event.time||event.row.time,location=event.location??event.row.location;
  await notify(name,'即将上课 · '+event.row.name,`${event.date} ${lessonTime}${event.moved?'（改期）':''} · 约 ${minutes} 分钟后\n${location||'记得查看课程安排'}`,{kind:'lesson'});await plan();
}
async function poll(){
  const {settings:s,courses}=await config();if(!s.coursesEnabled)return;
  await bump('polls');
  const {courseStates={}}=await local.get('courseStates');const tabs=await chrome.tabs.query({});
  for(const c of courses){const state=courseStates[c.id]||{};state.since ||= Date.now();try{
    let tab=tabs.find(t=>(t.url||'').split('?')[0].replace(/\/$/,'')===c.url)||tabs.find(t=>t.id===state.tabId&&/jaccount|\/login/i.test(t.url||''));
    if(!tab){if(s.autoOpen){tab=await chrome.tabs.create({url:c.url,active:false});state.status='等待页面加载';state.opened=Date.now();state.tabId=tab.id;}else{state.status='等待打开课程页';delete state.tabId;}}
    else{state.tabId=tab.id;if(/jaccount|\/login/i.test(tab.url||''))await requireLogin(c,state);else{if(state.loginAlerted)await ack('login:'+c.id);state.loginAlerted=false;if(tab.discarded||tab.frozen)state.status='页面休眠，请打开课程页';else if(tab.status==='complete'){
      try{await chrome.tabs.sendMessage(tab.id,{type:'inspectTable'});}catch{await monitorHealth(c,state,'页面脚本未就绪，请刷新课程页','课程页脚本未响应，当前无法读取签到表格；请刷新或重新打开课程页，恢复后会自动继续监控。');}
      if(Date.now()-(state.opened||0)>s.interval*1000){await chrome.tabs.reload(tab.id);state.opened=Date.now();}
      if(Date.now()-(state.lastTable||state.lastRead||state.since)>120000)await monitorHealth(c,state,'未识别签到表格，请检查课程页','连续两分钟未识别到签到表格；请检查课程页是否正常加载、字段是否变化。');
    }}}
  }catch{state.status='检查失败，将在下次重试';}courseStates[c.id]=state;}
  await local.set({courseStates});
}
async function tableReport(m,sender){
  const {settings:s,courses}=await config();if(!s.coursesEnabled||!sender.tab)return;
  const {courseStates={}}=await local.get('courseStates');
  const c=courses.find(c=>(sender.tab.url||'').split('?')[0].replace(/\/$/,'')===c.url)||courses.find(c=>courseStates[c.id]?.tabId===sender.tab.id);
  if(!c)return;const st=courseStates[c.id]||{};st.tabId=sender.tab.id;st.checked=Date.now();
  if(m.login){if(m.top)await requireLogin(c,st);}else{if(st.loginAlerted)await ack('login:'+c.id);st.loginAlerted=false;if(m.tableFound===true){if(st.healthAlerted)await ack('health:'+c.id);st.healthAlerted=false;st.lastTable=Date.now();}}
  const r=m.record;let alert=false;
  if(r&&typeof r.num==='string'&&/^\d{1,12}$/.test(r.num)&&typeof r.status==='string'&&typeof r.created==='string'&&r.created.length<100&&r.status.length<100){
    const type=['radar','number','qr','unknown'].includes(r.type)?r.type:'unknown';
    const record={num:r.num,status:r.status,created:r.created,type,key:r.num+'|'+r.created,active:/未签到|待签到|进行中|签到中/.test(r.status)&&!/已结束|已过期|已关闭/.test(r.status)};
    alert=Core.shouldAlert(st.record,record);st.record=record;st.lastRead=Date.now();st.lastTable=Date.now();st.healthAlerted=false;st.status=record.status?'已连接 · '+record.status:'已连接 · 状态未知';
  }else if(m.top&&!m.login&&m.tableFound===true)st.status='已连接 · 等待签到记录';
  else if(m.top&&!m.login&&!st.lastRead)st.status='等待签到表格';
  courseStates[c.id]=st;await local.set({courseStates});
  if(alert)await notify('course:'+c.id,'发现新签到 · '+c.name,`签到号 ${st.record.num} · ${typeLabel(st.record.type)} · ${st.record.status}`,{kind:'table',url:c.url});
}
async function startQR(tabId){
  cancelledSignTabs.delete(tabId);
  const tab=await chrome.tabs.get(tabId);if(!/^https?:\/\//.test(tab.url||''))throw Error('请先打开课堂网页，再开启扫描');
  await chrome.scripting.executeScript({target:{tabId},files:['vendor/jsQR.js','core.js','qr-content.js']});
  await session.set({['qrEnabled:'+tabId]:true});
  try{await chrome.tabs.sendMessage(tabId,{type:'qrStart'});}catch(e){await session.remove('qrEnabled:'+tabId);throw e;}
}
async function capture(sender){
  const id=sender.tab?.id;if(id===undefined||sender.frameId!==0||!(await session.get('qrEnabled:'+id))['qrEnabled:'+id])return {ok:false,error:'请重新开启扫描'};
  const tab=await chrome.tabs.get(id),window=await chrome.windows.get(tab.windowId);if(!tab.active||!window.focused)return {ok:true,paused:true};
  const image=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'});const active=await chrome.tabs.query({active:true,windowId:tab.windowId});
  return active[0]?.id===id?{ok:true,image}:{ok:true,paused:true};
}
async function attemptAutoSign(target,tabId,retry=false){
  if(!(await config()).settings.autoSign||autoSigningPaused||cancelledSignTabs.has(tabId)||!(await session.get('qrEnabled:'+tabId))['qrEnabled:'+tabId]){
    return {status:'cancelled',message:'自动签到未启用或扫描已停止',newAttempt:false,attempted:false};
  }
  const controller=new AbortController();signControllers.set(tabId,controller);
  try{
    const key=await AutoSign.digest(target.key),now=Date.now();
    const {autoSignLedger={}}=await local.get('autoSignLedger');
    for(const hash of Object.keys(autoSignLedger))if(now-autoSignLedger[hash].time>7*86400000)delete autoSignLedger[hash];
    const old=autoSignLedger[key];
    if(old&&!retry){
      const result=['checking','submitting'].includes(old.status)?{status:'unknown',message:'上次自动签到被中断，结果未知，请手动核对；不会再次自动提交',attempted:true}:old;
      await session.set({['signResult:'+tabId]:result});return {...result,newAttempt:false};
    }
    if(retry&&old&&old.status!=='needs-login'&&!(old.status==='cancelled'&&!old.attempted))throw Error('本次提交结果可能已生效，请打开学校页面核对，不可自动重试');
    controller.signal.throwIfAborted();
    autoSignLedger[key]={status:'checking',time:now,attempted:false};
    const bounded=Object.fromEntries(Object.entries(autoSignLedger).sort((a,b)=>b[1].time-a[1].time).slice(0,200));
    await local.set({autoSignLedger:bounded});
    await bump('signAttempts');
    const outcome=await AutoSign.submit(target.url,{signal:controller.signal,beforeSubmit:async()=>{
      if(!(await config()).settings.autoSign||autoSigningPaused||cancelledSignTabs.has(tabId)||!(await session.get('qrEnabled:'+tabId))['qrEnabled:'+tabId])controller.abort();
      controller.signal.throwIfAborted();
      bounded[key]={status:'submitting',time:Date.now(),attempted:true};await local.set({autoSignLedger:bounded});
    }});
    const result={...outcome,time:Date.now()};bounded[key]=result;
    await local.set({autoSignLedger:bounded});await session.set({['signResult:'+tabId]:result});
    return {...result,newAttempt:true};
  }finally{if(signControllers.get(tabId)===controller)signControllers.delete(tabId);}
}
// One-click manual sign-in: an explicit user action that is independent of the
// automatic-signing switch. Uses the same conservative submit path and ledger
// so a manual click can never double-submit an attendance already confirmed.
async function manualSign(target,{tabId,force=false}={}){
  if(!target||!Core.qr(target.url))throw Error('签到链接无效，请粘贴完整的上交签到链接');
  const key=await AutoSign.digest(target.key),now=Date.now();
  const {autoSignLedger={}}=await local.get('autoSignLedger');
  for(const hash of Object.keys(autoSignLedger))if(now-autoSignLedger[hash].time>7*86400000)delete autoSignLedger[hash];
  const old=autoSignLedger[key];
  if(old&&['checking','submitting'].includes(old.status))return {status:'busy',message:'这次签到正在处理中，请稍候核对学校记录，不要重复提交',attempted:false,newAttempt:false};
  if(old?.status==='success'&&!force)return {status:'duplicate',message:'服务端已确认本次签到成功，为避免重复提交未再次发送；如学校记录仍显示未签到，可确认后继续提交',attempted:false,canForce:true,newAttempt:false};
  const controller=new AbortController();manualControllers.set(tabId,controller);
  try{
    controller.signal.throwIfAborted();
    autoSignLedger[key]={status:'checking',time:now,attempted:false,manual:true};
    const bounded=Object.fromEntries(Object.entries(autoSignLedger).sort((a,b)=>b[1].time-a[1].time).slice(0,200));
    await local.set({autoSignLedger:bounded});
    await bump('signAttempts');
    const outcome=await AutoSign.submit(target.url,{signal:controller.signal,beforeSubmit:async()=>{
      controller.signal.throwIfAborted();
      bounded[key]={status:'submitting',time:Date.now(),attempted:true,manual:true};await local.set({autoSignLedger:bounded});
    }});
    const result={...outcome,time:Date.now(),manual:true};
    bounded[key]=result;await local.set({autoSignLedger:bounded});
    await session.set({['manualResult:'+tabId]:result});
    await log('manual',`手动签到 ${result.status}：${result.message}`);
    return {...result,newAttempt:true};
  }finally{if(manualControllers.get(tabId)===controller)manualControllers.delete(tabId);}
}
// One-click scan & sign: capture one frame of the active classroom tab, decode
// it locally, then submit through the same explicit/manual path. It never
// requires the continuous scanner or the auto-sign switch to be on.
async function scanAndSign(tabId,{force=false}={}){
  const tab=await chrome.tabs.get(tabId);
  if(!/^https?:\/\//.test(tab.url||''))throw Error('请先打开课堂网页，再使用一键扫描签到');
  const win=await chrome.windows.get(tab.windowId);
  if(!tab.active||!win.focused)throw Error('请把课堂标签页切到前台，再使用一键扫描签到');
  const image=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'});
  const active=await chrome.tabs.query({active:true,windowId:tab.windowId});
  if(active[0]?.id!==tabId)throw Error('扫描时标签页发生切换，请重试');
  await chrome.scripting.executeScript({target:{tabId},files:['vendor/jsQR.js','core.js','scan-once.js']});
  const decoded=await chrome.tabs.sendMessage(tabId,{type:'scanOnceDecode',image});
  if(!decoded?.ok)throw Error(decoded?.error||'画面识别失败');
  await bump('qrFinds');
  if(decoded.other&&!decoded.url)throw Error(decoded.other+'；请在页面上自行确认');
  if(!decoded.url)throw Error('当前画面没有识别到有效的上交签到二维码，请把二维码放清晰后重试');
  const target=Core.qr(decoded.url);
  await session.set({['qr:'+tabId]:{url:target.url,time:Date.now()}});
  const result=await manualSign(target,{tabId,force});
  await session.set({['scanResult:'+tabId]:result});
  if(!result.newAttempt)await session.set({['manualResult:'+tabId]:result});
  if(result.newAttempt)await notify('qr:'+tabId,result.status==='success'?'一键扫描签到成功 · 服务端确认':'一键扫描签到需要处理',result.message,{kind:'qr',tabId});
  return {result};
}
async function foundQR(m,sender){
  const id=sender.tab?.id,target=Core.qr(m.url);if(!target||id===undefined||sender.frameId!==0||!(await session.get('qrEnabled:'+id))['qrEnabled:'+id])throw Error('扫描未启用或二维码无效');
  await bump('qrFinds');
  const {seenQR={}}=await session.get('seenQR'),now=Date.now();const repeated=Boolean(seenQR[target.key]&&now-seenQR[target.key]<43200000);
  seenQR[target.key]=now;const entries=Object.entries(seenQR).filter(([,time])=>now-time<43200000).sort((a,b)=>b[1]-a[1]).slice(0,200);
  await session.set({seenQR:Object.fromEntries(entries),['qr:'+id]:{url:target.url,time:now}});
  if((await config()).settings.autoSign){
    const signResult=await attemptAutoSign(target,id);
    if(!repeated||signResult.newAttempt)await notify('qr:'+id,signResult.status==='success'?'自动签到成功 · 服务端确认':'自动签到需要处理',signResult.message,{kind:'qr',tabId:id});
    return {repeated,signResult};
  }
  await session.remove('signResult:'+id);
  if(!repeated)await notify('qr:'+id,'发现课堂签到二维码','打开学校签到页，完成后请核对签到记录。',{kind:'qr',tabId:id});
  return {repeated};
}
async function getState(tabId){
  const data=await config(),extra=await local.get(['courseStates','logs','due']),{pending={},stats={}}=await session.get(['pending','stats']);let qr={running:false,status:'尚未开启'};
  if(Number.isInteger(tabId))try{qr=await chrome.tabs.sendMessage(tabId,{type:'qrState'})||qr;}catch{}
  const target=(await session.get('qr:'+tabId))['qr:'+tabId];return {...data,...extra,pending,stats,qr:{...qr,canOpen:Core.fresh(target)},autoSign:(await session.get('signResult:'+tabId))['signResult:'+tabId],manualSign:(await session.get('manualResult:'+tabId))['manualResult:'+tabId],scanResult:(await session.get('scanResult:'+tabId))['scanResult:'+tabId]};
}
async function dispatch(m,sender){
  switch(m.type){
    case 'openMonitor':{
      const [live]=await chrome.tabs.query({active:true,currentWindow:true});
      const liveId=live?.url&&/^https:\/\/(?:[a-z0-9-]+\.)*sjtu\.edu\.cn\//i.test(live.url)?live.id:'';
      await chrome.windows.create({url:chrome.runtime.getURL('monitor.html')+(liveId?'?liveTab='+liveId:''),type:'normal',width:1280,height:900});break;
    }
    case 'captionTabs':return await captionTabs();
    case 'captionBind':return await bindCaptions(m.tabId,m.sourceId);
    case 'captionUnbind':await unbindCaptions(m.tabId);break;
    case 'attendanceHint':return await attendanceHint(m);
    case 'sessionCheck':return await AutoSign.sessionStatus();
    case 'refreshLive':{
      const tab=await chrome.tabs.get(m.tabId).catch(()=>null);
      if(!tab?.url||!/^https:\/\/(?:[a-z0-9-]+\.)*sjtu\.edu\.cn\//i.test(tab.url))throw Error('原直播标签页无效，跳过刷新。');
      if(m.expectedUrl!==tab.url)return {message:'原直播标签页已变化，跳过刷新。'};
      await chrome.tabs.reload(tab.id);
      const attempts=Math.min(15,Math.max(1,Number(m.attempts)||15)),delay=Math.min(1000,Math.max(1,Number(m.delay)||1000));
      for(let i=0;i<attempts;i++){
        await new Promise(resolve=>setTimeout(resolve,delay));
        const current=await chrome.tabs.get(tab.id).catch(()=>null);
        if(!current||current.url!==tab.url)return {message:'原直播标签页已变化，跳过追帧。'};
        if(current.status!=='complete')continue;
        const result=await chrome.tabs.sendMessage(tab.id,{type:'catchUpLive'}).catch(()=>null);
        if(result)return {message:result};
      }
      return {message:'直播尚未恢复播放，请切回直播页检查。'};
    }
    case 'catchUpLive':{
      const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
      if(!tab?.id||!/^https:\/\/(?:[a-z0-9-]+\.)*sjtu\.edu\.cn\//i.test(tab.url||''))throw Error('请先打开并播放交大直播标签页，再试一次。');
      const result=await chrome.tabs.sendMessage(tab.id,{type:'catchUpLive'}).catch(()=>null);
      return {message:result||'页面脚本未就绪，请刷新直播页后重试。'};
    }
    case 'openSchoolLogin':await chrome.tabs.create({url:'https://mlearning.sjtu.edu.cn/lms/mobile/'});break;
    case 'monitorStart':case 'monitorStop':case 'monitorFound':{
      const tab=await chrome.tabs.get(m.tabId);if(tab.url!==chrome.runtime.getURL('monitor.html'))throw Error('扫描器页面无效');
      if(m.type==='monitorStart'){cancelledSignTabs.delete(m.tabId);await session.set({['qrEnabled:'+m.tabId]:true});}
      else if(m.type==='monitorStop'){await unbindCaptions(m.tabId);await session.remove('qrEnabled:'+m.tabId);await ack('qr:'+m.tabId);await ack('hint:'+m.tabId);}
      else return await foundQR(m,{...sender,tab,frameId:0});break;
    }
    case 'state':return await getState(m.tabId);
    case 'qrStart':await startQR(m.tabId);break;
    case 'qrStop':await session.remove('qrEnabled:'+m.tabId);try{await chrome.tabs.sendMessage(m.tabId,{type:'qrStop'});}catch{}await ack('qr:'+m.tabId);break;
    case 'autoRetry':{
      const t=(await session.get('qr:'+m.tabId))['qr:'+m.tabId];if(!Core.fresh(t))throw Error('没有近期二维码，请先重新扫描');
      const result=await attemptAutoSign(Core.qr(t.url),m.tabId,true);
      await notify('qr:'+m.tabId,result.status==='success'?'自动签到成功 · 服务端确认':'自动签到需要处理',result.message,{kind:'qr',tabId:m.tabId});break;
    }
    case 'manualSign':{
      const pasted=typeof m.url==='string'?m.url.trim():'';
      let target;
      if(pasted){target=Core.qr(pasted);if(!target){const other=Core.otherQr(pasted);throw Error(other?other.description:'链接不是有效的上交课堂签到地址');}
        await session.set({['qr:'+m.tabId]:{url:target.url,time:Date.now()}});}
      else{const t=(await session.get('qr:'+m.tabId))['qr:'+m.tabId];if(!Core.fresh(t))throw Error('没有近期二维码，请扫描课堂二维码或粘贴签到链接');target=Core.qr(t.url);}
      const result=await manualSign(target,{tabId:m.tabId,force:m.force===true});
      if(!result.newAttempt)await session.set({['manualResult:'+m.tabId]:result});
      if(result.newAttempt)await notify('qr:'+m.tabId,result.status==='success'?'手动签到成功 · 服务端确认':'手动签到需要处理',result.message,{kind:'qr',tabId:m.tabId});
      return {result};
    }
    case 'scanAndSign':return await scanAndSign(m.tabId,{force:m.force===true});
    case 'qrFound':return await foundQR(m,sender);
    case 'qrOpen':{const target=(await session.get('qr:'+m.tabId))['qr:'+m.tabId];if(!Core.fresh(target))throw Error('没有近期二维码，请回到课堂重新扫描');await chrome.tabs.create({url:Core.qr(target.url).url});await ack('qr:'+m.tabId);break;}
    case 'tableReport':await tableReport(m,sender);break;
    case 'saveSettings':{const {settings:s}=await config();const p=m.settings||{};if(p.autoSign===true)autoSigningPaused=false;for(const key of ['autoSign','coursesEnabled','lessonsEnabled','autoOpen','sound'])if(typeof p[key]==='boolean')s[key]=p[key];if(p.interval!==undefined)s.interval=Math.min(600,Math.max(30,Number(p.interval)||60));if(p.lessonLeadMinutes!==undefined){const lead=Number(p.lessonLeadMinutes);if(!Number.isInteger(lead)||lead<0||lead>120)throw Error('提前提醒分钟数需为 0 至 120 的整数');s.lessonLeadMinutes=lead;}if(p.lessonPauseUntil!==undefined){if(typeof p.lessonPauseUntil!=='number'||!Number.isFinite(p.lessonPauseUntil)||p.lessonPauseUntil<0)throw Error('暂停截止时间不正确');const now=Date.now();if(p.lessonPauseUntil>now+365*86400000)throw Error('暂停时间最多设置为一年内');s.lessonPauseUntil=p.lessonPauseUntil>now?p.lessonPauseUntil:0;}const pushKeys=['mobilePush','pushplusToken','serverchanSendKey','telegramBotToken','telegramChatId'];const normalized=Core.settings(Object.fromEntries(pushKeys.filter(key=>p[key]!==undefined).map(key=>[key,p[key]])));for(const key of pushKeys)if(p[key]!==undefined)s[key]=normalized[key];await local.set({settings:s});if(!s.sound)await sound(false);await plan();if(s.coursesEnabled)await poll();break;}
    case 'testPush':{const {settings:s}=await config();if(!s.mobilePush)throw Error('请先开启手机推送');const results=await Push.send(s,'签到提醒测试','这是一条测试推送；接口接受不代表手机已收到。',{permissions:chrome.permissions,onResult:entry=>log('push',entry.message)});return {message:results.length?results.map(r=>r.message).join('；'):'未填写任何推送服务密钥'};}
    case 'addCourse':{const c=Core.course(m.course),{courses}=await config();if(courses.some(x=>x.id===c.id))throw Error('这门课程已经添加');if(courses.length>=20)throw Error('最多添加 20 门监控课程');await local.set({courses:[...courses,c]});if((await config()).settings.coursesEnabled)await poll();break;}
    case 'removeCourse':{const {courses}=await config(),{courseStates={}}=await local.get('courseStates');delete courseStates[m.id];await local.set({courses:courses.filter(c=>c.id!==m.id),courseStates});await ack('course:'+m.id,'login:'+m.id,'health:'+m.id);break;}
    case 'openCourse':{const c=(await config()).courses.find(c=>c.id===m.id);if(!c)throw Error('课程不存在');await chrome.tabs.create({url:c.url});break;}
    case 'addLesson':{const r=Core.lesson(m.lesson),{lessons}=await config();if(lessons.length>=100)throw Error('最多添加 100 条课前提醒');r.id=crypto.randomUUID();await local.set({lessons:[...lessons,r]});await plan();break;}
    case 'addLessonChange':{const {lessons}=await config(),index=lessons.findIndex(r=>r.id===m.id);if(index<0)throw Error('课前提醒不存在');const row=Core.lesson({...lessons[index],changes:[...(lessons[index].changes||[]),m.change]});await local.set({lessons:lessons.map((r,i)=>i===index?row:r)});await plan();break;}
    case 'removeLessonChange':{const {lessons}=await config(),index=lessons.findIndex(r=>r.id===m.id);if(index<0)throw Error('课前提醒不存在');const row=Core.lesson({...lessons[index],changes:(lessons[index].changes||[]).filter(c=>c.date!==m.date)});await local.set({lessons:lessons.map((r,i)=>i===index?row:r)});await plan();break;}
    case 'removeLesson':{const {lessons}=await config();await local.set({lessons:lessons.filter(r=>r.id!==m.id)});await plan();await ack('lesson:'+m.id);break;}
    case 'ack':return {audioStopped:await ack(m.id)};
    case 'qrAck':await ack('qr:'+sender.tab.id);break;
    case 'openNotice':await openTarget(m.id);break;
    case 'test':await notify('test','提醒测试','这是一条测试提醒；提示音最多播放 30 秒。',{kind:'test'});break;
    case 'clearLogs':await local.set({logs:[]});break;
    default:throw Error('不支持的操作');
  }return {};
}
const pageTypes=['tableStatus','tableReport','qrCapture','qrFound','qrAck','captionReport','captionIsEnabled'];
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(!m||sender.id!==chrome.runtime.id||m.type==='audio')return;
  const ui=[chrome.runtime.getURL('popup.html'),chrome.runtime.getURL('monitor.html')].includes(sender.url);if(!ui&&!pageTypes.includes(m.type))return;
  // Cancellation must reach an in-flight request without waiting behind it in the queue.
  if(ui&&['qrStop','monitorStop'].includes(m.type)){cancelledSignTabs.add(m.tabId);signControllers.get(m.tabId)?.abort();manualControllers.get(m.tabId)?.abort();}
  if(ui&&m.type==='saveSettings'&&m.settings?.autoSign===false){autoSigningPaused=true;for(const controller of signControllers.values())controller.abort();}
  const send=p=>p.then(data=>reply({ok:true,...data})).catch(e=>reply({ok:false,error:e.message||'操作失败'}));
  if(m.type==='captionReport'){send(deliverCaption(m,sender));return true;}
  if(m.type==='captionIsEnabled'){send(session.get('captionBindings').then(d=>({enabled:Boolean(d.captionBindings?.[sender.tab?.id]?.length)})));return true;}
  if(m.type==='tableStatus'){send(config().then(c=>({enabled:c.settings.coursesEnabled})));return true;}
  if(m.type==='qrCapture'){send(capture(sender));return true;}
  if(m.type==='state'){send(getState(m.tabId));return true;}
  queue=queue.catch(()=>{}).then(()=>dispatch(m,sender));send(queue);return true;
});
const enqueue=fn=>{queue=queue.catch(()=>{}).then(fn).catch(()=>log('error','后台任务失败，将在下次检查重试'));};
chrome.alarms.onAlarm.addListener(a=>enqueue(()=>a.name==='poll'?poll():a.name==='plan'?plan():a.name.startsWith('lesson:')?remindLesson(a.name):Promise.resolve()));
chrome.notifications.onButtonClicked.addListener((id,index)=>enqueue(async()=>{if(index===0)try{await openTarget(id);}catch(e){await log('error',e.message);}else await ack(id);}));
chrome.notifications.onClicked.addListener(id=>enqueue(async()=>{try{await openTarget(id);}catch(e){await log('error',e.message);}}));
chrome.notifications.onClosed.addListener((id,byUser)=>{if(byUser)enqueue(()=>ack(id));});
chrome.tabs.onRemoved.addListener(id=>{signControllers.get(id)?.abort();manualControllers.get(id)?.abort();enqueue(async()=>{await unbindCaptions(id);await session.remove(['qrEnabled:'+id,'qr:'+id,'signResult:'+id,'manualResult:'+id,'scanResult:'+id]);await ack('qr:'+id);});});
chrome.runtime.onInstalled.addListener(()=>enqueue(plan));
chrome.runtime.onStartup.addListener(()=>enqueue(async()=>{await badge();await plan();await poll();}));
async function configureAutomaticSigning(){
  const {autoSignConfigured221}=await local.get('autoSignConfigured221');
  if(!autoSignConfigured221){
    const {settings:s}=await config();
    await local.set({settings:{...s,autoSign:true},autoSignConfigured221:true});
  }
}
enqueue(async()=>{await configureAutomaticSigning();await plan();await badge();});
