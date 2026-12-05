export function enableGalleryViewerZoom() {
  const frame = document.getElementById('viewer-frame');
  const viewer = document.getElementById('viewer');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'icon-button gallery-viewer-zoom';
  viewer.querySelector('.viewer-actions').prepend(toggle);
  let scale = 1, x = 0, y = 0, drag, pinch;

  function setZoom(next, targetX, targetY) {
    next = Math.max(1, Math.min(5, next));
    const rect = frame.getBoundingClientRect();
    const px = (targetX ?? rect.left + rect.width / 2) - (rect.left + rect.width / 2);
    const py = (targetY ?? rect.top + rect.height / 2) - (rect.top + rect.height / 2);
    x = px - (px - x) * next / scale;
    y = py - (py - y) * next / scale;
    scale = next;
    draw();
  }
  function draw() {
    const image = frame.querySelector('img');
    const width = frame.clientWidth, height = frame.clientHeight;
    const aspect = image.naturalWidth / image.naturalHeight || 1;
    const visibleWidth = Math.min(width,height * aspect);
    const visibleHeight = Math.min(height,width / aspect);
    const moveX = Math.max(0,(visibleWidth * scale - width) / 2);
    const moveY = Math.max(0,(visibleHeight * scale - height) / 2);
    x = Math.max(-moveX,Math.min(moveX,x));
    y = Math.max(-moveY,Math.min(moveY,y));
    frame.style.setProperty('--viewer-scale',scale);
    frame.style.setProperty('--viewer-x',`${x}px`);
    frame.style.setProperty('--viewer-y',`${y}px`);
    frame.classList.toggle('is-zoomed',scale > 1);
    const label = scale > 1 ? '还原' : '放大';
    toggle.textContent = label;
    toggle.setAttribute('aria-label',`${label}照片`);
  }
  toggle.onclick = () => setZoom(scale > 1 ? 1 : 2);
  frame.addEventListener('dblclick',event=>setZoom(scale > 1 ? 1 : 2,event.clientX,event.clientY));
  frame.addEventListener('wheel',event=>{
    event.preventDefault();
    setZoom(scale * Math.exp(-event.deltaY * .0025),event.clientX,event.clientY);
  },{passive:false});
  frame.addEventListener('pointerdown',event=>{
    if (event.pointerType !== 'mouse' || event.button !== 0 || scale <= 1) return;
    drag = {x:event.clientX,y:event.clientY};
    frame.setPointerCapture(event.pointerId);
  });
  frame.addEventListener('pointermove',event=>{
    if (!drag) return;
    x += event.clientX - drag.x;
    y += event.clientY - drag.y;
    drag = {x:event.clientX,y:event.clientY};
    draw();
  });
  frame.addEventListener('lostpointercapture',()=>{drag=undefined;});

  function touchPair(touches) {
    const [a,b] = touches;
    if (!b) return {x:a.clientX,y:a.clientY,distance:0};
    return {x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2,
      distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)};
  }
  frame.addEventListener('touchstart',event=>{
    if (event.touches.length === 2 || scale > 1 || pinch) {
      pinch = touchPair(event.touches);
      event.preventDefault();
    }
  },{capture:true,passive:false});
  frame.addEventListener('touchmove',event=>{
    if (!pinch) return;
    const point = touchPair(event.touches);
    x += point.x - pinch.x;
    y += point.y - pinch.y;
    if (pinch.distance && point.distance) setZoom(scale * point.distance / pinch.distance,point.x,point.y);
    else draw();
    pinch = point;
    event.preventDefault();
  },{passive:false});
  for (const type of ['touchend','touchcancel']) frame.addEventListener(type,event=>{
    if (!pinch) return;
    event.stopImmediatePropagation();
    pinch = event.touches.length ? touchPair(event.touches) : undefined;
  },{capture:true});

  const reset = () => {
    scale=1;
    x=y=0;
    drag=pinch=undefined;
    draw();
  };
  new MutationObserver(reset).observe(document.getElementById('viewer-index'),{childList:true});
  viewer.addEventListener('close',reset);
  draw();
}
