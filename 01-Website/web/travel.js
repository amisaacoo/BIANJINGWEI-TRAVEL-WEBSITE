import './ui.js';
import { loadSite, watchArchiveChange } from './site.js';
import { attachViewer } from './viewer.js';
import { about, mast } from './travel-pages.js';

const path = location.pathname.split('/')[1];
const mode = path === 'atlas' ? 'world' : path;
const countryId = Number(new URLSearchParams(location.search).get('country'));
const root = document.getElementById('travel');
const dialog = document.getElementById('viewer');
const labels = {world:'世界足迹', destinations:'国家档案', about:'关于边境胃'};
document.body.dataset.page = mode;
let activePhotos = [];
let returnFocus;
let closeAction;
let refreshPending = false;
const viewer = attachViewer(() => activePhotos, () => {
  if (closeAction) closeAction();
  else returnFocus?.focus();
  refreshWhenReady();
});
function show(photo, group, trigger, onClose) {
  activePhotos = group;
  returnFocus = trigger;
  closeAction = onClose;
  viewer.open(photo);
}
async function read(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error('档案读取失败');
  return response.json();
}
try {
  const [site, data, photos] = await Promise.all([
    loadSite(mode), read('/travel.json'), mode === 'destinations' && countryId ? read('/media/catalog.json') : [],
  ]);
  if (mode === 'destinations') {
    const country = data.countries.find(item => item.id === countryId);
    if (country) {
      const {countryGallery} = await import('./country-gallery.js');
      countryGallery(root, data, country, photos, show, site.available);
    } else {
      const {countryExhibit} = await import('./country-exhibit.js');
      countryExhibit(root, data.countries);
    }
  } else {
    const page = mode === 'world' ? (await import('./world.js')).world : about;
    await page(root, data, photos, show, site);
  }
} catch {
  root.replaceChildren(mast(labels[mode], '', '暂时无法读取档案。请重新打开此页。'));
}
function refreshWhenReady() {
  if (refreshPending && !document.querySelector('dialog[open]')) location.reload();
}
root.addEventListener('close',refreshWhenReady,true);
watchArchiveChange(() => {
  refreshPending = true;
  refreshWhenReady();
});
