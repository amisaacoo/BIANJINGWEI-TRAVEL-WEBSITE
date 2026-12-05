import {button,node} from './travel-pages.js';

const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const PAD='#ebe7dc';

/** Overview uses one image. Detailed view requests only the currently visible tiles. */
export function mosaicView(host, work, select, {allowFullscreen=true,smoothZoom=false}={}) {
  const grid=work.grid;
  const {cols,rows,tile_width:tw,tile_height:th,cells,colors,tint}=grid;
  const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas=node('canvas',{tabindex:'0','aria-label':'马赛克画布。拖动平移，滚轮缩放，方向键选照片，回车查看。'});
  const paint=canvas.getContext('2d');
  const frame=node('div',{class:'mosaic-frame'},canvas);
  const status=node('output',{class:'mosaic-zoom','aria-label':'缩放倍数'});
  const previous=button('缩小',()=>zoomBy(.75),'mosaic-ctrl');
  const next=button('放大',()=>zoomBy(1.34),'mosaic-ctrl');
  const reset=button('整幅视角',resetView,'mosaic-ctrl');
  const full=button('全屏',fullscreen,'mosaic-ctrl');
  const bar=node('div',{class:'mosaic-tools'},previous,status,next,reset,allowFullscreen?full:null);
  const mount=node('div',{class:'mosaic-interactive'},frame,bar);
  host.replaceChildren(mount);
  const overview=new Image();
  overview.onload=()=>schedule();
  overview.src=work.overview+(work.revision?`?rev=${work.revision}`:'');
  const cache=new Map();
  const pointers=new Map();
  let zoom=1,x=0,y=0,width=0,height=0,fit=1,dpr=1,raf=0,keySlot=null,gesture,closed=false;
  const spanX=cols*tw,spanY=rows*th;
  let zoomMotion = null;

  function resetView(){
    zoomMotion = null;
    zoom=1;
    x=(width-spanX*fit)/2;
    y=(height-spanY*fit)/2;
    keySlot=null;
    schedule();
  }
  function measure(){
    const newWidth=frame.clientWidth,newHeight=frame.clientHeight;
    if(!newWidth||!newHeight)return;
    const wx=width?(width/2-x)/(fit*zoom):spanX/2,wy=height?(height/2-y)/(fit*zoom):spanY/2;
    width=newWidth;height=newHeight;
    dpr=Math.min(devicePixelRatio||1,2);
    canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    fit=Math.min((width-24)/spanX,(height-24)/spanY);
    x=width/2-wx*fit*zoom;y=height/2-wy*fit*zoom;
    constrain();
    schedule();
  }
  function constrain(){
    const w=spanX*fit*zoom,h=spanY*fit*zoom;
    x=w<=width-24?(width-w)/2:clamp(x,width-w-12,12);
    y=h<=height-24?(height-h)/2:clamp(y,height-h-12,12);
  }
  function zoomBy(factor,cx=width/2,cy=height/2,immediate=false){
    if (!width || !height) return;
    const maxZoom=Math.max(16,Math.min(80,222/(Math.max(tw,th)*fit)));
    const ease=smoothZoom&&!motionPreference.matches&&!immediate;
    const target=clamp((ease && zoomMotion ? zoomMotion.target : zoom)*factor,1,maxZoom);
    if (ease && Math.abs(target-zoom)>.001) {
      zoomMotion = {target,cx,cy,at:performance.now()};
    } else {
      zoomMotion = null;
      zoomAt(target,cx,cy);
    }
    schedule();
  }
  function zoomAt(target,cx,cy){
    x=cx-(cx-x)*target/zoom;
    y=cy-(cy-y)*target/zoom;
    zoom=target;
    constrain();
  }
  function advanceZoom(now){
    if (!zoomMotion) return;
    const {target,cx,cy,at}=zoomMotion;
    const difference=target-zoom;
    if (Math.abs(difference) <= target*.004) {
      zoomAt(target,cx,cy);
      zoomMotion=null;
      return;
    }
    zoomAt(zoom+difference*(1-Math.exp(-clamp(now-at,1,32)/68)),cx,cy);
    zoomMotion.at=now;
    schedule();
  }
  function schedule(){if(!raf&&!closed)raf=requestAnimationFrame(draw);}
  function photoImage(photo,size){
    if(!photo?.[size])return null;
    const src=photo[size];
    let item=cache.get(src);
    if(item){
      cache.delete(src);cache.set(src,item);
    }else{
      item=new Image();
      item.onload=schedule;
      item.src=src;
      cache.set(src,item);
      if(cache.size>120)cache.delete(cache.keys().next().value);
    }
    return item.naturalWidth?item:null;
  }
  function paintPhoto(image,px,py,w,h,crop){
    const factor=(crop?Math.max:Math.min)(w/image.naturalWidth,h/image.naturalHeight);
    const dw=image.naturalWidth*factor,dh=image.naturalHeight*factor;
    paint.save();
    paint.beginPath();paint.rect(px,py,w,h);paint.clip();
    if(!crop){paint.fillStyle=PAD;paint.fillRect(px,py,w,h);}
    paint.drawImage(image,px+(w-dw)/2,py+(h-dh)/2,dw,dh);
    paint.restore();
  }
  function draw(now){
    raf=0;
    if(!width||!height)return;
    advanceZoom(now);
    const bw=tw*fit*zoom,bh=th*fit*zoom;
    paint.setTransform(dpr,0,0,dpr,0,0);
    paint.clearRect(0,0,width,height);
    if(overview.naturalWidth)paint.drawImage(overview,x,y,cols*bw,rows*bh);
    if(Math.min(bw,bh)>=31){
      const firstX=Math.max(0,Math.floor(-x/bw)),lastX=Math.min(cols,Math.ceil((width-x)/bw));
      const firstY=Math.max(0,Math.floor(-y/bh)),lastY=Math.min(rows,Math.ceil((height-y)/bh));
      for(let row=firstY;row<lastY;row++) for(let col=firstX;col<lastX;col++){
        const i=row*cols+col;
        const photo=work.photos[cells[i]];
        const size=Math.max(bw,bh)*dpr>480?'medium':'thumb';
        const image=photoImage(photo,size)||(size==='medium'?photoImage(photo,'thumb'):null);
        if(!image)continue;
        const px=Math.round(x+col*bw),py=Math.round(y+row*bh);
        const w=Math.round(x+(col+1)*bw)-px,h=Math.round(y+(row+1)*bh)-py;
        paintPhoto(image,px,py,w,h,work.crop);
        if(tint){
          paint.globalAlpha=tint;
          paint.fillStyle='#'+colors[i];paint.fillRect(px,py,w,h);
          paint.globalAlpha=1;
        }
      }
    }
    if(keySlot!==null){
      paint.lineWidth=2;paint.strokeStyle='#ffb053';
      paint.strokeRect(x+keySlot%cols*bw,y+Math.floor(keySlot/cols)*bh,bw,bh);
    }
    const label=`${Math.round(zoom*100)}%`;
    if(status.value!==label)status.value=label;
    previous.disabled=zoom<=1.001;
  }
  function point(event){
    const rect=canvas.getBoundingClientRect();
    return {x:event.clientX-rect.left,y:event.clientY-rect.top};
  }
  function choose(i){
    const photo=work.photos[cells[i]];
    if(photo?.detail)select(photo,canvas);
  }
  function openAt(at){
    const col=Math.floor((at.x-x)/(tw*fit*zoom)),row=Math.floor((at.y-y)/(th*fit*zoom));
    if(col>=0&&col<cols&&row>=0&&row<rows)choose(row*cols+col);
  }
  canvas.addEventListener('wheel',event=>{
    event.preventDefault();
    const at=point(event);
    const delta=event.deltaY*(event.deltaMode===1?14:event.deltaMode===2?height:1);
    zoomBy(Math.exp(-clamp(delta,-250,250)*.003),at.x,at.y);
  },{passive:false});
  const pair=()=>{
    const [a,b]=[...pointers.values()];
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.max(1,Math.hypot(b.x-a.x,b.y-a.y))};
  };
  canvas.onpointerdown=event=>{
    if(event.button!==0||pointers.size>=2)return;
    zoomMotion=null;
    const at=point(event);
    pointers.set(event.pointerId,at);
    gesture=pointers.size===2?{moved:true,pair:pair()}:{start:at,moved:false};
    try{canvas.setPointerCapture(event.pointerId);}catch{ /* cancelled pointer */ }
  };
  canvas.onpointermove=event=>{
    const old=pointers.get(event.pointerId);
    if(!old)return;
    const at=point(event);
    pointers.set(event.pointerId,at);
    if(pointers.size===2){
      const now=pair(), before=gesture.pair;
      zoomBy(now.distance/before.distance,before.x,before.y,true);
      x+=now.x-before.x;y+=now.y-before.y;gesture.pair=now;
    }else{
      gesture.moved||=Math.hypot(at.x-gesture.start.x,at.y-gesture.start.y)>4;
      if(!gesture.moved)return;
      x+=at.x-old.x;y+=at.y-old.y;
    }
    constrain();schedule();
  };
  function release(event){
    if(!pointers.delete(event.pointerId))return;
    if(pointers.size){
      gesture={moved:true,start:pointers.values().next().value};
      return;
    }
    if(event.type==='pointerup'&&!gesture.moved)openAt(point(event));
    gesture=null;
  }
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=release;
  canvas.addEventListener('keydown',event=>{
    const arrows={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    if(arrows[event.key]){
      event.preventDefault();
      const i=keySlot??Math.floor(rows/2)*cols+Math.floor(cols/2);
      const [dx,dy]=arrows[event.key];
      const col=clamp(i%cols+dx,0,cols-1),row=clamp(Math.floor(i/cols)+dy,0,rows-1);
      keySlot=row*cols+col;
      const cx=x+(col+.5)*tw*fit*zoom,cy=y+(row+.5)*th*fit*zoom;
      if(cx<18||cx>width-18)x+=width/2-cx;
      if(cy<18||cy>height-18)y+=height/2-cy;
      constrain();schedule();
    }else if(event.key==='Enter'&&keySlot!==null){event.preventDefault();choose(keySlot);}
    else if(['+','=','-'].includes(event.key)){event.preventDefault();zoomBy(event.key==='-'?.75:1.34);}
    else if(event.key==='0'){event.preventDefault();resetView();}
    else if(event.key==='Escape'&&mount.classList.contains('mosaic-full'))fullscreen();
  });
  async function fullscreen(){
    if(document.fullscreenElement===mount){await document.exitFullscreen();return;}
    const shown=mount.classList.toggle('mosaic-full');
    full.textContent=shown?'退出全屏':'全屏';
    if(shown&&mount.requestFullscreen){try{await mount.requestFullscreen();}catch{}}
    canvas.focus({preventScroll:true});
  }
  mount.addEventListener('fullscreenchange',()=>{
    if(document.fullscreenElement!==mount){mount.classList.remove('mosaic-full');full.textContent='全屏';}
  });
  const sizeObserver=new ResizeObserver(measure);
  sizeObserver.observe(frame);
  return ()=>{closed=true;sizeObserver.disconnect();cancelAnimationFrame(raf);cache.clear();};
}
