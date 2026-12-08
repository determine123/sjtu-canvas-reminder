const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');
const event=()=>({addListener(){}});
function worker({configured=true}={}){
 const data={local:{autoSignConfigured221:configured,settings:{sound:false,autoSign:false},courses:[],lessons:[]},session:{}};const notices=[],cleared=[],alarms=new Map();let captures=0;
 const area=key=>({async get(keys){if(typeof keys==='string')return {[keys]:data[key][keys]};if(Array.isArray(keys))return Object.fromEntries(keys.map(k=>[k,data[key][k]]));return {...keys,...data[key]};},async set(v){Object.assign(data[key],v)},async remove(keys){for(const k of [keys].flat())delete data[key][k];}});
 const chrome={runtime:{id:'test',getURL:p=>'chrome-extension://test/'+p,onMessage:event(),onInstalled:event(),onStartup:event()},storage:{local:area('local'),session:area('session')},action:{async setBadgeText(){},async setBadgeBackgroundColor(){}},offscreen:{async hasDocument(){return false}},alarms:{async getAll(){return [...alarms.entries()].map(([name,o])=>({name,...o}))},async clear(n){alarms.delete(n)},async create(n,o){alarms.set(n,o)},onAlarm:event()},notifications:{async create(id,o){notices.push({id,...o})},async clear(id){cleared.push(id)},onButtonClicked:event(),onClicked:event(),onClosed:event()},tabs:{onRemoved:event(),async get(id){return {id,url:'https://oc.sjtu.edu.cn/live',active:true,windowId:1}},async query(){return [{id:7}]},async captureVisibleTab(){captures++;return 'data:image/png;base64,aW1hZ2U='},async sendMessage(){},async reload(){},async create(){}},windows:{async get(){return {focused:true}}},scripting:{async executeScript(){}},permissions:{async contains(){return true}}};
 const ctx=vm.createContext({chrome,URL,Date,console,setTimeout,AbortController,AbortSignal,TextEncoder,crypto:require('node:crypto').webcrypto,Promise,fetch:async()=>{throw Error('no fetch');}});ctx.importScripts=(...names)=>names.forEach(n=>vm.runInContext(fs.readFileSync(path.join(__dirname,'..',n),'utf8'),ctx));ctx.importScripts('background.js');return {ctx,data,chrome,notices,cleared,alarms,captures:()=>captures};
}
const url='https://mlearning.sjtu.edu.cn/lms/mobile2/forscan/?courseCode=c&rollCallToken=t&signHistoryId=h';
test('QR refresh updates session target, never persistent storage, and alerts only once',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);w.data.session['qrEnabled:7']=true;const sender={tab:{id:7},frameId:0};
 await w.ctx.foundQR({url},sender);assert.equal(w.notices.length,1);await w.ctx.foundQR({url:url.replace('Token=t','Token=new')},sender);assert.equal(w.notices.length,1);assert.ok(w.data.session['qr:7'].url.includes('Token=new'));assert.equal(JSON.stringify(w.data.local).includes('rollCallToken'),false);
 delete w.data.session['qrEnabled:7'];await assert.rejects(w.ctx.foundQR({url},sender));
});
test('captures are gated, pause outside foreground, and drop results after tab switches',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);assert.equal((await w.ctx.capture({tab:{id:7},frameId:0})).ok,false);assert.equal(w.captures(),0);
 w.data.session['qrEnabled:7']=true;w.chrome.windows.get=async()=>({focused:false});assert.equal((await w.ctx.capture({tab:{id:7},frameId:0})).paused,true);assert.equal(w.captures(),0);
 w.chrome.windows.get=async()=>({focused:true});w.chrome.tabs.query=async()=>[{id:8}];assert.equal((await w.ctx.capture({tab:{id:7},frameId:0})).image,undefined);
});
test('background trusts status text, not a forged active flag',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);const c={id:'course',url:'https://oc.sjtu.edu.cn/courses/123/external_tools/6650',name:'数学'};w.data.local.courses=[c];w.data.local.settings.coursesEnabled=true;const sender={tab:{id:7,url:c.url}};
 await w.ctx.tableReport({record:{num:'1',created:'',status:'已签到',active:true}},sender);assert.equal(w.notices.length,0);
 await w.ctx.tableReport({record:{num:'2',created:'',status:'未知',active:true}},sender);assert.equal(w.notices.length,0);
 await w.ctx.tableReport({record:{num:'2',created:'',status:'未签到'}},sender);assert.equal(w.notices.length,1);
 await w.ctx.tableReport({record:{num:'2',created:'',status:'未签到'}},sender);assert.equal(w.notices.length,1);
});
test('course monitoring alerts once when table visibility fails and rearms after recovery',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);const c={id:'course',url:'https://oc.sjtu.edu.cn/courses/123/external_tools/6650',name:'数学'};w.data.local.courses=[c];w.data.local.settings={coursesEnabled:true,interval:60,sound:false};w.data.local.courseStates={[c.id]:{tabId:7,since:Date.now()-121000}};
 w.chrome.tabs.query=async()=>[{id:7,url:c.url,status:'complete'}];w.chrome.tabs.sendMessage=async()=>{throw Error('content script unavailable');};
 await w.ctx.poll();assert.equal(w.notices.length,1);assert.match(w.notices[0].title,/课程监控需要检查/);assert.equal(w.data.local.courseStates[c.id].healthAlerted,true);
 await w.ctx.poll();assert.equal(w.notices.length,1);
 await w.ctx.tableReport({tableFound:true,record:null,login:false,top:true},{tab:{id:7,url:c.url}});assert.equal(w.data.local.courseStates[c.id].healthAlerted,false);assert.equal(w.data.session.pending['health:'+c.id],undefined);assert.ok(w.cleared.includes('health:'+c.id));
 await w.ctx.poll();assert.equal(w.notices.length,2);
});
test('removing a course clears only its pending table, login and health notices',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);const removed={id:'removed',url:'https://oc.sjtu.edu.cn/courses/1/external_tools/6650',name:'已删除'};const kept={id:'kept',url:'https://oc.sjtu.edu.cn/courses/2/external_tools/6650',name:'保留'};
 w.data.local.courses=[removed,kept];w.data.local.courseStates={[removed.id]:{tabId:8},[kept.id]:{tabId:9}};w.data.local.settings.coursesEnabled=true;
 w.data.session.pending={['course:'+removed.id]:{kind:'monitor'},['login:'+removed.id]:{kind:'login'},['health:'+removed.id]:{kind:'monitor'},['course:'+kept.id]:{kind:'monitor'},lesson:{kind:'lesson'}};
 await w.ctx.dispatch({type:'removeCourse',id:removed.id},{});
 assert.deepEqual(w.data.local.courses,[kept]);assert.equal(w.data.local.courseStates[removed.id],undefined);
 for(const key of ['course:'+removed.id,'login:'+removed.id,'health:'+removed.id]){assert.equal(w.data.session.pending[key],undefined);assert.ok(w.cleared.includes(key));}
 assert.ok(w.data.session.pending['course:'+kept.id]);assert.ok(w.data.session.pending.lesson);
});
test('saved switches rebuild alarms on worker restore and disabling removes them',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);w.data.local.settings={coursesEnabled:true,lessonsEnabled:true,interval:60,sound:false};w.data.local.lessons=[{id:'1',name:'课',days:[1,2,3,4,5,6,7],time:'23:59',from:'2026-01-01',to:'2027-12-31',weeks:'all'}];await w.ctx.plan();assert.ok(w.alarms.has('poll'));assert.ok(w.alarms.has('plan'));assert.ok(w.alarms.has('lesson:1'));
 w.data.local.settings.coursesEnabled=false;w.data.local.settings.lessonsEnabled=false;await w.ctx.plan();assert.equal(w.alarms.size,0);
});
test('lesson pause removes lesson alarms, keeps course polling, and restores after expiry',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);const course={id:'course',url:'https://oc.sjtu.edu.cn/courses/123/external_tools/6650',name:'数学'},today=new Date(Date.now()+8*3600000).toISOString().slice(0,10),end=new Date(Date.now()+8*3600000+35*86400000).toISOString().slice(0,10),pauseUntil=Date.now()+2*86400000;
 w.data.local.courses=[course];w.data.local.lessons=[{id:'1',name:'测试课',days:[1,2,3,4,5,6,7],time:'23:59',from:today,to:end,weeks:'all'}];
 await w.ctx.dispatch({type:'saveSettings',settings:{coursesEnabled:true,lessonsEnabled:true,lessonPauseUntil:pauseUntil,interval:60}},{});
 assert.equal(w.data.local.settings.lessonPauseUntil,pauseUntil);assert.ok(w.alarms.has('poll'));assert.ok(w.alarms.has('plan'));assert.equal(w.alarms.get('lesson:resume').when,pauseUntil);assert.equal([...w.alarms.keys()].filter(name=>name.startsWith('lesson:')&&name!=='lesson:resume').length,0);assert.equal(JSON.stringify(w.data.local.due),'{}');
 w.data.local.due['lesson:1']={key:'paused-test',classAt:Date.now()+20*60000,when:Date.now()-1,date:today,time:'23:59',row:w.data.local.lessons[0]};await w.ctx.remindLesson('lesson:1');assert.equal(w.notices.length,0);assert.equal(JSON.stringify(w.data.local.due),'{}');
 await w.ctx.dispatch({type:'saveSettings',settings:{lessonPauseUntil:Date.now()-1}},{});assert.equal(w.data.local.settings.lessonPauseUntil,0);assert.equal(w.alarms.has('lesson:resume'),false);assert.ok(w.alarms.has('lesson:1'));assert.ok(w.data.local.due['lesson:1']);
});
test('lesson pause rejects invalid durations and normalizes expired input',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);
 await assert.rejects(w.ctx.dispatch({type:'saveSettings',settings:{lessonPauseUntil:Date.now()+366*86400000}},{}),/最多设置为一年内/);
 await assert.rejects(w.ctx.dispatch({type:'saveSettings',settings:{lessonPauseUntil:String(Date.now()+86400000)}},{}),/暂停截止时间不正确/);
 await assert.rejects(w.ctx.dispatch({type:'saveSettings',settings:{lessonPauseUntil:-1}},{}),/暂停截止时间不正确/);
 assert.equal(w.data.local.settings.lessonPauseUntil,undefined);
 await w.ctx.dispatch({type:'saveSettings',settings:{lessonPauseUntil:Date.now()-1}},{});assert.equal(w.data.local.settings.lessonPauseUntil,0);
});
test('lesson changes persist, rebuild the alarm, can be removed, and drive adjusted reminders',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);const day=86400000,shanghaiDay=new Date(Date.now()+8*3600000).getUTCDay()||7,offset=((5-shanghaiDay+7)%7)||7,date=offset=>new Date(Date.now()+8*3600000+offset*day).toISOString().slice(0,10),original=date(offset),target=date(offset+2);
 w.data.local.settings={lessonsEnabled:true,sound:false};w.data.local.lessons=[{id:'1',name:'测试课',days:[5],time:'10:00',from:original,to:date(offset+35),weeks:'all',location:'原教室'}];await w.ctx.plan();
 await w.ctx.dispatch({type:'addLessonChange',id:'1',change:{date:original,kind:'move',toDate:target,time:'14:30',location:'临时教室'}},{});
 assert.equal(JSON.stringify(w.data.local.lessons[0].changes),JSON.stringify([{date:original,kind:'move',toDate:target,time:'14:30',location:'临时教室'}]));assert.equal(w.data.local.due['lesson:1'].moved,true);assert.ok(w.alarms.has('lesson:1'));
 const classAt=Date.now()+20*60000;w.data.local.due['lesson:1']={key:'moved-test',classAt,when:Date.now()-1,date:target,time:'14:30',location:'临时教室',moved:true,row:w.data.local.lessons[0]};await w.ctx.remindLesson('lesson:1');
 assert.equal(w.notices.length,1);assert.match(w.notices[0].message,/14:30（改期）/);assert.match(w.notices[0].message,/临时教室/);
 await w.ctx.dispatch({type:'removeLessonChange',id:'1',date:original},{});assert.equal(JSON.stringify(w.data.local.lessons[0].changes),'[]');assert.equal(w.data.local.due['lesson:1'].moved,false);
});
test('course login expiry alerts once and rearms after successful re-login',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);const c={id:'course',url:'https://oc.sjtu.edu.cn/courses/123/external_tools/6650',name:'数学'};w.data.local.courses=[c];w.data.local.settings.coursesEnabled=true;w.data.local.courseStates={[c.id]:{tabId:7}};
 w.chrome.tabs.query=async()=>[{id:7,url:'https://jaccount.sjtu.edu.cn/oauth2/authorize?client_id=test',status:'complete'}];
 await w.ctx.poll();assert.equal(w.notices.length,1);assert.match(w.notices[0].message,/重新登录后会自动恢复/);assert.equal(w.data.local.courseStates[c.id].loginAlerted,true);
 await w.ctx.poll();assert.equal(w.notices.length,1);await w.ctx.tableReport({login:true,top:false},{tab:{id:7,url:c.url}});assert.ok(w.data.session.pending['login:'+c.id]);
 w.chrome.tabs.query=async()=>[{id:7,url:c.url,status:'complete'}];await w.ctx.poll();assert.equal(w.data.local.courseStates[c.id].loginAlerted,false);assert.equal(w.data.session.pending['login:'+c.id],undefined);assert.ok(w.cleared.includes('login:'+c.id));
 w.chrome.tabs.query=async()=>[{id:7,url:'https://jaccount.sjtu.edu.cn/oauth2/authorize?client_id=test',status:'complete'}];await w.ctx.poll();assert.equal(w.notices.length,2);
});


