import './ui.js';
import {loadSite,watchArchiveChange} from './site.js';
import {node,link} from './travel-pages.js';
import {attachViewer} from './viewer.js';
import {mosaicView} from './mosaic-view.js';

const root=document.getElementById('mosaic-site');
const chosen=new URLSearchParams(location.search).get('work');
const dialog=document.getElementById('viewer');
let current=[],source,pending=false;
const viewer=attachViewer(()=>current,()=>{if(pending)location.reload();else source?.focus({preventScroll:true});});
async function read(path){
  const response=await fetch(path);
  if(!response.ok)throw Error(response.status===404?'找不到这件公开作品。':'暂时无法加载作品。');
  return response.json();
}
function titles(title, options={}){
  return node('header',{class:'mosaic-head'},
    options.back?link('← 影像马赛克','/mosaic/','mosaic-back'):null,
    node('p',{class:'mosaic-eyebrow'},'MOSAIC'),
    node('h1',{},title,options.sample?node('span',{class:'mosaic-sample'},'预览样作'):null),
    options.description?node('p',{class:'mosaic-description'},options.description):null);
}
function grid(works){
  const list=node('ul',{class:'mosaic-list'});
  for(const work of works){
    const a=link('',`?work=${work.id}`,'mosaic-work');
    a.append(node('img',{src:work.cover||work.overview,loading:'lazy',alt:''}),
      node('div',{class:'mosaic-work-note'},node('h2',{},work.title),
        node('p',{},`${work.cols} × ${work.rows} 格 · ${work.used} 张来源照片`),
        work.sample?node('span',{class:'mosaic-sample'},'预览样作'):null));
    list.append(node('li',{},a));
  }
  root.replaceChildren(titles('影像马赛克'),works.length?list:node('p',{class:'mosaic-empty'},'这里还没有公开的马赛克作品。'));
}
function show(work,site){
  document.title=`${work.title} · ${site.brand.title}`;
  current=work.photos.filter(photo=>photo?.detail);
  const stats=node('p',{class:'mosaic-count'},`${work.cols*work.rows} 格 · 使用 ${work.used} / ${work.candidate_count} 张候选照片`);
  const stage=node('section',{class:'mosaic-visual','aria-label':'作品放大查看'});
  const foot=node('p',{class:'mosaic-guide'},'滚轮或双指放大，拖动平移。点击任意一格查看组成它的照片。');
  root.replaceChildren(titles(work.title,{...work,back:true}),stats,stage,foot);
  const about=node('div',{class:'mosaic-tile-links'});
  dialog.querySelector('.viewer-info').append(about);
  mosaicView(stage,work,(photo,trigger)=>{
    source=trigger;
    viewer.open(photo);
  });
  function updateRelated(){
    const index=Number(document.getElementById('viewer-index').textContent.split('/')[0])-1;
    const active=current[index];
    if(!active){about.replaceChildren();return;}
    const related=(work.stories[active.countryId]||[]).slice(0,4);
    about.replaceChildren(...[
      active.countryId&&work.destinations?link('进入国家档案',`/destinations/?country=${active.countryId}`,''):null,
      ...related.map(story=>link(story.title,`/stories/?story=${story.id}`,'')),
    ].filter(Boolean));
  }
  new MutationObserver(updateRelated).observe(document.getElementById('viewer-index'),{childList:true,subtree:true});
}
try{
  const [site,data]=await Promise.all([loadSite('mosaic'),read(chosen?`/mosaic/${encodeURIComponent(chosen)}.json`:'/mosaic.json')]);
  if(chosen)show(data,site);else grid(data);
}catch(error){
  root.replaceChildren(titles('影像马赛克',{back:true}),node('p',{role:'status'},error.message));
}
watchArchiveChange(()=>{if(dialog.open)pending=true;else location.reload();});
