// Each depth has its own lattice. Offset the anchors so rows never line up across depths.
const desktop = [
  { stepX: 260, stepY: 224, size: 155, fill: .53 },
  { stepX: 363, stepY: 282, size: 217, fill: .77 },
  { stepX: 506, stepY: 363, size: 303, fill: .90 },
];
const phone = [
  { stepX: 118, stepY: 171, size: 90, fill: .53 },
  { stepX: 183, stepY: 204, size: 151, fill: .79 },
  { stepX: 246, stepY: 244, size: 196, fill: .89 },
];
const wrap = (value, size) => ((value % size) + size) % size;
const smooth = value => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};

export const TOUR_START = 4.36;
export const TOUR_RATE = .00034;

// New planes enter independently at the far end; an old plane leaves only after fading.
export function tourPlanes(travel, compact) {
  const head = Math.floor(travel);
  return Array.from({length:5}, (_,slot) => {
    const serial = head - 4 + slot;
    const age = (travel - serial) / 5;
    const variant = wrap(serial + 2, 3);
    return {
      serial, variant, slot:wrap(serial, 5),
      factor: 1 / (1.92 - age * (compact ? 1.48 : 1.55)),
      opacity: smooth(age / .18) * smooth((1 - age) / .104) * (.57 + .43 * smooth(age / .75)),
      drift: age - .5,
    };
  });
}

export function projectPlane(pose, plane, width, height) {
  const horizonX = width * (.52 + .07 * Math.sin(plane.serial * 1.27));
  const horizonY = height * (.49 + .08 * Math.cos(plane.serial * 1.83));
  return {
    x: horizonX + (pose.x - horizonX) * plane.factor - width * .055 * plane.drift,
    y: horizonY + (pose.y - horizonY) * plane.factor + height * .03 * plane.drift,
    scale: pose.scale * plane.factor,
  };
}

function ringIndex(column, row) {
  const radius = Math.max(Math.abs(column), Math.abs(row));
  if (!radius) return 0;
  const side = 2 * radius;
  let offset;
  if (row === -radius && column < radius) offset = column + radius;
  else if (column === radius && row < radius) offset = side + row + radius;
  else if (row === radius && column > -radius) offset = 2 * side + radius - column;
  else offset = 3 * side + radius - row;
  return (side - 1) ** 2 + offset;
}

function cellHash(column, row, serial) {
  let value = Math.imul(column, 0x45d9f3b) ^ Math.imul(row, 0x119de1f3) ^ Math.imul(serial + 1, 0x27d4eb2d);
  value = Math.imul(value ^ value >>> 15, 0x119de1f3);
  return (value ^ value >>> 14) >>> 0;
}

export function createLayout(mobile) {
  const layers = mobile ? phone : desktop;
  return {
    width: mobile ? 414 : 1440,
    height: 790,
    visible(photos, bounds, plane, limit, densityScale = 1) {
      const cards = [];
      const total = photos.length;
      if (!total) return cards;
      const {variant,serial} = plane;
      const {stepX, stepY, size, fill} = layers[variant];
      const density = fill * densityScale * (total <= 3 ? .60 : total <= 12 ? .82 : 1);
      const originX = stepX * (.25 + wrap(serial,7) * .103);
      const originY = stepY * (.31 + wrap(serial,5) * .116);
      const {left, top, right, bottom} = bounds;
      const reachX = size / 2 + stepX * .27;
      const reachY = size / 2 + stepY * .27;
      const centerX = (left + right) / 2, centerY = (top + bottom) / 2;
      for (let row = Math.ceil((top - originY - reachY) / stepY); row <= Math.floor((bottom - originY + reachY) / stepY); row++) {
        for (let col = Math.ceil((left - originX - reachX) / stepX); col <= Math.floor((right - originX + reachX) / stepX); col++) {
          const hash = cellHash(col, row, serial);
          if (hash % 100 >= 100 * density) continue;
          const index = total <= 18 ? col + row * 3 + serial * 5 : ringIndex(col, row) * 3 + serial * 13;
          const photo = photos[wrap(index,total)];
          const factor = size * (.56 + ((hash >>> 8) % 45) / 100) / Math.max(photo.width, photo.height);
          const w = photo.width * factor, h = photo.height * factor;
          const cx = originX + col * stepX + (((hash >>> 16) & 255) / 255 - .5) * stepX * .52;
          const cy = originY + row * stepY + (((hash >>> 24) & 255) / 255 - .5) * stepY * .52;
          const x = cx - w / 2, y = cy - h / 2;
          if (x + w >= left && x <= right && y + h >= top && y <= bottom) {
            cards.push({key:`${serial}/${col}/${row}`,photo,x,y,w,h,serial,
              distance: Math.max(0, Math.abs(cx-centerX)-w/2) ** 2 + Math.max(0, Math.abs(cy-centerY)-h/2) ** 2});
          }
        }
      }
      if (cards.length <= limit) return cards;
      return cards.sort((a,b)=>a.distance-b.distance || a.y-b.y || a.x-b.x).slice(0,limit);
    },
  };
}
