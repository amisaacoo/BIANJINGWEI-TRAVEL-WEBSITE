export const galleryOrders = [
  ['archive','照片库顺序'],
  ['oldest','拍摄日期 · 从早到晚'],
  ['recent','拍摄日期 · 从晚到早'],
  ['manual','手动编排'],
];

export function orderGalleryPhotos(photos, mode, ids = []) {
  if (mode === 'manual') {
    const ranks = new Map(ids.map((id,index)=>[id,index]));
    return [...photos].sort((a,b)=>(ranks.get(a.id) ?? ids.length)-(ranks.get(b.id) ?? ids.length));
  }
  if (mode === 'oldest' || mode === 'recent') {
    const direction = mode === 'oldest' ? 1 : -1;
    return [...photos].sort((a,b)=>a.date&&b.date
      ? a.date.localeCompare(b.date)*direction
      : Number(Boolean(b.date))-Number(Boolean(a.date)));
  }
  return photos;
}
