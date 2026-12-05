import './ui.js';
import { loadSite, watchArchiveChange } from './site.js';
import { attachViewer } from './viewer.js';
import { about, destinations, timeline, mast } from './travel-pages.js';

const mode = location.pathname.split('/')[1];
const root = document.getElementById('travel');
const dialog = document.getElementById('viewer');
const render = {destinations, timeline, about};
const labels = {world:'世界足迹', destinations:'国家档案', timeline:'旅行时间轴', about:'关于边境胃'};
document.body.dataset.page = mode;
let activePhotos = [];
let returnFocus;
let refreshPending = false;
const viewer = attachViewer(() => activePhotos, () => {
  if (refreshPending) location.reload();
  else returnFocus?.focus();
});
function show(photo, group, trigger) {
  activePhotos = group;
  returnFocus = trigger;
  viewer.open(photo);
}
async function read(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error('档案读取失败');
  return response.json();
}
try {
  const [site, data, photos] = await Promise.all([
    loadSite(mode), read('/travel.json'), ['destinations','timeline'].includes(mode) ? read('/media/catalog.json') : [],
  ]);
  const page = mode === 'world' ? (await import('./world.js')).world : render[mode];
  await page(root, data, photos, show, site);
} catch {
  root.replaceChildren(mast(labels[mode], '', '暂时无法读取档案。请重新打开此页。'));
}
watchArchiveChange(() => {
  if (dialog.open) refreshPending = true;
  else location.reload();
});
