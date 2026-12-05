import {node} from './travel-pages.js';

const sizes = [.89, .71, .82, .68, .86, .74];
const levels = [.40, .60, .44, .62, .38, .53];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function layoutRail(photos, width, height, emphasis) {
  const mobile = width < 620;
  const gutter = mobile ? Math.max(18, width * .061) : clamp(width * .059, 34, 110);
  const gap = mobile ? clamp(width * .075, 22, 44) : clamp(width * .052, 34, 105);
  const available = Math.max(1, height - (mobile ? 49 : 65));
  let x = gutter;

  const items = photos.map((photo, index) => {
    const ratio = (photo.width > 0 && photo.height > 0) ? photo.width / photo.height : 1;
    const slot = index % sizes.length;
    const size = photos.length === 1 ? 1 : emphasis.has(photo.id) ? .95 : sizes[slot];
    const maxWidth = Math.max(1, width - 2 * gutter) * (photos.length === 1 || emphasis.has(photo.id) ? 1 : mobile ? .93 : .85);
    const h = Math.min(size * available, maxWidth / ratio);
    const w = Math.max(1, h * ratio);
    const y = photos.length === 1 ? (available - h) / 2 : (available - h) * levels[slot];
    const entry = {photo, x, y: y + 12, w, h};
    x += w + gap;
    return entry;
  });
  const span = items.length ? x - gap + gutter : 0;
  const center = Math.max(0, (width - span) / 2);
  for (const item of items) item.x += center;
  return {items, width: Math.max(width, span)};
}

function firstAfter(items, point) {
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const middle = (lo + hi) >> 1;
    const item = items[middle];
    if (item.x + item.w < point) lo = middle + 1;
    else hi = middle;
  }
  return lo;
}

