import {node,button} from './travel-pages.js';
import {makeCover,makePage,pageGroups} from './book-pages.js';

export function bookReader(host, book, openPhoto) {
  const narrow = matchMedia('(max-width:700px)');
  const reduced = matchMedia('(prefers-reduced-motion:reduce)');
  const frame = node('div',{class:'book-desk',tabindex:'0','aria-label':'画册阅读区。左右方向键翻页。'});
  const display = node('div',{class:'book-display'});
  const view = node('div',{class:'book-reader'});
  const count = node('output',{class:'book-progress','aria-live':'polite'});
  const bar = node('progress',{class:'book-progress-bar','aria-label':'阅读进度'});
  const jumpInput = node('input',{type:'number',min:1,value:1,required:'','aria-label':'跳至内页页码'});
  const jump = node('form',{class:'book-jump'},jumpInput,node('button',{type:'submit'},'跳页'));
  const previous = button('← 上一页',()=>flip(-1),'book-turn');
  const next = button('下一页 →',()=>flip(1),'book-turn');
  const screen = button('全屏',fullscreen,'book-turn');
  const nav = node('nav',{class:'book-toolbar','aria-label':'画册阅读控制'},previous,count,next,jump,screen,bar);
  const assets=Object.values(book.media || {}).filter(Boolean);
  let groups=pageGroups(book.pages,narrow.matches), current=0, leaf, cleanup, swipe, skipClick=false;
  frame.append(display);
  view.append(frame,nav);
  host.replaceChildren(view);

  function renderPages(group, interactive=true) {
    const showPhoto=interactive&&openPhoto ? (photo,trigger)=>openPhoto(photo,assets,trigger) : null;
    if(group.cover||group.back) return [makeCover(book,group.back,false,showPhoto)];
    const parts=group.pages.map(page=>makePage(book,page,showPhoto));
    if(!narrow.matches && parts.length===1 && group.pages[0].layout!=='spread') parts.push(makePage(book,{layout:'blank'}));
    return parts;
  }
  function show() {
    const currentGroup=groups[current];
    display.dataset.shape = currentGroup.cover || currentGroup.back || narrow.matches ? 'single' : 'double';
    display.replaceChildren(...renderPages(currentGroup));
    const last=groups.at(-1).start-1;
    jumpInput.max=last;
    jump.hidden=!last;
    const {start,end,cover,back}=currentGroup;
    count.value=cover?'封面':back?'封底':`${start===end?start:`${start}–${end}`} / ${last}`;
    bar.value=current;
    bar.max=groups.length-1;
    previous.disabled=!current;
    next.disabled=current===groups.length-1;
    if(!navigator.connection?.saveData) {
      for (const group of [groups[current-1],groups[current+1]].filter(Boolean)) {
        const ids=group.cover?[book.cover_id]:group.back?[book.back_id]:
          group.pages.flatMap(page=>page.photos.map(item=>item.photo_id));
        for(const id of new Set(ids)) {
          const thumb=book.media[id]?.thumb;
          if(thumb) {const warm=new Image();warm.src=thumb;}
        }
      }
    }
  }

  function clearLeaf() {
    clearTimeout(cleanup);
    leaf?.remove();
    leaf=null;
  }
  function makeLeaf(direction) {
    clearLeaf();
    const target=groups[current+direction];
    if (!target || reduced.matches || groups[current].cover || groups[current].back || target.back || target.cover) return;
    const front=renderPages(groups[current],false);
    const back=renderPages(target,false);
    leaf=node('div',{class:'book-leaf','aria-hidden':'true','data-turn':direction>0?'next':'previous'},
      node('div',{class:'book-leaf-front'},direction>0?front.at(-1):front[0]),
      node('div',{class:'book-leaf-back'},direction>0?back[0]:back.at(-1)));
    display.append(leaf);
    return leaf;
  }
  function flip(direction, turning = null) {
    if(!groups[current+direction]) return;
    const turn = turning || makeLeaf(direction);
    current+=direction;
    show();
    if(turn) {
      display.append(turn);
      turn.style.transition='';
      turn.getBoundingClientRect();
      requestAnimationFrame(()=>{if(turn.isConnected) turn.dataset.finish='true';});
      cleanup=setTimeout(clearLeaf,540);
    }
  }

  jump.onsubmit=event=>{
    event.preventDefault();
    const index=groups.findIndex(group=>Number(jumpInput.value)>=group.start&&Number(jumpInput.value)<=group.end);
    if(index>0&&index<groups.length-1){clearLeaf();current=index;show();}
  };
  function key(event) {
    if(event.target.closest('input,textarea,select')||document.getElementById('viewer')?.open) return;
    if(event.key==='ArrowRight'||event.key==='ArrowLeft') {
      event.preventDefault();
      flip(event.key==='ArrowRight'?1:-1);
    } else if(event.key==='Escape'&&view.classList.contains('book-full')) fullscreen();
  }
  view.addEventListener('keydown',key);
  async function fullscreen() {
    if(document.fullscreenElement===view) {
      await document.exitFullscreen();
      return;
    }
    if(view.classList.toggle('book-full')) {
      screen.textContent='退出全屏';
      if(view.requestFullscreen) {
        try {await view.requestFullscreen();} catch { /* The fixed reading view also works on mobile Safari. */ }
      }
    } else screen.textContent='全屏';
    frame.focus({preventScroll:true});
  }
  view.addEventListener('fullscreenchange',()=>{
    if(document.fullscreenElement!==view){view.classList.remove('book-full');screen.textContent='全屏';}
  });
  frame.addEventListener('pointerdown',event=>{
    if(event.button!==0) return;
    clearLeaf();
    swipe={id:event.pointerId,x:event.clientX,y:event.clientY,direction:0};
  });
  frame.addEventListener('pointermove',event=>{
    if(swipe?.id!==event.pointerId) return;
    const dx=event.clientX-swipe.x;
    if(!swipe.direction) {
      if(Math.abs(dx)<12||Math.abs(dx)<=Math.abs(event.clientY-swipe.y))return;
      swipe.direction=dx<0?1:-1;
      try {frame.setPointerCapture(event.pointerId);} catch { /* Synthetic or cancelled gestures. */ }
      makeLeaf(swipe.direction);
    }
    if(leaf) {
      leaf.style.transition='none';
      leaf.style.setProperty('--turn-angle',`${Math.min(120,Math.abs(dx)/Math.max(1,display.clientWidth)*180)}deg`);
    }
  });
  function finish(event) {
    if(swipe?.id!==event.pointerId)return;
    const moved=Math.abs(event.clientX-swipe.x)>44&&swipe.direction&&event.type==='pointerup';
    const direction=swipe.direction;
    swipe=null;
    if(direction){skipClick=true;setTimeout(()=>{skipClick=false;},0);}
    if(moved) flip(direction,leaf);
    else clearLeaf();
  }
  frame.addEventListener('pointerup',finish);
  frame.addEventListener('pointercancel',finish);
  frame.addEventListener('click',event=>{
    if(skipClick){event.preventDefault();event.stopImmediatePropagation();}
  },true);
  const resize=()=>{
    if(!view.isConnected){narrow.removeEventListener('change',resize);return;}
    const start=groups[current].start;
    groups=pageGroups(book.pages,narrow.matches);
    current=groups.findIndex(group=>start>=group.start&&start<=group.end);
    current=Math.max(0,current);
    clearLeaf();show();
  };
  narrow.addEventListener('change',resize);
  show();
  return ()=>{clearLeaf();narrow.removeEventListener('change',resize);};
}
