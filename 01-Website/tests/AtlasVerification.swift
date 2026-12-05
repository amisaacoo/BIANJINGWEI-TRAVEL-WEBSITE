import AppKit
import WebKit

@MainActor final class QA: NSObject, NSApplicationDelegate, WKNavigationDelegate {
 var window: NSWindow!
 var web: WKWebView!
 var base: URL!
 var output: URL!
 var phase=0
 let pages=["atlas/","/","atlas/","admin/#records"]
 func applicationDidFinishLaunching(_ note: Notification) {
  base=URL(string:CommandLine.arguments[1])!
  output=URL(fileURLWithPath:CommandLine.arguments[2],isDirectory:true)
  let rect=NSRect(x:20,y:25,width:1420,height:920)
  window=NSWindow(contentRect:rect,styleMask:[.titled,.resizable],backing:.buffered,defer:false)
  let config=WKWebViewConfiguration()
  config.websiteDataStore = .nonPersistent()
  web=WKWebView(frame:rect,configuration:config)
  web.navigationDelegate=self
  window.contentView=web
  window.orderFrontRegardless()
  advance()
 }
 func advance(){
  if phase==pages.count {exit(0)}
  if phase==2 {window.setContentSize(NSSize(width:390,height:844))}
  if phase==3 {window.setContentSize(NSSize(width:1420,height:920))}
  web.load(URLRequest(url:URL(string:pages[phase],relativeTo:base)!))
 }
 func webView(_ webView: WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error){
  print(error);exit(2)
 }
 func check(_ script:String) async throws -> Any {
  let allowSave=CommandLine.arguments.contains("--save") ? "true" : "false"
  return (try await web.callAsyncJavaScript("const allowSave=\(allowSave);\n"+common+script,arguments:[:],contentWorld:.page)) ?? true
 }
 func snap(_ name:String) async throws{
  try await Task.sleep(for:.milliseconds(420))
  let image=try await web.takeSnapshot(configuration:nil)
  let bitmap=NSBitmapImageRep(data:image.tiffRepresentation!)!
  try bitmap.representation(using:.png,properties:[:])!.write(to:output.appendingPathComponent(name+".png"))
 }
 func webView(_ webView: WKWebView,didFinish navigation:WKNavigation!){
  Task {
   do {
    switch phase {
    case 0:
     print("Atlas",try await check(atlas))
     try await snap("世界足迹-浅色")
     _=try await check("$('#theme').click();return true")
     try await snap("世界足迹-深色")
     _=try await check("$('#theme').click();return true")
    case 1:
     print("Explore",try await check(explore))
     try await snap("无限影像")
    case 2:
     print("Mobile",try await check(mobile))
     try await snap("世界足迹-手机")
    default:
     print("Admin",try await check(admin))
    }
    phase+=1
    advance()
   }catch{print("phase",phase,error);exit(1)}
  }
 }
 let common="""
   const $=q=>document.querySelector(q);
   const wait=ms=>new Promise(r=>setTimeout(r,ms));
   const until=async(q)=>{for(let i=0;i<120;i++){const x=q();if(x)return x;await wait(50);}throw Error('Timed out '+q);};
   const assert=(ok,name)=>{if(!ok)throw Error(name);};
   const find=(text)=>[...document.querySelectorAll('button')].find(b=>b.textContent===text);
   """
 let atlas="""
   const map=await until(()=>$('.atlas-stage canvas'));
   const read=()=>Array.from(map.getContext('2d').getImageData(map.width*.18,map.height*.47,12,12).data).join();
   await until(()=>map.getContext('2d').getImageData(map.width*.245,map.height*.504,1,1).data[3]>0&&$('.atlas-print-top img')?.naturalWidth>0);
   assert($('.atlas-details h2').textContent==='埃及', 'Initial featured country');
   const pic=$('.atlas-print-top img'), cap=$('.atlas-caption');
   assert(pic.getBoundingClientRect().bottom < cap.getBoundingClientRect().top,'Printed image overlaps caption');
   const stage=$('.atlas-stage'), exhibit=$('.atlas-exhibit'), area=map.getBoundingClientRect();
   assert(stage.getBoundingClientRect().right >= exhibit.getBoundingClientRect().right,'Atlas stage does not span photo area');
   assert(getComputedStyle(stage).backgroundColor==='rgba(0, 0, 0, 0)'&&getComputedStyle(exhibit).backgroundColor==='rgba(0, 0, 0, 0)','Atlas reintroduced opaque panels');
   map.setPointerCapture=()=>{};
   for(const type of ['pointerdown','pointerup'])map.dispatchEvent(new PointerEvent(type,{pointerId:1,button:0,
       clientX:area.left+area.width*.245,clientY:area.top+area.height*.504}));
   await until(()=>$('.atlas-details h2').textContent!=='埃及'&&$('select[aria-label="选择城市"]').value);
   const snapshot=read();
   const country=[...document.querySelectorAll('.atlas-country')].find(b=>b.textContent.includes('中国'));
   country.click();
   await until(()=>$('.atlas-details h2')?.textContent==='中国'&&$('.atlas-print-top img')?.naturalWidth>0);
   await wait(740);
   assert(read()!==snapshot,'Country focus did not rotate globe');
   const egypt=[...document.querySelectorAll('.atlas-country')].find(b=>b.textContent.includes('埃及'));
   egypt.click();
   await wait(750);
   const before=$('.atlas-caption strong').textContent;
   $('button[aria-label="下一张精选"]').click();
   assert(before!==$('.atlas-caption strong').textContent,'Next print');
   $('.atlas-print-top').click();
   await until(()=>$('#viewer').open&&$('#viewer-image').src.endsWith('/detail.webp'));
   $('#viewer-close').click();
   $('button[aria-label="上一张精选"]').click();
   find('二维地图').click();
   await wait(150);
   assert(find('二维地图').getAttribute('aria-pressed')==='true','Map fallback');
   find('3D 地球').click();
   find('复位').click();
   assert(!document.querySelector('.section a[href="/timeline/"]'),'Removed timeline link');
   return {sharedScene:true,cityMarker:true,focus:true,print:true,fullPhoto:true,mapSwitch:true,oldTimelineHidden:true};
   """
 let mobile="""
   await until(()=>$('.atlas-print-top img')?.naturalWidth>0);
   assert(innerWidth===390 && document.documentElement.scrollWidth<=391,'Mobile overflow');
   assert($('.atlas-exhibit').getBoundingClientRect().top > $('.atlas-map-pane').getBoundingClientRect().top,'Mobile order');
   return {width:innerWidth,stacked:true};
   """
 let explore="""
   await until(()=>document.querySelectorAll('.photo').length>=3&&$('.photo img')?.naturalWidth>0);
   const stage=$('#stage');
   const pose=()=>new DOMMatrix($('#world').style.transform);
   const key=k=>stage.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));
   const tour=$('#tour-toggle');
   const composition=()=>[...document.querySelectorAll('.photo[tabindex="0"]')]
     .map(item=>item.dataset.key+':'+item.style.left+':'+item.style.top).sort().join();
   const tracker=()=>[...document.querySelectorAll('.photo[tabindex="0"]')].filter(item=>item.firstElementChild.naturalWidth)
     .map(item=>[item,item.getBoundingClientRect().width]);
   const view=tracker();
   const openingZoom=pose().m11;
   const range=()=>new Set([...document.querySelectorAll('.photo')].map(item=>item.dataset.plane));
   const planes=range();
   assert(tour.getAttribute('aria-label')==='暂停漫游','Tour did not start by default');
   await until(()=>view.some(([item,width])=>item.isConnected&&item.getBoundingClientRect().width>width*1.08));
   assert(pose().m11===openingZoom&&$('#zoom-value').value==='100%','Tour changed manual zoom');
   await until(()=>[...range()].some(id=>!planes.has(id))&&[...planes].some(id=>!range().has(id)));
   tour.click();
   await wait(120);
   const depthPose=()=>[...document.querySelectorAll('.depth')].map(el=>el.style.transform).join();
   const paused=depthPose();
   await wait(500);
   assert(paused===depthPose(),'Pause did not freeze the gallery');
   tour.click();
   await until(()=>depthPose()!==paused);
   tour.click();
   const newest=()=>Math.max(...range());
   const settledAt=newest();
   for(let i=0;i<4;i++)stage.dispatchEvent(new WheelEvent('wheel',{deltaY:200,bubbles:true,cancelable:true}));
   await until(()=>newest()>settledAt);
   assert($('#zoom-value').value==='100%','Regular scroll should move through depth');
   const advanced=newest();
   for(let i=0;i<8;i++)stage.dispatchEvent(new WheelEvent('wheel',{deltaY:-200,bubbles:true,cancelable:true}));
   await until(()=>newest()<advanced);
   $('#reset').click();
   await wait(380);
   const home=composition();
   key('ArrowRight');key('ArrowDown');
   await wait(430);
   const before=pose();
   const visible=[...document.querySelectorAll('.photo')].find(b=>b.tabIndex===0);
   visible.click();
   await until(()=>$('#viewer').open);
   $('#viewer-close').click();
   await wait(450);
   const after=pose();
   assert(Math.abs(before.m41-after.m41)<1&&Math.abs(before.m42-after.m42)<1,'Restore view after detail');
   for(const k of ['ArrowRight','ArrowDown','ArrowLeft','ArrowUp']){
     for(let i=0;i<34;i++)key(k);
     await wait(275);
     assert(document.querySelectorAll('.photo').length>0,'Empty distant region '+k);
   }
   $('#reset').click();
   await wait(450);
   assert(composition()===home,'Layout after travelling back changed');
   tour.click();
   return {autoplay:true,replenishment:true,pauseResume:true,wheelDepth:true,restore:true,stableLayout:true,distantRegions:4};
   """
 let admin="""
   await until(()=>$('#workspace .record-tabs'));
   assert(!find('时间轴事件'),'Removed independent event editor');
   const countries=await until(()=>[...document.querySelectorAll('.row-list li')].find(row=>row.textContent.includes('埃及')));
   [...countries.querySelectorAll('button')].find(b=>b.textContent==='编辑').click();
   await until(()=>$('#editor').open&&$('#editor .photo-picker'));
   const section=[...$('#editor').querySelectorAll('.photo-picker')].find(el=>el.textContent.includes('地图精选照片'));
   [...section.querySelectorAll('button')].find(b=>b.textContent==='搜索照片').click();
   await until(()=>section.querySelector('button[data-photo] img'));
   const inputs=section.querySelectorAll('button[data-photo]');
   assert(inputs.length===4,'Expected scoped four Egyptian sample photos');
   inputs[0].click();inputs[1].click();
   assert(section.querySelectorAll('.picker-selected li').length===2,'Multi-select failed');
   if(allowSave) {
     const expected=[inputs[1].dataset.photo,inputs[0].dataset.photo];
     [...section.querySelectorAll('.picker-selected li')][1].querySelectorAll('button')[1].click();
     $('#editor form').requestSubmit();
     await until(()=>!$('#editor').open&&$('#status').textContent.includes('已保存'));
     const data=await fetch('/travel.json').then(response=>response.json());
     const egypt=data.countries.find(country=>country.code==='EG');
     assert(egypt.featured.slice(0,2).map(photo=>photo.id).join()===expected.join(),'Saved order failed');
   } else $('#dismiss').click();
   return {scopedSearch:true,selection:true,savedOrder:allowSave};
   """
}
@main struct Main{
 @MainActor static func main(){
  let app=NSApplication.shared
  let qa=QA()
  app.delegate=qa
  app.setActivationPolicy(.accessory)
  app.run()
 }
}
