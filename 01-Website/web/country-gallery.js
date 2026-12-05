import {button, link, node} from './travel-pages.js';
import {countryTitle} from './country-exhibit.js';
import {createRail} from './gallery-rail.js';
import {galleryOrders, orderGalleryPhotos} from './gallery-order.js';
import {galleryWorkShortcuts} from './gallery-works.js';
import {enableGalleryViewerZoom} from './gallery-viewer-zoom.js';

const galleryControl = (label, action) => button(label, action, 'gallery-control');
const indexPage = 36;

function photoFilterOptions(data, country, photos) {
  const cities = new Set(photos.map(photo=>photo.cityId));
  const albums = new Set(photos.map(photo=>photo.album));
  const years = [...new Set(photos.map(photo=>photo.date?.slice(0,4)).filter(Boolean))].sort().reverse();
  return [
    ['city','城市',data.cities.filter(city=>city.countryId===country.id&&cities.has(city.id)).map(city=>[city.id,city.name])],
    ['trip','旅行批次',data.trips.filter(trip=>trip.country_id===country.id &&
      country.albums.some(album=>album.tripId===trip.id&&albums.has(album.id))).map(trip=>[trip.id,trip.title])],
    ['album','相册',country.albums.filter(album=>albums.has(album.id)).map(album=>[album.id,album.title])],
    ['year','年份',years.map(year=>[year,year])],
  ].filter(([, ,options])=>options.length);
}

function addPanel(kind, title) {
  const heading = node('h2',{id:`gallery-panel-${kind}`},title);
  const dialog = node('dialog',{class:`gallery-panel gallery-panel--${kind}`,'aria-labelledby':heading.id});
  const close = galleryControl('关闭',()=>dialog.close());
  const contents = node('div',{class:'gallery-panel-content'});
  dialog.append(node('header',{},heading,close),contents);
  return {dialog, contents};
}