test('automatic signing is opt-in and durably deduplicates the same attendance',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);w.data.session['qrEnabled:7']=true;const sender={tab:{id:7},frameId:0};let calls=0;
 w.ctx.AutoSign.submit=async()=>{calls++;return {status:'success',message:'服务端确认',attempted:true};};
 await w.ctx.foundQR({url},sender);assert.equal(calls,0);
 w.data.local.settings.autoSign=true;
 await w.ctx.foundQR({url},sender);assert.equal(calls,1);assert.equal(w.data.session['signResult:7'].status,'success');
 await w.ctx.foundQR({url:url.replace('Token=t','Token=new')},sender);assert.equal(calls,1);
 assert.equal(JSON.stringify(w.data.local).includes('rollCallToken'),false);
 // Worker restart: the persistent ledger still prevents another submit.
 const w2=worker();await vm.runInContext('queue',w2.ctx);w2.data.local.settings.autoSign=true;w2.data.local.autoSignLedger=w.data.local.autoSignLedger;w2.data.session['qrEnabled:7']=true;
 w2.ctx.AutoSign.submit=async()=>{calls++;return {status:'success'};};await w2.ctx.foundQR({url},sender);assert.equal(calls,1);
});
test('interrupted or uncertain submissions never automatically replay; login failures require explicit retry',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);w.data.local.settings.autoSign=true;w.data.session['qrEnabled:7']=true;const target=w.ctx.Core.qr(url);const key=await w.ctx.AutoSign.digest(target.key);let calls=0;
 w.ctx.AutoSign.submit=async()=>{calls++;return {status:'success',message:'确认',attempted:true};};
 w.data.local.autoSignLedger={[key]:{status:'submitting',time:Date.now(),attempted:true}};
 assert.equal((await w.ctx.attemptAutoSign(target,7)).status,'unknown');assert.equal(calls,0);await assert.rejects(w.ctx.attemptAutoSign(target,7,true));
 w.data.local.autoSignLedger={[key]:{status:'needs-login',time:Date.now(),attempted:false}};
 assert.equal((await w.ctx.attemptAutoSign(target,7)).status,'needs-login');assert.equal(calls,0);
 await w.ctx.attemptAutoSign(target,7,true);assert.equal(calls,1);
});


