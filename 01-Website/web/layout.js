const desktopSlots = [
  [545, 109, 294, 392], [924, 63, 196, 262], [92, 423, 336, 252], [1181, 190, 168, 168],
  [921, 410, 201, 268], [1173, 481, 206, 206], [471, 552, 154, 205], [676, 562, 164, 164],
];
const mobileSlots = [
  [31, 292, 199, 265], [253, 249, 129, 172], [32, 623, 194, 146], [249, 467, 139, 139],
  [242, 656, 147, 196], [27, 829, 155, 155], [211, 914, 127, 170], [38, 1044, 136, 136],
];

function tileIndex(column, row) {
  const x = column < 0 ? -2 * column - 1 : 2 * column;
  const y = row < 0 ? -2 * row - 1 : 2 * row;
  return (x + y) * (x + y + 1) / 2 + y;
}

export function createLayout(mobile) {
  const slots = mobile ? mobileSlots : desktopSlots;
  const width = mobile ? 414 : 1440;
  const height = mobile ? 1230 : 790;
  return {
    width,
    height,
    visible(photos, bounds) {
      const cards = [];
      if (!photos.length) return cards;
      for (let row = Math.floor(bounds.top / height); row <= Math.floor(bounds.bottom / height); row++) {
        for (let column = Math.floor(bounds.left / width); column <= Math.floor(bounds.right / width); column++) {
          const start = tileIndex(column, row) * slots.length;
          for (let i = 0; i < Math.min(slots.length, photos.length); i++) {
            const photo = photos[(start + i) % photos.length];
            const [slotX, slotY, slotWidth, slotHeight] = slots[i];
            const scale = Math.min(slotWidth / photo.width, slotHeight / photo.height);
            const w = photo.width * scale;
            const h = photo.height * scale;
            const x = column * width + slotX + (slotWidth - w) / 2;
            const y = row * height + slotY + (slotHeight - h) / 2;
            if (x + w >= bounds.left && x <= bounds.right && y + h + 23 >= bounds.top && y <= bounds.bottom) {
              cards.push({ key: `${column}/${row}/${i}`, photo, x, y, w, h });
            }
          }
        }
      }
      return cards;
    },
  };
}
