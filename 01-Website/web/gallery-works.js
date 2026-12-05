import {button, link, node} from './travel-pages.js';
import {mosaicView} from './mosaic-view.js';

const control = (label, action) => button(label, action, 'gallery-control');

function showStatus(host, message) {
  host.replaceChildren(node('p',{role:'status',class:'gallery-work-status'},message));
}

async function getJSON(url, signal) {
  const response = await fetch(url,{signal});
  if (!response.ok) throw Error('作品暂时无法读取，请关闭后重试。');
  return response.json();
}

export function galleryWorkShortcuts(root, country, remember, openPhoto, available = ['stories','mosaic']) {
  const enabled = new Set(available);
  if (!enabled.has('stories') && !enabled.has('mosaic')) return null;
  const title = node('h2',{id:'gallery-work-heading'});
  const label = node('span',{class:'gallery-work-label'});
  const close = control('关闭',()=>dialog.close());
  const dialog = node('dialog',{class:'gallery-work-dialog','aria-labelledby':title.id});
  const contents = node('div',{class:'gallery-work-body'});
  dialog.append(node('header',{},node('div',{},label,title),close),contents);
  root.append(dialog);
  let request, unmount, restore;

  dialog.addEventListener('close',()=>{
    if (dialog.open) return;
    request?.abort();
    unmount?.();
    unmount = null;
    contents.replaceChildren();
    restore?.();
  });

  async function open(kind, trigger) {
    const mosaic = kind === 'mosaic';
    const labelText = mosaic ? '影像马赛克' : '旅行手记';
    restore = remember(trigger);
    const controller = new AbortController();
    request = controller;
    const present = mosaic ? Boolean(country.mosaic) : country.stories.length > 0;
    dialog.dataset.work = present ? kind : 'empty';
    title.textContent = mosaic && present ? country.mosaic.title : labelText;
    label.textContent = mosaic && present ? labelText : '';
    dialog.showModal();
    close.focus();
    if (!present) {
      const message = mosaic ? '这个国家还没有关联的马赛克作品。' : '这个国家还没有发布的旅行手记。';
      contents.replaceChildren(node('div',{class:'gallery-work-status'},
        node('p',{},message),mosaic ? link('查看影像马赛克收藏 →','/mosaic/','gallery-work-library') : null));
      return;
    }
    showStatus(contents,'正在载入…');
    try {
      if (mosaic) {
        if (!document.querySelector('link[href="/mosaic.css"]')) {
          document.head.append(node('link',{rel:'stylesheet',href:'/mosaic.css'}));
        }
        const work = await getJSON(`/mosaic/${country.mosaic.id}.json`,controller.signal);
        if (controller.signal.aborted) return;
        const assets = work.photos.filter(photo=>photo?.detail);
        unmount = mosaicView(contents,work,(photo,canvas)=>{
          openPhoto(photo,assets,canvas,()=>canvas.focus({preventScroll:true}));
        },{allowFullscreen:false,smoothZoom:true});
      } else {
        const {stories} = await getJSON('/collections.json',controller.signal);
        if (controller.signal.aborted) return;
        const related = new Set(country.stories.map(story=>story.id));
        const entries = stories.filter(story=>related.has(story.id) && story.country_ids.includes(country.id));
        if (!entries.length) throw Error('这个国家暂时没有可阅读的手记。');
        renderStories(entries);
      }
    } catch(error) {
      if (!controller.signal.aborted) showStatus(contents,error.message);
    }
  }

  function renderStories(stories) {
    const reader = node('article',{class:'gallery-story-reading'});
    const list = node('nav',{class:'gallery-story-nav','aria-label':'选择手记'});
    const choices = stories.map(story=>control(story.title,()=>read(story)));
    list.append(...choices);
    contents.replaceChildren(stories.length > 1 ? list : '',reader);
    function read(story) {
      title.textContent = story.title;
      label.textContent = '旅行手记';
      choices.forEach((choice,index)=>choice.setAttribute('aria-current',String(stories[index]===story)));
      reader.replaceChildren(
        ...[
          story.city ? node('p',{class:'gallery-reading-place'},story.city) : null,
          story.photo ? node('img',{src:story.photo,alt:'',decoding:'async'}) : null,
          ...story.body.split(/\n\s*\n/).filter(paragraph=>paragraph.trim()).map(paragraph=>node('p',{},paragraph)),
          story.video_url ? node('a',{href:story.video_url,target:'_blank',rel:'noopener noreferrer'},'观看关联视频 ↗') : null,
        ].filter(Boolean));
      contents.scrollTop = 0;
    }
    read(stories[0]);
  }

  const stories = enabled.has('stories') ? control('旅行手记',()=>open('story',stories)) : null;
  const mosaic = enabled.has('mosaic') ? control('影像马赛克',()=>open('mosaic',mosaic)) : null;
  for (const trigger of [stories,mosaic].filter(Boolean)) trigger.setAttribute('aria-haspopup','dialog');
  return node('nav',{class:'gallery-shortcuts','aria-label':'这个国家的旅行作品'},stories,mosaic);
}
