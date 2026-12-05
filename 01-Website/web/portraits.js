import './ui.js';
import {loadSite, watchArchiveChange} from './site.js';
import {button, link, node} from './travel-pages.js';
import {attachViewer} from './viewer.js';
import {portraitStrip} from './portrait-strip.js';

const root = document.getElementById('portraits-site');
const chosen = Number(new URLSearchParams(location.search).get('series'));
const dialog = document.getElementById('viewer');
let activePhotos = [], trigger, pendingRefresh = false;
const viewer = attachViewer(()=>activePhotos,()=>{
  if (pendingRefresh) location.reload();
  else trigger?.focus({preventScroll:true});
});

async function read(path) {
  const response = await fetch(path);
  if (!response.ok) throw Error(response.status===404?'这卷胶卷暂时无法浏览。':'胶卷读取失败，请重新打开此页。');
  return response.json();
}
const numeral = n => String(n).padStart(2,'0');

function heading(title, description, series) {
  return node('header',{class:'portrait-heading'},
    series ? link('← 人像胶卷','/portraits/','portrait-text-link') : node('span',{class:'portrait-label'},'PORTRAITS'),
    node('h1',{},title),description ? node('p',{},description) : null);
}

function shelf(films) {
  const grid = node('ul',{class:'portrait-shelf'});
  const themes = [...new Set(films.map(film=>film.theme).filter(Boolean))];
  function paint(theme) {
    grid.replaceChildren(...films.filter(film=>!theme || film.theme===theme).map(film=>{
      const entry = link('',`?series=${film.id}`,'portrait-shelf-link');
      entry.append(node('div',{class:'portrait-shelf-img'},
        node('img',{src:film.cover,alt:'',loading:'lazy',decoding:'async'})),
        node('div',{class:'portrait-shelf-info'},node('h2',{},film.title),
          node('p',{},[film.theme,`${film.count} 张照片`].filter(Boolean).join(' · '))));
      return node('li',{},entry);
    }));
  }
  const selector = node('select',{'aria-label':'筛选胶卷主题',onchange:event=>paint(event.target.value)},
    node('option',{value:''},'全部主题'),themes.map(theme=>node('option',{value:theme},theme)));
  root.replaceChildren(heading('人像胶卷',''),
    themes.length>1 ? node('div',{class:'portrait-theme'},selector) : null,
    films.length ? grid : node('p',{class:'portrait-empty'},'还没有公开的人像胶卷。'));
  paint('');
}

function show(film) {
  document.title=`${film.title} · 路过世界`;
  activePhotos = film.photos;
  const strip = node('div',{class:'portrait-strip',tabindex:'0','aria-label':'人像胶卷，左右方向键移动',role:'region'});
  const band = node('div',{class:'portrait-band'});
  const count = node('output',{class:'portrait-count','aria-label':'当前照片'});
  const sheet = node('div',{class:'portrait-sheet',hidden:''});
  const grid = node('div',{class:'portrait-sheet-grid'});
  const more = button('加载更多缩略图',showMore,'portrait-action');
  sheet.append(grid,more);
  const stripMode = button('胶卷',()=>setMode('strip'),'portrait-action');
  const sheetMode = button('接触印样',()=>setMode('sheet'),'portrait-action');
  const previous = button('←',()=>rail.select(rail.position()-1),'portrait-action portrait-arrow');
  const next = button('→',()=>rail.select(rail.position()+1),'portrait-action portrait-arrow');
  previous.setAttribute('aria-label','向左浏览胶卷');
  next.setAttribute('aria-label','向右浏览胶卷');
  const nav = node('div',{class:'portrait-switch','aria-label':'浏览方式'},stripMode,sheetMode);
  const controls = node('div',{class:'portrait-toolbar'},nav,count,
    node('div',{class:'portrait-arrows'},previous,next));
  const frames = activePhotos.map((photo,index)=>{
    const image = node('img',{src:photo.medium || photo.thumb,alt:'',loading:index<2?'eager':'lazy',decoding:'async',draggable:'false'});
    const frame = button('',()=>{
      rail.select(index,false);
      open(photo,frame);
    },'portrait-frame');
    frame.setAttribute('aria-label',`查看照片 · ${photo.title}`);
    frame.append(node('span',{class:'portrait-aperture'},image),
      node('span',{class:'portrait-frame-meta'},node('small',{},numeral(index+1)),node('span',{},photo.title),
        photo.featured?node('span',{class:'portrait-featured'},'精选'):null));
    return frame;
  });
  band.append(...frames);
  strip.append(band);
  root.replaceChildren(heading(film.title,[film.theme,film.description].filter(Boolean).join('\n'),true),controls,strip,sheet);
  const rail = portraitStrip(strip,frames,index=>{
    count.textContent=`${numeral(index+1)} / ${numeral(activePhotos.length)}`;
    previous.disabled=index===0;
    next.disabled=index===activePhotos.length-1;
  });
  function open(photo,source) {
    rail.stop();
    trigger=source;
    viewer.open(photo);
  }
  function showMore() {
    const already=grid.children.length;
    for (const [offset,photo] of activePhotos.slice(already,already+48).entries()) {
      const item = button('',()=>open(photo,item),'portrait-contact');
      item.setAttribute('aria-label',`查看照片 · ${photo.title}`);
      item.append(node('img',{src:photo.thumb,loading:'lazy',decoding:'async',alt:''}),
        node('span',{},numeral(already+offset+1)));
      grid.append(item);
    }
    more.hidden=grid.children.length===activePhotos.length;
  }
  function setMode(mode) {
    const gallery=mode==='strip';
    strip.hidden=!gallery;
    sheet.hidden=gallery;
    count.hidden=!gallery;
    previous.parentElement.hidden=!gallery || activePhotos.length<2;
    stripMode.setAttribute('aria-pressed',String(gallery));
    sheetMode.setAttribute('aria-pressed',String(!gallery));
    if (!gallery && !grid.children.length) showMore();
  }
  setMode('strip');
}

try {
  const [,data] = await Promise.all([loadSite('portraits'),read(chosen? `/portraits/${chosen}.json` : '/portraits.json')]);
  if (chosen) show(data);
  else shelf(data);
} catch (error) {
  root.replaceChildren(heading('人像胶卷','',Boolean(chosen)),node('p',{class:'portrait-empty',role:'status'},error.message));
}
watchArchiveChange(()=>{
  if (dialog.open) pendingRefresh=true;
  else location.reload();
});
