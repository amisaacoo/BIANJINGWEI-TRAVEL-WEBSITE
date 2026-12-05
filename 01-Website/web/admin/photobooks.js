import {api,button,choices,editor,el,field,notify,run} from './helpers.js';
import {photoPicker} from './photo-picker.js';
import {layouts,makeCover,makePage,photoSlot} from '/book-pages.js';
import {bookReader} from '/book-reader.js';

const statuses={draft:'草稿',private:'私密',public:'公开'};
const linkNames={countries:'国家',cities:'城市',trips:'旅行记录',stories:'故事'};
const blankBook=()=>({title:'',english:'',subtitle:'',introduction:'',travel_date:'',theme:'',position:0,
  visibility:'draft',cover_id:null,back_id:null,pages:[],links:{countries:[],cities:[],trips:[],stories:[]},media:{}});
const pageOf=layout=>({layout,title:'',body:'',trip_id:null,photos:[]});
const readOnlyBody=async()=>await fetch('/travel.json').then(r=>r.ok?r.json():{cities:[],trips:[]});

export async function photobooks(panel) {
  function loadList() { return run(showList); }
  async function showList() {
    const entries=await api('photobooks');
    const toolbar=el('div',{class:'toolbar'},
      button('新建画册',()=>edit(blankBook()),'primary'),
      el('a',{href:'/photobooks/',target:'_blank',rel:'noopener'},'打开展厅'));
    const list=el('ul',{class:'row-list book-admin-list'});
    for(const item of entries) {
      const visual=item.cover?el('img',{src:item.cover.thumb,alt:'',loading:'lazy'}):null;
      const info=el('div',{},el('strong',{},item.title),
        el('p',{class:'muted'},[statuses[item.visibility],`${item.page_count} 页`,item.sample?'预览样册':'',item.blocked?'所用照片不可公开':''].filter(Boolean).join(' · ')));
      list.append(el('li',{},visual,info,
        button('编辑',()=>run(async()=>edit(await api(`photobooks/${item.id}`)))),
        button('复制',()=>run(async()=>{
          const original=await api(`photobooks/${item.id}`);
          const copy={...original,id:null,title:`${original.title.slice(0,95)} · 副本`,visibility:'draft',sample:0};
          const saved=await api('photobooks',copy);
          await edit(saved);
          notify('已保存为草稿副本。');
        })),
        button('删除',()=>run(async()=>{
          const latest=await api(`photobooks/${item.id}`);
          const form=el('div',{},el('p',{},`删除「${latest.title}」及其中的版面。照片仍保存在照片库中。`));
          const confirm=button('确认删除画册',()=>run(async()=>{
            await api(`photobooks/${latest.id}`,{delete:true,confirm:true,revision:latest.revision});
            close(); await loadList(); notify('画册已删除。');
          },confirm),'danger');
          form.append(confirm);
          const close=editor('删除画册',form);
        }),'danger')));
    }
    panel.replaceChildren(toolbar,entries.length?list:el('p',{class:'muted'},'新建一本画册，或从已有照片批量生成版面。'));
  }

  async function edit(book) {
    const [records,travel]=await Promise.all([api('records'),readOnlyBody()]);
    const state=structuredClone(book);
    let selected=state.pages.length?0:-1;
    let showingBack=false, changed=!state.id, dragged=null, paintId=0;
    const pendingMedia=new Map();
    const body=el('div',{class:'book-editor-grid'});
    const options=el('div',{class:'book-editor-options'});
    const live=el('section',{class:'book-edit-preview','aria-label':'当前版面预览'});
    const coverControls=el('div');
    const strip=el('ol',{class:'book-edit-strip','aria-label':'画册版面顺序'});
    const pageControls=el('div');
    const heading=el('strong',{},state.title||'新建画册');
    const feedback=el('span',{class:'muted','aria-live':'polite'},changed?'尚未保存':'已保存');
    const save=button('保存画册',()=>run(persist,save),'primary');
    const toolbar=el('div',{class:'toolbar book-edit-head'},button('← 画册列表',()=>{
      if (!changed || confirm('返回列表会舍弃本次未保存的修改。现在返回吗？')) loadList();
    }),heading,feedback,save,button('预览整本',()=>run(preview)));
    const publicLink=el('a',{target:'_blank',rel:'noopener',hidden:true},'打开公开页面');
    toolbar.append(publicLink);
    const metadata=el('form',{class:'form-grid book-edit-meta',onsubmit:event=>event.preventDefault()});
    const coverSection=el('details',{},el('summary',{},'封面与封底'),coverControls);
    const infoSection=el('details',{open:!state.id},el('summary',{},'画册资料与公开状态'),metadata);
    const references=el('div',{class:'book-links-grid'});
    const refsSection=el('details',{},el('summary',{},'关联旅行内容'),references);
    const pagesSection=el('section',{class:'book-edit-pages'},el('h2',{},'版面'),strip,pageControls);
    const bulk=el('details',{},el('summary',{},'批量选择照片并自动排版'));
    const bulkScope=el('div',{class:'form-grid'});
    const album=field(bulkScope,'相册范围','album','',{choices:choices(records.albums,'全部相册')});
    const place=field(bulkScope,'国家范围','country','',{choices:choices(records.countries,'全部国家')});
    bulk.append(bulkScope);
    const bulkPick=photoPicker(bulk,{label:'参与自动排版的照片',multiple:true,
      scope:()=>({country_id:place.value,album_id:album.value})});
    bulk.append(button('追加自动排版',()=>run(async()=>{
      const ids=bulkPick();
      if (!ids.length) throw Error('请先在照片库里选片。');
      await Promise.all(ids.map(loadPhoto));
      const additions=[];
      for(let i=0;i<ids.length;){
        const pk=ids[i];
        const photo=state.media[pk];
        if (photo?.width > photo?.height * 1.22) {
          additions.push({...pageOf('spread'),photos:[photoSlot(pk)]});i++;
        } else if (ids.length-i>=2 && additions.length%3===1) {
          additions.push({...pageOf('duo'),photos:ids.slice(i,i+2).map(photoSlot)});i+=2;
        } else {
          additions.push({...pageOf('photo'),photos:[photoSlot(pk)]});i++;
        }
      }
      if(state.pages.length+additions.length>120) throw Error('每本画册最多支持 120 个版面。');
      selected=state.pages.length;
      state.pages.push(...additions);
      if(!state.cover_id){state.cover_id=ids[0];paintCovers();}
      mark();paintPages();renderPreview();notify(`已追加 ${additions.length} 个版面，请点击保存。`);
    }),'primary'));
    pagesSection.prepend(bulk);
    options.append(infoSection,coverSection,refsSection,pagesSection);
    body.append(options,live);
    panel.replaceChildren(toolbar,body);

    for(const [label,key,limit] of [
      ['中文标题','title',100],['英文标题','english',100],['副标题','subtitle',150],['旅行时间','travel_date',100],
      ['摄影主题','theme',120],['画册简介','introduction',1200],
    ]) {
      const input=field(metadata,label,key,state[key],{maxlength:limit,required:key==='title',
        type:key==='introduction'?'textarea':'text',wide:key==='introduction'});
      input.addEventListener('input',()=>{state[key]=input.value;heading.textContent=state.title||'新建画册';mark();renderPreview();});
    }
    const position=field(metadata,'展示顺序（数字小的靠前）','position',state.position,{type:'number',min:-10000,max:10000,required:true});
    position.oninput=()=>{state.position=Number(position.value);mark();};
    const visibility=field(metadata,'可见性','visibility',state.visibility,{choices:Object.entries(statuses)});
    visibility.onchange=()=>{state.visibility=visibility.value;mark();};
    const warning=el('p',{class:'wide muted'},state.blocked?'此册含有私密、回收站或仅预览可用的照片。':
      '公开画册仅可使用公开照片。草稿和私密画册可在后台预览。');
    metadata.append(warning);

    for(const [key,label] of Object.entries(linkNames)) {
      const fieldset=el('fieldset',{},el('legend',{},label));
      const set=new Set(state.links[key] || []);
      for(const entry of records[key]) {
        const check=el('input',{type:'checkbox',checked:set.has(entry.id)});
        check.onchange=()=>{
          if(check.checked && set.size>=30){check.checked=false;notify('每类最多选择 30 项。',true);return;}
          if(check.checked)set.add(entry.id);else set.delete(entry.id);
          state.links[key]=[...set];
          mark();
        };
        fieldset.append(el('label',{},check,entry.name||entry.title));
      }
      if(!records[key].length)fieldset.append(el('span',{class:'muted'},'暂无记录'));
      references.append(fieldset);
    }

    function routeFor(page) {
      const trip=travel.trips.find(entry=>entry.id===page.trip_id);
      if(!trip)return [];
      const byId=new Map(travel.cities.map(city=>[city.id,city]));
      return trip.stops.map(id=>byId.get(id)).filter(city=>city?.point);
    }

    function mark() {
      changed=true;
      feedback.textContent='有未保存的修改';
    }
    function showPublicLink() {
      publicLink.hidden=state.visibility!=='public'||!state.id||state.blocked;
      publicLink.href=`/photobooks/?book=${state.id}`;
    }
    async function persist() {
      if(!metadata.reportValidity())return;
      const payload={title:state.title,english:state.english,subtitle:state.subtitle,introduction:state.introduction,
        travel_date:state.travel_date,theme:state.theme,position:state.position,visibility:state.visibility,
        cover_id:state.cover_id,back_id:state.back_id,pages:state.pages,links:state.links,revision:state.revision};
      body.inert=true;
      let saved;
      try {saved=await api(state.id?`photobooks/${state.id}`:'photobooks',payload);}
      finally {body.inert=false;}
      Object.assign(state,saved);
      pendingMedia.clear();
      changed=false;feedback.textContent='已保存';heading.textContent=state.title;showPublicLink();
      paintCovers();paintPages();renderPreview();notify('画册已保存。');
      return saved;
    }
    function loadPhoto(id) {
      if(!id || Object.hasOwn(state.media,id)) return Promise.resolve();
      if(!pendingMedia.has(id))pendingMedia.set(id,api(`photos/${id}`).then(data=>{state.media[id]=data;}).catch(()=>{state.media[id]=null;}));
      return pendingMedia.get(id);
    }
    async function renderPreview() {
      const token=++paintId;
      const page=state.pages[selected];
      await Promise.all((page?page.photos.map(item=>item.photo_id):[showingBack?state.back_id:state.cover_id]).map(loadPhoto));
      if(token!==paintId||!live.isConnected)return;
      const label=page?`版面 ${selected+1} · ${layouts[page.layout][0]}`:showingBack?'封底':'封面';
      const sheet=el('div',{class:`book-preview-sheet${page?.layout==='spread'?' is-spread':''}`},
        page?makePage(state,{...page,route:routeFor(page)}):makeCover(state,showingBack));
      live.replaceChildren(el('h2',{},'实时预览'),sheet,el('p',{class:'muted'},label));
    }
    async function preview() {
      await Promise.all([...new Set([state.cover_id,state.back_id,...state.pages.flatMap(p=>p.photos.map(item=>item.photo_id))])].map(loadPhoto));
      const previewRoot=el('div',{class:'book-admin-reader'});
      const close=editor('画册阅读预览',previewRoot);
      const readerBook={...state,pages:state.pages.map(page=>({...page,route:routeFor(page)}))};
      const dispose=bookReader(previewRoot,readerBook);
      document.getElementById('editor').addEventListener('close',dispose,{once:true});
      return close;
    }
    function paintCovers() {
      coverControls.replaceChildren();
      for(const [label,key] of [['选择封面','cover_id'],['选择封底','back_id']]) {
        photoPicker(coverControls,{label,ids:[state[key]],keepUnavailable:true,onChange:ids=>{
          state[key]=ids[0]||null;selected=-1;showingBack=key==='back_id';mark();paintPages();renderPreview();
        }});
      }
    }
    function choosePage(index, back=false) {
      selected=index;showingBack=back;paintPages();renderPreview();
    }
    function move(from,to) {
      if(from===null||to<0||to>=state.pages.length||from===to)return;
      const page=state.pages.splice(from,1)[0];
      state.pages.splice(to,0,page);
      mark();choosePage(to);
    }
    function paintPages() {
      const items=state.pages.map((page,index)=>{
        const name=button(`${index+1}  ${layouts[page.layout][0]}`,()=>choosePage(index));
        name.setAttribute('aria-pressed',String(index===selected));
        const up=button('上移',()=>move(index,index-1));
        const down=button('下移',()=>move(index,index+1));
        up.disabled=index===0;down.disabled=index===state.pages.length-1;
        return el('li',{draggable:'true',ondragstart:event=>{dragged=index;event.dataTransfer.setData('text/plain',String(index));},
          ondragover:event=>{if(dragged!==null)event.preventDefault();},
          ondrop:event=>{event.preventDefault();move(dragged,index);dragged=null;},ondragend:()=>{dragged=null;}},
          name,up,down);
      });
      const first=button('封面',()=>choosePage(-1,false));
      const last=button('封底',()=>choosePage(-1,true));
      first.setAttribute('aria-pressed',String(selected===-1&&!showingBack));
      last.setAttribute('aria-pressed',String(selected===-1&&showingBack));
      strip.replaceChildren(el('li',{},first),...items,el('li',{},last));
      const add=button('新增版面',()=>{
        if(state.pages.length>=120){notify('每本画册最多支持 120 个版面。',true);return;}
        const index=selected>=0?selected+1:state.pages.length;
        state.pages.splice(index,0,pageOf('photo'));mark();choosePage(index);
      },'primary');
      pageControls.replaceChildren(el('div',{class:'toolbar'},add));
      const page=state.pages[selected];
      if(!page)return;
      const form=el('form',{class:'form-grid book-edit-page',onsubmit:event=>event.preventDefault()});
      const format=field(form,'页面版式','layout',page.layout,{choices:Object.entries(layouts).map(([id,value])=>[id,value[0]])});
      format.onchange=()=>{
        const limit=layouts[format.value][1];
        if(page.photos.length>limit&&!confirm('切换版式将移除本页放不下的照片关联。继续吗？')){format.value=page.layout;return;}
        page.layout=format.value;page.photos=page.photos.slice(0,limit);mark();paintPages();renderPreview();
      };
      for(const [label,key] of [['页标题','title'],['文字','body']]){
        const input=field(form,label,key,page[key],{maxlength:key==='body'?950:130,wide:true,type:key==='body'?'textarea':'text'});
        input.oninput=()=>{page[key]=input.value;mark();renderPreview();};
      }
      if(page.layout==='route') {
        const trip=field(form,'路线来自旅行记录','trip_id',page.trip_id,{choices:choices(records.trips,'选择有公开路线的旅行')});
        trip.onchange=()=>{page.trip_id=Number(trip.value)||null;mark();renderPreview();};
      }
      const capacity=layouts[page.layout][1];
      if(capacity){
        const crop=el('div',{class:'wide book-slot-controls'});
        photoPicker(form,{label:'本页照片',ids:page.photos.map(item=>item.photo_id),multiple:capacity>1,limit:capacity,keepUnavailable:true,
          onChange:ids=>{
            page.photos=ids.map(id=>page.photos.find(slot=>slot.photo_id===id)||photoSlot(id));
            mark();adjustSlots();renderPreview();
          }});
        function adjustSlots(){
          crop.replaceChildren(...page.photos.map((slot,index)=>{
            const section=el('fieldset',{class:'form-grid'},el('legend',{},`照片 ${index+1} 的位置与裁切`));
            const fit=field(section,'显示方式','fit',slot.fit,{choices:[['contain','显示全图'],['cover','填满版面']]});
            fit.onchange=()=>{slot.fit=fit.value;mark();renderPreview();};
            for(const [label,key,min] of [['横向位置','x',0],['纵向位置','y',0],['显示大小','size',50]]){
              const slider=field(section,label,key,slot[key],{type:'range',min,max:100});
              slider.oninput=()=>{slot[key]=Number(slider.value);mark();renderPreview();};
            }
            return section;
          }));
        }
        adjustSlots();form.append(crop);
      }
      pageControls.append(form,button('移除本版面',()=>{
        if(!confirm('移除这个版面？里面的照片仍保存在照片库中。'))return;
        state.pages.splice(selected,1);mark();choosePage(Math.min(selected,state.pages.length-1));
      },'danger'));
    }
    showPublicLink();paintCovers();paintPages();renderPreview();
  }
  await showList();
}
