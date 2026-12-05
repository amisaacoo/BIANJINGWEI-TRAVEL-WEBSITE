import { api, button, choices, editor, el, field, formValues, notify, run, saveButton } from './helpers.js';

const tables = {
  countries: {name:'国家', label:'国家名称', field:'name'},
  cities: {name:'城市', label:'城市名称', field:'name'},
  trips: {name:'旅行记录', label:'旅行标题', field:'title'},
  albums: {name:'相册', label:'相册标题', field:'title'},
  events: {name:'时间轴事件', label:'事件标题', field:'title'},
  stories: {name:'故事', label:'故事标题', field:'title'},
};

export async function records(panel, refresh, initial = 'countries') {
  let table = initial;
  let data = await api('records');
  const nav = el('nav', {class:'record-tabs', 'aria-label':'档案类型'});
  const content = el('div');
  if (initial !== 'stories') {
    for (const key of ['countries','cities','trips','albums','events']) {
      const tab = button(tables[key].name, () => { table = key; display(); });
      tab.dataset.key = key;
      nav.append(tab);
    }
    panel.append(nav);
  }
  panel.append(content);

  function display() {
    const section = tables[table];
    for (const tab of nav.children) tab.setAttribute('aria-pressed', String(tab.dataset.key === table));
    const create = button(`新增${section.name}`, () => openForm(table), 'primary');
    const items = data[table].map(record => {
      const heading = record[section.field];
      const code = table === 'countries' && /^[A-Z]{2}$/.test(record.code) ?
        String.fromCodePoint(...[...record.code].map(c => c.codePointAt(0) + 127397)) + ' ' : '';
      const detail = [record.event_date, record.start_date, record.end_date].filter(Boolean).join(' 至 ');
      const status = table === 'stories' ? (record.published ? '已发布到本机' : '草稿') : detail;
      return el('li', {}, el('strong', {}, code + heading), status ? el('small', {}, status) : null,
        button('编辑', () => openForm(table, record)),
        button('删除', () => deleteRecord(table, record), 'danger'));
    });
    content.replaceChildren(create, el('ul', {class:'row-list'},
      ...(items.length ? items : [el('li', {class:'muted'}, `还没有${section.name}。`)])));
  }

  async function update() {
    data = await api('records');
    await refresh();
    display();
  }

  function openForm(target, previous = {}) {
    const section = tables[target];
    const form = el('form', {class:'form-grid'});
    field(form, section.label, section.field, previous[section.field], {required:true, maxlength:150, wide:true});
    const select = (label, name, records, required = false) =>
      field(form, label, name, previous[name], {required, choices:choices(records, required ? '请选择' : '未设置')});
    if (target === 'countries') field(form, '国家代码（例如 JP）', 'code', previous.code, {maxlength:2, pattern:'[A-Za-z]{2}'});
    if (target === 'countries') field(form, '在世界足迹中标记为到访', 'visited_public', previous.visited_public, {type:'checkbox'});
    if (target === 'cities') {
      field(form, '地图纬度（可留空）', 'map_lat', previous.map_lat, {type:'number', min:-90, max:90, step:'any'});
      field(form, '地图经度（可留空）', 'map_lon', previous.map_lon, {type:'number', min:-180, max:180, step:'any'});
    }
    if (['cities','trips','stories'].includes(target)) select('国家', 'country_id', data.countries, target !== 'stories');
    if (['albums','stories'].includes(target)) select('城市', 'city_id', data.cities, false);
    let readStops = () => [];
    if (target === 'trips') {
      field(form, '开始日期', 'start_date', previous.start_date, {type:'date'});
      field(form, '结束日期', 'end_date', previous.end_date, {type:'date'});
      field(form, '公开展示这次旅行和路线', 'published', previous.published, {type:'checkbox', wide:true});
      readStops = routeEditor(form, data.cities, previous.stops || []);
    }
    if (target === 'events') {
      field(form, '事件日期', 'event_date', previous.event_date, {type:'date', required:true});
      select('关联旅行', 'trip_id', data.trips);
      field(form, '显示在时间轴', 'published', previous.published, {type:'checkbox', wide:true});
    }
    if (target === 'albums') select('旅行记录', 'trip_id', data.trips);
    if (target === 'stories') {
      select('相关相册', 'album_id', data.albums);
      field(form, '视频链接', 'video_url', previous.video_url, {type:'url', maxlength:1000, placeholder:'https://…'});
      field(form, '故事正文', 'body', previous.body, {type:'textarea', wide:true, rows:8, maxlength:50000});
      field(form, '发布到本机故事页', 'published', previous.published, {type:'checkbox', wide:true});
    } else {
      field(form, target === 'events' ? '事件说明' : '介绍', 'description', previous.description, {type:'textarea', wide:true, maxlength:5000});
    }
    if (['countries','albums','stories'].includes(target)) addPhotoPicker(form, target === 'stories' ? 'photo_id' : 'cover_id', previous, target);
    saveButton(form, async () => {
      await api(`records/${target}${previous.id ? '/' + previous.id : ''}`, {...formValues(form), stops:readStops()});
      await update();
      close();
      notify(`${section.name}已保存。`);
    });
    const close = editor(`${previous.id ? '编辑' : '新增'}${section.name}`, form);
  }

  function deleteRecord(target, row) {
    if (!window.confirm(`确认删除「${row.title || row.name}」？已有照片或其他档案关联时，需先解除关联。`)) return;
    run(async () => {
      await api(`records/${target}/${row.id}`, {delete:true, confirm:true});
      await update();
      notify('已删除这条记录。');
    });
  }
  display();
}

