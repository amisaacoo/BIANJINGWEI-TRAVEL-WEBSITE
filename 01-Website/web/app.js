import { setIcon } from './ui.js';
import { loadSite, watchArchiveChange } from './site.js';
import { attachViewer } from './viewer.js';
import { createLayout, projectPlane, tourPlanes, TOUR_RATE, TOUR_START } from './layout.js';

const byId = id => document.getElementById(id);
const stage = byId('stage');
const world = byId('world');
const depths = [...world.querySelectorAll('.depth')];
const form = byId('filter-form');
const filterPanel = byId('filters');
const tourControl = byId('tour-toggle');
const viewer = byId('viewer');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const mobileMode = matchMedia('(max-width: 740px)');
const filters = ['country', 'city', 'year', 'theme'];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

let photos = [];
let filtered = [];
let layout = createLayout(mobileMode.matches);
let home = { x: 0, y: 0, scale: 1 };
let camera = { ...home };
let travel = TOUR_START;
let depthGoal = null;
let tourChoice;
let holdUntil = 0;
let holdTimer;
let tween = null;
let velocity = { x: 0, y: 0 };
let lastTick = 0;
let frame = 0;
let width = 0;
let height = 0;
const mounted = new Map();
const pointers = new Map();
let gesture = null;
let focusTimer = 0;
let focusOrigin = null;
let focusReturn = null;
const economy = navigator.connection?.saveData || (navigator.deviceMemory || 8) <= 2;
let lastRandom = null;
let loaded = false;
loadSite('explore').catch(() => {});

function schedule() {
  if (!frame) frame = requestAnimationFrame(draw);
}

function tourEnabled() {
  return tourChoice ?? !reduceMotion.matches;
}

function canTour(now) {
  return tourEnabled() && filtered.length > 0 && now >= holdUntil && !document.hidden
    && !viewer.open && filterPanel.hidden && !focusTimer && !gesture
    && !document.activeElement?.matches('.photo:focus-visible');
}

function syncTourControl() {
  const playing = tourEnabled();
  const label = playing ? '暂停漫游' : '继续漫游';
  tourControl.setAttribute('aria-label', label);
  tourControl.title = label;
  tourControl.querySelector('.tour-label').textContent = label;
  setIcon(tourControl.firstElementChild, playing ? 'pause' : 'play');
  tourControl.disabled = !filtered.length;
}

function holdTour() {
  holdUntil = performance.now() + 1100;
  clearTimeout(holdTimer);
  holdTimer = setTimeout(schedule, 1120);
}

tourControl.onclick = () => {
  tourChoice = !tourEnabled();
  if (tourChoice) holdUntil = 0;
  syncTourControl();
  schedule();
};
stage.addEventListener('focusout', schedule);
document.addEventListener('visibilitychange', () => { lastTick = 0; schedule(); });