test('screen monitor is bound to its own extension tab and cleans up when stopped',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);
 w.chrome.tabs.get=async id=>({id,url:'https://evil.example'});
 await assert.rejects(w.ctx.dispatch({type:'monitorStart',tabId:7},{}));assert.equal(w.data.session['qrEnabled:7'],undefined);
 w.chrome.tabs.get=async id=>({id,url:'chrome-extension://test/monitor.html'});
 await w.ctx.dispatch({type:'monitorStart',tabId:7},{});assert.equal(w.data.session['qrEnabled:7'],true);
 await w.ctx.dispatch({type:'monitorFound',tabId:7,url},{});assert.equal(w.notices.length,1);
 await w.ctx.dispatch({type:'monitorStop',tabId:7},{});assert.equal(w.data.session['qrEnabled:7'],undefined);assert.equal(Object.keys(w.data.session.pending).length,0);
});

test('requested update enables auto-sign once and preserves later manual disabling',async()=>{
 const w=worker({configured:false});await vm.runInContext('queue',w.ctx);
 assert.equal(w.data.local.settings.autoSign,true);assert.equal(w.data.local.autoSignConfigured221,true);
 w.data.local.settings.autoSign=false;await w.ctx.configureAutomaticSigning();assert.equal(w.data.local.settings.autoSign,false);
});


