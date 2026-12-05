export const RAD = Math.PI / 180;
export const wrap = value => ((value + 180) % 360 + 360) % 360 - 180;
export const clamp = (value, min, max) => Math.min(max, Math.max(value, min));
const tx = lon => (lon + 180) / 360;
const ty = lat => (90 - lat) / 180;

export function atlasTexture(features, visited, active, light) {
  const canvas = document.createElement('canvas');
  canvas.width = 1440;
  canvas.height = 720;
  const paint = canvas.getContext('2d', {willReadFrequently:true});
  const pick = document.createElement('canvas');
  pick.width = canvas.width;
  pick.height = canvas.height;
  const hit = pick.getContext('2d', {willReadFrequently:true});
  const colors = new Map();
  const shapes = [];
  paint.fillStyle = light ? '#d2cbc0' : '#20201f';
  paint.fillRect(0,0,canvas.width,canvas.height);
  for (const feature of features) {
    const {geometry,properties} = feature;
    if (!geometry || !['Polygon','MultiPolygon'].includes(geometry.type)) continue;
    const code = properties.ISO_A2_EH || properties.ISO_A2;
    const value = new Path2D();
    for (const polygon of geometry.type==='Polygon' ? [geometry.coordinates] : geometry.coordinates) {
      for (const ring of polygon) {
        ring.forEach(([lon,lat],i)=>value[i ? 'lineTo' : 'moveTo'](tx(lon)*canvas.width,ty(lat)*canvas.height));
        value.closePath();
      }
    }
    const selected = visited.has(code);
    paint.fillStyle = selected ? (code===active?(light?'#bd8854':'#98633d'):(light?'#c8a781':'#72543e'))
      : (light?'#a9a293':'#41403e');
    paint.fill(value,'evenodd');
    paint.strokeStyle = selected ? (light?'#88502d':'#8e694c') : (light?'#918878':'#32312f');
    paint.lineWidth = .75;
    paint.stroke(value);
    if (selected) {
      if (!colors.has(code)) colors.set(code, colors.size+1);
      const id = colors.get(code);
      hit.fillStyle = `rgb(${id % 256}, ${Math.floor(id / 256)}, 0)`;
      hit.fill(value,'evenodd');
      shapes.push([code,value]);
    }
  }
  paint.lineWidth = .6;
  paint.strokeStyle = light ? '#4c433127' : '#b3a58d2b';
  paint.beginPath();
  for(let lon=-180;lon<180;lon+=30) {
    const x = tx(lon)*canvas.width;
    paint.moveTo(x,0); paint.lineTo(x,canvas.height);
  }
  for(let lat=-60;lat<=60;lat+=30) {
    const y = ty(lat)*canvas.height;
    paint.moveTo(0,y); paint.lineTo(canvas.width,y);
  }
  paint.stroke();
  function countryAt(lon,lat) {
    const x = clamp(Math.floor(tx(wrap(lon))*pick.width),0,pick.width-1);
    const y = clamp(Math.floor(ty(lat)*pick.height),0,pick.height-1);
    const pixel = hit.getImageData(x,y,1,1).data;
    if (!pixel[3]) return null;
    return shapes.find(([,shape])=>hit.isPointInPath(shape,x+.5,y+.5,'evenodd'))?.[0] || null;
  }
  return {canvas, countryAt, pixels:paint.getImageData(0,0,canvas.width,canvas.height).data};
}

export function projectMap(lon,lat, view) {
  const x = (wrap(lon - view.lon)/360)*view.mapW;
  const y = (view.lat-lat)/180*view.mapH;
  return [view.x+x,view.y+y,true];
}

export function drawMap(ctx, texture, view) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0,45,view.mapWidth,view.height-87);
  ctx.clip();
  const left = view.x-view.mapW/2-view.lon/360*view.mapW;
  const top = view.y-view.mapH/2+view.lat/180*view.mapH;
  for (let shift=-2;shift<=2;shift++) ctx.drawImage(texture.canvas,left+shift*view.mapW,top,view.mapW,view.mapH);
  ctx.restore();
}