function createCard(card) {
  const { photo, key, x, y, w, h } = card;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'photo';
  button.dataset.key = key;
  button.dataset.plane = card.serial;
  button.dataset.photo = photo.id;
  button.setAttribute('aria-label', `查看照片：${photo.title}`);
  Object.assign(button.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  const image = document.createElement('img');
  image.src = photo.thumb;
  image.alt = '';
  image.decoding = 'async';
  image.draggable = false;
  const caption = document.createElement('span');
  caption.className = 'photo-caption';
  caption.setAttribute('aria-hidden', 'true');
  const title = document.createElement('span');
  title.textContent = photo.title;
  const note = document.createElement('span');
  note.textContent = photo.country || '';
  caption.append(title, note);
  button.append(image, caption);
  button.addEventListener('click', event => {
    if (event.detail === 0) focusPhoto(card, button);
  });
  return button;
}

function planeCards(pose, plane, view, margin) {
  const {x,y,scale} = view;
  const ratio = pose.scale / home.scale;
  const density = ratio < .63 ? .56 : ratio < .82 ? .78 : 1;
  const budget = economy || mobileMode.matches ? 11 : 15;
  return layout.visible(filtered, {
    left: (-x - margin) / scale, top: (-y - margin) / scale,
    right: (width + margin - x) / scale, bottom: (height + margin - y) / scale,
  }, plane, budget, density);
}

function cardPresence(card, bounds, foreground, scale) {
  let covered = 0;
  let presence = 1;
  const {left, top, right, bottom} = bounds;
  for (const near of foreground) {
    const overlapX = Math.max(0, Math.min(right, near.right) - Math.max(left, near.left));
    const overlapY = Math.max(0, Math.min(bottom, near.bottom) - Math.max(top, near.top));
    if (near.serial < card.serial) covered += overlapX * overlapY * near.presence;
    if (near.id === card.photo.id) {
      const distance = Math.hypot((left + right - near.left - near.right) / 2, (top + bottom - near.top - near.bottom) / 2);
      const gap = Math.max(76 * scale, (Math.max(right-left, bottom-top) + Math.max(near.right-near.left, near.bottom-near.top)) * .37);
      presence = Math.min(presence, clamp((distance / gap - .76) / .36, 0, 1));
    }
  }
  return Math.min(presence, clamp((.93 - covered / ((right-left) * (bottom-top))) / .31, 0, 1));
}

function draw(now) {
  frame = 0;
  const elapsed = lastTick ? Math.min(now - lastTick, 32) : 16;
  lastTick = now;
  if (tween) {
    const progress = clamp((now - tween.start) / tween.duration, 0, 1);
    const ease = 1 - (1 - progress) ** 3;
    for (const prop of ['x', 'y', 'scale']) {
      camera[prop] = tween.from[prop] + (tween.to[prop] - tween.from[prop]) * ease;
    }
    if (progress === 1) tween = null;
  } else if (depthGoal !== null) {
    const gap = depthGoal - travel;
    travel += gap * (1 - Math.exp(-elapsed / 112));
    if (Math.abs(gap) < .006) { travel = depthGoal; depthGoal = null; }
  } else if (!gesture && Math.hypot(velocity.x, velocity.y) > .012) {
    camera.x += velocity.x * elapsed;
    camera.y += velocity.y * elapsed;
    const friction = Math.exp(-elapsed / 135);
    velocity.x *= friction;
    velocity.y *= friction;
  } else if (canTour(now)) {
    travel += elapsed * TOUR_RATE;
  }
  const { x, y, scale } = camera;
  world.style.transform = `translate3d(${x}px,${y}px,0) scale(${scale})`;
  const retained = new Set();
  const foreground = [];
  for (const [index, plane] of tourPlanes(travel, mobileMode.matches).entries()) {
    const depth = depths[plane.slot];
    const view = projectPlane(camera, plane, width, height);
    depth.style.zIndex = depths.length - index;
    depth.style.transform = `translate3d(${(view.x - x) / scale}px,${(view.y - y) / scale}px,0) scale(${plane.factor})`;
    for (const card of planeCards(camera, plane, view, economy ? 55 : 108)) {
      retained.add(card.key);
      const bounds = {left: card.x*view.scale+view.x, top: card.y*view.scale+view.y,
        right: (card.x+card.w)*view.scale+view.x, bottom: (card.y+card.h)*view.scale+view.y};
      const presence = cardPresence(card, bounds, foreground, view.scale) * plane.opacity;
      if (presence > .15) foreground.push({...bounds, id:card.photo.id, serial:plane.serial, presence});
      let node = mounted.get(card.key)?.node;
      if (!node) {
        if (presence <= .02) continue;
        node = createCard(card);
        mounted.set(card.key, {node,card});
        depth.append(node);
      }
      node.style.opacity = presence.toFixed(2);
      node.style.visibility = presence <= .08 ? 'hidden' : '';
      const visible = presence > .15 && bounds.left < width && bounds.right > 0 && bounds.top < height && bounds.bottom > 0;
      if (!visible && document.activeElement === node) stage.focus({ preventScroll: true });
      node.tabIndex = visible ? 0 : -1;
      if (!economy && visible && card.photo.medium && Math.max(card.w, card.h) * view.scale * devicePixelRatio > 600) {
        const image = node.firstElementChild;
        if (!image.src.endsWith(card.photo.medium)) image.src = card.photo.medium;
      }
    }
  }
  for (const [key, {node}] of mounted) {
    if (!retained.has(key)) {
      if (document.activeElement === node) stage.focus({ preventScroll: true });
      node.remove();
      mounted.delete(key);
    }
  }
  const zoom = Math.round(scale / home.scale * 100);
  const zoomValue = byId('zoom-value');
  if (zoomValue.value !== `${zoom}%`) zoomValue.value = `${zoom}%`;
  if (tween || depthGoal !== null || canTour(now) || (!gesture && Math.hypot(velocity.x, velocity.y) > .012)) schedule();
  else lastTick = 0;
}

function clearCards() {
  mounted.forEach(({node}) => node.remove());
  mounted.clear();
}

function measure() {
  const first = !width || !height;
  const nextWidth = stage.clientWidth;
  const nextHeight = stage.clientHeight;
  if (!nextWidth || !nextHeight) return;
  const mobile = mobileMode.matches;
  const changed = layout.width !== (mobile ? 414 : 1440);
  if (changed) {
    layout = createLayout(mobile);
    clearCards();
  }
  const oldHome = home;
  const oldWidth = width;
  const oldHeight = height;
  const atHome = Math.abs(camera.x - home.x) < 1 && Math.abs(camera.y - home.y) < 1 && Math.abs(camera.scale - home.scale) < .001;
  width = nextWidth;
  height = nextHeight;
  const scale = mobile ? width / layout.width : Math.min(width / layout.width, height / layout.height);
  home = { x: (width - layout.width * scale) / 2, y: mobile ? 0 : (height - layout.height * scale) / 2, scale };
  if (first || changed || atHome) camera = { ...home };
  else {
    const ratio = home.scale / oldHome.scale;
    camera = { x: width / 2 + (camera.x - oldWidth / 2) * ratio, y: height / 2 + (camera.y - oldHeight / 2) * ratio, scale: camera.scale * ratio };
  }
  stopMotion();
  schedule();
}

function stopMotion() {
  tween = null;
  depthGoal = null;
  velocity = { x: 0, y: 0 };
  clearTimeout(focusTimer);
  focusTimer = 0;
}
function animate(to, duration = 320) {
  stopMotion();
  if (reduceMotion.matches) camera = { ...to };
  else tween = { from: { ...camera }, to, start: performance.now(), duration };
  schedule();
}
function scaledAt(from, nextScale, x = width / 2, y = height / 2, serial) {
  const scale = clamp(nextScale, home.scale * .48, home.scale * 3.2);
  const ratio = scale / from.scale;
  const plane = tourPlanes(travel, mobileMode.matches).find(plane=>plane.serial === serial);
  const view = plane ? projectPlane(from,plane,width,height) : from;
  const factor = plane?.factor ?? 1;
  return { x: from.x + (x - view.x) * (1 - ratio) / factor,
    y: from.y + (y - view.y) * (1 - ratio) / factor, scale };
}
function zoomBy(factor) {
  holdTour();
  const from = tween?.to ?? camera;
  animate(scaledAt(from, from.scale * factor), 190);
}

function resetView() {
  holdTour();
  travel = TOUR_START;
  animate(home);
}
byId('reset').onclick = byId('brand').onclick = resetView;
byId('zoom-in').onclick = () => zoomBy(1.24);
byId('zoom-out').onclick = () => zoomBy(1 / 1.24);
measure();
new ResizeObserver(measure).observe(stage);
reduceMotion.addEventListener('change', () => { syncTourControl(); schedule(); });
syncTourControl();

function localPoint(event) {
  const box = stage.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}
stage.addEventListener('wheel', event => {
  event.preventDefault();
  holdTour();
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
  if (!event.ctrlKey) {
    const pending = (depthGoal ?? travel) - travel;
    stopMotion();
    depthGoal = travel + clamp(pending + clamp(delta, -200, 200) * .005, -3, 3);
    schedule();
    return;
  }
  const point = localPoint(event);
  const from = tween?.to ?? camera;
  const serial = Number(event.target.closest('.photo')?.dataset.plane);
  animate(scaledAt(from, from.scale * Math.exp(-clamp(delta, -230, 230) * .00165), point.x, point.y, serial), 150);
}, { passive: false });

function pair() {
  const [a, b] = pointers.values();
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
}
stage.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointers.size >= 2) return;
  const point = localPoint(event);
  stopMotion();
  holdTour();
  stage.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, point);
  if (pointers.size === 2) {
    gesture = { pinching: true, moved: true, anchor: pair(), from: { ...camera } };
    stage.classList.add('is-grabbing');
    return;
  }
  const button = event.target.closest('.photo');
  gesture = { start: point, previous: point, time: event.timeStamp, moved: false, target: button };
});
stage.addEventListener('pointermove', event => {
  if (!pointers.has(event.pointerId) || !gesture) return;
  const point = localPoint(event);
  pointers.set(event.pointerId, point);
  if (gesture.pinching) {
    const next = pair();
    const { from, anchor } = gesture;
    const zoomed = scaledAt(from, from.scale * next.distance / anchor.distance, anchor.x, anchor.y);
    camera = { ...zoomed, x: zoomed.x + next.x - anchor.x, y: zoomed.y + next.y - anchor.y };
    schedule();
    return;
  }
  if (!gesture.moved && Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) < 5) return;
  gesture.moved = true;
  stage.classList.add('is-grabbing');
  const dx = point.x - gesture.previous.x;
  const dy = point.y - gesture.previous.y;
  const elapsed = Math.max(8, event.timeStamp - gesture.time);
  camera.x += dx;
  camera.y += dy;
  velocity.x = clamp(dx / elapsed * .65 + velocity.x * .35, -3.2, 3.2);
  velocity.y = clamp(dy / elapsed * .65 + velocity.y * .35, -3.2, 3.2);
  gesture.previous = point;
  gesture.time = event.timeStamp;
  schedule();
});

