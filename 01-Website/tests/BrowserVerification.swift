import AppKit
import WebKit
import Darwin

@MainActor final class QA: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var origin: URL!
    var index = 0
    var count = 30000
    let pages = ["/", "/", "/", "atlas/", "admin"]
    let sizes = [(1440,900),(390,844),(820,1024),(390,844),(820,1024)]
    let names = ["桌面画布","手机画布","平板画布","手机地图","平板后台"]
    func applicationDidFinishLaunching(_ note: Notification) {
        origin=URL(string:CommandLine.arguments[1])!
        count=CommandLine.arguments.dropFirst(2).compactMap(Int.init).first ?? 30000
        let position=NSRect(x:45,y:50,width:1440,height:900)
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addUserScript(WKUserScript(
            source:"performance.setResourceTimingBufferSize(4096)",
            injectionTime:.atDocumentStart, forMainFrameOnly:true))
        if CommandLine.arguments.contains("--reduced-motion") {
            config.userContentController.addUserScript(WKUserScript(source:"""
               const realMatchMedia=window.matchMedia.bind(window);
               window.matchMedia=query=>query.includes('prefers-reduced-motion')?{matches:true,addEventListener(){}}:realMatchMedia(query);
               """, injectionTime:.atDocumentStart, forMainFrameOnly:true))
        }
        window=NSWindow(contentRect:position,styleMask:[.titled,.resizable],backing:.buffered,defer:false)
        web=WKWebView(frame:position,configuration:config)
        web.navigationDelegate=self
        window.contentView=web
        window.orderFrontRegardless()
        next()
    }
    func next() {
        if index==pages.count { exit(0) }
        window.setContentSize(NSSize(width:sizes[index].0,height:sizes[index].1))
        web.load(URLRequest(url:URL(string:pages[index],relativeTo:origin)!))
    }
    func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) {
        print(error); exit(2)
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) {
        Task {
            do {
                let result=try await web.callAsyncJavaScript("const expectedCount=\(count);\n"+common+checks[index],arguments:[:],contentWorld:.page)
                print(names[index],result ?? "passed"); fflush(stdout)
                index += 1
                next()
            } catch {
                print(names[index],error); exit(1)
            }
        }
    }
    let common="""
        const $=q=>document.querySelector(q);
        const wait=ms=>new Promise(r=>setTimeout(r,ms));
        const until=async(q)=>{for(let i=0;i<160;i++){if(q())return;await wait(50);} throw Error('Timed out: '+q);};
        const assert=(q,message)=>{if(!q)throw Error(message);};
        const count=()=>document.querySelectorAll('.photo').length;
        const fits=()=>document.documentElement.scrollWidth<=innerWidth+1;
        const images=()=>performance.getEntriesByType('resource').filter(entry=>entry.name.includes('/media/objects/'));
        const zoom=()=>parseInt($('#zoom-value').value,10);
        const s=()=>$('#stage');
        const chart=()=>$('#world');
        const drag=()=>{
          const stage=s();
          stage.setPointerCapture=()=>{};
          const send=(type,id,x,y)=>stage.dispatchEvent(new PointerEvent(type,{pointerId:id,pointerType:'touch',clientX:x,clientY:y,bubbles:true,button:0}));
          const a=stage.getBoundingClientRect();
          const x=a.left+a.width/2,y=a.top+a.height/2;
          send('pointerdown',1,x-30,y);send('pointerdown',2,x+30,y);
          send('pointermove',1,x-53,y);send('pointermove',2,x+53,y);
          send('pointerup',1,x-53,y);send('pointerup',2,x+53,y);
        };
        const ready=async()=>{try{
          await until(()=>$('#photo-count').value.startsWith(expectedCount+' ')&&[...document.querySelectorAll('.photo img')].some(img=>img.naturalWidth>0));
        }catch(error){throw Error('Count='+$('#photo-count').value+' Empty='+$('#empty').hidden+' '+$('#empty-message').textContent+' Cards='+count()+' Transform='+chart().style.transform+' Resources='+performance.getEntriesByType('resource').map(r=>r.name.slice(-38)).join(','));}};
        """
    let checks=[
        """
        await ready();
        const cold=Math.round(performance.now());
        const initial=count();
        await wait(320);
        assert(images().some(entry=>entry.name.endsWith('thumb.webp')),'Thumbnail missing');
        assert(!images().some(entry=>entry.name.endsWith('detail.webp')),'High resolution image before open');
        const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if(reduced){
          const planes=()=>[...document.querySelectorAll('.depth')].map(el=>el.style.transform).join();
          assert($('#tour-toggle').getAttribute('aria-label')==='继续漫游','Reduced motion should start paused');
          const initialDepth=planes();
          await wait(280);
          assert(initialDepth===planes(),'Reduced motion did not freeze the depth camera');
          const stage=s(), area=stage.getBoundingClientRect();
          stage.setPointerCapture=()=>{};
          const emit=(type,x)=>stage.dispatchEvent(new PointerEvent(type,{pointerId:9,clientX:x,clientY:area.top+100,bubbles:true,button:0}));
          emit('pointerdown',100); emit('pointermove',240); emit('pointerup',240);
          await wait(34);
          const stopped=chart().style.transform;
          await wait(168);
          assert(stopped===chart().style.transform,'Inertia did not respect reduced motion');
          $('#reset').click();
          await wait(60);
        }
        let peak=count(), times=[];
        for(let i=0;i<96;i++){
          const start=performance.now();
          s().dispatchEvent(new KeyboardEvent('keydown',{key:i%3?'ArrowRight':'ArrowDown',bubbles:true,cancelable:true}));
          await new Promise(requestAnimationFrame);
          times.push(performance.now()-start);
          peak=Math.max(peak,count());
        }
        for(let i=0;i<6;i++)$('#zoom-out').click();
        await wait(560);
        peak=Math.max(peak,count());
        const minimumZoom=zoom();
        assert(minimumZoom<=50,'Minimum zoom unavailable');
        assert(peak<120,'Too many live photo nodes: '+peak);
        assert(!images().some(entry=>entry.name.endsWith('detail.webp')),'HD downloaded while panning');
        $('#filter-toggle').click();
        const country=$('select[name=country]');
        country.value='示例国家 B';
        const filterStart=performance.now();
        country.dispatchEvent(new Event('change',{bubbles:true}));
        const filterMs=Math.round(performance.now()-filterStart);
        assert($('#match-count').value===Math.floor((expectedCount+1)/3)+' 张照片','Incorrect filter result');
        $('#filter-close').click();
        $('#random').click();
        await until(()=>$('#viewer').open&&$('#viewer-image').src.endsWith('detail.webp')&&$('#viewer-image').naturalWidth>0);
        await until(()=>images().some(entry=>entry.name.endsWith('detail.webp')));
        assert(images().filter(entry=>entry.name.endsWith('detail.webp')).length===1,'Unexpected detail requests');
        times.sort((a,b)=>a-b);
        return {reducedMotion:reduced, coldMs:cold, initialNodes:initial,maxNodes:peak, filterMs, minimumZoom, thumbnailRequests:images().filter(r=>r.name.endsWith('thumb.webp')).length, highestResolutionRequests:1,p50FrameMs:times[48],p95FrameMs:times[91]};
        """,
        """
        await ready();
        assert(innerWidth<500&&fits(),'Mobile layout overflow');
        drag();
        await until(()=>zoom()>140);
        const phoneZoom=zoom();
        $('#reset').click();
        await until(()=>zoom()===100);
        return {width:innerWidth,pinchZoom:phoneZoom,clipped:false};
        """,
        """
        await ready();
        assert(innerWidth>=740&&innerWidth<=900&&fits(),'Tablet layout overflow');
        drag();
        await until(()=>zoom()>140);
        const tabletZoom=zoom();
        $('#reset').click();
        await until(()=>zoom()===100);
        return {width:innerWidth,pinchZoom:tabletZoom,clipped:false};
        """,
        """
        const globe=await until(()=>$('.atlas-stage canvas'))||$('.atlas-stage canvas');
        await until(()=>globe.width>300&&globe.getContext('2d').getImageData(globe.width*.49,globe.height*.504,1,1).data[3]===255);
        assert(fits(),'Atlas overflow');
        const switcher=[...document.querySelectorAll('button')].find(button=>button.textContent==='二维地图');
        switcher.click();
        await wait(300);
        assert(switcher.getAttribute('aria-pressed')==='true','Map switch unavailable');
        return {width:innerWidth,drawnGlobe:true,flatMap:true};
        """,
        """
        await until(()=>$('.photo-record'));
        assert(fits(),'Admin overflow');
        const query=$('input[name=q]');
        const last=String(expectedCount).padStart(5,'0');
        query.value='性能测试照片 '+last;
        const started=performance.now();
        query.form.requestSubmit();
        await until(()=>document.querySelectorAll('.photo-record').length===1&&$('.photo-record').textContent.includes(last));
        return {width:innerWidth, searchMs:Math.round(performance.now()-started),results:1};
        """
    ]
}
@main struct Run {
    @MainActor static func main() {
        let app=NSApplication.shared
        let qa=QA(); app.delegate=qa; app.setActivationPolicy(.accessory); app.run()
    }
}