export function addPhotoPicker(form, name, previous, target) {
  const wrapper = el('div', {class:'wide'});
  const value = el('input', {type:'hidden', name, value:previous[name] || ''});
  const label = el('span', {}, previous[name] ? '已设置照片' : '尚未选择照片');
  const options = el('select', {'aria-label':'选取要关联的照片', hidden:true});
  const criteria = el('input', {type:'search', placeholder:'按照片标题搜索', 'aria-label':'搜索照片'});
  async function search() {
    const data = await api(`photos?${new URLSearchParams({q:criteria.value})}`);
    options.replaceChildren(...choices(data.items, '请选择照片').map(([id,title]) => el('option', {value:id}, title)));
    options.hidden = false;
  }
  options.onchange = () => {
    if (!options.value) return;
    value.value = options.value;
    label.textContent = options.selectedOptions[0].textContent;
  };
  criteria.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); run(search); }
  });
  const clear = button('取消关联', () => { value.value = ''; label.textContent = '尚未选择照片'; options.value = ''; });
  wrapper.append(el('h3', {}, target === 'stories' ? '关联照片' : '设置封面'), label, value,
    el('div', {class:'toolbar'}, criteria, button('查找照片', () => run(search)), options, clear));
  form.append(wrapper);
}

function routeEditor(form, cities, ids) {
  const stops = ids.map(String);
  const list = el('ol', {class:'row-list'});
  function render() {
    list.replaceChildren(...stops.map((value, index) => {
      const select = el('select', {'aria-label':`第 ${index + 1} 站`},
        choices(cities, '选择城市').map(([id,name]) => el('option', {value:id}, name)));
      select.value = value;
      select.onchange = () => { stops[index] = select.value; };
      const up = button('上移', () => {
        [stops[index-1],stops[index]] = [stops[index],stops[index-1]];
        render();
      });
      up.disabled = index === 0;
      return el('li', {}, select, up, button('移除', () => { stops.splice(index, 1); render(); }));
    }));
  }
  const add = button('添加一站', () => { stops.push(''); render(); });
  add.disabled = !cities.length;
  form.append(el('div', {class:'wide'}, el('h3', {}, '路线城市'),
    el('p',{class:'muted'}, cities.length ? '按旅行先后添加城市，地图会依次连线。' : '请先在旅行档案里新增城市。'), list, add));
  render();
  return () => stops.filter(Boolean);
}