function release(event) {
  if (!pointers.delete(event.pointerId) || !gesture) return;
  if (pointers.size) {
    const point = pointers.values().next().value;
    gesture = { start: point, previous: point, time: event.timeStamp, moved: true };
    velocity = { x: 0, y: 0 };
    return;
  }
  const { target, moved, time } = gesture;
  gesture = null;
  holdTour();
  stage.classList.remove('is-grabbing');
  if (event.type !== 'pointerup' || reduceMotion.matches || event.timeStamp - time > 100) velocity = { x: 0, y: 0 };
  if (event.type === 'pointerup' && target && !moved) {
    const card = mounted.get(target.dataset.key)?.card;
    if (card) focusPhoto(card, target);
  }
  schedule();
}
stage.addEventListener('pointerup', release);
stage.addEventListener('pointercancel', release);
stage.addEventListener('lostpointercapture', release);
stage.addEventListener('keydown', event => {
  const offsets = { ArrowLeft: [120, 0], ArrowRight: [-120, 0], ArrowUp: [0, 120], ArrowDown: [0, -120] };
  if (offsets[event.key]) {
    event.preventDefault();
    holdTour();
    const [x, y] = offsets[event.key];
    const from = tween?.to ?? camera;
    animate({ ...from, x: from.x + x, y: from.y + y }, 230);
  } else if (['+', '=', '-', '0'].includes(event.key)) {
    event.preventDefault();
    if (event.key === '0') resetView();
    else zoomBy(event.key === '-' ? 1 / 1.24 : 1.24);
  }
});

