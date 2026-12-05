export function attachViewer(currentPhotos, onClose) {
  const byId = id => document.getElementById(id);
  const viewer = byId('viewer');
  const viewerFrame = byId('viewer-frame');
  let activePhoto = null;
  let imageRequest = 0;
  function showPhoto(photo) {
    activePhoto = photo;
    const photos = currentPhotos();
    const number = photos.indexOf(photo) + 1;
    byId('viewer-index').textContent = `${String(number).padStart(2, '0')} / ${String(photos.length).padStart(2, '0')}`;
    byId('viewer-title').textContent = photo.title;
    const place = [photo.country, photo.city, photo.place].filter(Boolean).join(' · ');
    byId('viewer-meta').textContent = `${place || '地点待确认'}  /  ${photo.date || '拍摄日期待确认'}`;
    byId('viewer-description').textContent = photo.description;
    byId('previous').disabled = byId('next').disabled = photos.length < 2;
    const visible = byId('viewer-image');
    const error = byId('viewer-error');
    visible.alt = photo.title;
    visible.src = photo.thumb;
    error.hidden = true;
    const request = ++imageRequest;
    const full = new Image();
    full.src = photo.detail;
    full.decode().then(() => {
      if (request !== imageRequest) return;
      full.id = visible.id;
      full.alt = photo.title;
      visible.replaceWith(full);
    }).catch(() => {
      if (request === imageRequest) error.hidden = false;
    });
  }
  function stepPhoto(step) {
    const photos = currentPhotos();
    if (photos.length > 1 && activePhoto) {
      showPhoto(photos[(photos.indexOf(activePhoto) + step + photos.length) % photos.length]);
    }
  }
  byId('previous').onclick = () => stepPhoto(-1);
  byId('next').onclick = () => stepPhoto(1);
  byId('viewer-close').onclick = () => viewer.close();
  viewer.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      stepPhoto(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });
  viewer.addEventListener('close', () => {
    if (viewer.open) return;
    imageRequest++;
    byId('viewer-image').removeAttribute('src');
    activePhoto = null;
    onClose();
  });
  let swipeX = null;
  viewerFrame.addEventListener('touchstart', event => { swipeX = event.touches.length === 1 ? event.touches[0].clientX : null; }, { passive: true });
  viewerFrame.addEventListener('touchend', event => {
    if (swipeX === null) return;
    const distance = event.changedTouches[0].clientX - swipeX;
    if (Math.abs(distance) > 55) stepPhoto(distance < 0 ? 1 : -1);
    swipeX = null;
  }, { passive: true });
  byId('fullscreen').onclick = async () => {
    try { await viewerFrame.requestFullscreen(); }
    catch { byId('fullscreen').hidden = true; }
  };


  function open(photo) {
    byId('fullscreen').hidden = !document.fullscreenEnabled || !viewerFrame.requestFullscreen;
    showPhoto(photo);
    viewer.showModal();
    byId('viewer-close').focus();
  }
  return {open};
}
