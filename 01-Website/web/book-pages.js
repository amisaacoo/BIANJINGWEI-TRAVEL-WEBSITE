import {node} from './travel-pages.js';

export const layouts = {
  photo:['全页照片',1], spread:['跨页大图',1], essay:['照片与文字',1], duo:['双图并列',2],
  collage:['多图组合',4], minimal:['留白小图',1], chapter:['章节标题',0],
  route:['旅行路线',0], story:['旅行故事',0], notes:['摄影手记',0],
};

export const photoSlot = photo_id => ({photo_id,fit:'contain',x:50,y:50,size:100});

function image(book, slot, open) {
  const asset = book.media?.[slot.photo_id];
  const imageNode = node('div', {class:'paper-image'});
  if (!asset) return imageNode;
  const photo = node('img',{src:asset.medium || asset.thumb,alt:asset.title,decoding:'async'});
  photo.style.objectFit = slot.fit;
  photo.style.objectPosition = `${slot.x}% ${slot.y}%`;
  photo.style.position = 'absolute';
  photo.style.width = photo.style.height = `${slot.size}%`;
  photo.style.left = `${(100-slot.size)*slot.x/100}%`;
  photo.style.top = `${(100-slot.size)*slot.y/100}%`;
  if (open) {
    const trigger = node('button',{type:'button','aria-label':`高清查看 ${asset.title}`,onclick:()=>open(asset,trigger)},photo);
    imageNode.append(trigger);
  } else imageNode.append(photo);
  return imageNode;
}

let boundaries;
async function routeDrawing(canvas, points) {
  const context = canvas.getContext('2d');
  if (!context || !points.length) return;
  const width=canvas.width, height=canvas.height;
  const longitudes = points.map(item=>item.point[0]);
  const latitudes = points.map(item=>item.point[1]);
  const lon = longitudes[0];
  const unwrap = x => lon + ((x-lon+540)%360)-180;
  const xValues=longitudes.map(unwrap);
  const middle = [(Math.min(...xValues)+Math.max(...xValues))/2,(Math.min(...latitudes)+Math.max(...latitudes))/2];
  const sx = Math.max(5,Math.max(...xValues)-Math.min(...xValues));
  const sy = Math.max(5,Math.max(...latitudes)-Math.min(...latitudes));
  const scale = Math.min(width*.70/sx,height*.68/sy);
  const project = ([x,y])=>[width/2+(unwrap(x)-middle[0])*scale,height/2-(y-middle[1])*scale];
  context.fillStyle='#e4e4d9';
  context.fillRect(0,0,width,height);
  try {
    boundaries ??= fetch('/world-boundaries.json').then(r=>r.ok?r.json():null).catch(()=>null);
    const data=await boundaries;
    context.fillStyle='#f8f4e7';
    context.strokeStyle='#b7b3a2';
    context.lineWidth=.85;
    for(const feature of data?.features || []) {
      const geometry=feature.geometry;
      if(!geometry || !['Polygon','MultiPolygon'].includes(geometry.type)) continue;
      for(const polygon of geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates) {
        context.beginPath();
        for(const ring of polygon) {
          if(ring.some(([x])=>Math.abs(unwrap(x)-middle[0])>100)) continue;
          for(const [i,point] of ring.entries()) {
            const xy=project(point);
            if(i) context.lineTo(...xy); else context.moveTo(...xy);
          }
          context.closePath();
        }
        context.fill('evenodd'); context.stroke();
      }
    }
  } catch { /* The saved route remains readable if the map asset is unavailable. */ }
  context.strokeStyle='#a85013';
  context.lineWidth=2.5;
  context.beginPath();
  points.forEach(({point},i)=>{if(i)context.lineTo(...project(point)); else context.moveTo(...project(point));});
  context.stroke();
  for(const [i,{point,name}] of points.entries()){
    const [x,y]=project(point);
    context.beginPath(); context.arc(x,y,3.8,0,2*Math.PI); context.fillStyle='#aa531f'; context.fill();
    context.fillStyle='#312b22'; context.font='12px sans-serif';
    context.fillText(name,x+7,y+(i%2?13:-6));
  }
}

function routePanel(page) {
  const points = (page.route || []).filter(item=>item.point);
  if (!points.length) return null;
  const canvas=node('canvas',{width:570,height:380,role:'img','aria-label':points.map(item=>item.name).join(' → ')});
  routeDrawing(canvas,points);
  return canvas;
}

export function makeCover(book, back=false, shelf=false, open) {
  const photo = shelf ? book.cover : book.media?.[back?book.back_id:book.cover_id];
  const cover=node('div',{class:`paper-cover${back?' paper-back':''}`});
  const text=node('div',{class:'cover-text'});
  if (back) {
    if(book.introduction) text.append(node('p',{},book.introduction));
    text.append(node('span',{class:'cover-imprint'},'边境胃 · BIANJINGWEI'));
  } else {
    if(book.english)text.append(node('p',{class:'cover-english'},book.english));
    text.append(node('strong',{},book.title || '未命名画册'));
    if(book.subtitle)text.append(node('p',{class:'cover-subtitle'},book.subtitle));
  }
  if(photo) cover.append(node('img',{src:shelf?photo.thumb:photo.medium,alt:'',decoding:'async',loading:shelf?'lazy':null}));
  cover.append(text);
  if(photo&&open) {
    const zoom=node('button',{type:'button',class:'paper-cover-zoom','aria-label':back?'查看高清封底照片':'查看高清封面照片',
      onclick:()=>open(photo,zoom)},'↗');
    cover.append(zoom);
  }
  return cover;
}

export function makePage(book, page, open) {
  const paper=node('div',{class:`paper-page layout-${page.layout}`});
  const {title,body}=page;
  const copy=node('div',{class:'paper-copy'},title ? node('h2',{},title):null,body ? node('p',{},body):null);
  const images=node('div',{class:'paper-images'},(page.photos || []).map(slot=>image(book,slot,open)));
  if (page.layout==='blank') return paper;
  if (page.layout==='route') {
    paper.append(copy);
    const map=routePanel(page);
    if(map)paper.append(map);
  } else if (layouts[page.layout]?.[1]) {
    paper.append(images);
    if(title||body)paper.append(copy);
  }
  else paper.append(copy);
  if (page.number) paper.append(node('span',{class:'paper-number','aria-hidden':'true'},String(page.number).padStart(2,'0')));
  return paper;
}

export function pageGroups(pages, compact) {
  const groups=[{cover:true,pages:[],start:0,end:0}];
  let number=0, pending=[];
  function add(entries) {
    groups.push({pages:entries,start:entries[0].number,end:entries.at(-1).number+(entries.at(-1).layout==='spread'?1:0)});
  }
  for(const original of pages) {
    const page={...original,number:++number};
    if (compact || page.layout==='spread') {
      if(pending.length) {add(pending);pending=[];}
      add([page]);
      if(page.layout==='spread') number++;
    } else {
      pending.push(page);
      if(pending.length===2){add(pending);pending=[];}
    }
  }
  if(pending.length) add(pending);
  groups.push({back:true,pages:[],start:number+1,end:number+1});
  return groups;
}
