import { api, byId, bytes, el, notify, run } from './helpers.js';
import { photos } from './photos.js';
import { records } from './records.js';
import { photobooks } from './photobooks.js';
import { portraits } from './portraits.js';
import { mosaics } from './mosaics.js';
import { backup, settings, about } from './settings.js';

const views = {photos, records, stories: (panel, update) => records(panel, update, 'stories'), photobooks, portraits, mosaics, settings, about, backup};
const tabs = byId('tabs');
let active;

async function refresh() {
  const state = await api('state');
  byId('stats').textContent = `${state.stats.photos} 张照片 · ${bytes(state.stats.bytes)} 展示副本`;
  byId('environment').textContent = state.preview ? '开发预览 · 独立数据' : '本机档案';
  return state;
}

function open(key) {
  const page = Object.hasOwn(views, key) ? key : 'photos';
  const target = tabs.querySelector(`[data-tab="${page}"]`);
  if (active === page) return;
  active = page;
  for (const tab of tabs.querySelectorAll('button')) {
    if (tab === target) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  byId('heading').textContent = target.textContent;
  notify('');
  const panel = el('div');
  byId('workspace').replaceChildren(panel);
  run(() => views[page](panel, refresh));
}
tabs.addEventListener('click', event => {
  const tab = event.target.closest('[data-tab]');
  if (tab) location.hash = tab.dataset.tab;
});
window.addEventListener('hashchange', () => open(location.hash.slice(1)));
byId('dismiss').onclick = () => byId('editor').close();
run(refresh);
open(location.hash.slice(1));
