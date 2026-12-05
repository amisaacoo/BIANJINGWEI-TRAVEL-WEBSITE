export async function loadSite(active) {
  const response = await fetch('/site-config.json');
  if (!response.ok) throw new Error('无法读取网站设置');
  const site = await response.json();
  const { brand } = site;
  const label = site.navigation.find(item => item.key === active)?.label || {stories:'旅行故事',mosaic:'影像马赛克'}[active];
  document.title = active === 'explore' ? `${brand.title} · ${brand.name}` :
    label ? `${label} · ${brand.title}` : brand.title;
  const write = (selector, text) => {
    const node = document.querySelector(selector);
    if (node) node.textContent = text;
  };
  write('.brand span', brand.latin);
  const nav = document.querySelector('.section');
  const links = site.navigation.map(({ key, href, label }) => {
    const link = document.createElement('a');
    link.href = href;
    if (key === active) link.setAttribute('aria-current', 'page');
    if (key === 'explore' || key === 'world') {
      if (key === 'explore') link.append(document.createElement('i'));
      link.append(key === 'explore' ? 'EXPLORE' : 'ATLAS');
      const translation = document.createElement('b');
      translation.textContent = label;
      link.append(translation);
    } else link.textContent = label;
    return link;
  });
  nav?.replaceChildren(...links);
  return site;
}

const revisionKey = 'bjw-archive-revision';

export function signalArchiveChange() {
  try { localStorage.setItem(revisionKey, String(Date.now())); } catch { /* Browser storage is optional. */ }
}

export function watchArchiveChange(update) {
  addEventListener('storage', event => {
    if (event.key === revisionKey) update();
  });
}
