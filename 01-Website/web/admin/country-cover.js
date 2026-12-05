import {api,button,el,field,notify,run,upload} from './helpers.js';
import {photoPicker} from './photo-picker.js';

export function countryCover(form,country){
  const section=el('section',{class:'wide country-cover-editor'},el('h3',{},'国家展览封面'));
  const pickerRoot=el('div');
  const x=field(section,'横向构图焦点','cover_focus_x',country.cover_focus_x??50,{type:'range',min:0,max:100});
  const y=field(section,'纵向构图焦点','cover_focus_y',country.cover_focus_y??50,{type:'range',min:0,max:100});
  const previews=el('div',{class:'country-cover-previews'});
  const file=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp,.heic,.heif','aria-label':'上传国家封面'});
  const progress=el('progress',{hidden:true,value:0,max:1,'aria-label':'国家封面上传进度'});
  const status=el('p',{class:'muted',role:'status'});
  const publish=button('公开当前封面照片',()=>run(publishPhoto,publish));
  let photo;
  let currentId;
  let request=0;

  function draw(){
    if(!photo){
      previews.replaceChildren();
      publish.hidden=true;
      return;
    }
    publish.hidden=photo.visibility==='public';
    const ratio=Math.min(1.66,Math.max(.78,photo.width/photo.height));
    previews.replaceChildren(...[
      ['电脑',ratio],
      ['手机',Math.min(ratio,1)],
    ].map(([label,aspect])=>{
      const image=el('img',{src:photo.medium,alt:''});
      image.style.objectPosition=`${x.value}% ${y.value}%`;
      const figure=el('figure',{},el('div',{},image),el('figcaption',{},label));
      figure.firstElementChild.style.aspectRatio=aspect;
      return figure;
    }));
  }
  async function show(id){
    currentId=id||null;
    const token=++request;
    photo=null;
    draw();
    if(!id){status.textContent='未指定封面，展厅会选用该国家可公开的首张照片。';return;}
    try {
      const item=await api(`photos/${id}`);
      if(token!==request)return;
      photo=item;
      status.textContent=item.visibility==='public'?'照片已公开，可作为展厅封面。':'照片仍是私密。只有公开后，展厅才会使用这张封面。';
      draw();
    }catch{
      if(token!==request)return;
      status.textContent='这张照片暂不可用，请从照片库重新选择。';
    }
  }
  function pick(id){
    pickerRoot.replaceChildren();
    photoPicker(pickerRoot,{label:'从照片库选择封面',ids:[id],keepUnavailable:true,onChange:ids=>show(ids[0])});
    show(id);
  }
  async function publishPhoto(){
    const id=currentId;
    if(!id)return;
    await api('photos/batch',{ids:[id],action:'public'});
    if(id===currentId)await show(id);
    notify('封面照片已公开。请保存国家以应用构图及选片。');
  }
  const importButton=button('导入封面照片',()=>run(async()=>{
    if(!file.files[0])throw Error('请先选择要导入的照片。');
    const chosen=file.files[0];
    progress.hidden=false;
    try{
      const imported=await upload('upload',chosen,value=>{progress.value=value;},{'X-BJW-Filename':encodeURIComponent(chosen.name)});
      if(!imported.id)throw Error(imported.message||'未能导入封面。');
      pick(imported.id);
      file.value='';
      notify(imported.outcome==='duplicate'?'已选用照片库里的已有照片。':'照片已导入为私密，可选择公开。');
    }finally{progress.hidden=true;}
  },importButton));
  x.oninput=y.oninput=()=>{
    for(const image of previews.querySelectorAll('img')) image.style.objectPosition=`${x.value}% ${y.value}%`;
  };
  const hidden=el('input',{type:'hidden',name:'cover_id','data-photo-field':''});
  hidden.readPhoto=()=>currentId||'';
  section.append(previews,pickerRoot,el('div',{class:'toolbar country-cover-upload'},file,importButton,publish),progress,status,hidden);
  form.append(section);
  pick(country.cover_id);
}