function setFilterPanel(open, restoreFocus = false) {
  filterPanel.hidden = !open;
  if (!open) schedule();
  byId('filter-toggle').setAttribute('aria-expanded', String(open));
  if (open) form.elements.country.focus();
  else if (restoreFocus) byId('filter-toggle').focus();
}
byId('filter-toggle').onclick = () => setFilterPanel(byId('filters').hidden, true);
byId('filter-close').onclick = () => setFilterPanel(false, true);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !viewer.open && !byId('filters').hidden) setFilterPanel(false, true);
});
document.addEventListener('pointerdown', event => {
  if (!byId('filters').hidden && !event.target.closest('#filters, #filter-toggle')) setFilterPanel(false);
});
function photoValues(photo, filter) {
  if (filter === 'theme') return photo.themes;
  const value = filter === 'year' ? photo.date?.slice(0, 4) : photo[filter];
  return value ? [value] : [];
}
function fillOptions(filter, source) {
  const select = form.elements[filter];
  const existing = select.value;
  const values = [...new Set(source.flatMap(photo => photoValues(photo, filter)))].sort((a, b) => a.localeCompare(b, 'zh'));
  while (select.options.length > 1) select.remove(1);
  for (const value of values) select.add(new Option(value, value));
  select.value = values.includes(existing) ? existing : '';
}
function updateFilters(keepView = false) {
  const country = form.elements.country.value;
  fillOptions('city', country ? photos.filter(photo => photo.country === country) : photos);
  const selected = filters.map(filter => [filter, form.elements[filter].value]).filter(([, value]) => value);
  filtered = photos.filter(photo => selected.every(([filter, value]) => photoValues(photo, filter).includes(value)));
  syncTourControl();
  byId('filter-count').hidden = selected.length === 0;
  byId('filter-count').textContent = selected.length;
  byId('photo-count').value = loaded ? `${filtered.length} 张照片` : '';
  byId('match-count').value = `${filtered.length} 张照片`;
  byId('empty').hidden = !loaded || filtered.length > 0;
  byId('empty-message').textContent = photos.length ? '没有符合筛选条件的照片' : '这里还没有照片';
  byId('clear-empty').hidden = !selected.length;
  byId('random').disabled = !filtered.length;
  clearCards();
  if (keepView === true) schedule();
  else animate(home, 210);
}
form.addEventListener('change', updateFilters);
form.addEventListener('reset', event => {
  event.preventDefault();
  filters.forEach(filter => { form.elements[filter].value = ''; });
  updateFilters();
});
byId('clear-empty').onclick = () => form.reset();