test('a voice or caption instruction only alerts and never invokes signing without a QR',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);w.chrome.tabs.get=async id=>({id,url:'chrome-extension://test/monitor.html'});w.data.session['qrEnabled:7']=true;
 w.ctx.AutoSign.submit=async()=>{throw Error('must not sign from a phrase');};
 const r=await w.ctx.dispatch({type:'attendanceHint',tabId:7,source:'voice',text:'现在大家扫码签到'},{});
 assert.equal(r.triggered,true);assert.equal(w.notices.length,1);assert.equal(w.data.local.autoSignLedger,undefined);assert.equal(w.data.session['qr:7'],undefined);
 assert.equal(JSON.stringify(w.data.local).includes('现在大家扫码签到'),false);
 const again=await w.ctx.dispatch({type:'attendanceHint',tabId:7,source:'captions',text:'现在大家扫码签到'},{});assert.equal(again.triggered,false);
});
test('caption binding accepts only school tabs and only delivers matched text to bound monitors',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);w.chrome.tabs.get=async id=>({id,url:id===7?'chrome-extension://test/monitor.html':'https://v.sjtu.edu.cn/player'});w.chrome.scripting={async executeScript(){}};
 await w.ctx.bindCaptions(7,9);assert.equal(w.data.session.captionBindings[9][0],7);
 const delivered=[];w.chrome.runtime.sendMessage=async m=>{delivered.push(m);return {ok:true};};
 await w.ctx.deliverCaption({text:'普通课程讲解',observed:true},{tab:{id:9}});assert.equal(delivered[0].text,'');
 await w.ctx.deliverCaption({text:'现在开始签到',observed:true},{tab:{id:9}});assert.equal(delivered[1].to,7);assert.equal(delivered[1].text,'现在开始签到');
 await w.ctx.deliverCaption({text:'现在开始签到',observed:true},{tab:{id:10}});assert.equal(delivered.length,2);
 await w.ctx.unbindCaptions(7);assert.equal(w.data.session.captionBindings[9],undefined);
});
test('table alert includes conservative rollcall type and session stats stay local',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);const c={id:'course',url:'https://oc.sjtu.edu.cn/courses/123/external_tools/6650',name:'数学'};w.data.local.courses=[c];w.data.local.settings.coursesEnabled=true;const sender={tab:{id:7,url:c.url},frameId:0};
 await w.ctx.tableReport({record:{num:'9',created:'',status:'未签到',type:'radar'}},sender);
 assert.equal(w.notices.length,1);assert.match(w.notices[0].message,/雷达签到/);
 w.data.session['qrEnabled:7']=true;await w.ctx.foundQR({url},sender);
 const state=await w.ctx.getState(7);assert.ok(state.stats.startedAt);assert.equal(state.stats.qrFinds,1);
 assert.equal(JSON.stringify(w.data.local).includes('rollCallToken'),false);
});
test('live refresh keeps the original tab, forwards catch-up and skips changed tabs',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);w.chrome.tabs.get=async id=>({id,url:'https://v.sjtu.edu.cn/live',status:'complete'});
 let reloaded=0,sent;w.chrome.tabs.reload=async()=>{reloaded++;};w.chrome.tabs.sendMessage=async(id,m)=>{sent=m;return '正在以 1.25× 追近直播边缘。';};
 const r=await w.ctx.dispatch({type:'refreshLive',tabId:7,expectedUrl:'https://v.sjtu.edu.cn/live',delay:1,attempts:2},{});
 assert.equal(reloaded,1);assert.equal(sent.type,'catchUpLive');assert.match(r.message,/1\.25/);
 const changed=await w.ctx.dispatch({type:'refreshLive',tabId:7,expectedUrl:'https://v.sjtu.edu.cn/old',delay:1},{});
 assert.match(changed.message,/已变化/);assert.equal(reloaded,1);
 w.chrome.tabs.get=async()=>({id:7,url:'https://evil.test/live',status:'complete'});
 await assert.rejects(w.ctx.dispatch({type:'refreshLive',tabId:7,expectedUrl:'x',delay:1},{}),/无效/);
});
test('phone push is opt-in, limited to alert kinds and never logs service secrets',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);let calls=0;
 w.ctx.fetch=async()=>{calls++;return {ok:true,json:async()=>({code:200})};};
 w.data.local.settings={sound:false,mobilePush:true,pushplusToken:'pp-secret',serverchanSendKey:'sc-secret'};
 await w.ctx.notify('test','测试标题','测试正文',{kind:'test'});assert.equal(calls,2);
 await w.ctx.notify('login','登录','正文',{kind:'login'});assert.equal(calls,2);
 const result=await w.ctx.dispatch({type:'testPush'},{});assert.match(result.message,/接口已接受/);assert.equal(calls,4);
 assert.equal(JSON.stringify(w.data.local.logs).includes('secret'),false);
 await w.ctx.dispatch({type:'saveSettings',settings:{mobilePush:false}},{});
 await w.ctx.notify('test','测试标题','测试正文',{kind:'test'});assert.equal(calls,4);
});


