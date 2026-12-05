// Browser-native horizontal scrolling, with mouse dragging and a selected frame.
export function portraitStrip(view, frames, onSelect) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (value,min,max)=>Math.max(min,Math.min(max,value));
  let active = 0, drag, inertia = 0, render = 0, target = null, targetTimer = 0, skipClick = false;

  function stop() {
    cancelAnimationFrame(inertia);
    inertia = 0;
  }
  function free() {
    clearTimeout(targetTimer);
    target = null;
  }
  function position() {
    return Math.max(0,view.scrollWidth-view.clientWidth);
  }
  function update(index) {
    if (!frames[index]) return;
    frames[active]?.removeAttribute('aria-current');
    active = index;
    frames[active].setAttribute('aria-current','true');
    onSelect(active);
  }
  function center(frame) {
    return frame.offsetLeft + frame.offsetWidth / 2;
  }
  function draw() {
    render = 0;
    if (target !== null || !position()) return;
    const point = view.scrollLeft + view.clientWidth / 2;
    let first = 0, last = frames.length-1;
    while (first < last) {
      const middle = (first+last)>>1;
      if (point > (center(frames[middle])+center(frames[middle+1]))/2) first = middle+1;
      else last = middle;
    }
    if (view.scrollLeft < 2) first = 0;
    else if (view.scrollLeft >= position()-2) first = frames.length-1;
    if (first!==active) update(first);
  }
  function schedule() {
    if (!render) render = requestAnimationFrame(draw);
  }
  function select(index, smooth = true) {
    if (!frames[index]) return;
    stop();
    free();
    target = index;
    targetTimer = setTimeout(free,500);
    update(index);
    view.scrollTo({left:center(frames[index])-view.clientWidth/2,
      behavior:smooth && !reduced.matches ? 'smooth' : 'instant'});
  }
  view.addEventListener('scroll',schedule,{passive:true});
  view.addEventListener('wheel',event=>{
    stop();
    free();
    if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaY)<=Math.abs(event.deltaX) || !position()) return;
    event.preventDefault();
    view.scrollLeft += event.deltaY*(event.deltaMode===1?18:event.deltaMode===2?view.clientWidth:1);
  },{passive:false});
  view.addEventListener('keydown',event=>{
    if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    select(clamp(active+(event.key==='ArrowLeft'?-1:1),0,frames.length-1));
  });
  view.addEventListener('pointerdown',event=>{
    skipClick = false;
    stop();
    free();
    if (event.pointerType!=='mouse' || event.button!==0 || !position()) return;
    drag = {id:event.pointerId,x:event.clientX,t:event.timeStamp,velocity:0,moved:false};
  });
  view.addEventListener('pointermove',event=>{
    if (drag?.id!==event.pointerId) return;
    const delta = drag.x-event.clientX;
    if (!drag.moved) {
      if (Math.abs(delta)<7) return;
      drag.moved=true;
      view.setPointerCapture(event.pointerId);
      view.classList.add('portrait-grabbing');
    }
    view.scrollLeft += delta;
    drag.velocity = .25*drag.velocity+.75*clamp(delta/Math.max(8,event.timeStamp-drag.t),-2.6,2.6);
    drag.x=event.clientX;
    drag.t=event.timeStamp;
  });
  function release(event) {
    if (drag?.id!==event.pointerId) return;
    const {moved,velocity,t} = drag;
    drag=null;
    skipClick=moved;
    view.classList.remove('portrait-grabbing');
    if (!moved || event.type!=='pointerup' || reduced.matches || event.timeStamp-t>86) return;
    let speed=velocity,left=view.scrollLeft,last=performance.now();
    function run(now) {
      const dt=clamp(now-last,1,28);
      last=now;
      left=clamp(left+speed*dt,0,position());
      view.scrollLeft=left;
      speed*=Math.exp(-dt/145);
      inertia=left>0&&left<position()&&Math.abs(speed)>.03 ? requestAnimationFrame(run) : 0;
    }
    inertia=requestAnimationFrame(run);
  }
  view.addEventListener('pointerup',release);
  view.addEventListener('pointercancel',release);
  view.addEventListener('lostpointercapture',release);
  view.addEventListener('pointerleave',event=>{if (!drag?.moved) release(event);});
  view.addEventListener('click',event=>{
    if (skipClick && event.detail) {
      skipClick=false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },true);
  update(0);
  return {select,stop,position:()=>active};
}
