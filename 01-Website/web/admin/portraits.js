import {api, button, editor, el, field, formValues, notify, run, saveButton} from './helpers.js';
import {photoPicker} from './photo-picker.js';

export async function portraits(panel) {
  const list=el('ul',{class:'row-list'});
  const toolbar=el('div',{class:'toolbar'},
    button('新建胶卷',()=>edit(),'primary'),
    el('a',{class:'button',href:'/portraits/',target:'_blank',rel:'noopener'},'打开人像展厅 ↗'));
  panel.append(toolbar,list);
  async function refresh() {
    const items=await api('portraits');
    list.replaceChildren(...items.map(item=>el('li',{},
      el('strong',{},item.title),
      el('small',{class:'muted'},[item.theme,`${item.count} 张`,item.visibility==='public'?'公开':'私密'].filter(Boolean).join(' · ')),
      button('编辑',()=>run(async()=>edit(await api(`portraits/${item.id}`)))),
      button('删除',()=>remove(item),'danger'))));
    if (!items.length) list.append(el('li',{class:'muted'},'还没有胶卷。点「新建胶卷」，从照片库选片。'));
  }
  function remove(item) {
    if (!window.confirm(`删除胶卷「${item.title}」？这只会移除胶卷，照片仍保存在照片库。`)) return;
    run(async()=>{
      await api(`portraits/${item.id}`,{delete:true,confirm:true,revision:item.revision});
      await refresh();
      notify('胶卷已删除。');
    });
  }
  function edit(data={}) {
    const form=el('form',{class:'form-grid'});
    field(form,'胶卷名称','title',data.title,{required:true,maxlength:150,wide:true});
    field(form,'主题','theme',data.theme,{maxlength:80,placeholder:'如 旅途人像'});
    field(form,'展示顺序','position',data.position ?? 0,{type:'number',min:-10000,max:10000,required:true});
    field(form,'胶卷简介','description',data.description,{type:'textarea',rows:3,maxlength:3000,wide:true});
    field(form,'公开状态','visibility',data.visibility || 'private',{choices:[['private','私密'],['public','公开']]});
    form.append(el('p',{class:'muted wide'},'公开胶卷只展示照片库里可公开的照片。移除选片只会解除关联。'));
    const originals=data.frames || [];
    const frames=new Map(originals.map(frame=>[frame.id,{caption:frame.caption,featured:frame.featured}]));
    const expanded=new Set();
    let cover=data.cover_id || null;
    const selection=photoPicker(form,{
      label:'从照片库选片并排序',ids:originals.map(frame=>frame.id),multiple:true,limit:500,keepUnavailable:true,
      onChange:ids=>{if (!ids.includes(cover)) cover=null;},
      selectedControls:(id,title)=>{
        if (!frames.has(id)) frames.set(id,{caption:'',featured:false});
        const frame=frames.get(id);
        const caption=el('textarea',{rows:2,maxlength:1000,'aria-label':`照片说明 · ${title}`});
        caption.value=frame.caption;
        caption.oninput=()=>{frame.caption=caption.value;};
        const featured=el('input',{type:'checkbox',checked:frame.featured});
        featured.onchange=()=>{frame.featured=featured.checked;};
        const setCover=button(cover===id?'当前封面':'设为封面',()=>{
          cover=cover===id?null:id;
          for (const choice of form.querySelectorAll('[data-film-cover]')) {
            const current=Number(choice.dataset.filmCover)===cover;
            choice.textContent=current?'当前封面':'设为封面';
            choice.setAttribute('aria-pressed',String(current));
          }
        });
        setCover.dataset.filmCover=id;
        setCover.setAttribute('aria-pressed',String(cover===id));
        const details=el('details',{class:'portrait-frame-settings',open:expanded.has(id)},
          el('summary',{},'照片设置'),el('label',{},'这张照片在胶卷中的说明',caption),
          el('div',{class:'toolbar'},el('label',{class:'check'},featured,'精选人像'),setCover));
        details.ontoggle=()=>{if (details.open) expanded.add(id); else expanded.delete(id);};
        return details;
      },
    });
    saveButton(form,async()=>{
      const values=formValues(form);
      const ids=selection();
      const item=await api(data.id?`portraits/${data.id}`:'portraits',{
        ...values,position:Number(values.position),revision:data.revision,
        cover_id:ids.includes(cover)?cover:null,frames:ids.map(id=>({id,...frames.get(id)})),
      });
      await refresh();
      close();
      notify(`「${item.title}」已保存。`);
    },'保存胶卷');
    const close=editor(data.id?'编辑人像胶卷':'新建人像胶卷',form);
  }
  await refresh();
}
