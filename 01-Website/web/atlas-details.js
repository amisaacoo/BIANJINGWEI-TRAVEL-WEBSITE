import {button, flag, link, node} from './travel-pages.js';

export function atlasDetails(data, open, site) {
  const detail = node('section',{class:'atlas-details','aria-live':'polite'});
  const exhibit = node('section',{class:'atlas-exhibit','aria-label':'精选摄影'});
  const destinations = site.navigation.some(entry => entry.key === 'destinations');
  let selected;
  let location;
  let photos = [];
  let current = 0;

  function card(className, photo, isTop = false) {
    const image = node('img', {src:isTop ? photo.medium : photo.thumb, alt:isTop ? photo.title : '', decoding:'async'});
    if (!isTop) return node('div',{class:className,'aria-hidden':'true'},image);
    const item = button('',()=>open(photo,photos,item),className);
    item.setAttribute('aria-label',`高清查看 ${photo.title}`);
    item.append(image,node('span',{class:'atlas-photo-open','aria-hidden':'true'},'↗'));
    return item;
  }

  function shift(amount) {
    current = (current + amount + photos.length) % photos.length;
    renderPrints(amount < 0 ? 'previous' : 'next');
  }
  function renderPrints(focus = '') {
    const photo = photos[current];
    const label = node('header',{class:'atlas-exhibit-heading'},
      node('span',{},'精选摄影'),node('span',{},photo ? `${String(current+1).padStart(2,'0')} / ${String(photos.length).padStart(2,'0')}` : ''));
    if (!photo) {
      exhibit.replaceChildren(label,node('p',{class:'atlas-no-prints'},selected?'这个地点暂无公开照片。':'等待第一条公开的旅行记录。'));
      return;
    }
    const previous = button('←',()=>shift(-1),'atlas-print-nav');
    const next = button('→',()=>shift(1),'atlas-print-nav');
    previous.setAttribute('aria-label','上一张精选');
    next.setAttribute('aria-label','下一张精选');
    previous.disabled = next.disabled = photos.length < 2;
    const stack = node('div',{class:'atlas-prints'});
    exhibit.style.setProperty('--print-ratio',photo.width / photo.height);
    if (focus) stack.classList.add('is-changing');
    if (photos.length>2) stack.append(card('atlas-print atlas-print-back',photos[(current+2)%photos.length]));
    if (photos.length>1) stack.append(card('atlas-print atlas-print-middle',photos[(current+1)%photos.length]));
    stack.append(card('atlas-print atlas-print-top',photo,true));
    const caption = node('div',{class:'atlas-caption'},node('div',{},node('strong',{},photo.title),
       node('span',{},[photo.city || photo.place,photo.date].filter(Boolean).join(' · '))),
       node('div',{class:'atlas-print-controls'},previous,next));
    exhibit.replaceChildren(label,stack,caption);
    if (focus) (focus==='previous'?previous:next).focus({preventScroll:true});
  }
  return {
    detail, exhibit,
    select(country, city, point) {
      selected=country; location=city; current=0;
      photos=city?.featured?.length ? city.featured : country?.featured || [];
      if (!country) {
        detail.replaceChildren();
        renderPrints();
        return;
      }
      const visits=data.trips.filter(trip=>trip.country_id===country.id);
      const date=visits.map(trip=>[trip.start_date,trip.end_date].filter(Boolean).join(' 至 ')).find(Boolean)
        || [country.dates[0],country.dates.at(-1)].filter((day,i,list)=>day && list.indexOf(day)===i).join(' 至 ');
      const coordinates = city?.point || point;
      const coordText=coordinates ? `${Math.abs(coordinates[1]).toFixed(2)}° ${coordinates[1]<0?'S':'N'}  /  ${Math.abs(coordinates[0]).toFixed(2)}° ${coordinates[0]<0?'W':'E'}`:'';
      const label=location?.name || country.name;
      const heading=node('div',{class:'atlas-location-heading'},node('h2',{},label),
        node('span',{},flag(country.code)));
      const metadata=node('p',{class:'atlas-meta'},[location ? country.name : '',coordText,date,
        visits.length ? `${visits.length} 次旅行` : ''].filter(Boolean).join(' · '));
      const intro=location?.description || country.description;
      const links=node('div',{class:'atlas-links'});
      if (destinations) links.append(link('进入国家档案 ↗',`/destinations/?country=${country.id}`,'atlas-link'));
      for (const story of country.stories || []) links.append(link(story.title,`/stories/?story=${story.id}`,'atlas-link'));
      for (const book of country.photobooks || []) links.append(link(`画册 · ${book.title}`,`/photobooks/?book=${book.id}`,'atlas-link'));
      detail.replaceChildren(heading,metadata);
      if (intro) detail.append(node('p',{class:'atlas-intro-text'},intro));
      if (links.children.length) detail.append(links);
      renderPrints();
    },
  };
}
