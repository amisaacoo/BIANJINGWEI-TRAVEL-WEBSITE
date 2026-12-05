import {api, button, el, editor, field, notify, saveButton} from './helpers.js';
import {galleryOrders, orderGalleryPhotos} from '/gallery-order.js';

const pageSize = 24;

export async function galleryEditor(country) {
  const path = `country-gallery/${country.id}`;
  const state = await api(path);
  let {revision, mode} = state;
  let manual = state.order;
  const featured = new Set(state.featured);
  const selected = new Set();
  let page = 0;
  let drag;

  const form = el('form',{class:'gallery-editor'});
  const workspace = el('fieldset',{class:'gallery-editor-fields'});
  const options = el('div',{class:'gallery-editor-options'});
  const orderInput = field(options,'长廊默认顺序','mode',mode,{choices:galleryOrders});
  const search = field(options,'查找照片','search','',{type:'search',placeholder:'照片名称、城市或日期'});
  const guide = el('p',{class:'muted'});
  const summary = el('p',{role:'status',class:'muted'});
  const top = button('把勾选移到最前',()=>moveBatch(true));
  const end = button('把勾选移到最后',()=>moveBatch(false));
  const clear = button('取消勾选',()=>{selected.clear(); render();});
  const toolbar = el('div',{class:'toolbar'},top,end,clear);
  const rows = el('ol',{class:'gallery-editor-list'});
  const back = button('上一页',()=>{page--; render();});
  const next = button('下一页',()=>{page++; render();});
  const pageLabel = el('span',{class:'muted'});
  const pagination = el('div',{class:'gallery-editor-pages'},back,pageLabel,next);
  const strip = el('ol',{class:'gallery-editor-preview','aria-label':'公开照片顺序预览'});
  const hint = el('p',{class:'muted'});
  const confirmation = el('p',{class:'gallery-editor-confirmation',role:'status'});
  const preview = el('a',{class:'button',target:'_blank',rel:'noopener',
    href:`/destinations/?country=${country.id}&layout=preview`},'打开已保存的长廊 ↗');
  workspace.append(options,guide,el('h3',{},'前台顺序预览'),strip,hint,summary,toolbar,rows,pagination);
  form.append(workspace,confirmation);
  saveButton(form,async ()=>{
    workspace.disabled = true;
    confirmation.textContent = '';
    try {
      const result = await api(path,{revision,mode,order:manual,featured:[...featured]});
      revision = result.revision;
      form.querySelector('.form-error')?.remove();
      confirmation.textContent = '长廊编排已保存。';
      notify('长廊编排已保存。');
    } finally {
      workspace.disabled = false;
    }
  },'保存长廊编排');
  if (state.visible && state.photos.some(photo=>photo.public)) {
    form.querySelector('.form-actions').append(preview);
  }
  const list = () => orderGalleryPhotos(state.photos,mode,manual);
  function changed() { confirmation.textContent = ''; }

  orderInput.onchange = () => {
    if (orderInput.value === 'manual' && !manual.length) manual = list().map(photo=>photo.id);
    mode = orderInput.value;
    page = 0;
    changed();
    render();
  };
  search.oninput = () => {page=0; render();};

  function move(id, target, focus) {
    if (workspace.disabled || mode!=='manual' || id===target) return;
    const order = list().map(photo=>photo.id);
    const index = order.indexOf(id), desired = order.indexOf(target);
    if (index<0 || desired<0) return;
    order.splice(index,1);
    order.splice(desired,0,id);
    manual = order;
    changed();
    render(focus ? {id,control:focus} : null);
  }
  function moveBatch(first) {
    if (workspace.disabled || mode!=='manual' || !selected.size) return;
    const order = list().map(photo=>photo.id);
    const picked = order.filter(id=>selected.has(id));
    const rest = order.filter(id=>!selected.has(id));
    manual = first ? [...picked,...rest] : [...rest,...picked];
    page = first ? 0 : Math.floor((order.length-1)/pageSize);
    changed();
    render();
  }

  function photoRow(photo, index, photos) {
    const manualMode = mode==='manual';
    const photoTitle = photo.title || '未命名照片';
    const pick = el('input',{type:'checkbox',hidden:!manualMode,checked:selected.has(photo.id),'aria-label':`勾选 ${photoTitle}`,
      onchange:event=>{
        if (event.target.checked) selected.add(photo.id); else selected.delete(photo.id);
        renderSelection();
      }});
    const image = el('img',{src:photo.thumb,alt:'',loading:'lazy',decoding:'async',draggable:'false'});
    const metadata = [photo.city,photo.date,photo.public?'':'前台隐藏',photo.sample?'样片':''].filter(Boolean).join(' · ');
    const item = el('li',{'data-photo-id':photo.id},
      el('label',{class:'gallery-editor-pick'},pick,el('small',{},String(index+1))),
      image,el('div',{class:'gallery-editor-info'},el('strong',{},photoTitle),el('small',{class:'muted'},metadata)));
    const focus = el('input',{type:'checkbox',checked:featured.has(photo.id),'aria-label':`重点展示 ${photoTitle}`,
      onchange:event=>{
        if (event.target.checked) featured.add(photo.id); else featured.delete(photo.id);
        changed();
        drawPreview(photos);
      }});
    const tools = el('div',{class:'gallery-editor-row-tools'},el('label',{class:'check'},focus,'重点展示'));
    if (manualMode) {
      const prev = button('上移',()=>move(photo.id,photos[index-1].id,'previous'));
      const after = button('下移',()=>move(photo.id,photos[index+1].id,'next'));
      prev.dataset.move = 'previous';
      after.dataset.move = 'next';
      prev.disabled = index===0;
      after.disabled = index===photos.length-1;
      const grip = el('span',{class:'gallery-editor-grip',draggable:'true',title:'拖动排序','aria-hidden':'true'},'⠿');
      grip.ondragstart = event=>{
        drag = photo.id;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain',photo.id);
      };
      grip.ondragend = ()=>{
        drag = null;
        for (const row of rows.querySelectorAll('.drag-target')) row.classList.remove('drag-target');
      };
      item.ondragover = event=>{
        if (!drag || drag===photo.id) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        item.classList.add('drag-target');
      };
      item.ondragleave = event=>{
        if (!item.contains(event.relatedTarget)) item.classList.remove('drag-target');
      };
      item.ondrop = event=>{
        event.preventDefault();
        const source = drag;
        drag = null;
        if (source) move(source,photo.id);
      };
      tools.append(prev,after,grip);
    }
    item.append(tools);
    return item;
  }

  function drawPreview(photos) {
    const visible = photos.filter(photo=>photo.public);
    strip.replaceChildren(...visible.slice(0,6).map(photo=>
      el('li',{class:featured.has(photo.id)?'is-featured':''},
        el('img',{src:photo.thumb,alt:photo.title,loading:'lazy',decoding:'async'}),
        featured.has(photo.id)?el('small',{},'重点'):null)));
    hint.textContent = !state.visible ? '这个国家当前设为隐藏。'
      : visible.length ? `共 ${visible.length} 张照片在前台显示，以上预览前 ${Math.min(visible.length,6)} 张。`
      : '这个国家还没有可在前台展示的照片。';
  }

  function renderSelection() {
    toolbar.hidden = mode!=='manual';
    top.disabled = end.disabled = clear.disabled = !selected.size;
    summary.textContent = mode==='manual' && selected.size ? `已勾选 ${selected.size} 张` : '';
    summary.hidden = !summary.textContent;
  }

  function render(focus = null) {
    const photos = list();
    const query = search.value.trim().toLowerCase();
    const filtered = photos.map((photo,index)=>({photo,index})).filter(({photo})=>
      !query || [photo.title,photo.city,photo.date].filter(Boolean).join(' ').toLowerCase().includes(query));
    const pages = Math.max(1,Math.ceil(filtered.length/pageSize));
    const focused = focus ? filtered.findIndex(({photo})=>photo.id===focus.id) : -1;
    page = focused>=0 ? Math.floor(focused/pageSize) : Math.min(page,pages-1);
    const slices = filtered.slice(page*pageSize,(page+1)*pageSize);
    rows.replaceChildren(...slices.map(({photo,index})=>photoRow(photo,index,photos)));
    if (!slices.length) rows.append(el('li',{class:'gallery-editor-empty muted'},query?'没有匹配的照片。':'请先在照片库导入照片并关联这个国家。'));
    pageLabel.textContent = `第 ${page+1} 页，共 ${pages} 页`;
    pagination.hidden = pages<=1;
    back.disabled = page===0;
    next.disabled = page>=pages-1;
    guide.textContent = mode==='manual'
      ? '拖动每张照片右侧的手柄，或用上移、下移调整。新照片会接在已编排照片后面。'
      : '按所选规则自动排列。切换到「手动编排」可拖动照片或批量移动。';
    renderSelection();
    drawPreview(photos);
    if (focus) {
      const row=rows.querySelector(`[data-photo-id="${CSS.escape(focus.id)}"]`);
      const chosen=row?.querySelector(`[data-move="${focus.control}"]:enabled`) || row?.querySelector('[data-move]:enabled');
      chosen?.focus({preventScroll:true});
    }
  }
  render();
  editor(`长廊编排 · ${country.name}`,form);
}
