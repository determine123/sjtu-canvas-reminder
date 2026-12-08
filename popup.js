const $=id=>document.getElementById(id);let tabId,state,loading=false,refreshTimer,sessionState=null;
function message(text){$('message').textContent=text;$('message').hidden=!text;}
async function send(type,data={}){const result=await chrome.runtime.sendMessage({type,...data});if(!result?.ok)throw Error(result?.error||'插件未响应，请重新加载');return result;}
function element(tag,text,className){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(className)e.className=className;return e;}
function empty(title,text){const box=element('div',undefined,'empty');box.append(element('strong',title),element('span',text));return box;}
function time(value){return new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});}
function shanghaiDate(offsetDays=0){return new Date(Date.now()+8*3600000+offsetDays*86400000).toISOString().slice(0,10);}
function action(text,run,danger=false){const b=element('button',text,'text-button'+(danger?' danger':''));b.type='button';b.onclick=async()=>{b.disabled=true;try{message('');await run();await refresh();}catch(e){message(e.message);}finally{b.disabled=false;}};return b;}
function changeLabel(c){return c.kind==='skip'?`${c.date} 停课`:`${c.date} → ${c.toDate} ${c.time}`;}
function lessonChangeForm(r){
  const changes=r.changes||[],details=element('details',undefined,'lesson-change');details.append(element('summary',`停课 / 单次改期${changes.length?' ('+changes.length+')':''}`));
  for(const c of changes){const row=element('div',undefined,'lesson-change-row');row.append(element('span',changeLabel(c)),action('撤销',()=>send('removeLessonChange',{id:r.id,date:c.date}),true));details.append(row);}
  const form=element('form');const date=element('input');date.name='date';date.type='date';date.required=true;date.min=r.from;date.max=r.to;
  const kind=element('select');kind.name='kind';for(const [value,text] of [['skip','停课（取消本次）'],['move','改期（调整到另一时间）']]){const option=element('option',text);option.value=value;kind.append(option);}
  const dateLabel=element('label','原上课日期');dateLabel.append(date);const kindLabel=element('label','调整方式');kindLabel.append(kind);
  const move=element('div');const target=element('input');target.name='toDate';target.type='date';target.min=r.from;target.max=r.to;const clock=element('input');clock.name='time';clock.type='time';const location=element('input');location.name='location';location.maxLength=120;location.placeholder=r.location||'不填则沿用原地点';
  const targetLabel=element('label','改期后的日期');targetLabel.append(target);const clockLabel=element('label','改期后的时间');clockLabel.append(clock);const locationLabel=element('label','改期后的地点（可选）');locationLabel.append(location);const grid=element('div',undefined,'grid');grid.append(targetLabel,clockLabel);move.append(grid,locationLabel);
  const toggle=()=>{const moved=kind.value==='move';move.hidden=!moved;target.required=moved;clock.required=moved;};kind.onchange=toggle;toggle();
  const submit=element('button','保存调整','primary');submit.type='submit';form.append(dateLabel,kindLabel,move,submit);
  form.onsubmit=async event=>{event.preventDefault();const f=new FormData(form),change={date:f.get('date'),kind:f.get('kind')};if(change.kind==='move')Object.assign(change,{toDate:f.get('toDate'),time:f.get('time'),location:f.get('location')});if(await run('addLessonChange',{id:r.id,change}))details.open=false;};
  details.append(form);return details;
}
function render(){
  const q=state.qr||{};const result=state.autoSign;
  const pauseUntil=Number(state.settings.lessonPauseUntil)||0,paused=pauseUntil>Date.now(),pauseDate=$('lessonPauseDate');
  $('lessonPausePanel').classList.toggle('paused',paused);$('lessonPauseStatus').textContent=paused?`课前提醒已暂停至 ${time(pauseUntil)}；签到表格监控不受影响。`:'节假日或离校期间可暂停，签到表格监控不受影响。';
  pauseDate.min=shanghaiDate();pauseDate.max=shanghaiDate(364);if(!pauseDate.value)pauseDate.value=paused?new Date(pauseUntil+8*3600000).toISOString().slice(0,10):shanghaiDate();
  pauseDate.disabled=!state.settings.lessonsEnabled;$('pauseLessons').disabled=!state.settings.lessonsEnabled;$('resumeLessons').disabled=!paused;
  $('autoSignResult').hidden=!result;$('autoSignResult').textContent=result?.message||'';
  const manual=state.manualSign;$('manualResult').hidden=!manual;$('manualResult').textContent=manual?.message||'';
  const scan=state.scanResult;$('scanResult').hidden=!scan;$('scanResult').textContent=scan?.message||'';
  $('scanForce').hidden=!scan?.canForce;
  $('manualForce').hidden=!manual?.canForce;$('manualSign').disabled=!($('manualUrl').value.trim()||q.canOpen);
  $('autoRetry').hidden=!state.settings.autoSign||!result||!['needs-login','cancelled'].includes(result.status);$('autoRetry').disabled=!q.running||!q.canOpen;$('qrStatus').textContent=q.status||'尚未开启';$('qrTime').textContent=q.lastScan?'最近扫描 '+time(q.lastScan)+(q.width?' · '+q.width+'×'+q.height:''):'每 2.5 秒检查可见课堂画面';
  $('qrPill').textContent=q.running?'已开启':'未开启';$('qrPill').classList.toggle('on',Boolean(q.running));$('scanDot').classList.toggle('on',Boolean(q.running));
  $('qrStart').disabled=Boolean(q.running);$('qrStop').disabled=!q.running;$('qrOpen').disabled=!q.canOpen;
  const pill=$('sessionPill');
  if(sessionState===null){pill.textContent='未检查';pill.className='pill';$('sessionStatus').textContent='尚未检查学校登录';$('sessionHint').textContent='检查仅读取本机 Cookie，不访问签到接口或提交请求';}
  else if(sessionState.ready){pill.textContent='已就绪';pill.className='pill on';$('sessionStatus').textContent='本机已有学校登录凭据';$('sessionHint').textContent='提交仍只发往学校官方签到接口，请上课前核对开关。';}
  else{pill.textContent='需要登录';pill.className='pill bad';$('sessionStatus').textContent='未读取到学校登录凭据';$('sessionHint').textContent='请先打开学校签到页完成登录，再回到这里检查。';}
  const s=state.stats||{},since=Number(s.startedAt)||Date.now(),minutes=Math.max(1,Math.ceil((Date.now()-since)/60000));
  $('runtimeStats').textContent=`本次会话：运行 ${minutes} 分钟 · 表格检查 ${Number(s.polls)||0} 次 · 二维码 ${Number(s.qrFinds)||0} 次 · 签到提交 ${Number(s.signAttempts)||0} 次`;
  const pending=Object.entries(state.pending||{}).sort((a,b)=>b[1].time-a[1].time);$('noticeCount').textContent=pending.length;$('ackAll').disabled=!pending.length;$('notices').replaceChildren();
  if(!pending.length)$('notices').append(empty('暂时没有待处理提醒','放心上课，我们会留意新的签到。'));
  for(const [id,n] of pending){const box=element('div',undefined,'item');box.append(element('div',n.title,'item-title'),element('p',n.message),element('small',time(n.time)));const buttons=element('div',undefined,'item-actions');if(n.kind==='qr'||n.url)buttons.append(action('打开查看 ↗',()=>send('openNotice',{id})));buttons.append(action('已收到',()=>send('ack',{id})));box.append(buttons);$('notices').append(box);}
  for(const key of ['autoSign','coursesEnabled','lessonsEnabled','sound','autoOpen'])$(key).checked=Boolean(state.settings[key]);$('interval').value=state.settings.interval;
  $('lessonLeadMinutes').value=Number(state.settings.lessonLeadMinutes)||0;
  for(const key of ['mobilePush','pushplusToken','serverchanSendKey','telegramBotToken','telegramChatId'])if(key==='mobilePush')$(key).checked=Boolean(state.settings[key]);else $(key).value=state.settings[key]||'';
  $('courseList').replaceChildren();if(!state.courses.length)$('courseList').append(empty('还没有监控课程','添加课程编号，或粘贴签到工具地址。'));
  for(const c of state.courses){const status=state.courseStates?.[c.id]||{};const box=element('div',undefined,'item');box.append(element('div',c.name,'item-title'),element('p',state.settings.coursesEnabled?(status.status||'等待检查'):'监控已关闭'));if(status.lastRead)box.append(element('small','最近识别 '+time(status.lastRead)));const buttons=element('div',undefined,'item-actions');buttons.append(action('打开课程 ↗',()=>send('openCourse',{id:c.id})),action('移除',()=>send('removeCourse',{id:c.id}),true));box.append(buttons);$('courseList').append(box);}
  $('lessonList').replaceChildren();if(!state.lessons.length)$('lessonList').append(empty('还没有课前提醒',`按课表添加课程，提前 ${Number(state.settings.lessonLeadMinutes)||0} 分钟提醒。`));
  for(const r of state.lessons){const box=element('div',undefined,'item');box.append(element('div',r.name,'item-title'),element('p','周'+r.days.map(d=>'一二三四五六日'[d-1]).join('、')+' '+r.time+' · '+({all:'每周',odd:'单周',even:'双周'}[r.weeks])));box.append(element('small',r.from+' 至 '+r.to+(r.location?' · '+r.location:'')));const due=state.due?.['lesson:'+r.id];box.append(element('small',state.settings.lessonsEnabled?(paused?'课前提醒暂停中':due?'下次提醒 '+time(due.when)+(due.moved?' · 改期':''):'当前无待提醒日期'):'课前提醒已关闭'));box.append(lessonChangeForm(r),action('移除',()=>send('removeLesson',{id:r.id}),true));$('lessonList').append(box);}
  $('logs').replaceChildren();for(const log of (state.logs||[]).slice(0,10)){const row=element('div',log.message,'event');row.append(element('small',time(log.time)));$('logs').append(row);}if(!state.logs?.length)$('logs').append(element('p','还没有事件记录','intro'));
}
async function refresh(){if(loading)return;loading=true;try{state=await send('state',{tabId});render();}catch(e){message(e.message);}finally{loading=false;}}
async function run(type,data={}){message('');try{const r=await send(type,data);if(r.audioStopped===false)message('通知已处理，但声音停止失败，请重新加载插件');await refresh();return true;}catch(e){message(e.message);return false;}}
for(const button of document.querySelectorAll('[data-page]'))button.onclick=()=>{for(const b of document.querySelectorAll('[data-page]')){const selected=b===button;b.classList.toggle('selected',selected);b.setAttribute('aria-selected',String(selected));}for(const p of document.querySelectorAll('.page'))p.hidden=p.id!==button.dataset.page;message('');};
for(const [id,type] of [['openMonitor','openMonitor'],['qrStart','qrStart'],['qrStop','qrStop'],['qrOpen','qrOpen'],['autoRetry','autoRetry'],['test','test'],['clearLogs','clearLogs']])$(id).onclick=async()=>{const b=$(id);b.disabled=true;await run(type,{tabId});if(['test','clearLogs','openMonitor'].includes(id))b.disabled=false;};
$('scanAndSign').onclick=async()=>{const b=$('scanAndSign');b.disabled=true;message('');try{await run('scanAndSign',{tabId});}catch(e){message(e.message);}finally{b.disabled=false;}};
$('scanForce').onclick=async()=>{const b=$('scanForce');b.disabled=true;message('');try{await run('scanAndSign',{tabId,force:true});}catch(e){message(e.message);}finally{b.disabled=false;}};
$('manualUrl').oninput=()=>{$('manualSign').disabled=!($('manualUrl').value.trim()||state?.qr?.canOpen);};
for(const [id,force] of [['manualSign',false],['manualForce',true]])$(id).onclick=async()=>{const b=$(id);b.disabled=true;message('');try{const r=await send('manualSign',{tabId,url:$('manualUrl').value.trim(),force});$('manualResult').hidden=false;$('manualResult').textContent=r.result?.message||'已完成处理';await refresh();}catch(e){message(e.message);}finally{b.disabled=false;}};
for(const key of ['mobilePush','pushplusToken','serverchanSendKey','telegramBotToken','telegramChatId'])$(key).onchange=async()=>{
  if(key==='mobilePush'){await run('saveSettings',{settings:{mobilePush:$(key).checked}});return;}
  const candidate={pushplusToken:$('pushplusToken').value.trim(),serverchanSendKey:$('serverchanSendKey').value.trim(),telegramBotToken:$('telegramBotToken').value.trim(),telegramChatId:$('telegramChatId').value.trim()};
  const origins=[];if(candidate.pushplusToken)origins.push('https://www.pushplus.plus/*');if(candidate.serverchanSendKey)origins.push('https://sctapi.ftqq.com/*');if(candidate.telegramBotToken&&candidate.telegramChatId)origins.push('https://api.telegram.org/*');
  if(origins.length&&!await chrome.permissions.request({origins})){message('未授权推送域名，保存已取消');$(key).value=state.settings[key]||'';return;}
  await run('saveSettings',{settings:{[key]:candidate[key]}});
};
$('testPush').onclick=async()=>{const b=$('testPush');b.disabled=true;message('');try{const r=await send('testPush');message(r.message||'测试请求已发送，请查看手机与最近事件。');}catch(e){message(e.message);}finally{b.disabled=false;}};
$('catchUpLive').onclick=async()=>{const b=$('catchUpLive');b.disabled=true;message('');try{const r=await send('catchUpLive');$('catchUpResult').textContent=r.message||'已请求追帧。';}catch(e){message(e.message);$('catchUpResult').textContent=e.message;}finally{b.disabled=false;}};
$('checkSession').onclick=async()=>{const b=$('checkSession');b.disabled=true;message('');try{sessionState=await send('sessionCheck');render();}catch(e){message(e.message);}finally{b.disabled=false;}};
$('openLogin').onclick=async()=>{await run('openSchoolLogin');};
for(const id of ['ackAll','stopSound'])$(id).onclick=()=>run('ack');
for(const key of ['autoSign','coursesEnabled','lessonsEnabled','sound','autoOpen','interval','lessonLeadMinutes'])$(key).onchange=async()=>{
  if(key==='lessonLeadMinutes'){const raw=$(key).value.trim(),value=Number(raw);if(raw===''||!Number.isInteger(value)||value<0||value>120){message('提前提醒分钟数需为 0 至 120 的整数');$(key).value=Number(state.settings.lessonLeadMinutes)||0;return;}await run('saveSettings',{settings:{lessonLeadMinutes:value}});return;}
  const value=key==='interval'?Number($(key).value):$(key).checked;await run('saveSettings',{settings:{[key]:value}});};
$('pauseLessons').onclick=async()=>{const date=$('lessonPauseDate').value;if(!date){message('请先选择暂停截止日期');return;}await run('saveSettings',{settings:{lessonPauseUntil:Date.parse(date+'T23:59:59+08:00')}});};
$('resumeLessons').onclick=()=>run('saveSettings',{settings:{lessonPauseUntil:0}});
$('courseForm').onsubmit=async event=>{event.preventDefault();const f=new FormData(event.target);if(await run('addCourse',{course:{name:f.get('name'),url:f.get('url')}})){event.target.reset();$('addCourseDetails').open=false;}};
$('lessonForm').onsubmit=async event=>{event.preventDefault();const f=new FormData(event.target);const lesson=Object.fromEntries(f);lesson.days=f.getAll('day').map(Number);delete lesson.day;if(await run('addLesson',{lesson})){event.target.reset();$('addLessonDetails').open=false;}};
chrome.storage.onChanged.addListener(()=>{clearTimeout(refreshTimer);refreshTimer=setTimeout(refresh,120);});
(async()=>{try{const tabs=await chrome.tabs.query({active:true,currentWindow:true});tabId=tabs[0]?.id;await refresh();}catch(e){message(e.message);}})();
setInterval(refresh,3000);
