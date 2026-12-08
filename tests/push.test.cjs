const {test}=require('node:test');const assert=require('node:assert/strict');const P=require('../push.js');
const settings={mobilePush:true,pushplusToken:'pp-secret',serverchanSendKey:'sc-secret',telegramBotToken:'tg-secret',telegramChatId:'12345'};
const permissions=granted=>({async contains({origins}){return granted.includes(origins[0]);}});
test('push settings are normalized without losing the opt-in gate',()=>{
 const s=P.normalize({mobilePush:1,pushplusToken:'  a\r\nb\t ',serverchanSendKey:null,telegramChatId:'x'.repeat(500)});
 assert.equal(s.mobilePush,true);assert.equal(s.pushplusToken,'ab');assert.equal(s.serverchanSendKey,'');assert.equal(s.telegramChatId.length,300);
});
test('push jobs only target the configured services and flag incomplete Telegram',()=>{
 const jobs=P.jobs(settings,'标题','正文');assert.deepEqual(jobs.map(j=>j.name),['PushPlus','Server酱','Telegram']);
 assert.match(jobs[0].url,/^https:\/\/www\.pushplus\.plus\//);assert.match(jobs[1].url,/^https:\/\/sctapi\.ftqq\.com\//);assert.match(jobs[2].url,/^https:\/\/api\.telegram\.org\//);
 const partial=P.jobs({...settings,telegramChatId:''},'标题','正文');assert.equal(partial.some(j=>j.error),true);assert.equal(partial.filter(j=>j.url).length,2);
});
test('push send checks opt-in, requires permissions and never logs secrets',async()=>{
 let calls=0;const fetchFn=async()=>{calls++;return {ok:true,json:async()=>({code:200})};};
 assert.deepEqual(await P.send({...settings,mobilePush:false},'标题','正文',{permissions:permissions(P.origins),fetchFn}),[]);assert.equal(calls,0);
 const logs=[];const results=await P.send(settings,'标题','正文',{permissions:permissions([]),fetchFn,onResult:m=>logs.push(m)});
 assert.equal(calls,0);assert.equal(results.length,3);assert.ok(logs.every(m=>/发送失败/.test(m)));assert.equal(JSON.stringify(logs).includes('secret'),false);
});
test('push send accepts valid service responses and reports numeric rejection codes',async()=>{
 const replies=[{code:200},{code:0},{ok:true},{code:0},{ok:false,error_code:429}];let index=0;
 const fetchFn=async()=>({ok:true,json:async()=>replies[index++]});
 const logs=[];const results=await P.send(settings,'标题','正文',{permissions:permissions(P.origins),fetchFn,onResult:m=>logs.push(m)});
 assert.equal(results.length,3);assert.match(logs[0],/接口已接受/);assert.match(logs[1],/接口已接受/);assert.match(logs[2],/接口已接受/);
 const rejected=await P.send(settings,'标题','正文',{permissions:permissions(P.origins),fetchFn:async()=>({ok:true,json:async()=>({ok:false,error_code:429})}),onResult:m=>logs.push(m)});
 assert.match(rejected[2].message,/429/);assert.equal(JSON.stringify(logs).includes('tg-secret'),false);
});
