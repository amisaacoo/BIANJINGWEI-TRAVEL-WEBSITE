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
const empty = message => node('p', {class:'travel-empty'}, message);
const token = (search, key) => new URLSearchParams(search).get(key);

export function summary(stats) {
  return node('dl', {class:'travel-stats'}, ...[
    ['国家',stats.countries],['城市',stats.cities],['次旅行',stats.trips],['张照片',stats.photos],
  ].map(([label,count]) => node('div', {},node('dt',{},label),node('dd',{},String(count)))));
}
function photoTile(photo, group, open) {
  const trigger = node('button', {type:'button', class:'travel-photo', 'aria-label':`查看 ${photo.title}`,
    onclick:() => open(photo, group, trigger)});
  trigger.append(node('img',{src:photo.thumb, alt:'', loading:'lazy',
    style:`aspect-ratio:${photo.width}/${photo.height}`}),node('span',{},photo.title));
  return trigger;
}
function gallery(parent, items, open) {
  const grid = node('div',{class:'travel-grid'});
  let shown = 0;
  const more = button('加载更多照片', append);
  function append() {
    grid.append(...items.slice(shown, shown + 32).map(photo => photoTile(photo, items, open)));
    shown += 32;
    more.hidden = items.length <= shown;
  }
  append();
  parent.append(grid, more);
}
function picker(label, entries, value, change) {
  const select = node('select',{'aria-label':label,onchange:event=>change(event.currentTarget.value)}, ...entries.map(
    ([id,title])=>node('option',{value:id},title)));
  select.value = value;
  return node('label',{class:'travel-select'},label,select);
}
function countryCard(country) {
  return link('', `?country=${country.id}`, 'destination-card');
}

export function destinations(root, data, photos, open) {
  const id = Number(token(location.search,'country'));
  const selected = data.countries.find(item => item.id === id);
  if (!selected) {
    root.append(mast('国家档案','DESTINATIONS', '沿着国家、城市和旅行批次翻阅影像。'));
    const list = node('div',{class:'destination-grid'});
    for (const country of data.countries) {
      const card = countryCard(country);
      if (country.cover) card.append(node('img',{src:country.cover,alt:'',loading:'lazy'}));
      card.append(node('div',{class:'destination-caption'}, node('h2',{},[flag(country.code),country.name].filter(Boolean).join(' ')),
        node('p',{}, `${country.dates[0]?.slice(0,7) || ''}${country.dates.length > 1 && country.dates.at(-1).slice(0,7)!==country.dates[0].slice(0,7) ? ' – '+country.dates.at(-1).slice(0,7) : ''}`)));
      list.append(card);
    }
    root.append(list.children.length ? list : empty('还没有公开的国家档案。'));
    return;
  }
  const visits = data.trips.filter(trip => trip.country_id === id);
  const countryPhotos = photos.filter(photo => photo.countryId === id);
  root.append(link('全部国家','/destinations/','back-link'),mast(
    [flag(selected.code),selected.name].filter(Boolean).join(' '),'DESTINATIONS',selected.description));
  if (visits.length) {
    const section = node('section',{class:'travel-section'},node('h2',{},'旅行记录'));
    const rows = visits.map(trip => node('li',{},node('strong',{},trip.title),
      node('span',{},[trip.start_date,trip.end_date].filter(Boolean).join(' 至 ')),
      trip.description ? node('p',{},trip.description) : null));
    section.append(node('ul',{class:'visit-list'},rows));
    root.append(section);
  }
  const controls = node('div',{class:'travel-controls'});
  const galleryHost = node('section',{class:'travel-section'});
  let filters = {city:'',trip:'',album:String(token(location.search,'album') || '')};
  if (!selected.albums.some(album => String(album.id) === filters.album)) filters.album = '';
  function draw() {
    const ids = new Set(selected.albums.filter(album => String(album.tripId) === filters.trip).map(album => album.id));
    const items = countryPhotos.filter(photo => (!filters.city || String(photo.cityId) === filters.city)
      && (!filters.album || String(photo.album) === filters.album) && (!filters.trip || ids.has(photo.album)));
    galleryHost.replaceChildren(node('h2',{},'摄影画廊'));
    if (items.length) gallery(galleryHost, items, open);
    else galleryHost.append(empty('这个范围还没有公开照片。'));
  }
  for (const [key,label,entries] of [
    ['city','城市', data.cities.filter(city => city.countryId === id).map(city=>[city.id,city.name])],
    ['trip','旅行批次',visits.map(trip=>[trip.id,trip.title])],
    ['album','相册',selected.albums.map(album=>[album.id,album.title])],
  ]) {
    if (entries.length) controls.append(picker(label,[['','全部'],...entries],filters[key],value=>{filters[key]=value;draw();}));
  }
  root.append(controls,galleryHost);
  draw();
}

