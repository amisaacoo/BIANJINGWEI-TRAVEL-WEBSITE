export function node(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (value != null) element.setAttribute(key, value);
  }
  element.append(...children.flat().filter(item => item != null));
  return element;
}
export const link = (label, href, css = 'outline') => node('a', {href, class:css}, label);
export const button = (label, onclick, css = 'outline') => node('button', {type:'button', onclick, class:css}, label);
export const mast = (title, english, description) => node('header', {class:'travel-mast'},
  english ? node('span', {class:'archive-tag'}, english) : null, node('h1', {}, title),
  description ? node('p', {}, description) : null);
export const flag = code => /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map(c => c.charCodeAt(0) + 127397)) : '';
export function summary(stats) {
  return node('dl', {class:'travel-stats'}, ...[
    ['国家',stats.countries],['城市',stats.cities],['次旅行',stats.trips],['张照片',stats.photos],
  ].map(([label,count]) => node('div', {},node('dt',{},label),node('dd',{},String(count)))));
}
export function about(root, data, photos, show, site) {
  const details = data.about;
  const portrait = details.portrait
    ? node('img',{src:details.portrait,alt:site.brand.name})
    : node('div',{class:'about-logo'},node('img',{src:'/media/brand/dark.png',alt:site.brand.name,class:'logo-dark'}),
        node('img',{src:'/media/brand/light.png',alt:site.brand.name,class:'logo-light'}));
  const intro = node('section',{class:'about-lead'},node('div',{},mast(`关于${site.brand.name}`,'ABOUT'),
    node('p',{},details.intro),summary(data.stats)),portrait);
  root.append(intro);
  for (const [label,body] of [['旅行理念',details.travel],['摄影与视频创作理念',details.creation]]) {
    if (body) root.append(node('section',{class:'travel-section about-copy'},node('h2',{},label),node('p',{},body)));
  }
  for (const [label,entries] of [['社交媒体',details.social],['视频系列与代表作品',details.works]]) {
    if (entries.length) root.append(node('section',{class:'travel-section'},node('h2',{},label),
      node('div',{class:'travel-controls'},entries.map(item=>node('a',{href:item.url,rel:'noopener noreferrer',class:'outline'},item.label)))));
  }
}
