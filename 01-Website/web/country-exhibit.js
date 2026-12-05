import {button,link,node} from './travel-pages.js';

const selectionKey='bjw-country-exhibit';
const englishNames=typeof Intl.DisplayNames==='function'?new Intl.DisplayNames(['en'],{type:'region',fallback:'none'}):null;

export function countryTitle(country){
  const local=country.englishName?.trim();
  if(local)return local;
  return (/^[A-Z]{2}$/.test(country.code)?englishNames?.of(country.code):null)||country.name;
}

function exhibitDate(country){
  if(country.exhibitDates)return country.exhibitDates;
  const years=[...new Set(country.dates.filter(Boolean).map(day=>day.slice(0,4)))];
  return [years[0],years.length>1?years.at(-1):''].filter(Boolean).join('–');
}

function focusedCountry(countries){
  const wanted=new URLSearchParams(location.search).get('selected');
  let session;
  try {session=sessionStorage.getItem(selectionKey);}catch{}
  return countries.findIndex(item=>String(item.id)===(wanted||session));
}

export function countryExhibit(root,countries){
  root.classList.add('country-exhibit');
  document.body.classList.add('showing-country-exhibit');
  const heading=node('h1',{class:'exhibit-heading'},'国家档案');
  if(!countries.length){
    root.append(node('div',{class:'exhibit-top'},heading),node('p',{class:'exhibit-empty'},'还没有可展示的国家档案。'));
    return;
  }
  const total=countries.length;
  let current=Math.max(0,focusedCountry(countries));
  let gesture=null,skipClickUntil=0,wheelDistance=0,lastWheel=0,lastSwitch=0;
  const cards=new Map();
  const view=node('section',{class:'exhibit-view',tabindex:'0','aria-label':'国家摄影展览。左右方向键切换国家，点击中心封面进入。'});
  const strip=node('div',{class:'exhibit-strip'});
  const previous=button('←',()=>step(-1),'exhibit-arrow');
  const next=button('→',()=>step(1),'exhibit-arrow');
  previous.setAttribute('aria-label','上一个国家');
  next.setAttribute('aria-label','下一个国家');
  const selected=node('span',{class:'exhibit-state','aria-live':'polite'});
  const index=node('details',{class:'exhibit-index'});
  const list=node('div',{class:'exhibit-index-panel'});
  const options=node('ul',{});
  const search=node('input',{type:'search',placeholder:'搜索国家','aria-label':'搜索国家'});
  const live=node('p',{class:'exhibit-index-empty',role:'status',hidden:''},'没有匹配的国家。');
  const indexButtons=countries.map((country,position)=>{
    const trigger=button('',()=>{
      setCurrent(position);
      index.open=false;
      cards.get(position)?.link.focus({preventScroll:true});
    },'exhibit-index-entry');
    trigger.append(node('span',{},countryTitle(country)),countryTitle(country)!==country.name?node('small',{},country.name):null);
    const row=node('li',{},trigger);
    options.append(row);
    return {trigger,row,label:`${countryTitle(country)} ${country.name}`.toLowerCase()};
  });
  search.oninput=()=>{
    const query=search.value.trim().toLowerCase();
    let matches=0;
    for(const item of indexButtons){item.row.hidden=!item.label.includes(query);if(!item.row.hidden)matches++;}
    live.hidden=matches!==0;
  };
  index.addEventListener('toggle',()=>{
    if(index.open&&total>=6)search.focus({preventScroll:true});
  });
  index.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&index.open){index.open=false;index.firstElementChild.focus();}
  });
  if(total>=6)list.append(search);
  list.append(options,live);
  index.append(node('summary',{},'国家索引'),list);
  const controls=node('div',{class:'exhibit-controls'},
    total>1?node('p',{class:'exhibit-guide'},'拖动或用方向键切换'):null,selected,
    total>1?node('div',{class:'exhibit-arrows','aria-label':'切换国家'},previous,next):null);
  root.append(node('div',{class:'exhibit-top'},heading,total>1?index:null),view,controls);
  view.append(strip);

  function offset(position){
    const offset=position-current;
    if(total<3)return offset;
    if(offset>total/2)return offset-total;
    if(offset<-total/2)return offset+total;
    return offset;
  }
  function createCard(position){
    const country=countries[position],name=countryTitle(country);
    const trigger=link('',`/destinations/?country=${country.id}`,'exhibit-slide');
    trigger.draggable=false;
    const art=node('div',{class:'exhibit-art'});
    const cover=country.exhibitCover;
    const image=cover?node('img',{src:position===current?cover.medium:cover.thumb,alt:'',decoding:'async',draggable:'false'}):null;
    if(image){
      const [x,y]=country.coverFocus||[50,50];
      image.style.objectPosition=`${x}% ${y}%`;
      art.append(image);
    }else{
      art.classList.add('exhibit-art-empty');
    }
    const meta=[name===country.name?'':country.name,exhibitDate(country)].filter(Boolean).join(' · ');
    trigger.append(art,node('div',{class:'exhibit-caption'},node('h2',{},name),meta?node('p',{},meta):null));
    trigger.addEventListener('click',event=>{
      if(event.detail!==0&&performance.now()<skipClickUntil){event.preventDefault();return;}
      if(current!==position){
        event.preventDefault();
        setCurrent(position);
      }
    });
    strip.append(trigger);
    const entry={link:trigger,image};
    cards.set(position,entry);
    return entry;
  }
  function setCurrent(position){
    current=position;
    const cover=countries[current].exhibitCover;
    const ratio=cover?Math.min(1.66,Math.max(.78,cover.width/cover.height)):1.27;
    view.style.setProperty('--hero-ratio',ratio);
    view.dataset.pair=total===2?(current===0?'next':'previous'):'';
    view.dataset.count=total===1?'single':total===2?'pair':'many';
    const wanted=new Set([position]);
    if(total>1) {
      for(const movement of [-2,-1,1,2]){
        if(total===2&&Math.abs(movement)>1)continue;
        const candidate=total<3?current+movement:(current+movement+total)%total;
        if(candidate>=0&&candidate<total&&!wanted.has(candidate))wanted.add(candidate);
      }
    }
    for(const [key,card] of cards){
      if(!wanted.has(key)){card.link.remove();cards.delete(key);}
    }
    for(const key of wanted){
      const card=cards.get(key)||createCard(key);
      const active=key===current, relative=offset(key);
      const country=countries[key];
      card.link.dataset.slot=relative;
      card.link.style.setProperty('--slot',relative);
      card.link.tabIndex=Math.abs(relative)<=1?0:-1;
      card.link.setAttribute('aria-label',active?`进入${country.name}档案`:`聚焦${country.name}`);
      if(Math.abs(relative)>1)card.link.setAttribute('aria-hidden','true');
      else card.link.removeAttribute('aria-hidden');
      if(active){
        card.link.setAttribute('aria-current','true');
        if(card.image&&!card.loading&&!card.image.src.endsWith(country.exhibitCover.medium)){
          card.loading=true;
          const high=new Image();
          high.alt='';
          high.draggable=false;
          high.style.objectPosition=card.image.style.objectPosition;
          high.src=country.exhibitCover.medium;
          high.decode().then(()=>{
            if(card.link.isConnected){card.image.replaceWith(high);card.image=high;}
          }).catch(()=>{}).finally(()=>{card.loading=false;});
        }
      }else card.link.removeAttribute('aria-current');
    }
    for(const [key,item] of indexButtons.entries())item.trigger.setAttribute('aria-pressed',String(key===current));
    previous.disabled=total===2&&current===0;
    next.disabled=total===2&&current===1;
    const country=countries[current];
    selected.textContent=country.name;
    const changes=new URL(location.href);
    changes.searchParams.delete('country');
    changes.searchParams.delete('album');
    changes.searchParams.set('selected',country.id);
    if(total>1&&changes.href!==location.href)history.replaceState(history.state,'',changes);
    try{sessionStorage.setItem(selectionKey,String(country.id));}catch{}
  }
  function step(amount){
    const target=total<3?current+amount:(current+amount+total)%total;
    if(target<0||target>=total||target===current)return;
    const focused=view.contains(document.activeElement)&&document.activeElement!==view;
    setCurrent(target);
    if(focused)cards.get(target)?.link.focus({preventScroll:true});
  }
  document.addEventListener('keydown',event=>{
    if(event.altKey||event.metaKey||event.ctrlKey||index.open||event.target.closest?.('input,textarea,select,[contenteditable]'))return;
    if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
      event.preventDefault();step(event.key==='ArrowLeft'?-1:1);
    }
  });
  view.addEventListener('pointerdown',event=>{
    if(total<2||event.button!==0||gesture)return;
    skipClickUntil=0;
    gesture={id:event.pointerId,x:event.clientX,y:event.clientY,t:event.timeStamp,moved:false};
  });
  view.addEventListener('pointermove',event=>{
    if(gesture?.id!==event.pointerId)return;
    const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y;
    if(!gesture.moved){
      if(Math.abs(dy)>12&&Math.abs(dy)>Math.abs(dx)){gesture=null;return;}
      if(Math.abs(dx)<8)return;
      gesture.moved=true;
      view.classList.add('exhibit-dragging');
      try{view.setPointerCapture(event.pointerId);}catch{}
    }
    const blocked=total===2&&((current===0&&dx>0)||(current===1&&dx<0));
    const limit=view.clientWidth*.28;
    view.style.setProperty('--drag-x',`${Math.max(-limit,Math.min(limit,dx*(blocked?.18:.68)))}px`);
  });
  const release=event=>{
    if(gesture?.id!==event.pointerId)return;
    const {x,t,moved}=gesture;
    gesture=null;
    view.classList.remove('exhibit-dragging');
    view.style.removeProperty('--drag-x');
    if(!moved)return;
    skipClickUntil=performance.now()+420;
    if(event.type==='pointerup'){
      const dx=event.clientX-x;
      const velocity=Math.abs(dx)/Math.max(1,event.timeStamp-t);
      if(Math.abs(dx)>Math.min(135,view.clientWidth*.15)||(Math.abs(dx)>36&&velocity>.45))step(dx<0?1:-1);
    }
  };
  view.addEventListener('pointerup',release);
  view.addEventListener('pointercancel',release);
  view.addEventListener('lostpointercapture',release);
  view.addEventListener('pointerleave',event=>{if(gesture?.id===event.pointerId&&!gesture.moved)gesture=null;});
  view.addEventListener('wheel',event=>{
    if(total<2||event.ctrlKey||(!event.shiftKey&&Math.abs(event.deltaX)<=Math.abs(event.deltaY)))return;
    event.preventDefault();
    const now=performance.now();
    if(now-lastWheel>175)wheelDistance=0;
    lastWheel=now;
    wheelDistance+=(event.deltaX||event.deltaY)*(event.deltaMode===1?16:1);
    if(Math.abs(wheelDistance)>30&&now-lastSwitch>380){
      step(wheelDistance>0?1:-1);
      lastSwitch=now;
      wheelDistance=0;
    }
  },{passive:false});
  document.addEventListener('pointerdown',event=>{
    if(index.open&&!index.contains(event.target))index.open=false;
  });
  setCurrent(current);
}
