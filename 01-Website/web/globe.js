import { clamp, RAD, wrap } from './atlas-map.js';

export function globeRenderer(texture) {
  const size = 380;
  const pixels = new Float32Array(size * size * 4);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const output = ctx.createImageData(size,size);
  const {width,height} = texture.canvas;
  for (let y=0;y<size;y++) {
    for (let x=0;x<size;x++) {
      const nx = (x+.5)/size*2-1, ny = 1-(y+.5)/size*2;
      const altitude = 1-nx*nx-ny*ny;
      const i = (y*size+x)*4;
      pixels[i+2] = altitude>0 ? Math.sqrt(altitude) : -1;
      if (altitude<=0) continue;
      pixels[i] = nx;
      pixels[i+1] = ny;
      pixels[i+3] = clamp(.59+(pixels[i+2]*.86-nx*.34+ny*.24)*.46,.33,1.08);
    }
  }
  let lastLon, lastLat;
  function render(view) {
    if (lastLon===view.lon && lastLat===view.lat) return canvas;
    lastLon=view.lon; lastLat=view.lat;
    const cp = Math.cos(view.lat*RAD), sp = Math.sin(view.lat*RAD), shift = (view.lon+180)/360;
    const dst = output.data, src = texture.pixels;
    for (let i=0;i<pixels.length;i+=4) {
      const z = pixels[i+2];
      if (z<0) continue;
      const x = pixels[i], y = pixels[i+1], light = pixels[i+3];
      const u = shift + Math.atan2(x,z*cp-y*sp)/(2*Math.PI);
      const v = .5-Math.asin(clamp(y*cp+z*sp,-1,1))/Math.PI;
      const col = Math.floor((u-Math.floor(u))*width);
      const row = Math.min(height-1,Math.floor(v*height));
      const at = (row*width+col)*4;
      dst[i] = src[at]*light;
      dst[i+1] = src[at+1]*light;
      dst[i+2] = src[at+2]*light;
      dst[i+3] = 255;
    }
    ctx.putImageData(output,0,0);
    return canvas;
  }
  return render;
}

export function projectGlobe(lon,lat,view) {
  const longitude = wrap(lon-view.lon)*RAD, latitude = lat*RAD, pitch = view.lat*RAD;
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cosLat = Math.cos(latitude);
  const radial = Math.cos(longitude)*cosLat, height = Math.sin(latitude);
  return [view.x+view.radius*Math.sin(longitude)*cosLat,
    view.y-view.radius*(height*cp-radial*sp), height*sp+radial*cp >= 0];
}

export function globePoint(screenX,screenY,view) {
  const x = (screenX-view.x)/view.radius, y = (view.y-screenY)/view.radius;
  if (x*x+y*y>1) return null;
  const z = Math.sqrt(1-x*x-y*y), pitch = view.lat*RAD;
  return [wrap(view.lon+Math.atan2(x,z*Math.cos(pitch)-y*Math.sin(pitch))/RAD),
    Math.asin(clamp(y*Math.cos(pitch)+z*Math.sin(pitch),-1,1))/RAD];
}

export function drawGlobe(ctx, globe, view) {
  const {x,y,radius,light}=view;
  const orbit = (from,to,ink)=>{
    ctx.strokeStyle=ink;
    ctx.lineWidth=1;
    for (const length of [1.25,1.43,1.60]) {
      ctx.beginPath();
      ctx.ellipse(x+radius*.07,y,radius*length,radius*(length*.27),.34,from,to);
      ctx.stroke();
    }
  };
  orbit(Math.PI,2*Math.PI,light?'#4b3f3130':'#cebfaa38');
  ctx.drawImage(globe(view),x-radius,y-radius,radius*2,radius*2);
  ctx.beginPath();
  ctx.arc(x,y,radius,0,Math.PI*2);
  ctx.strokeStyle=light?'#786a5655':'#c2b19a39';
  ctx.lineWidth=1;
  ctx.stroke();
  orbit(0,Math.PI,light?'#66554052':'#cebfaa42');
}
