import {api, button, el, run} from './helpers.js';

export function photoPicker(form, {label, ids = [], multiple = false, scope = () => ({}),
  limit = 24, onChange = () => {}, keepUnavailable = false, selectedControls}) {
  const selected = new Map(ids.filter(Boolean).map(id => [Number(id), `照片 ${id}`]));
  const section = el('section', {class:'wide photo-picker'});
  const results = el('div', {class:'picker-results'});
  const list = el('ol', {class:'row-list picker-selected'});
  const query = el('input', {type:'search', placeholder:'输入标题或文件名', 'aria-label':`${label}搜索`});
  const pager = el('div', {class:'toolbar'});
  const status = el('p', {role:'status',class:'muted'});
  let page = 1;
  let sequence = 0;
  let dragged;

  function move(id, index) {
    const items = Array.from(selected);
    const from = items.findIndex(([key]) => key === id);
    if (from < 0 || index < 0 || index >= items.length || from === index) return;
    items.splice(index, 0, items.splice(from, 1)[0]);
    selected.clear();
    items.forEach(([key, title])=>selected.set(key, title));
    draw();
    onChange([...selected.keys()]);
  }
  function draw() {
    const entries = [...selected];
    list.replaceChildren(...entries.map(([id,title],index)=>{
      const item = el('li', {},el('strong',{},title),button('移除',()=>{selected.delete(id);draw();onChange([...selected.keys()]);}));
      if (multiple) {
        const up = button('上移',()=>move(id,index-1));
        const down = button('下移',()=>move(id,index+1));
        up.disabled = index === 0;
        down.disabled = index === entries.length-1;
        item.append(up,down);
        item.draggable = true;
        item.ondragstart = event=>{dragged=id;event.dataTransfer.setData('text/plain',String(id));};
        item.ondragover = event=>{if(dragged)event.preventDefault();};
        item.ondrop = event=>{event.preventDefault();move(dragged,index);};
        item.ondragend = ()=>{dragged=null;};
      }
      if (selectedControls) item.append(selectedControls(id,title));
      return item;
    }));
    status.textContent = selected.size ? `已选 ${selected.size} 张` : '尚未选照片';
    for (const option of results.querySelectorAll('button[data-photo]')) {
      option.disabled = selected.has(Number(option.dataset.photo));
    }
  }

  async function search(nextPage = 1) {
    const ticket = ++sequence;
    const params = new URLSearchParams({q:query.value,page:nextPage,...scope()});
    const data = await api(`photos?${params}`);
    if (ticket !== sequence) return;
    page = nextPage;
    results.replaceChildren(...data.items.map(photo => {
      const option = button(photo.title,()=>{
        if (!multiple) selected.clear();
        if (multiple && selected.size >= limit) {status.textContent=`最多可选 ${limit} 张。`;return;}
        selected.set(photo.id,photo.title);
        draw();
        onChange([...selected.keys()]);
      });
      option.dataset.photo = photo.id;
      option.prepend(el('img',{src:photo.thumb, alt:'', loading:'lazy'}));
      return option;
    }));
    const back = button('上一页', () => run(()=>search(page-1)));
    const next = button('下一页', () => run(()=>search(page+1)));
    back.disabled = page <= 1;
    next.disabled = page * data.size >= data.count;
    pager.replaceChildren(back,el('span',{},`共 ${data.count} 张`),next);
    draw();
  }

  section.append(el('h3',{},label),status,list,
    el('div',{class:'toolbar'},query,button('搜索照片',()=>run(()=>search()))),results,pager);
  query.addEventListener('keydown',event=>{
    if(event.key==='Enter'){event.preventDefault();run(()=>search());}
  });
  form.append(section);
  draw();
  for (const id of selected.keys()) {
    api(`photos/${id}`).then(photo=>{if(selected.has(id)){selected.set(id,photo.title);draw();}}).catch(()=>{
      if(selected.has(id)){
        if(keepUnavailable) selected.set(id,'照片在回收站或暂不可用');
        else selected.delete(id);
        draw();
      }
    });
  }
  return () => [...selected.keys()];
}
