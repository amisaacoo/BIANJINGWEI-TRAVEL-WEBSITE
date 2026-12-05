import './ui.js';
import { loadSite, watchArchiveChange } from './site.js';
import { attachViewer } from './viewer.js';
import { createLayout } from './layout.js';

const byId = id => document.getElementById(id);
const stage = byId('stage');
const world = byId('world');
const form = byId('filter-form');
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
let lastRandom = null;
let loaded = false;
loadSite('explore').catch(() => {});

function schedule() {
  if (!frame) frame = requestAnimationFrame(draw);
}

function createCard(card) {
  const { photo, key, x, y, w, h } = card;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'photo';
  button.dataset.key = key;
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
  } else if (!gesture && Math.hypot(velocity.x, velocity.y) > .012) {
    camera.x += velocity.x * elapsed;
    camera.y += velocity.y * elapsed;
    const friction = Math.exp(-elapsed / 135);
    velocity.x *= friction;
    velocity.y *= friction;
  }
  const { x, y, scale } = camera;
  world.style.transform = `translate3d(${x}px,${y}px,0) scale(${scale})`;
  stage.style.setProperty('--grid-x', `${x % 24}px`);
  stage.style.setProperty('--grid-y', `${y % 24}px`);

  const margin = 120;
  const bounds = { left: (-x - margin) / scale, top: (-y - margin) / scale, right: (width - x + margin) / scale, bottom: (height - y + margin) / scale };
  const cards = layout.visible(filtered, bounds);
  const retained = new Set(cards.map(card => card.key));
  for (const [key, node] of mounted) {
    if (!retained.has(key)) {
      if (document.activeElement === node) stage.focus({ preventScroll: true });
      node.remove();
      mounted.delete(key);
    }
  }
  for (const card of cards) {
    let node = mounted.get(card.key);
    if (!node) {
      node = createCard(card);
      mounted.set(card.key, node);
      world.append(node);
    }
    const visible = card.x * scale + x < width && (card.x + card.w) * scale + x > 0
      && card.y * scale + y < height && (card.y + card.h) * scale + y > 0;
    if (!visible && document.activeElement === node) stage.focus({ preventScroll: true });
    node.tabIndex = visible ? 0 : -1;
    if (visible && card.photo.medium && card.w * scale * devicePixelRatio > 740) {
      const image = node.firstElementChild;
      if (!image.src.endsWith(card.photo.medium)) image.src = card.photo.medium;
    }
  }
  const zoom = Math.round(scale / home.scale * 100);
  const zoomValue = byId('zoom-value');
  if (zoomValue.value !== `${zoom}%`) zoomValue.value = `${zoom}%`;
  if (tween || (!gesture && Math.hypot(velocity.x, velocity.y) > .012)) schedule();
  else lastTick = 0;
}

function clearCards() {
  mounted.forEach(node => node.remove());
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
  velocity = { x: 0, y: 0 };
  clearTimeout(focusTimer);
}
function animate(to, duration = 320) {
  stopMotion();
  if (reduceMotion.matches) camera = { ...to };
  else tween = { from: { ...camera }, to, start: performance.now(), duration };
  schedule();
}
function scaledAt(from, nextScale, x = width / 2, y = height / 2) {
  const scale = clamp(nextScale, home.scale * .48, home.scale * 3.2);
  const ratio = scale / from.scale;
  return { x: x - (x - from.x) * ratio, y: y - (y - from.y) * ratio, scale };
}
function zoomBy(factor) {
  const from = tween?.to ?? camera;
  animate(scaledAt(from, from.scale * factor), 190);
}

byId('reset').onclick = byId('brand').onclick = () => animate(home);
byId('zoom-in').onclick = () => zoomBy(1.24);
byId('zoom-out').onclick = () => zoomBy(1 / 1.24);
measure();
new ResizeObserver(measure).observe(stage);

function localPoint(event) {
  const box = stage.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}
stage.addEventListener('wheel', event => {
  event.preventDefault();
  const point = localPoint(event);
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
  const from = tween?.to ?? camera;
  animate(scaledAt(from, from.scale * Math.exp(-clamp(delta, -230, 230) * .00165), point.x, point.y), 150);
}, { passive: false });

function pair() {
  const [a, b] = pointers.values();
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
}
stage.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointers.size >= 2) return;
  const point = localPoint(event);
  stopMotion();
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
  stage.classList.remove('is-grabbing');
  if (event.type !== 'pointerup' || reduceMotion.matches || event.timeStamp - time > 100) velocity = { x: 0, y: 0 };
  if (event.type === 'pointerup' && target && !moved) {
    const card = currentCards().find(entry => entry.key === target.dataset.key);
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
    const [x, y] = offsets[event.key];
    const from = tween?.to ?? camera;
    animate({ ...from, x: from.x + x, y: from.y + y }, 230);
  } else if (['+', '=', '-', '0'].includes(event.key)) {
    event.preventDefault();
    if (event.key === '0') animate(home);
    else zoomBy(event.key === '-' ? 1 / 1.24 : 1.24);
  }
});

function setFilterPanel(open, restoreFocus = false) {
  byId('filters').hidden = !open;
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

function currentCards() {
  return layout.visible(filtered, {
    left: -camera.x / camera.scale, top: -camera.y / camera.scale,
    right: (width - camera.x) / camera.scale, bottom: (height - camera.y) / camera.scale,
  });
}
function focusPhoto(card, origin) {
  if (viewer.open) return;
  focusOrigin = origin;
  const scale = Math.min(camera.scale * 1.13, home.scale * 3.2, Math.max(camera.scale, Math.min(width / card.w, height / card.h) * .80));
  animate({ x: width / 2 - (card.x + card.w / 2) * scale, y: height / 2 - (card.y + card.h / 2) * scale, scale }, 310);
  if (reduceMotion.matches) openViewer(card.photo);
  else focusTimer = setTimeout(() => openViewer(card.photo), 300);
}
byId('random').onclick = () => {
  const choices = filtered.length > 1 ? filtered.filter(photo => photo.id !== lastRandom) : filtered;
  const photo = choices[Math.floor(Math.random() * choices.length)];
  if (!photo) return;
  lastRandom = photo.id;
  const card = currentCards().find(entry => entry.photo.id === photo.id);
  if (card) focusPhoto(card, byId('random'));
  else {
    focusOrigin = byId('random');
    openViewer(photo);
  }
};

const photoViewer = attachViewer(() => filtered, () => {
  if (focusOrigin?.isConnected) focusOrigin.focus({ preventScroll: true });
  else stage.focus({ preventScroll: true });
});

function openViewer(photo) {
  stopMotion();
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
