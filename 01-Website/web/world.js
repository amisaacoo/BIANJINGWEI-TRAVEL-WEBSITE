import {atlasTexture, clamp, drawMap, projectMap, wrap} from './atlas-map.js';
import {drawGlobe, globePoint, globeRenderer, projectGlobe} from './globe.js';
import {atlasDetails} from './atlas-details.js';
import {button, flag, mast, node, summary} from './travel-pages.js';

export async function world(root,data, photos, open, site) {
  const response=await fetch('/world-boundaries.json');
  if (!response.ok) throw Error('离线地图数据缺失');
  const {features}=await response.json();
  const byCode=new Map(data.countries.map(country=>[country.code,country]));
  const byCountry=new Map(data.countries.map(country=>[country.id,country]));
  const byCity=new Map(data.cities.map(city=>[city.id,city]));
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const compact=matchMedia('(max-width: 800px)');
  const lowPower=navigator.connection?.saveData || (navigator.deviceMemory || 8)<=2;
  const canvas=node('canvas',{tabindex:'0','aria-label':'旅行地球。拖动或按方向键旋转，滚轮或加减键缩放。'});
  const paint=canvas.getContext('2d');
  const details=atlasDetails(data,open,site);
  const requested=byCountry.get(Number(new URLSearchParams(location.search).get('country')));
  const initial=requested || [...data.countries].sort((a,b)=>b.count-a.count)[0];
  const countryPoints=new Map(data.countries.map(country=>[country.id,lookupCountry(country)]));
  const cityCountries=new Set(data.cities.filter(place=>place.point).map(place=>place.countryId));
  const locations=[
    ...data.cities.filter(place=>place.point).map(place=>({place, country:byCountry.get(place.countryId), point:place.point})),
    ...data.countries.filter(country=>countryPoints.get(country.id)&&!cityCountries.has(country.id))
      .map(country=>({country,point:countryPoints.get(country.id)})),
  ];
  let lon=50, lat=24, zoom=1, mode='globe', frame=0, view, flight, lastTick, velocity;
  let texture, globe, route, selectedCountry, city, selectedPoint;
  let textureKey='';
  let gesture;
  const pointers=new Map();
  const markers=[];
  const globeButton=button('3D 地球',()=>switchMode('globe'),'atlas-control');
  const mapButton=button('二维地图',()=>switchMode('map'),'atlas-control');
  const routeSelect=node('select',{'aria-label':'选择旅行路线'},node('option',{value:''},'查看旅行路线'),
    ...data.trips.filter(trip=>trip.stops.length).map(trip=>node('option',{value:trip.id},trip.title)));
  const citySelect=node('select',{'aria-label':'选择城市'});
  const countryButtons=data.countries.map(country=>{
    const control=button([flag(country.code),country.name].filter(Boolean).join(' '),()=>select(country),'atlas-country');
    control.dataset.country=country.id;
    return control;
  });
  const mapPane=node('section',{class:'atlas-map-pane'},
    node('div',{class:'atlas-stage'},canvas,
      node('div',{class:'atlas-switch'},globeButton,mapButton),
      node('div',{class:'atlas-zoom'},button('缩小',()=>rescale(.8),'atlas-control'),
        button('放大',()=>rescale(1.25),'atlas-control'),button('复位',reset,'atlas-control')),
      node('span',{class:'atlas-source'},'地图资料 · Natural Earth')),
    details.detail, node('div',{class:'atlas-pickers'},node('div',{class:'atlas-countries'},countryButtons),
      node('div',{class:'atlas-pick-row'},citySelect,routeSelect)));
  routeSelect.hidden=routeSelect.options.length<2;
  root.append(node('div',{class:'atlas-intro'},mast('世界足迹','ATLAS'),summary(data.stats)),
    node('div',{class:'atlas-rooms'},mapPane,details.exhibit));

  function lookupCountry(country) {
    const point=data.cities.find(place=>place.countryId===country.id && place.point)?.point;
    if (point) return point;
    const geo=features.find(feature=>(feature.properties.ISO_A2_EH||feature.properties.ISO_A2)===country.code)?.geometry;
    if (!geo) return null;
    const polygons=geo.type==='Polygon'?[geo.coordinates]:geo.coordinates;
    const ring=polygons.reduce((longest,polygon)=>polygon[0].length>longest.length?polygon[0]:longest,[]);
    if (!ring.length) return null;
    const west=Math.min(...ring.map(point=>point[0])), east=Math.max(...ring.map(point=>point[0]));
    const north=Math.max(...ring.map(point=>point[1])), south=Math.min(...ring.map(point=>point[1]));
    return [(west+east)/2,(south+north)/2];
  }

  function select(country, place=null) {
    selectedCountry=country; city=place;
    selectedPoint=place?.point || countryPoints.get(country?.id);
    details.select(country,place,selectedPoint);
    for (const item of countryButtons) item.setAttribute('aria-pressed',String(Number(item.dataset.country)===country?.id));
    const cities=data.cities.filter(value=>value.countryId===country?.id);
    citySelect.replaceChildren(node('option',{value:''},'选择城市'),...cities.map(value=>node('option',{value:value.id},value.name)));
    citySelect.value=place?.id || '';
    citySelect.hidden=!cities.length;
    if (selectedPoint) fly(selectedPoint);
    invalidate();
  }
  citySelect.onchange=()=>select(selectedCountry,byCity.get(Number(citySelect.value)));
  routeSelect.onchange=()=>{
    route=data.trips.find(trip=>String(trip.id)===routeSelect.value);
    if (route) {
      const first=byCity.get(route.stops[0]);
      select(byCountry.get(first?.countryId || route.country_id),first || null);
    }
    invalidate();
  };
  function stop(){ flight=null;velocity=null;lastTick=0; }
  function fly(point) {
    stop();
    const to=[wrap(point[0]),clamp(point[1],-85,85)];
    if (reduced.matches || lowPower || !view) [lon,lat]=to;
    else flight={start:performance.now(),from:[lon,lat],to};
  }
  function reset() {
    stop();lon=50;lat=24;zoom=1;
    route=null;routeSelect.value='';
    select(initial);
  }
  function switchMode(value) {
    stop();mode=value;zoom=1;
    globeButton.setAttribute('aria-pressed',String(mode==='globe'));
    mapButton.setAttribute('aria-pressed',String(mode==='map'));
    invalidate();
  }
  function rescale(amount){zoom=clamp(zoom*amount,.78,2.55);invalidate();}
  function invalidate(){if(!frame) frame=requestAnimationFrame(draw);}
  function draw(now) {
    frame=0;
    const width=canvas.clientWidth,height=canvas.clientHeight;
    if (!width || !height) return;
    const dt=lastTick?Math.min(32,now-lastTick):16;
    lastTick=now;
    if (flight) {
      const t=clamp((now-flight.start)/680,0,1), ease=1-(1-t)**3;
      lon=wrap(flight.from[0]+wrap(flight.to[0]-flight.from[0])*ease);
      lat=flight.from[1]+(flight.to[1]-flight.from[1])*ease;
      if(t===1) flight=null;
    } else if (velocity) {
      move(velocity.x*dt,velocity.y*dt);
      const decay=Math.exp(-dt/145);
      velocity.x*=decay;velocity.y*=decay;
      if(Math.hypot(velocity.x,velocity.y)<.012) velocity=null;
    }
    const scale=Math.min(lowPower?1:2,devicePixelRatio||1);
    if(canvas.width!==Math.round(width*scale)||canvas.height!==Math.round(height*scale)) {
      canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
    }
    paint.setTransform(scale,0,0,scale,0,0);
    const light=document.documentElement.dataset.theme!=='dark';
    const key=`${light}/${selectedCountry?.code || ''}`;
    if(textureKey!==key) {
      texture=atlasTexture(features,byCode,selectedCountry?.code,light);
      globe=globeRenderer(texture);
      textureKey=key;
    }
    const narrow=compact.matches, mapWidth=narrow?width:width*.47;
    view={width,height,x:narrow?width*.49:width*.245,y:height*.504,
          radius:Math.min(mapWidth,height)*(narrow?.37:.414)*zoom,
          mapW:mapWidth*zoom,mapH:mapWidth/2*zoom, mapWidth, lon,lat,light};
    paint.clearRect(0,0,width,height);
    const project=(x,y)=>(mode==='globe'?projectGlobe:projectMap)(x,y,view);
    if(mode==='globe') drawGlobe(paint,globe,view);
    else drawMap(paint,texture,view);
    if(selectedPoint && mode==='globe' && !narrow && details.exhibit.querySelector('.atlas-print-top')) {
      const [x,y,visible]=project(...selectedPoint);
      if(visible && x>=0 && x<width*.62 && y>=0 && y<height) {
        paint.beginPath();
        paint.moveTo(x,y);
        paint.lineTo(width*.73,y);
        const line=paint.createLinearGradient(x,y,width*.73,y);
        line.addColorStop(0,light?'#944a14ba':'#ffae65c9');
        line.addColorStop(1,light?'#944a1422':'#ffae651f');
        paint.strokeStyle=line;paint.lineWidth=1;
        paint.stroke();
      }
    }
    if(mode==='map') {
      paint.save();
      paint.beginPath();paint.rect(0,45,mapWidth,height-87);paint.clip();
    }
    paint.strokeStyle=light?'#875226':'#f7bd76';
    paint.lineWidth=1.65;
    const routeCities=(route?.stops || []).map(id=>byCity.get(id));
    for(let i=1;i<routeCities.length;i++) {
      if (!routeCities[i-1]?.point || !routeCities[i]?.point) continue;
      const [a,b]=routeCities[i-1].point,[c,d]=routeCities[i].point;
      let last=null;
      paint.beginPath();
      for(let j=0;j<=32;j++) {
        const t=j/32, p=project(a+wrap(c-a)*t,b+(d-b)*t);
        if(!p[2]) {last=null;continue;}
        if(last&&Math.abs(p[0]-last[0])<width*.6) paint.lineTo(p[0],p[1]);
        else paint.moveTo(p[0],p[1]);
        last=p;
      }
      paint.stroke();
    }
    markers.length=0;
    for(const location of locations) {
      const [x,y,visible]=project(...location.point);
      const onMap=mode==='map' ? x<=mapWidth && y>=45 && y<=height-42 : x<=width && y>=0 && y<=height;
      if(!visible||x<0||!onMap) continue;
      markers.push({...location,x,y});
      const active=location.point===selectedPoint || route?.stops.includes(location.place?.id);
      paint.beginPath();paint.arc(x,y,active?10:6.8,0,Math.PI*2);
      paint.strokeStyle=active?(light?'#a45722':'#ffc188'):(light?'#a4572285':'#f2a76178');
      paint.lineWidth=active?1.5:1;paint.stroke();
      paint.beginPath();paint.arc(x,y,active?4:2.8,0,Math.PI*2);
      paint.fillStyle=light?'#a45722':active?'#ffd09f':'#ec9c5a';
      paint.fill();
    }
    if(mode==='map') paint.restore();
    if(flight||velocity) invalidate();
    else lastTick=0;
  }
  function move(dx,dy) {
    const w=mode==='globe'?view.radius*2:view.mapW;
    lon=wrap(lon-dx/w*(mode==='globe'?180:360));
    lat=clamp(lat+dy/w*(mode==='globe'?180:360),-85,85);
  }
  function point(event) {
    const box=canvas.getBoundingClientRect();
    return [event.clientX-box.left,event.clientY-box.top];
  }
  const separation=()=>{
    const [a,b]=pointers.values();
    return Math.hypot(a[0]-b[0],a[1]-b[1]);
  };
  canvas.onpointerdown=event=>{
    if(event.button!==0||!view||pointers.size>=2)return;
    stop();
    canvas.setPointerCapture(event.pointerId);
    const pos=point(event);
    pointers.set(event.pointerId,pos);
    gesture=pointers.size===2?{moved:true,pinch:separation()}:
      {moved:false,start:pos,time:event.timeStamp,vx:0,vy:0};
  };
  canvas.onpointermove=event=>{
    if(!pointers.has(event.pointerId))return;
    const last=pointers.get(event.pointerId),pos=point(event);
    pointers.set(event.pointerId,pos);
    if(pointers.size===2) {
      const distance=separation();
      if(distance>4&&gesture.pinch>4)rescale(distance/gesture.pinch);
      gesture.pinch=distance;
    } else if(gesture.moved||Math.hypot(pos[0]-gesture.start[0],pos[1]-gesture.start[1])>4) {
      const dx=pos[0]-last[0],dy=pos[1]-last[1],dt=Math.max(8,event.timeStamp-gesture.time);
      gesture={...gesture,moved:true,time:event.timeStamp,vx:clamp(dx/dt,-2,2),vy:clamp(dy/dt,-2,2)};
      move(dx,dy);invalidate();
    }
  };
  function release(event) {
    if(!pointers.delete(event.pointerId))return;
    if(pointers.size) {gesture={moved:true,time:event.timeStamp,vx:0,vy:0};return;}
    if(event.type==='pointerup') {
      if(!gesture.moved) choose(...point(event));
      else if(!reduced.matches&&!lowPower&&event.timeStamp-gesture.time<95)
        velocity={x:gesture.vx,y:gesture.vy};
    }
    gesture=null;
    invalidate();
  }
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=release;
  canvas.addEventListener('wheel',event=>{
    event.preventDefault();stop();rescale(Math.exp(-clamp(event.deltaY,-160,160)*.0018));
  },{passive:false});
  canvas.onkeydown=event=>{
    const keys={ArrowLeft:[26,0],ArrowRight:[-26,0],ArrowUp:[0,26],ArrowDown:[0,-26]};
    if(keys[event.key]&&view){event.preventDefault();stop();move(...keys[event.key]);invalidate();}
    else if(['+','=','-'].includes(event.key)){event.preventDefault();rescale(event.key==='-'?.8:1.25);}
  };
  function choose(x,y) {
    const marker=markers.map(item=>[item,Math.hypot(item.x-x,item.y-y)])
      .filter(([,distance])=>distance<13).sort((a,b)=>a[1]-b[1])[0]?.[0];
    if(marker){select(marker.country,marker.place);return;}
    if(mode==='map' && (x>view.mapWidth || y<45 || y>view.height-42)) return;
    const pos=mode==='globe'?globePoint(x,y,view):[wrap(lon+(x-view.x)*360/view.mapW),lat-(y-view.y)*180/view.mapH];
    if(pos&&Math.abs(pos[1])<=90) {
      const country=byCode.get(texture.countryAt(...pos));
      if(country)select(country);
    }
  }
  new ResizeObserver(invalidate).observe(canvas);
  new MutationObserver(invalidate).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  switchMode(lowPower?'map':'globe');
  select(initial);
}