export function timeline(root, data, photos, open) {
  const dated = photos.filter(photo => photo.date).sort((a,b)=>b.date.localeCompare(a.date));
  const events = data.events.slice().sort((a,b)=>b.date.localeCompare(a.date));
  const years = [...new Set([...dated.map(p=>p.date.slice(0,4)), ...events.map(e=>e.date.slice(0,4))])].sort().reverse();
  const monthDay = new Intl.DateTimeFormat('sv-SE',{month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const today = `${monthDay.find(part=>part.type==='month').value}-${monthDay.find(part=>part.type==='day').value}`;
  const yearNow = String(new Date().getFullYear());
  const date = token(location.search,'year');
  let mode = 'all', year = years.includes(date) ? date : '', month = '';
  const results = node('section',{class:'travel-section', 'aria-live':'polite'});
  const tools = node('div',{class:'travel-controls'});
  const switchers = [['all','全部记录'],['year','年度回顾'],['today','那年今日']];
  const yearControl = picker('年份',[['','所有年份'],...years.map(y=>[y,y])],year,value=>{year=value;draw();});
  const monthControl = picker('月份',[['','所有月份'],...Array.from({length:12},(_,i)=>[String(i+1).padStart(2,'0'),`${i+1} 月`])],month,value=>{month=value;draw();});
  const pills = switchers.map(([key,label])=>button(label,()=>{
    mode=key;
    if (key==='year'&&!year) year=years[0] || '';
    yearControl.querySelector('select').value=year;
    draw();
  }));
  const random = button('随机回忆',()=>{
    const available = dated.length ? dated : photos;
    if (available.length) open(available[Math.floor(Math.random()*available.length)],available,random);
  },'solid');
  random.disabled = !photos.length;
  tools.append(...pills,yearControl,monthControl,random);
  root.append(mast('旅行时间轴','TIMELINE','按拍摄日期寻找旅途中的片段。'),tools,results);
  function draw() {
    pills.forEach((pill,i)=>pill.setAttribute('aria-pressed',String(switchers[i][0]===mode)));
    yearControl.hidden=monthControl.hidden=mode==='today';
    const matches = value => mode==='today' ? value.slice(0,4)!==yearNow && value.slice(5)===today :
      (!year || value.startsWith(year)) && (!month || value.slice(5,7)===month);
    const selection = dated.filter(photo=>matches(photo.date));
    const highlights = events.filter(event=>matches(event.date));
    results.replaceChildren();
    if (mode==='year' && year) {
      const tally = {countries:new Set(selection.map(photo=>photo.countryId).filter(Boolean)).size,
        cities:new Set(selection.map(photo=>photo.cityId).filter(Boolean)).size,
        trips:data.trips.filter(trip=>trip.start_date?.slice(0,4)===year).length,photos:selection.length};
      results.append(node('h2',{},`${year} 年回顾`),summary(tally));
    }
    const groups = new Map();
    for (const item of selection) {
      const key=item.date.slice(0,7);
      if (!groups.has(key)) groups.set(key,{photos:[],events:[]});
      groups.get(key).photos.push(item);
    }
    for (const item of highlights) {
      const key=item.date.slice(0,7);
      if (!groups.has(key)) groups.set(key,{photos:[],events:[]});
      groups.get(key).events.push(item);
    }
    for (const [key, group] of [...groups].sort((a,b)=>b[0].localeCompare(a[0]))) {
      const [groupYear,groupMonth] = key.split('-');
      const section=node('section',{class:'timeline-month'},node('h2',{},`${groupYear} / ${groupMonth}`));
      if (group.events.length) section.append(node('ul',{class:'visit-list'},group.events.map(event=>node('li',{},
        node('strong',{},event.title),node('time',{datetime:event.date},event.date),
        event.description ? node('p',{},event.description) : null))));
      if (group.photos.length) gallery(section,group.photos,open);
      results.append(section);
    }
    if (!groups.size) results.append(empty(mode==='today'?'往年的今天没有公开记录。':'这个日期范围没有公开记录。'));
    if (mode==='all' && !year && !month) {
      const undated=photos.filter(photo=>!photo.date);
      if (undated.length) {
        const section=node('section',{class:'timeline-month'},node('h2',{},'日期待确认'));
        gallery(section,undated,open);
        results.append(section);
      }
    }
  }
  draw();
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
