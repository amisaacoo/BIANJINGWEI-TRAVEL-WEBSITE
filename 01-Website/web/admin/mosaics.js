import {api,button,choices,editor,el,field,formValues,notify,run,upload} from './helpers.js';
import {photoPicker} from './photo-picker.js';
import {mosaicView} from '/mosaic-view.js';
import {signalArchiveChange} from '/site.js';

const statusNames={draft:'草稿',private:'私密',public:'公开'};
const modeHelp={
  fidelity:'优先匹配目标色彩和轮廓。',
  original:'保留单张照片的原色，关闭拼片色彩校正。',
  balanced:'兼顾目标轮廓和照片本身的色彩。',
  coverage:'先使用每张候选照片，再按匹配结果补充其余格子。候选照片数不能多于网格数。',
  selection:'只使用从照片库里手动选中的照片。',
};

export async function mosaics(panel){
  const records=await api('records');
  let dispose;
  function replace(...children){dispose?.();dispose=null;panel.replaceChildren(...children);}
  async function chooseTarget(work){
    const file=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif','aria-label':'选择目标照片'});
    const form=el('div',{class:'mosaic-upload'},
      el('p',{},work?'替换目标图会清除这件作品的当前拼图，并保存为草稿。':'目标图只用于本机计算。选择一张 JPG、PNG、WebP 或 HEIC，最大 40 MB。'),
      file);
    const status=el('p',{class:'muted',role:'status'});
    const progress=el('progress',{max:1,value:0,hidden:true,'aria-label':'目标图片读取进度'});
    const trigger=button(work?'确认替换':'读取目标图片',()=>run(async()=>{
      if(!file.files[0])throw Error('请先选一张图片。');
      const source=file.files[0];
      progress.hidden=false;
      try{
        const headers={'X-BJW-Filename':encodeURIComponent(source.name)};
        if(work)headers['X-BJW-Revision']=work.revision;
        const received=await upload(work?`mosaics/${work.id}/target`:'mosaics/target',source,value=>{
          progress.value=value;status.textContent=value>=1?'正在处理图片':'正在读取图片';
        },headers);
        close();await edit(received);
      }catch(error){status.textContent=error.message;progress.hidden=true;}
    },trigger),'primary');
    form.append(trigger,progress,status);
    const close=editor(work?'替换目标图':'新建影像马赛克',form);
  }
  async function browse(){
    const works=await api('mosaics');
    const action=el('div',{class:'toolbar'},button('新建马赛克',()=>run(()=>chooseTarget()),'primary'),
      el('a',{href:'/mosaic/',target:'_blank',rel:'noopener'},'打开展厅'));
    const list=el('ul',{class:'row-list mosaic-work-admin'});
    for(const work of works){
      list.append(el('li',{},el('img',{src:work.cover||work.overview||work.target,alt:'',loading:'lazy'}),
        el('div',{},el('strong',{},work.title),el('p',{class:'muted'},[
          statusNames[work.visibility],work.has_result?`${work.cols}×${work.rows} 格`:'待生成',work.sample?'预览样作':'',
        ].filter(Boolean).join(' · '))),
        button('编辑',()=>run(async()=>edit(await api(`mosaics/${work.id}`)))),
        work.has_result?el('a',{class:'button',href:`/admin/api/mosaics/${work.id}/export`},'导出 JPG'):null,
        button('删除',()=>run(()=>remove(work)),'danger')));
    }
    replace(action,works.length?list:el('p',{class:'muted'},'添加目标图，开始第一件作品。'));
  }
  async function remove(work){
    const latest=await api(`mosaics/${work.id}`);
    const body=el('div',{},el('p',{},`确认删除「${latest.title}」及其拼图数据？参与的照片仍保存在照片库中。`));
    const del=button('确认删除作品',()=>run(async()=>{
      await api(`mosaics/${latest.id}`,{revision:latest.revision,delete:true,confirm:true});
      close();await browse();notify('作品已删除。');
    },del),'danger');
    body.append(del);
    const close=editor('删除马赛克',body);
  }
  async function edit(initial){
    let work=initial;
    let dirty=false;
    const original={...work.options};
    const path=`mosaics/${work.id}`;
    const toolbar=el('div',{class:'toolbar mosaic-edit-head'});
    const body=el('div',{class:'mosaic-edit-grid'});
    const config=el('div',{class:'mosaic-config'});
    const right=el('div',{class:'mosaic-edit-right'});
    const stage=el('div',{class:'mosaic-edit-stage'});
    const report=el('p',{class:'mosaic-admin-report',role:'status','aria-live':'polite'});
    const meter=el('progress',{max:1,value:0,hidden:true,'aria-label':'马赛克生成进度'});
    const dataForm=el('form',{class:'form-grid',onsubmit:event=>event.preventDefault()});
    const name=field(dataForm,'作品名称','title',work.title,{required:true,maxlength:110,wide:true});
    const desc=field(dataForm,'描述','description',work.description,{type:'textarea',wide:true,maxlength:2400});
    const position=field(dataForm,'展示顺序','position',work.position,{type:'number',min:-10000,max:10000,required:true});
    const access=field(dataForm,'可见性','visibility',work.visibility,{choices:Object.entries(statusNames)});
    const cover=el('details',{},el('summary',{},'设置自定义封面'));
    const coverIds=photoPicker(cover,{label:'封面可使用照片库中的一张照片',ids:[work.cover_id],onChange:()=>{dirty=true;},keepUnavailable:true});
    config.append(el('h2',{},'作品资料'),dataForm,cover);
    dataForm.addEventListener('input',()=>{dirty=true;});
    const optionsForm=el('form',{class:'form-grid',onsubmit:event=>event.preventDefault()});
    const mode=field(optionsForm,'生成方式','mode',original.mode,{choices:[['balanced','平衡模式'],['fidelity','精准还原'],
      ['original','原始摄影'],['coverage','全部照片参与'],['selection','精选照片']]});
    const shape=field(optionsForm,'单格比例','shape',original.shape,{choices:[['square','正方形'],['landscape','横幅 4∶3'],['portrait','竖幅 3∶4']]});
    const modeText=el('p',{class:'wide muted'});
    optionsForm.append(modeText);
    field(optionsForm,'横向网格密度','columns',original.columns,{type:'number',min:4,max:140,required:true});
    field(optionsForm,'导出单格像素','tile_pixels',original.tile_pixels,{type:'number',min:20,max:160,required:true});
    const strength=field(optionsForm,'颜色匹配强度','strength',original.strength,{type:'range',min:0,max:100});
    const readStrength=el('output',{class:'mosaic-strength'});
    strength.parentElement.append(readStrength);
    const repeat=field(optionsForm,'允许重复使用照片','repeat',original.repeat,{type:'checkbox'});
    const maxRepeat=field(optionsForm,'单张最多使用次数（0 表示自动）','repeat_limit',original.repeat_limit,{type:'number',min:0,max:12000,required:true});
    field(optionsForm,'允许对拼片轻微校色','correct',original.correct,{type:'checkbox'});
    field(optionsForm,'允许适应网格的局部裁切','crop',original.crop,{type:'checkbox'});
    const country=field(optionsForm,'国家','country_id',original.country_id,{choices:choices(records.countries,'全部国家')});
    const album=field(optionsForm,'相册','album_id',original.album_id,{choices:choices(records.albums,'全部相册')});
    field(optionsForm,'拍摄年份','year',original.year,{pattern:'[0-9]{4}',placeholder:'例如 2026',maxlength:4});
    field(optionsForm,'主题','theme',original.theme,{placeholder:'填写照片库里的主题',maxlength:80});
    const solo=field(optionsForm,'仅使用手动选择的照片','manual',original.selected.length>0,{type:'checkbox',wide:true});
    const selectedBox=el('div',{class:'wide'});
    const selected=photoPicker(selectedBox,{label:'参与拼接的照片',ids:original.selected,multiple:true,limit:256,
      scope:()=>({country_id:country.value,album_id:album.value})});
    optionsForm.append(selectedBox);
    const output=el('p',{class:'wide muted'});
    optionsForm.append(output);
    function modes(){
      modeText.textContent=modeHelp[mode.value];
      if(mode.value==='selection')solo.checked=true;
      solo.disabled=mode.value==='selection';
      selectedBox.hidden=!solo.checked;
      maxRepeat.disabled=!repeat.checked;
      readStrength.value=`${strength.value}%`;
      const [tw,th] = shape.value==='landscape'?[4,3]:shape.value==='portrait'?[3,4]:[1,1];
      const cols=Number(optionsForm.elements.columns.value);
      const rows=Math.max(2,Math.round(cols*work.target_height*tw/(work.target_width*th)));
      output.textContent=cols?`约 ${cols} × ${rows} 格 · 共 ${cols*rows} 个小格`:'填写横向密度以计算格数。';
    }
    optionsForm.addEventListener('input',modes);
    optionsForm.addEventListener('change',modes);
    mode.addEventListener('change',()=>{
      strength.value=({fidelity:90,original:38,balanced:70,coverage:68,selection:70})[mode.value];
      modes();
    });

    const save=button('保存作品',()=>run(async()=>{await persist();notify('作品资料已保存。');},save),'primary');
    const make=button(work.has_result?'重新生成':'生成马赛克',()=>run(generate,make),'primary');
    const cancel=button('← 作品列表',()=>run(async()=>{
      if (!dirty || confirm('返回作品列表会舍弃未保存的资料修改。继续吗？')) await browse();
    }));
    const download=el('a',{href:`/admin/api/${path}/export`,class:'button'},'下载 JPG');
    const publicLink=el('a',{target:'_blank',rel:'noopener',href:`/mosaic/?work=${work.id}`},'打开公开页面');
    toolbar.append(cancel,save,download,publicLink);
    const replacePhoto=button('替换目标图',()=>run(()=>chooseTarget(work)));
    const target=el('img',{class:'mosaic-target',alt:'用于匹配的目标图'});
    const goal=el('section',{class:'mosaic-target-box'},el('h3',{},'目标图'),target,replacePhoto);
    const stats=el('p',{class:'muted'});
    config.append(el('h2',{class:'mosaic-options-title'},'拼接参数'),optionsForm,el('div',{class:'toolbar'},make),meter,report);
    right.append(goal,el('h2',{},'作品预览'),stage,stats);
    body.append(config,right);
    replace(toolbar,body);
    let detach;
    dispose=()=>detach?.();

    function preview(){
      target.src=`${work.target}?rev=${work.revision}`;
      download.hidden=!work.has_result;
      publicLink.hidden=work.visibility!=='public'||!work.has_result;
      make.textContent=work.has_result?'重新生成':'生成马赛克';
      detach?.();
      stats.textContent=work.has_result?`${work.cols*work.rows} 格 · 使用 ${work.used} / ${work.candidate_count} 张候选照片`:'';
      if(!work.has_result){stage.replaceChildren(el('p',{class:'muted mosaic-await'},'设定照片范围和参数后，点击「生成马赛克」。'));return;}
      detach=mosaicView(stage,work,photo=>{
        const view=el('div',{class:'mosaic-admin-photo'},el('img',{src:photo.detail,alt:photo.title}),el('p',{},[photo.country,photo.city,photo.date].filter(Boolean).join(' · ')));
        editor(photo.title,view);
      },{allowFullscreen:false});
    }
    async function persist(visibility=access.value){
      if(!dataForm.reportValidity())throw Error('请检查名称与展示顺序。');
      work=await api(path,{revision:work.revision,title:name.value,description:desc.value,position:Number(position.value),
        visibility,cover_id:coverIds()[0]||null});
      dirty=false;preview();return work;
    }
    function options(){
      const data=formValues(optionsForm);
      return {...data,columns:Number(data.columns),tile_pixels:Number(data.tile_pixels),strength:Number(data.strength),
        repeat_limit:Number(data.repeat_limit||0),repeat:repeat.checked,selected:solo.checked?selected():[]};
    }
    async function generate(){
      if(!optionsForm.reportValidity())return;
      const params=options();
      if(solo.checked&&!params.selected.length)throw Error('请先从照片库选片。');
      await persist(work.has_result?access.value:'draft');
      await api(path+'/generate',{revision:work.revision,options:params});
      await poll();
    }
    async function poll(){
      config.setAttribute('aria-busy','true');
      const controls=[make,save,replacePhoto];
      controls.forEach(control=>control.disabled=true);
      try{
        while(body.isConnected){
          const info=await api(path+'/job');
          meter.hidden=info.state!=='working';
          if(info.state==='working'){
            meter.value=info.value;
            report.textContent=[info.stage,info.total?`${info.count} / ${info.total}`:'',`${Math.round(info.value*100)}%`].filter(Boolean).join(' · ');
            if(info.preview&&!work.has_result&&!stage.querySelector('img')){
              const interim=el('img',{class:'mosaic-partial',src:`/admin/api/${path}/preview`,alt:'生成中的阶段预览'});
              interim.onerror=()=>interim.remove();
              stage.replaceChildren(interim);
            }
            await new Promise(resolve=>setTimeout(resolve,410));
          }else if(info.state==='done'){
            work=await api(path);
            access.value=work.visibility;
            preview();
            report.textContent='生成完成。可放大检查每一格，并下载 JPG。';
            signalArchiveChange();
            break;
          }else if(info.state==='error'){
            report.textContent=info.message;
            throw Error(info.message);
          }else break;
        }
      }finally{
        controls.forEach(control=>control.disabled=false);
        config.removeAttribute('aria-busy');
      }
    }
    modes();preview();
    const job=await api(path+'/job');
    if(job.state==='working')run(poll,make);
  }
  await browse();
}