export function createRail(view, track, onOpen, onPosition) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const mounted = new Map();
  let layout = layoutRail([], 1, 1, new Set()), ids = new Map();
  let drawFrame = 0, motion = 0, drag = null, suppressClick = false;

  function makeTile(item) {
    const {photo} = item;
    const image = node('img', {src:photo.thumb, alt:'', decoding:'async', draggable:'false',
      width:photo.width, height:photo.height});
    const trigger = node('button', {type:'button', class:'gallery-art',
      'aria-label':photo.title ? `查看照片 · ${photo.title}` : '查看照片',
      onclick:() => onOpen(photo, trigger)}, image);
    const date = photo.date?.slice(0, 10);
    const details = [photo.city || photo.place, date].filter(Boolean).join(' · ');
    const caption = node('figcaption', {}, photo.title ? node('span',{},photo.title) : null,
      details ? node('small',{},details) : null);
    return node('figure',{class:'gallery-tile','data-photo-id':photo.id},trigger,caption);
  }

  function position() {
    const limit = Math.max(0, view.scrollWidth - view.clientWidth);
    const left = clamp(view.scrollLeft, 0, limit);
    const index = layout.items.length ? (limit > 0 && left >= limit - 1 ? layout.items.length - 1
      : Math.min(layout.items.length - 1, firstAfter(layout.items, left + view.clientWidth * .30))) : -1;
    return {left, limit, index, id:layout.items[index]?.photo.id, size:view.clientWidth};
  }

  function draw() {
    drawFrame = 0;
    const overscan = view.clientWidth * .54;
    const left = Math.max(0, view.scrollLeft - overscan);
    const right = view.scrollLeft + view.clientWidth + overscan;
    const start = firstAfter(layout.items, left);
    let end = start;
    while (end < layout.items.length && layout.items[end].x <= right) end++;
    for (const [index, tile] of mounted) {
      if (index >= start && index < end) continue;
      if (tile.contains(document.activeElement)) view.focus({preventScroll:true});
      tile.remove();
      mounted.delete(index);
    }
    let sibling = null;
    for (let index = end - 1; index >= start; index--) {
      let tile = mounted.get(index);
      if (!tile) {
        const item = layout.items[index];
        tile = makeTile(item);
        Object.assign(tile.style,{left:`${item.x}px`,top:`${item.y}px`,width:`${item.w}px`});
        tile.style.setProperty('--photo-height', `${item.h}px`);
        mounted.set(index,tile);
        track.insertBefore(tile,sibling);
      }
      sibling = tile;
    }
    onPosition(position());
  }
  function requestDraw() {
    if (!drawFrame) drawFrame = requestAnimationFrame(draw);
  }
  function stop() {
    cancelAnimationFrame(motion);
    motion = 0;
  }
  function go(left, smooth = true) {
    stop();
    view.scrollTo({left,behavior:smooth && !reduced.matches ? 'smooth' : 'instant'});
    requestDraw();
  }
  function locate(id, smooth = true) {
    const index = ids.get(id);
    if (index === undefined) return false;
    const item = layout.items[index];
    go(item.x + item.w / 2 - view.clientWidth / 2,smooth);
    return true;
  }
  function setPhotos(photos, emphasis, restore) {
    stop();
    layout = layoutRail(photos,view.clientWidth,view.clientHeight,emphasis);
    ids = new Map(photos.map((photo,index)=>[photo.id,index]));
    mounted.clear();
    track.replaceChildren();
    track.style.width = `${layout.width}px`;
    if (!restore?.left) go(0,false);
    else if (restore.size === view.clientWidth || !locate(restore.id,false)) go(restore.left,false);
    draw();
  }
  function step(direction) { go(view.scrollLeft + direction * view.clientWidth * .66); }
  view.addEventListener('scroll',requestDraw,{passive:true});
  view.addEventListener('wheel',event=>{
    stop();
    if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    if (position().limit <= 1) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? view.clientWidth : 1;
    view.scrollLeft += event.deltaY * unit;
  },{passive:false});
  view.addEventListener('pointerdown',event=>{
    stop();
    if (event.button !== 0) return;
    suppressClick = false;
    if (event.pointerType !== 'mouse' || position().limit <= 1) return;
    drag = {id:event.pointerId, start:event.clientX, x:event.clientX, t:event.timeStamp, velocity:0, moved:false};
  });
  view.addEventListener('pointermove',event=>{
    if (drag?.id !== event.pointerId) return;
    if (!drag.moved) {
      if (Math.abs(event.clientX - drag.start) < 7) return;
      drag.moved = true;
      view.setPointerCapture(event.pointerId);
      view.classList.add('is-dragging');
    }
    const change = drag.x - event.clientX;
    const elapsed = clamp(event.timeStamp - drag.t, 8, 70);
    drag.velocity = .34 * drag.velocity + .66 * clamp(change / elapsed,-2.7,2.7);
    drag.x = event.clientX;
    drag.t = event.timeStamp;
    view.scrollLeft += change;
  });
  function end(event) {
    if (drag?.id !== event.pointerId) return;
    const {moved,t,velocity} = drag;
    drag = null;
    view.classList.remove('is-dragging');
    if (!moved) return;
    suppressClick = true;
    if (event.type !== 'pointerup' || reduced.matches || event.timeStamp - t > 88 || Math.abs(velocity) < .10) return;
    let last = performance.now(), speed = velocity, left = view.scrollLeft;
    const run = now => {
      const dt = clamp(now - last,1,32);
      last = now;
      const limit = Math.max(0,view.scrollWidth - view.clientWidth);
      left = clamp(left + speed * dt,0,limit);
      view.scrollLeft = left;
      speed *= Math.exp(-dt / 155);
      motion = left > 0 && left < limit && Math.abs(speed) > .025 ? requestAnimationFrame(run) : 0;
    };
    motion = requestAnimationFrame(run);
  }
  view.addEventListener('pointerup',end);
  view.addEventListener('pointercancel',end);
  view.addEventListener('lostpointercapture',end);
  view.addEventListener('pointerleave',event=>{if (!drag?.moved) end(event);});
  view.addEventListener('click',event=>{
    if (event.detail && suppressClick) {
      suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },true);
  return {setPhotos,position,locate,go,step,stop};
}
