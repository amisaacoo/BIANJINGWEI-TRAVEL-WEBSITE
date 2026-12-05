import { atlasTexture, clamp, drawMap, projectMap, wrap } from './atlas-map.js';
import { drawGlobe, globePoint, globeRenderer, projectGlobe } from './globe.js';
import { button, flag, link, mast, node, summary } from './travel-pages.js';

export async function world(root,data, photos, open, site) {
  const response = await fetch('/world-boundaries.json');
  if (!response.ok) throw Error('离线地图数据缺失');
  const boundary = await response.json();
  const byCode = new Map(data.countries.map(entry=>[entry.code,entry]));
  const byCountry = new Map(data.countries.map(entry=>[entry.id,entry]));
  const byCity = new Map(data.cities.map(entry=>[entry.id,entry]));
  const texture = atlasTexture(boundary.features,byCode);
  const globe = globeRenderer(texture);
  const canvas = node('canvas', {tabindex:'0', 'aria-label':'旅行地图。拖动或用方向键移动，滚轮或加减键缩放。'});
  const paint = canvas.getContext('2d');
  let mode='globe', lon=54, lat=23, zoom=1, fid=0, view, route = null, focused=null;
  const markers = [];
  const pointers = new Map();
  let gesture = null;
  const destinationsVisible = site.navigation.some(item => item.key === 'destinations');
  const globeButton = button('3D 地球',()=>change('globe'));
  const mapButton = button('二维地图',()=>change('map'));
  const controls=node('div',{class:'atlas-switch'},globeButton,mapButton);
  const zoomIn=button('放大',()=>rescale(1.25));
  const zoomOut=button('缩小',()=>rescale(.8));
  const reset=button('复位',()=>{lon=54;lat=23;zoom=1;focused=null;route=null;routePicker.value='';place.replaceChildren();renderRoute();invalidate();});
  const area=node('div',{class:'atlas-stage'},canvas,controls,node('div',{class:'atlas-zoom'},zoomOut,zoomIn,reset),
    node('div',{class:'atlas-source'},'地图资料 · Natural Earth'));
  const place=node('div',{class:'atlas-place','aria-live':'polite'});
  const routePicker=node('select',{'aria-label':'选择旅行路线'});
  routePicker.append(node('option',{value:''},'选择一段旅行路线'), ...data.trips.filter(trip=>trip.stops.length>0)
    .map(trip=>node('option',{value:trip.id},trip.title)));
  const stops=node('ol',{class:'atlas-stops'});
  const list=node('ul',{class:'atlas-countries'}, ...data.countries.map(country=>node('li',{},
    button([flag(country.code),country.name].filter(Boolean).join(' '),()=>locate(country),'atlas-country'))));
  const side=node('aside',{class:'atlas-aside'},node('h2',{},'已到访国家'),list,
    data.countries.length ? null : node('p',{class:'muted'},'等待第一条公开的旅行记录。'),
    routePicker.options.length>1 ? node('label',{class:'travel-select'},'旅行路线',routePicker) : null,stops,place);
  routePicker.onchange=()=>{
    route=data.trips.find(trip=>String(trip.id)===routePicker.value);
    renderRoute();
    const points = route?.stops.map(id=>byCity.get(id)?.point).filter(Boolean);
    if (points?.length) { [lon,lat]=points[0]; zoom=1; }
    invalidate();
  };
  function renderRoute() {
    stops.replaceChildren(...(route?.stops || []).map(id=>byCity.get(id)).filter(Boolean).map(city=>node('li',{},
      city.point ? button(city.name,()=>focusPoint(city.point),'back-link') : city.name)));
  }
  root.append(node('div',{class:'atlas-intro'},mast('世界足迹','WORLD',
    '拖动地球，点亮的国家通向对应的旅行档案。'),summary(data.stats)),
    node('div',{class:'atlas-layout'},area,side));
  function focus(country, city) {
    if (!country) return;
    focused=country;
    place.replaceChildren(node('h3',{},city ? city.name : country.name));
    if (country.description) place.append(node('p',{},country.description));
    if (destinationsVisible) place.append(link('打开国家档案',`/destinations/?country=${country.id}`,'outline'));
  }
  function focusPoint(point) { [lon,lat]=point; invalidate(); }
  function locate(country) {
    focus(country);
    const named=data.cities.find(city=>city.countryId===country.id && city.point);
    if (named) { focusPoint(named.point); return; }
    const shape=boundary.features.find(feature=>(feature.properties.ISO_A2_EH || feature.properties.ISO_A2)===country.code);
    if (shape?.geometry) {
      const lines = shape.geometry.type==='Polygon' ? [shape.geometry.coordinates] : shape.geometry.coordinates;
      const line = lines.reduce((longest,item)=> item[0].length>longest.length ? item[0] : longest,[]);
      if (line.length) focusPoint(line.reduce(([sx,sy],[x,y])=>[sx+x/line.length,sy+y/line.length],[0,0]));
    }
    invalidate();
  }
  function change(next) {
    mode=next;zoom=1;
    globeButton.setAttribute('aria-pressed',String(mode==='globe'));
    mapButton.setAttribute('aria-pressed',String(mode==='map'));
    invalidate();
  }
  function rescale(factor) { zoom=clamp(zoom*factor, .85, 2.75); invalidate(); }
  function invalidate() { if(!fid) fid=requestAnimationFrame(draw); }
  function draw() {
    fid=0;
    const {width,height}=canvas.getBoundingClientRect();
    if(!width||!height) return;
    const scale=Math.min(2,devicePixelRatio||1);
    if(canvas.width!==Math.round(width*scale)||canvas.height!==Math.round(height*scale)) {
      canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
    }
    paint.setTransform(scale,0,0,scale,0,0);
    view={width,height,x:width/2,y:height/2,radius:Math.min(width,height)*.447*zoom,
      mapW:width*zoom,mapH:width/2*zoom,lon,lat};
    const project=(x,y)=>(mode==='globe'?projectGlobe:projectMap)(x,y,view);
    if(mode==='globe') drawGlobe(paint,globe,view);
    else drawMap(paint,texture,view);
    const routeCities=(route?.stops || []).map(id=>byCity.get(id));
    paint.strokeStyle='#ffb65d';
    paint.lineWidth=1.7;
    for(let i=1;i<routeCities.length;i++) {
      if (!routeCities[i-1]?.point || !routeCities[i]?.point) continue;
      const [a,b]=routeCities[i-1].point, [c,d]=routeCities[i].point;
      let last=null;
      paint.beginPath();
      for(let j=0;j<=32;j++) {
        const t=j/32, point=project(a+wrap(c-a)*t,b+(d-b)*t);
        if(!point[2]) { last=null; continue; }
        if(last&&Math.abs(point[0]-last[0])<width*.6) paint.lineTo(point[0],point[1]);
        else paint.moveTo(point[0],point[1]);
        last=point;
      }
      paint.stroke();
    }
    markers.length=0;
    for(const city of data.cities) {
      if(!city.point) continue;
      const [x,y,visible]=project(...city.point);
      if(!visible||x<0||x>width||y<0||y>height) continue;
      markers.push({city,x,y});
      const active = city.countryId===focused?.id || route?.stops.includes(city.id);
      paint.beginPath();
      paint.arc(x,y,active?4.3:3.5,0,Math.PI*2);
      paint.fillStyle=active?'#fff2d0':'#ffbe6e';
      paint.fill();
      paint.strokeStyle='#171b1c';paint.lineWidth=1.25;paint.stroke();
      if(active) {
        paint.fillStyle='#fff2d0';paint.font='12px sans-serif';
        paint.fillText(city.name,x+7,y-6);
      }
    }
  }
  function point(event) {
    const area=canvas.getBoundingClientRect();
    return [event.clientX-area.left,event.clientY-area.top];
  }
  function pair() {
    const [a,b]=pointers.values();
    return Math.hypot(a[0]-b[0],a[1]-b[1]);
  }
  function move(dx,dy) {
    const width=mode==='globe' ? view.radius*2 : view.mapW;
    lon=wrap(lon-dx/width*(mode==='globe'?180:360));
    lat=clamp(lat+dy/width*(mode==='globe'?180:360),-85,85);
    invalidate();
  }
  canvas.onpointerdown=event=>{
    if(event.button!==0 || !view || pointers.size>=2)return;
    canvas.setPointerCapture(event.pointerId);
    const value=point(event);
    pointers.set(event.pointerId,value);
    gesture=pointers.size===2 ? {moved:true,pinch:pair()} : {moved:false,start:value};
  };
  canvas.onpointermove=event=>{
    if(!pointers.has(event.pointerId))return;
    const last=pointers.get(event.pointerId), value=point(event);
    pointers.set(event.pointerId,value);
    if(pointers.size===2) {
      const distance=pair();
      if(gesture.pinch>4&&distance>4) rescale(distance/gesture.pinch);
      gesture.pinch=distance;
    } else if(gesture.moved || Math.hypot(value[0]-gesture.start[0],value[1]-gesture.start[1])>4) {
      gesture.moved=true;
      move(value[0]-last[0],value[1]-last[1]);
    }
  };
  function release(event) {
    if(!pointers.delete(event.pointerId))return;
    if(pointers.size) { gesture={moved:true}; return; }
    if(event.type==='pointerup' && !gesture.moved) choose(...point(event));
    gesture=null;
  }
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=release;
  canvas.addEventListener('wheel',event=>{
    event.preventDefault();
    rescale(Math.exp(-clamp(event.deltaY,-160,160)*.0018));
  },{passive:false});
  canvas.onkeydown=event=>{
    const directions={ArrowLeft:[32,0],ArrowRight:[-32,0],ArrowUp:[0,32],ArrowDown:[0,-32]};
    if(directions[event.key]){event.preventDefault();move(...directions[event.key]);}
    else if(['+','=','-'].includes(event.key)){event.preventDefault();rescale(event.key==='-'?.8:1.25);}
  };
  function choose(x,y) {
    const marker=markers.find(item=>Math.hypot(item.x-x,item.y-y)<12);
    if(marker) { focus(byCountry.get(marker.city.countryId),marker.city);invalidate();return; }
    const worldPoint=mode==='globe'?globePoint(x,y,view):
      [wrap(lon+(x-view.x)*360/view.mapW),lat-(y-view.y)*180/view.mapH];
    if(!worldPoint||Math.abs(worldPoint[1])>90)return;
    const country=byCode.get(texture.countryAt(...worldPoint));
    if(country && destinationsVisible) location.href=`/destinations/?country=${country.id}`;
    else if(country) {focus(country);invalidate();}
  }
  new ResizeObserver(invalidate).observe(canvas);
  change('globe');
}
