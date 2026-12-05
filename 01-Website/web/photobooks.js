import './ui.js';
import {loadSite,watchArchiveChange} from './site.js';
import {node,link} from './travel-pages.js';
import {makeCover} from './book-pages.js';
import {bookReader} from './book-reader.js';
import {attachViewer} from './viewer.js';

const root=document.getElementById('book-site');
const id=new URLSearchParams(location.search).get('book');
let assets=[], focus, pending=false;
const viewer=attachViewer(()=>assets,()=>{if(pending) location.reload();else focus?.focus();});
const open=(image,group,trigger)=>{assets=group;focus=trigger;viewer.open(image);};
async function read(url) {
  const data=await fetch(url);
  if(!data.ok) throw Error(data.status===404?'这本画册当前无法浏览。':'画册暂时无法读取，请刷新后重试。');
  return data.json();
}
function sampleTag(book) {
  return book.sample ? node('span',{class:'book-sample'},'预览样册') : null;
}
function shelf(books) {
  const header=node('header',{class:'book-shelf-title'},
    node('div',{class:'book-eyebrow'},'PHOTOBOOKS'),
    node('h1',{},'旅行画册'),
    node('span',{class:'book-count'},`${books.length} 册`));
  const shelfList=node('ul',{class:'book-shelf'});
  for (const book of books) {
    const card=link('',`?book=${book.id}`,'shelf-volume');
    card.append(makeCover(book,false,true),node('span',{class:'shelf-note'},[book.travel_date,`${book.page_count} 页`].filter(Boolean).join(' · ')),sampleTag(book));
    const note=books.length===1 ? node('div',{class:'shelf-volume-notes'},
      node('p',{class:'book-eyebrow'},[book.theme,book.places.join(' / ')].filter(Boolean).join(' · ')),
      node('h2',{},book.title),
      book.introduction ? node('p',{},book.introduction) : null,
      link('翻阅画册 ↗',`?book=${book.id}`,'book-back-link')) : null;
    shelfList.append(node('li',{},card,note));
  }
  root.replaceChildren(header,books.length?shelfList:node('p',{class:'shelf-empty'},'这里还没有公开的旅行画册。'));
}
function reader(book, site, travel, collections) {
  document.title=`${book.title} · ${site.brand.title}`;
  const entries=[];
  if(site.navigation.some(item=>item.key==='destinations')) {
    for(const id of book.links.countries) {
      const country=travel.countries.find(item=>item.id===id);
      if(country) entries.push(link(country.name,`/destinations/?country=${id}`,'book-related-link'));
    }
  }
  for(const id of book.links.stories) {
    const story=collections.stories.find(item=>item.id===id);
    if(story) entries.push(link(story.title,`/stories/?story=${id}`,'book-related-link'));
  }
  const details=node('header',{class:'book-reader-title'},
    link('← 旅行画册','/photobooks/','book-back-link'),
    node('div',{class:'book-eyebrow'},[book.english,book.theme].filter(Boolean).join(' · ')),
    node('h1',{},book.title,sampleTag(book)),
    node('p',{},[book.subtitle,book.places.join(' / '),book.travel_date].filter(Boolean).join(' · ')));
  const slot=node('section',{class:'book-reader-slot'});
  const notes=node('section',{class:'book-reader-notes'},book.introduction?node('p',{},book.introduction):null,
    entries.length?node('nav',{'aria-label':'相关旅行内容'},...entries):null);
  root.replaceChildren(details,slot,notes);
  bookReader(slot,book,open);
}
try {
  const data=await Promise.all([loadSite('photobooks'),read(id?`/photobooks/${encodeURIComponent(id)}.json`:'/photobooks.json'),
    id?read('/travel.json'):null,id?read('/collections.json'):null]);
  if(id) reader(data[1],data[0],data[2],data[3]); else shelf(data[1]);
} catch(error) {
  root.replaceChildren(link('← 旅行画册','/photobooks/','book-back-link'),node('p',{role:'status'},error.message));
}
watchArchiveChange(()=>{if(document.getElementById('viewer').open)pending=true;else location.reload();});
