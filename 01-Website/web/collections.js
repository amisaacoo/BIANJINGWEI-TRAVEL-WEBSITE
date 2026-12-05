import './ui.js';
import { loadSite, watchArchiveChange } from './site.js';

const mode = location.pathname.split('/')[1];
const byId = id => document.getElementById(id);
const label = mode === 'albums' ? '旅行相册' : '旅行故事';
const content = byId('content');
byId('title').textContent = label;
let selected = [];
let position = 0;
let items = new Map();
const dialog = byId('picture');

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function thumbnail(url) {
  const image = element('img');
  image.src = url;
  image.alt = '';
  image.loading = 'lazy';
  return image;
}

function picture() {
  const photo = items.get(selected[position]);
  const image = byId('photo');
  image.src = photo.medium;
  image.alt = photo.title;
  byId('picture-index').textContent = `${position + 1} / ${selected.length}`;
  byId('caption').textContent = photo.title;
  byId('metadata').textContent = [photo.country, photo.city, photo.place, photo.date].filter(Boolean).join(' · ');
  const full = new Image();
  full.src = photo.detail;
  full.decode().then(() => {
    if (dialog.open && selected[position] === photo.id) image.src = full.src;
  }).catch(() => {});
}
function step(by) {
  position = (position + by + selected.length) % selected.length;
  picture();
}
byId('previous').onclick = () => step(-1);
byId('next').onclick = () => step(1);
byId('close').onclick = () => dialog.close();
dialog.addEventListener('close', () => byId('photo').removeAttribute('src'));
dialog.addEventListener('keydown', event => {
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') step(event.key === 'ArrowLeft' ? -1 : 1);
});

function albumCards(data, current) {
  if (!current) {
    return data.map(album => {
      const card = element('a', '', 'collection-card');
      card.href = `?album=${album.id}`;
      card.append(thumbnail(album.cover), element('h2', album.title), element('p', `${album.photos.length} 张照片`));
      return card;
    });
  }
  byId('title').textContent = current.title;
  byId('summary').textContent = current.description;
  return current.photos.map((id, index) => {
    const photo = items.get(id);
    const button = element('button', '', 'collection-card');
    button.type = 'button';
    button.append(thumbnail(photo.thumb), element('p', photo.title));
    button.onclick = () => {
      selected = current.photos;
      position = index;
      dialog.showModal();
      picture();
    };
    return button;
  });
}

function articleCards(stories, albums, navigation, locations, relatedBooks) {
  const requested = Number(new URLSearchParams(location.search).get('story'));
  const story = stories.find(entry => entry.id === requested);
  if (!story) {
    return stories.map(entry => {
      const card = element('a', '', 'collection-card story-card');
      card.href = `?story=${entry.id}`;
      if (entry.photo) card.append(thumbnail(entry.photo));
      card.append(element('h2', entry.title), element('p', [entry.country, entry.city].filter(Boolean).join(' · ')));
      return card;
    });
  }
  content.classList.add('articles');
  byId('title').textContent = story.title;
  byId('summary').textContent = [story.country, story.city].filter(Boolean).join(' · ');
  const article = element('article');
  const back = element('a', '返回故事目录');
  back.href = '/stories/';
  article.append(back);
  if (story.photo) article.append(thumbnail(story.photo));
  for (const paragraph of story.body.split(/\n\s*\n/)) {
    if (paragraph.trim()) article.append(element('p', paragraph));
  }
  if (story.video_url) {
    const link = element('a', '观看关联视频');
    link.rel = 'noopener noreferrer';
    link.href = story.video_url;
    article.append(link);
  }
  const album = albums.find(entry => entry.id === story.album_id);
  if (album) {
    const link = element('a', album.title);
    link.href = `/albums/?album=${album.id}`;
    article.append(link);
  }
  if (navigation.some(item=>item.key==='destinations')) {
    for (const countryId of story.country_ids || []) {
      const region = locations.find(item=>item.id===countryId);
      if (!region) continue;
      const back = element('a', region.name+'档案');
      back.href = `/destinations/?country=${countryId}${story.album_id ? '&album='+story.album_id : ''}`;
      article.append(back);
    }
  }
  for (const book of relatedBooks[story.id] || []) {
    const link=element('a',`画册 · ${book.title}`);
    link.href=`/photobooks/?book=${book.id}`;
    article.append(link);
  }
  return [article];
}

try {
  const [site, data, photos, travel] = await Promise.all([
    loadSite(mode), fetch('/collections.json').then(response => response.json()),
    fetch('/media/catalog.json').then(response => response.json()),
    mode === 'stories' ? fetch('/travel.json').then(response=>response.json()) : null,
  ]);
  items = new Map(photos.map(photo => [photo.id, photo]));
  const id = Number(new URLSearchParams(location.search).get('album'));
  const cards = mode === 'albums' ? albumCards(data.albums, data.albums.find(album => album.id === id)) :
    articleCards(data.stories, data.albums, site.navigation, travel?.countries || [], travel?.storyPhotobooks || {});
  if (cards.length) content.replaceChildren(...cards);
  else byId('summary').textContent = `这里还没有公开的${label}。`;
} catch {
  byId('summary').textContent = '暂时无法读取档案，请重新打开此页。';
}

let pending = false;
watchArchiveChange(() => {
  if (dialog.open) pending = true;
  else location.reload();
});
dialog.addEventListener('close', () => { if (pending) location.reload(); });