function focusPhoto(card, origin) {
  if (viewer.open) return;
  holdTour();
  focusOrigin = origin;
  const previous = {...camera};
  const plane = tourPlanes(travel, mobileMode.matches).find(plane=>plane.serial === card.serial);
  if (!plane) { openViewer(card.photo); return; }
  const view = projectPlane(camera, plane, width, height);
  const fit = Math.min(width / card.w, height / card.h) * .82;
  const scale = Math.max(home.scale * .48, Math.min(camera.scale * 1.15, home.scale * 3.2, fit / plane.factor));
  animate({
    x: camera.x + (width / 2 - view.x) / plane.factor - (card.x + card.w / 2) * scale,
    y: camera.y + (height / 2 - view.y) / plane.factor - (card.y + card.h / 2) * scale,
    scale,
  }, 310);
  const show = () => {focusReturn=previous;openViewer(card.photo);};
  if (reduceMotion.matches) show();
  else focusTimer = setTimeout(show,300);
}
byId('random').onclick = () => {
  const choices = filtered.length > 1 ? filtered.filter(photo => photo.id !== lastRandom) : filtered;
  const photo = choices[Math.floor(Math.random() * choices.length)];
  if (!photo) return;
  lastRandom = photo.id;
  const card = [...mounted.values()].find(({node,card})=>card.photo.id === photo.id && node.tabIndex === 0)?.card;
  if (card) focusPhoto(card, byId('random'));
  else {
    focusOrigin = byId('random');
    openViewer(photo);
  }
};

const photoViewer = attachViewer(() => filtered, () => {
  holdTour();
  if (focusReturn) {
    animate(focusReturn,260);
    focusReturn = null;
  }
  if (focusOrigin?.isConnected) focusOrigin.focus({ preventScroll: true });
  else stage.focus({ preventScroll: true });
});

function openViewer(photo) {
  stopMotion();
  holdTour();
  setFilterPanel(false);
  photoViewer.open(photo);
}

// An isolated browser benchmark exercises the layout without writing any archive data.
const benchmark = new URLSearchParams(location.search).get('benchmark') === '1';
async function readCatalog(keepView = false) {
  const response = await fetch('/media/catalog.json');
  if (!response.ok) throw new Error('无法读取本地照片');
  photos = await response.json();
  if (benchmark && photos.length) {
    const source = photos;
    photos = Array.from({ length: 30000 }, (_, i) => ({
      ...source[i % source.length], id: `bench-${i}`, title: `性能测试 ${i + 1}`,
    }));
    document.title = '独立性能测试 · 路过世界';
  }
  for (const filter of filters) fillOptions(filter, photos);
  loaded = true;
  updateFilters(keepView);
}
try {
  await readCatalog();
} catch {
  byId('empty').hidden = false;
  byId('clear-empty').hidden = true;
  byId('empty-message').textContent = '无法读取本地照片，请重新启动预览。';
  byId('random').disabled = true;
}

if (!benchmark) {
  let pending = false;
  let timer = 0;
  function refreshArchive() {
    if (viewer.open) {
      pending = true;
      return;
    }
    pending = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      Promise.allSettled([loadSite('explore'), readCatalog(true)]);
    }, 160);
  }
  watchArchiveChange(refreshArchive);
  viewer.addEventListener('close', () => { if (pending) refreshArchive(); });
}
