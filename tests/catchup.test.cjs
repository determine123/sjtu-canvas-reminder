const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','live-catchup.js'),'utf8');
function page(videos){
 let listener;
 const chrome={runtime:{id:'test',onMessage:{addListener(fn){listener=fn;}}}};
 const ctx=vm.createContext({chrome,document:{querySelectorAll:()=>videos},performance:{now:()=>Date.now()},setInterval,clearInterval,setTimeout,Promise,Date,console,window:{addEventListener(){},removeEventListener(){}}});
 vm.runInContext(source,ctx);
 return {
  async send(senderId='test'){
   let value;const reply=v=>{value=v;};
   listener({type:'catchUpLive'},{id:senderId},reply);
   for(let i=0;i<20&&value===undefined;i++)await new Promise(resolve=>setTimeout(resolve,10));
   return value;
  },
  foreign(){
   let called=false;listener({type:'catchUpLive'},{id:'other'},()=>{called=true;});return called;
  }
 };
}
function video(edge=110){
 return {paused:false,ended:false,videoWidth:1920,clientWidth:960,clientHeight:540,currentSrc:'https://v.sjtu.edu.cn/live',playbackRate:1,currentTime:100,isConnected:true,duration:Infinity,seekable:{length:1,start:()=>0,end:()=>edge},addEventListener(){},removeEventListener(){}};
}
test('catch-up requires a playing live video and ignores foreign senders',async()=>{
 const p=page([]);assert.match(await p.send(),/没有正在播放的直播画面/);
 const v=video(110),withVideo=page([v]);assert.equal(withVideo.foreign(),false);assert.equal(v.playbackRate,1);
});
test('catch-up speeds up a behind-live stream and restores the original rate near the edge',async()=>{
 const v=video(110),p=page([v]);assert.match(await p.send(),/1\.25×/);assert.equal(v.playbackRate,1.25);
 v.seekable.end=()=>101.2;
 await new Promise(resolve=>setTimeout(resolve,350));
 assert.equal(v.playbackRate,1);
});