test('one-click manual sign works with auto-sign off, from a pasted link or a recent QR, without persisting the token',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);assert.equal(w.data.local.settings.autoSign,false);
 let calls=0,submitted;w.ctx.AutoSign.submit=async(u)=>{calls++;submitted=u;return {status:'success',message:'服务端确认',attempted:true};};
 const pasted=await w.ctx.dispatch({type:'manualSign',tabId:7,url:'  '+url+'  '},{});
 assert.equal(calls,1);assert.equal(submitted,url);assert.equal(pasted.result.status,'success');assert.equal(pasted.result.newAttempt,true);
 assert.equal(w.data.session['manualResult:7'].status,'success');assert.ok(w.notices.some(n=>/手动签到成功/.test(n.title)));
 const repeated=await w.ctx.dispatch({type:'manualSign',tabId:7,url},{});
 assert.equal(calls,1);assert.equal(repeated.result.status,'duplicate');assert.equal(repeated.result.canForce,true);
 const forced=await w.ctx.dispatch({type:'manualSign',tabId:7,url,force:true},{});
 assert.equal(calls,2);assert.equal(forced.result.status,'success');
 // Same attendance discovered by the scanner is deduplicated through the shared ledger.
 w.data.session['qr:7']={url,time:Date.now()};
 const scanned=await w.ctx.dispatch({type:'manualSign',tabId:7},{});
 assert.equal(calls,2);assert.equal(scanned.result.status,'duplicate');
 assert.equal(JSON.stringify(w.data.local).includes('rollCallToken'),false);
 await assert.rejects(w.ctx.dispatch({type:'manualSign',tabId:7,url:'https://evil.test/sign'},{}));
 await assert.rejects(w.ctx.dispatch({type:'manualSign',tabId:9,url:'https://qiandao.sjtu.edu.cn/qd.php?x=1'},{}));
});
test('manual sign exposes state, rejects stale QR, and blocks an in-flight attendance',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);let calls=0;
 w.ctx.AutoSign.submit=async()=>{calls++;return {status:'success',message:'确认',attempted:true};};
 w.data.session['qr:7']={url,time:Date.now()-300001};
 await assert.rejects(w.ctx.dispatch({type:'manualSign',tabId:7},{}),/近期二维码/);
 w.data.session['qr:7']={url,time:Date.now()};
 w.chrome.runtime.sendMessage=async()=>{};
 await w.ctx.dispatch({type:'manualSign',tabId:7},{});
 const state=await w.ctx.getState(7);assert.equal(state.manualSign.status,'success');assert.equal(state.qr.canOpen,true);
 const pending=await w.ctx.manualSign(w.ctx.Core.qr(url),{tabId:8});assert.equal(pending.status,'duplicate');
 // The ledger key is courseCode + signHistoryId; a rotated token alone is still the same attendance.
 const rotated=await w.ctx.manualSign(w.ctx.Core.qr(url.replace('Token=t','Token=other')),{tabId:8});
 assert.equal(rotated.status,'duplicate');assert.equal(calls,1);
 const otherUrl=url.replace('signHistoryId=h','signHistoryId=other');
 const otherKey=await w.ctx.AutoSign.digest(w.ctx.Core.qr(otherUrl).key);
 w.data.local.autoSignLedger={[otherKey]:{status:'checking',time:Date.now(),attempted:false}};
 const inFlight=await w.ctx.manualSign(w.ctx.Core.qr(otherUrl),{tabId:8});
 assert.equal(inFlight.status,'busy');assert.equal(calls,1);
});
test('manual sign is independent of auto-sign toggle and reports needs-login without replaying',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);w.data.local.settings.autoSign=false;
 let calls=0;w.ctx.AutoSign.submit=async()=>{calls++;return {status:'needs-login',message:'请先登录',attempted:false};};
 const first=await w.ctx.dispatch({type:'manualSign',tabId:7,url},{});
 assert.equal(calls,1);assert.equal(first.result.status,'needs-login');assert.equal(first.result.newAttempt,true);
 const second=await w.ctx.dispatch({type:'manualSign',tabId:7,url},{});
 assert.equal(calls,2);assert.equal(second.result.status,'needs-login');
 await w.ctx.dispatch({type:'saveSettings',settings:{autoSign:false}},{});
 assert.equal(w.data.local.settings.autoSign,false);
});
test('one-click scan decodes a captured frame and submits independently of auto-sign',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);w.data.local.settings.autoSign=false;
 let captured=0;w.chrome.tabs.captureVisibleTab=async()=>{captured++;return 'data:image/png;base64,aW1hZ2U=';};
 w.chrome.tabs.sendMessage=async(id,m)=>{if(m.type==='scanOnceDecode')return {ok:true,url,decoded:1};};
 let calls=0;w.ctx.AutoSign.submit=async()=>{calls++;return {status:'success',message:'服务端确认',attempted:true};};
 const first=await w.ctx.dispatch({type:'scanAndSign',tabId:7},{});
 assert.equal(calls,1);assert.equal(first.result.status,'success');assert.equal(captured,1);
 assert.equal(w.data.session['scanResult:7'].status,'success');assert.equal(w.data.session['qr:7'].url,url);
 assert.ok(w.notices.some(n=>/一键扫描签到成功/.test(n.title)));
 // A second click on the same attendance is deduplicated through the shared ledger.
 const again=await w.ctx.dispatch({type:'scanAndSign',tabId:7},{});
 assert.equal(calls,1);assert.equal(again.result.status,'duplicate');assert.equal(again.result.canForce,true);
 const forced=await w.ctx.dispatch({type:'scanAndSign',tabId:7,force:true},{});
 assert.equal(calls,2);assert.equal(forced.result.status,'success');
 assert.equal(JSON.stringify(w.data.local).includes('rollCallToken'),false);
});
test('one-click scan rejects non-classroom tabs, blank frames and independent-system codes',async()=>{
 const w=worker();await vm.runInContext('queue',w.ctx);
 w.chrome.tabs.get=async id=>({id,url:'chrome://newtab/',active:true,windowId:1});
 await assert.rejects(w.ctx.dispatch({type:'scanAndSign',tabId:7},{}),/课堂网页/);
 w.chrome.tabs.get=async id=>({id,url:'https://oc.sjtu.edu.cn/live',active:false,windowId:1});
 await assert.rejects(w.ctx.dispatch({type:'scanAndSign',tabId:7},{}),/前台/);
 w.chrome.tabs.get=async id=>({id,url:'https://oc.sjtu.edu.cn/live',active:true,windowId:1});
 w.chrome.tabs.sendMessage=async(id,m)=>({ok:true,url:null,decoded:0});
 await assert.rejects(w.ctx.dispatch({type:'scanAndSign',tabId:7},{}),/没有识别到/);
 w.chrome.tabs.sendMessage=async(id,m)=>({ok:true,url:null,other:'交大独立签到系统二维码 · 请手动打开确认'});
 await assert.rejects(w.ctx.dispatch({type:'scanAndSign',tabId:7},{}),/独立签到系统/);
 w.chrome.tabs.sendMessage=async(id,m)=>({ok:false,error:'画面识别失败'});
 await assert.rejects(w.ctx.dispatch({type:'scanAndSign',tabId:7},{}),/画面识别失败/);
});
