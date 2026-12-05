import { api, button, bytes, choices, editor, el, field, formValues, notify, run, saveButton, upload } from './helpers.js';

export async function photos(panel, refresh) {
  const records = await api('records');
  const selected = new Set();
  let page = 1;
  let loading = 0;
  const fileInput = el('input', {type:'file', accept:'.jpg,.jpeg,.png,.webp,.heic,.heif,image/*', multiple:true, hidden:true});
  const picker = button('选择照片', () => fileInput.click(), 'primary');
  const drop = el('div', {class:'drop'}, picker, el('p', {}, '或将照片拖到这里。新导入的照片为私密。'), fileInput);
  const transfer = el('div', {class:'progress', hidden:true});
  const report = el('ul', {class:'upload-log', hidden:true});
  const history = el('details', {}, el('summary', {}, '查看导入记录'), report);
  history.addEventListener('toggle', () => { if (history.open) run(loadHistory); });
  async function loadHistory() {
    const rows = await api('imports');
    const items = rows.map(row => el('li', {}, `${row.created_at} · ${row.source_name} · ${row.detail}`));
    report.replaceChildren(...(items.length ? items : [el('li', {}, '暂无导入记录')]));
    report.hidden = false;
  }

  let importing = false;
  async function add(files) {
    if (importing || !files.length) return;
    importing = true;
    picker.disabled = true;
    transfer.hidden = false;
    let success = 0, duplicate = 0, failure = 0;
    const bar = el('progress', {max: 1, value: 0, 'aria-label':'批量上传进度'});
    const progress = el('span', {role:'status'});
    const results = el('ul', {class:'upload-log'});
    transfer.replaceChildren(progress, bar, results);
    try {
      for (const [index, file] of files.entries()) {
        progress.textContent = `第 ${index + 1} / ${files.length} 张 · 上传 ${file.name}`;
        try {
          const result = await upload('upload', file, fraction => {
            if (fraction >= 1) progress.textContent = `第 ${index + 1} / ${files.length} 张 · 处理 ${file.name}`;
            bar.value = (index + fraction) / files.length;
          }, {'X-BJW-Filename': encodeURIComponent(file.name)});
          if (result.outcome === 'duplicate') duplicate++;
          else success++;
          results.prepend(el('li', {}, `${file.name} · ${result.message}`));
        } catch (error) {
          failure++;
          results.prepend(el('li', {}, `${file.name} · ${error.message}`));
        }
        bar.value = (index + 1) / files.length;
      }
      progress.textContent = `导入完成 · ${success} 张成功 · ${duplicate} 张重复 · ${failure} 张失败`;
      await refresh();
      if (history.open) await loadHistory();
      await load(true);
    } finally {
      importing = false;
      picker.disabled = false;
      fileInput.value = '';
    }
  }
  fileInput.onchange = () => run(() => add([...fileInput.files]));
  for (const type of ['dragenter','dragover']) drop.addEventListener(type, event => {
    event.preventDefault();
    drop.classList.add('active');
  });
  drop.addEventListener('dragleave', event => {
    if (!drop.contains(event.relatedTarget)) drop.classList.remove('active');
  });
  drop.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('active');
    run(() => add([...event.dataTransfer.files]));
  });
  const filter = el('form', {class:'toolbar'});
  field(filter, '搜索照片', 'q', '', {type:'search', placeholder:'标题、原文件名、描述或主题'});
  const status = field(filter, '可见状态', 'visibility', '', {choices:[['','所有照片'],['public','公开'],['private','私密'],['trash','回收站']]});
  const countryFilter = field(filter, '国家', 'country_id', '', {choices:choices(records.countries, '所有国家')});
  const cityFilter = field(filter, '城市', 'city_id', '', {choices:choices(records.cities, '所有城市')});
  field(filter, '相册', 'album_id', '', {choices:choices(records.albums, '所有相册')});
  countryFilter.addEventListener('change', () => restrictCities(cityFilter, records.cities, countryFilter.value, '所有城市'));
  filter.append(el('button', {type:'submit'}, '搜索'));
  filter.addEventListener('submit', event => {
    event.preventDefault();
    run(() => load(true));
  });
  filter.addEventListener('change', event => {
    if (event.target.tagName === 'SELECT') run(() => load(true));
  });
  const toolbar = el('div', {class:'toolbar'});
  const grid = el('div', {class:'photo-grid'});
  const pagination = el('div', {class:'pagination'});
  panel.append(drop, transfer, history, filter, toolbar, grid, pagination);

  async function load(reset = false) {
    if (reset) { page = 1; selected.clear(); }
    const request = ++loading;
    const params = new URLSearchParams({...formValues(filter), page});
    const response = await api(`photos?${params}`);
    if (request !== loading) return;
    if (page > 1 && !response.items.length) {
      page--;
      return load();
    }
    show(response);
  }

  function show({items, count, size}) {
    const trash = status.value === 'trash';
    const caption = el('span', {}, `已选 ${selected.size} 张`);
    const set = button('全选本页', () => {
      for (const photo of items) selected.add(photo.id);
      run(load);
    });
    const controls = trash ? [button('恢复为私密', () => run(() => batch('restore')))] : [
      button('设为私密', () => run(() => batch('private'))),
      button('设为公开', () => confirmAction('公开照片', '选中的照片将出现在本机前台，并进入未来的公开展示包。测试样片只用于开发预览。', () => batch('public'))),
      button('移至相册', () => moveAlbum()),
      button('上移', () => run(() => batch('up'))),
      button('下移', () => run(() => batch('down'))),
      button('移至回收站', () => run(async()=>{
        const ids=[...selected].join(',');
        const [uses,mosaics,portraits]=await Promise.all([api(`photobook-uses?ids=${ids}`),api(`mosaic-uses?ids=${ids}`),api(`portrait-uses?ids=${ids}`)]);
        const titles=[...uses,...mosaics,...portraits];
        const message=titles.length ? `这些照片用于「${titles.slice(0,5).map(item=>item.title).join('」「')}」${titles.length>5?`等 ${titles.length} 件作品`:''}。相关公开作品可能下架，或暂时隐藏其中的照片。` : '';
        confirmAction('移至回收站', `确认移除选中的 ${selected.size} 张照片？你可以在回收站恢复它们。${message}`, () => batch('delete', {confirm:true}), 'danger');
      }), 'danger'),
    ];
    function updateSelection() {
      caption.textContent = `已选 ${selected.size} 张`;
      controls.forEach(control => {
        control.disabled = !selected.size || (['上移','下移'].includes(control.textContent) && selected.size !== 1);
      });
    }
    set.disabled = !items.length;
    toolbar.replaceChildren(set, button('取消选择', () => { selected.clear(); run(load); }), caption, ...controls);
    const cards = items.map(photo => {
      const check = el('input', {type:'checkbox', checked:selected.has(photo.id), 'aria-label':`选择 ${photo.title}`});
      check.onchange = () => {
        if (check.checked) selected.add(photo.id);
        else selected.delete(photo.id);
        updateSelection();
      };
      const condition = photo.deleted_at ? '回收站' : photo.visibility === 'public' ? '公开' : '私密';
      const photoButton = button('', () => run(() => editPhoto(photo.id)));
      photoButton.disabled = trash;
      photoButton.setAttribute('aria-label', `编辑 ${photo.title}`);
      photoButton.append(el('img', {src:photo.thumb, alt:'', loading:'lazy'}));
      return el('article', {class:'photo-record'}, photoButton, el('label', {class:'check'}, check, el('span', {}, photo.title)),
        el('p', {}, [condition, photo.sample ? '测试样片' : '', photo.captured || '日期待确认'].filter(Boolean).join(' · ')));
    });
    grid.replaceChildren(...(cards.length ? cards : [el('p', {class:'muted'}, '没有符合当前筛选条件的照片。')]));
    const pages = Math.max(1, Math.ceil(count / size));
    const back = button('上一页', () => { page--; run(load); });
    const next = button('下一页', () => { page++; run(load); });
    back.disabled = page <= 1;
    next.disabled = page >= pages;
    pagination.replaceChildren(back, el('span', {}, `第 ${page} / ${pages} 页 · ${count} 张`), next);
    updateSelection();
  }

  async function batch(action, extras = {}) {
    await api('photos/batch', {ids:[...selected], action, ...extras});
    if (!['up', 'down'].includes(action)) selected.clear();
    await refresh();
    await load();
    notify('照片已更新。');
  }

  function moveAlbum() {
    const form = el('form', {class:'form-grid'});
    field(form, '移动到', 'album_id', '', {choices:choices(records.albums, '移出相册')});
    saveButton(form, async () => { await batch('album', formValues(form)); close(); });
    const close = editor('移动照片', form);
  }

  async function editPhoto(id) {
    const data = await api(`photos/${id}`);
    const form = el('form', {class:'form-grid'});
    form.append(el('img', {src:data.medium, alt:'', class:'wide'}));
    if (data.sample) form.append(el('p', {class:'muted wide'}, '这张测试样片用于开发预览。'));
    field(form, '照片标题', 'title', data.title, {required:true, maxlength:150});
    field(form, '拍摄日期', 'captured', data.captured, {type:'date'});
    const country = field(form, '拍摄国家', 'country_id', data.country_id, {choices:choices(records.countries)});
    const city = field(form, '拍摄城市', 'city_id', data.city_id, {choices:choices(records.cities)});
    country.addEventListener('change', () => restrictCities(city, records.cities, country.value));
    restrictCities(city, records.cities, country.value);
    field(form, '地点补充', 'place', data.place, {maxlength:150});
    field(form, '相册', 'album_id', data.album_id, {choices:choices(records.albums)});
    field(form, '主题（用逗号分隔）', 'themes', data.themes.join('，'), {maxlength:400});
    field(form, '可见状态', 'visibility', data.visibility, {choices:[['private','私密'],['public','公开']]});
    field(form, '照片描述', 'description', data.description, {type:'textarea', wide:true, maxlength:5000});
    if (data.location_suggestion) {
      const place = [data.location_suggestion.country, data.location_suggestion.city].filter(Boolean).join(' · ');
      field(form, `采用离线地点建议 · ${place}`, 'accept_suggestion', false, {type:'checkbox', wide:true});
    } else if (data.latitude !== null && data.longitude !== null) {
      form.append(el('p', {class:'muted wide'}, '已读取 GPS。离线资料未能提供可用地点，请手动填写。'));
    }
    form.append(el('small', {class:'wide'}, `${data.width} × ${data.height} · 展示副本 ${bytes(data.storage_bytes)}`));
    saveButton(form, async () => {
      const values = formValues(form);
      if (data.visibility === 'private' && values.visibility === 'public' && !window.confirm('确认设为公开？公开照片会显示在本机前台，并进入未来的公开展示包。')) return;
      await api(`photos/${id}`, values);
      Object.assign(records, await api('records'));
      await refresh();
      await load();
      close();
      notify('照片资料已保存。');
    });
    const close = editor('编辑照片', form);
  }
  await load();
}

function restrictCities(select, all, country, placeholder = '未设置') {
  const current = select.value;
  const list = country ? all.filter(city => String(city.country_id) === country) : all;
  select.replaceChildren(...choices(list, placeholder).map(([id, title]) => el('option', {value:id}, title)));
  select.value = list.some(city => String(city.id) === current) ? current : '';
}

function confirmAction(title, detail, action, style = 'primary') {
  const form = el('form', {class:'form-grid'}, el('p', {class:'wide'}, detail));
  const confirmed = field(form, '我确认这项操作', 'confirm', false, {type:'checkbox', wide:true, required:true});
  saveButton(form, async () => {
    if (!confirmed.checked) return;
    await action();
    close();
  }, title);
  form.querySelector('button[type=submit]').className = style;
  const close = editor(title, form);
}
