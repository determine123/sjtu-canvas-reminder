// One-shot local QR decoder used by the "一键扫描签到" button.
// It only decodes the frame supplied by the background worker; all network
// submission stays in the background through the manual-sign path.
(()=>{
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if(m.type!=='scanOnceDecode')return;
    (async()=>{
      if(typeof m.image!=='string')throw Error('没有可识别的画面');
      const bytes=Uint8Array.from(atob(m.image.split(',')[1]),x=>x.charCodeAt(0));
      const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
      const canvas=document.createElement('canvas');
      canvas.width=bitmap.width;canvas.height=bitmap.height;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(bitmap,0,0);const width=canvas.width,height=canvas.height;bitmap.close();
      const pixels=ctx.getImageData(0,0,width,height);canvas.width=canvas.height=0;
      let target=null,other=null,decoded=0;
      for(let n=0;n<6;n++){
        const code=jsQR(pixels.data,width,height,{inversionAttempts:'attemptBoth'});
        if(!code)break;
        decoded++;
        const t=Core.qr(code.data);
        if(t){target=t;break;}
        const o=Core.otherQr(code.data);
        if(o&&!other)other=o.description;
        // Mask this code and look for another one in the same frame.
        const points=Object.values(code.location).filter(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y));
        const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
        if(!xs.length||!ys.length)break;
        const left=Math.max(0,Math.floor(Math.min(...xs))-8),right=Math.min(width,Math.ceil(Math.max(...xs))+8);
        const top=Math.max(0,Math.floor(Math.min(...ys))-8),bottom=Math.min(height,Math.ceil(Math.max(...ys))+8);
        for(let y=top;y<bottom;y++)pixels.data.fill(255,(y*width+left)*4,(y*width+right)*4);
      }
      return {ok:true,url:target?.url||null,other,decoded,width,height};
    })().then(reply).catch(e=>reply({ok:false,error:e.message||'画面识别失败'}));
    return true;
  });
})();