export function countryGallery(root, data, country, catalog, openPhoto, available) {
  const name = countryTitle(country);
  const photos = [...new Map(catalog.filter(photo=>photo.countryId===country.id).map(photo=>[photo.id,photo])).values()];
  const emphasis = new Set(country.galleryHighlights || []);
  const albumTrips = new Map(country.albums.map(album=>[String(album.id),String(album.tripId || '')]));
  const key = `bjw-country-gallery-${country.id}`;
  const query = new URLSearchParams(location.search);
  const preview = query.get('layout') === 'preview';
  let saved;
  if (!preview) {
    try {saved = JSON.parse(sessionStorage.getItem(key));} catch {}
  }
  const albumParam = query.get('album');
  const arrangement = country.galleryOrder ?? {mode:'archive',ids:[],revision:0};
  const options = photoFilterOptions(data,country,photos);
  const filters = Object.fromEntries(options.map(([field,,values])=>{
    const initial = field === 'album' && albumParam !== null ? albumParam : saved?.filters?.[field];
    return [field,values.some(([value])=>String(value)===initial)?initial:''];
  }));
  const sortOptions = [['gallery','按长廊设置'],...galleryOrders.filter(([id])=>id!=='manual'),['trip','按旅行批次']];
  const sortKeys = new Set(sortOptions.map(([id])=>id));
  const priorSort = saved?.layout !== 'ordered-gallery' && saved?.sort === 'archive' ? 'gallery' : saved?.sort;
  let sort = sortKeys.has(priorSort)?priorSort:'gallery';
  let current = [];
  let indexResults = [];
  let stateTimer = 0;
  let returnIndexFocus = true;

  const index = addPanel('index','照片索引');
  const filter = addPanel('filters','筛选与排序');
  const search = node('input',{type:'search','aria-label':'搜索照片索引',placeholder:'搜索照片名称、地点或日期'});
  const indexGrid = node('div',{class:'gallery-index-grid'});
  const indexEmpty = node('p',{class:'gallery-panel-empty'},'没有匹配的照片。');
  const more = galleryControl('显示更多照片',appendIndex);
  index.contents.append(search,indexGrid,indexEmpty,more);
  search.addEventListener('input',drawIndex);
  const indexButton = galleryControl('索引',()=>{
    rail.stop();
    search.value = '';
    drawIndex();
    returnIndexFocus = true;
    index.dialog.showModal();
    search.focus();
  });
  indexButton.setAttribute('aria-haspopup','dialog');
  const filterButton = galleryControl('筛选',()=>{
    rail.stop();
    filter.dialog.showModal();
  });
  filterButton.setAttribute('aria-haspopup','dialog');

  const back = link('返回国家档案',`/destinations/?selected=${country.id}`,'gallery-back');
  back.prepend(node('span',{'aria-hidden':'true'},'←'));
  const theme = document.getElementById('theme');
  const header = node('header',{class:'gallery-header'},
    back, node('h1',{id:'country-gallery-title'},name),
    node('div',{class:'gallery-tools'},indexButton,photos.length>1 || options.length?filterButton:null,theme));
  const view = node('div',{class:'gallery-viewport','aria-label':'横向摄影长廊',role:'region',tabindex:'0'});
  const track = node('div',{class:'gallery-track'});
  const empty = node('p',{class:'gallery-empty',role:'status',hidden:''});
  view.append(track,empty);
  const status = node('span',{class:'gallery-count'});
  const guide = node('span',{class:'gallery-guide'},'拖动或滑动浏览');
  const progress = node('span',{class:'gallery-progress','aria-hidden':'true'},node('span'));
  const prev = galleryControl('←',()=>rail.step(-1));
  const next = galleryControl('→',()=>rail.step(1));
  prev.setAttribute('aria-label','向左浏览');
  next.setAttribute('aria-label','向右浏览');
  const directions = node('div',{class:'gallery-directions'},prev,next);
  const shortcuts = galleryWorkShortcuts(root,country,remember,openPhoto,available);
  const controls = node('footer',{class:'gallery-controls'},
    node('div',{class:'gallery-bottom-left'},shortcuts,node('div',{class:'gallery-position'},status,guide)),
    progress,directions);

  root.classList.add('country-gallery');
  root.setAttribute('aria-labelledby','country-gallery-title');
  document.body.classList.add('country-gallery-page');
  document.title = `${name} · 路过世界`;
  root.append(header,view,controls,index.dialog,filter.dialog);
  enableGalleryViewerZoom();

  const rail = createRail(view,track,(photo,trigger)=>{
    openPhoto(photo,current,trigger,remember(trigger));
  },position=>{
    const scrollable = position.limit > 2;
    status.textContent = scrollable
      ? `${String(position.index+1).padStart(2,'0')} / ${String(current.length).padStart(2,'0')}`
      : current.length ? `${current.length} 张照片` : '';
    guide.hidden = progress.hidden = directions.hidden = !scrollable;
    prev.disabled = position.left <= 1;
    next.disabled = position.left >= position.limit - 1;
    const fraction = position.limit > 0 ? position.left / position.limit : 0;
    progress.style.setProperty('--travel-offset',`${fraction * 400}%`);
    clearTimeout(stateTimer);
    stateTimer = setTimeout(saveState,150);
  });

  function remember(trigger) {
    const before = rail.position();
    rail.go(before.left,false);
    saveState();
    return ()=>{
      if (before.size === view.clientWidth || !rail.locate(before.id,false)) rail.go(before.left,false);
      (trigger.isConnected ? trigger : view).focus({preventScroll:true});
    };
  }

  function saveState() {
    clearTimeout(stateTimer);
    if (preview) return;
    try {sessionStorage.setItem(key,JSON.stringify({filters,sort,position:rail.position(),
      layout:'ordered-gallery',revision:arrangement.revision}));} catch {}
  }
  function apply(restore) {
    current = photos.filter(photo=>(!filters.city || String(photo.cityId)===filters.city)
      && (!filters.trip || albumTrips.get(String(photo.album))===filters.trip)
      && (!filters.album || String(photo.album)===filters.album)
      && (!filters.year || photo.date?.slice(0,4)===filters.year));
    if (sort === 'trip') {
      current.sort((a,b)=>Number(albumTrips.get(String(b.album)) || 0)-Number(albumTrips.get(String(a.album)) || 0));
    } else {
      current = orderGalleryPhotos(current,sort==='gallery'?arrangement.mode:sort,arrangement.ids);
    }
    rail.setPhotos(current,emphasis,restore);
    empty.textContent = photos.length ? '这个筛选范围没有照片。' : '这份国家档案还没有公开照片。';
    empty.hidden = current.length > 0;
    indexButton.disabled = current.length === 0;
    filterButton.classList.toggle('is-active',Object.values(filters).some(Boolean) || sort!=='gallery');
  }
  function drawIndex() {
    const query = search.value.trim().toLowerCase();
    indexResults = query ? current.filter(photo=>[photo.title,photo.city,photo.place,photo.date]
      .filter(Boolean).join(' ').toLowerCase().includes(query)) : current;
    indexGrid.replaceChildren();
    indexEmpty.hidden = indexResults.length !== 0;
    appendIndex();
    index.contents.scrollTop = 0;
  }
  function appendIndex() {
    const count = indexGrid.children.length;
    for (const photo of indexResults.slice(count,count+indexPage)) {
      const entry = button('',()=>{
        returnIndexFocus = false;
        index.dialog.close();
        view.focus({preventScroll:true});
        rail.locate(photo.id);
      },'gallery-index-item');
      entry.append(node('img',{src:photo.thumb,alt:'',loading:'lazy',decoding:'async'}),
        node('span',{},photo.title || photo.city || '查看照片'));
      indexGrid.append(entry);
    }
    more.hidden = indexResults.length <= indexGrid.children.length;
  }
  function makeSelect(label, entries, value, update) {
    const select = node('select',{onchange:event=>{
      update(event.target.value);
      apply();
    }},entries.map(([id,title])=>node('option',{value:id},title)));
    select.value = value;
    return {row:node('label',{class:'gallery-filter-row'},label,select),select};
  }
  const fields = options.map(([field,label,entries])=>{
    const control = makeSelect(label,[['','全部'],...entries],filters[field],value=>{
      filters[field]=value;
      if (field==='album'&&albumParam!==null) {
        const url=new URL(location.href);
        url.searchParams.delete('album');
        history.replaceState(history.state,'',url);
      }
    });
    return {...control,field};
  });
  const sortField = makeSelect('照片顺序',sortOptions,sort,value=>{sort=value;});
  filter.contents.append(...fields.map(field=>field.row),sortField.row,galleryControl('清除筛选',()=>{
    for (const {field,select} of fields) select.value = filters[field] = '';
    const url=new URL(location.href);
    url.searchParams.delete('album');
    if (url.href!==location.href) history.replaceState(history.state,'',url);
    sortField.select.value = sort = 'gallery';
    apply();
  }));
  filter.dialog.addEventListener('close',()=>filterButton.focus({preventScroll:true}));
  index.dialog.addEventListener('close',()=>{
    if (returnIndexFocus) indexButton.focus({preventScroll:true});
  });

  document.addEventListener('keydown',event=>{
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || document.querySelector('dialog[open]')) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      rail.step(event.key === 'ArrowLeft'?-1:1);
    } else if (event.target === view && (event.key === 'Home' || event.key === 'End')) {
      event.preventDefault();
      rail.go(event.key === 'Home' ? 0 : rail.position().limit);
    }
  });
  addEventListener('pagehide',saveState);
  const restore = albumParam === null || albumParam === saved?.filters?.album ? saved?.position : undefined;
  const anchor = restore && photos.some(photo=>photo.id===restore.id);
  const sameOrder = saved?.layout === 'ordered-gallery' && saved.revision === arrangement.revision;
  apply(sameOrder ? restore : anchor ? {...restore,size:null} : undefined);
  let dimensions = `${view.clientWidth}:${view.clientHeight}`;
  new ResizeObserver(()=>{
    const measured = `${view.clientWidth}:${view.clientHeight}`;
    if (measured === dimensions) return;
    dimensions = measured;
    const position = rail.position();
    rail.setPhotos(current,emphasis,{...position,size:null});
  }).observe(view);
}
