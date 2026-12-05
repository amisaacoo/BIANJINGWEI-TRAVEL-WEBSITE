import { api, apiRoot, button, bytes, el, field, formValues, notify, run, saveButton, upload } from './helpers.js';

import { addPhotoPicker } from './records.js';

const moduleLabels = {explore:'无限影像画布', albums:'相册索引', stories:'旅行故事', world:'世界足迹', destinations:'国家档案', photobooks:'旅行画册', portraits:'人像胶卷', mosaic:'影像马赛克', about:'关于边境胃'};

export async function settings(panel, refresh) {
  const state = await refresh();
  const form = el('form', {class:'form-grid'});
  const modules = state.modules.map(item => ({...item}));
  form.append(el('h2', {class:'wide'}, '网站与品牌'));
  for (const [key, label] of Object.entries({title:'网站中文名', english:'网站英文名', name:'创作者名称', latin:'品牌英文名', description:'首页简介'})) {
    field(form, label, key, state.brand[key], {wide:key === 'description', maxlength:key === 'description' ? 280 : 35, required:key !== 'description'});
  }
  form.append(el('h2', {class:'wide'}, '照片导入规格'), el('p', {class:'muted wide'}, '保存后对之后导入的照片生效。尺寸以最长边计，保留原始比例。'));
  for (const [key, label, min, max] of [['thumb','缩略图像素',240,1000],['medium','标准图像素',720,2500],['detail','高清图像素',1400,6000],['quality','WebP 质量',65,100]]) {
    field(form,label,key,state.images[key],{type:'number',min,max,required:true});
  }
  form.append(el('p',{class:'muted wide'}, state.heic ? '支持 HEIC、JPG、PNG 和 WebP。' : '支持 JPG、PNG 和 WebP。当前图像运行环境未安装 HEIC 解码器。'));
  const list = el('ul', {class:'row-list wide'});
  const integrated = el('ul', {class:'row-list wide'});
  const throughGallery = new Set(['stories','mosaic']);
  form.append(el('h2', {class:'wide'}, '前台导航'), list,
    el('h2',{class:'wide'},'国家长廊内容'),integrated);
  function checkbox(item) {
    const check = el('input', {type:'checkbox', checked:item.enabled, disabled:item.key === 'explore'});
    check.onchange = () => { item.enabled = check.checked; };
    return el('label', {class:'check'}, check, moduleLabels[item.key]);
  }
  function showModules() {
    const ordered = modules.map((item,index)=>({item,index})).filter(({item})=>!throughGallery.has(item.key));
    list.replaceChildren(...ordered.map(({item,index},position) => {
      const up = button('上移', () => reorder(index, ordered[position-1].index));
      const down = button('下移', () => reorder(index, ordered[position+1].index));
      up.disabled = position === 0;
      down.disabled = position === ordered.length - 1;
      return el('li', {}, checkbox(item), up, down);
    }));
    integrated.replaceChildren(...modules.filter(item=>throughGallery.has(item.key))
      .map(item=>el('li',{},checkbox(item))));
  }
  function reorder(index, target) {
    [modules[target], modules[index]] = [modules[index], modules[target]];
    showModules();
  }
  showModules();
  saveButton(form, async () => {
    const values = formValues(form);
    const brand = Object.fromEntries(Object.keys(state.brand).map(key => [key,values[key]]));
    const images = Object.fromEntries(Object.keys(state.images).map(key => [key,values[key]]));
    await api('settings', {brand, images, modules});
    await refresh();
    notify('网站设置已保存。');
  }, '保存设置');
  panel.append(form);
}

export async function backup(panel, refresh) {
  const state = await refresh();
  const backupLink = el('a',{class:'button primary',href:apiRoot+'backup.zip',download:true},'下载完整备份');
  const exportLink = el('a',{class:'button',href:apiRoot+'public.zip',download:true},'下载公开展示包');
  const form = el('form', {class:'form-grid'});
  const file = field(form,'选择本站的 ZIP 备份','archive','',{type:'file',accept:'.zip,application/zip',wide:true,required:true});
  field(form,'我确认用备份替换当前档案','confirmation',false,{type:'checkbox',wide:true,required:true});
  const progress = el('progress', {max:1,value:0,hidden:true,class:'wide','aria-label':'恢复上传进度'});
  form.append(progress);
  saveButton(form, async () => {
    if (!file.files[0] || !window.confirm('确认恢复这份备份？恢复后会切换到备份中的档案。旧版本数据将保存在本机。')) return;
    progress.hidden = false;
    try {
      notify('正在传输备份。');
      await upload('restore', file.files[0], value => {
        progress.value = value;
        if (value >= 1) notify('正在校验备份并恢复档案。');
      }, {'X-BJW-Confirm':'restore'});
      form.reset();
      await refresh();
      notify('备份恢复成功。');
    } finally { progress.hidden = true; }
  }, '验证并恢复');
  panel.append(
    el('div',{class:'panel'},el('h2',{},'本机备份'),
      el('p',{},'保存 SQLite 档案、设置和本站的展示照片。备份包含私密资料，请存放在你自己的磁盘。'),
      backupLink),
    el('div',{class:'panel'},el('h2',{},'公开展示导出'),
      el('p',{},'生成可交给未来公开站点使用的 ZIP，只收录标记公开的正式照片和启用的展示页面。'),
      exportLink),
    el('div',{class:'panel'},el('h2',{},'恢复备份'),el('p',{},`此磁盘剩余空间约 ${bytes(state.disk_free)}。`),form),
  );
}

export async function about(panel) {
  const data = await api('about');
  const form = el('form', {class:'form-grid'});
  for (const [key, label] of [['intro','个人介绍'],['travel','旅行理念'],['creation','摄影与视频创作理念']]) {
    field(form, label, key, data[key], {type:'textarea', wide:true, maxlength:12000});
  }
  addPhotoPicker(form, 'portrait_id', data, 'stories');
  form.append(el('p',{class:'muted wide'}, '请选用已公开的照片作为头像。未设置时使用品牌标识。'));
  for (const [key,label] of [['social','社交媒体'],['works','视频系列和代表作品']]) {
    field(form,label,key,data[key].map(item=>`${item.label} | ${item.url}`).join('\n'),
      {type:'textarea', wide:true, placeholder:'每行填写 名称 | https://链接'});
  }
  saveButton(form, async () => {
    await api('about', formValues(form));
    notify('关于页资料已保存。');
  });
  panel.append(form);
}
