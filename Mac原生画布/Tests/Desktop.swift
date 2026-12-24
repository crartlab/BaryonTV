import Cocoa
import WebKit
import MetalKit

// Run against an isolated local service and the native-canvas-interaction fixture.
@MainActor
func verifyWorkspace(_ app: DesktopWorkspace) {
    Task { @MainActor in
        let env = ProcessInfo.processInfo.environment
        func run(_ js: String) async throws -> Any? {
            try await app.controls.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: .page)
        }
        @MainActor func capture(_ suffix: String) {
            guard let prefix = env["CANVAS_TEST_CAPTURE"] else { return }
            let task = Process()
            task.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
            task.arguments = ["-x","-l",String(app.window.windowNumber),prefix+suffix+".png"]
            try? task.run(); task.waitUntilExit()
        }
        do {
            var ready = false
            for _ in 0..<180 {
                try await Task.sleep(nanoseconds: 150_000_000)
                if let loaded = try? await run("return Boolean(document.querySelector('#welcome[open]'))"), loaded as? Bool == true {
                    ready = true; break
                }
            }
            if !ready {
                let detail = try await run("return [location.href,document.readyState,document.querySelector('#toast')?.textContent,document.querySelector('#status')?.textContent,typeof desktopCanvas,document.documentElement.outerHTML.length].join(' | ')")
                throw NSError(domain: "页面启动", code: 1, userInfo:[NSLocalizedDescriptionKey:"\(detail ?? "")"])
            }
            if env["CANVAS_TEST_DASHBOARDS"] == "1" {
                var opened = [String]()
                app.openExternalURL = { opened.append($0.absoluteString) }
                let passed = try await run("""
                    const q=s=>document.querySelector(s),btn=q('#dashboardToggle'),menu=q('#dashboardMenu');
                    q('.enterStudio').click();
                    if (!menu.hidden || btn.textContent.trim()!=='仪表盘') return false;
                    btn.click();
                    const links=Array.from(menu.querySelectorAll('a'));
                    if (menu.hidden || btn.getAttribute('aria-expanded')!=='true' || links.length!==4) return false;
                    if (!links.every(a=>a.getBoundingClientRect().width && getComputedStyle(a,'::after').content.includes(a.getAttribute('href')))) return false;
                    btn.click(); if (!menu.hidden) return false;
                    btn.click(); q('#stage').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
                    if (!menu.hidden) return false;
                    const key=(el,key)=>el.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
                    btn.focus(); key(btn,'ArrowDown'); key(links[0],'ArrowDown');
                    if (document.activeElement!==links[1]) return false;
                    key(links[1],'Escape');
                    return menu.hidden && document.activeElement===btn;
                    """)
                guard passed as? Bool == true, opened.isEmpty else { throw NSError(domain:"仪表盘展开与关闭",code:1) }
                let canvasURL = app.controls.url
                for provider in ["grs", "minimax", "aliyun", "eva"] {
                    let closed = try await app.controls.callAsyncJavaScript("""
                        document.querySelector('#dashboardToggle').click();
                        document.querySelector('#dashboardMenu [data-dashboard='+provider+']').click();
                        return document.querySelector('#dashboardMenu').hidden;
                        """, arguments:["provider":provider],in:nil,contentWorld:.page)
                    guard closed as? Bool == true else { throw NSError(domain:"仪表盘点击后收起",code:2) }
                }
                for _ in 0..<40 where opened.count < 4 { try await Task.sleep(nanoseconds:50_000_000) }
                guard opened == ["https://grsai.com/zh/dashboard","https://platform.minimax.cn/console/home",
                                 "https://bailian.console.aliyun.com/cn-beijing/settings/workspace","https://www.eveapis.com/dashboard/overview"],
                      app.controls.url == canvasURL else { throw NSError(domain:"仪表盘外部链接",code:3) }
                print("通过：就地展开、显示四个完整网址、键盘和点击关闭、点击各项打开对应外链并保留画布");exit(0)
            }
            if env["CANVAS_TEST_IMAGE_VIEWER"] == "1" {
                guard let port = env["CANVAS_TEST_PORT"], port != "47831" else { exit(8) }
                let result = try await run("""
                    const q=s=>document.querySelector(s),wait=()=>new Promise(resolve=>setTimeout(resolve,40));
                    q('.enterStudio').click();
                    q('.kind-image [data-quick=preview]').click();
                    const input=q('#dialog [name=text]'),photo=q('.detailImage img');
                    input.value='临时批注';
                    q('#viewOriginal').click();
                    const viewer=q('.imageViewer[open]'),image=q('.viewerStage img'),stage=q('.viewerStage');
                    for(let i=0;i<100&&image.hidden;i++)await wait();
                    const rect=()=>image.getBoundingClientRect();
                    if(!viewer||image.hidden||!image.src.includes('/media/')||photo.src!==image.src)return '原图来源';
                    if(rect().width!==image.naturalWidth||rect().height!==image.naturalHeight||q('.viewerTools output').value!=='100%')return '原始比例';
                    q('[data-view=fit]').click();
                    if(rect().width>stage.clientWidth+1||rect().height>stage.clientHeight+1)return '适应窗口';
                    q('[data-view=actual]').click();q('[data-view=in]').click();
                    if(rect().width!==image.naturalWidth*1.25)return '放大';
                    const top=rect().top;
                    viewer.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
                    if(rect().top>=top)return '平移';
                    q('.viewerBar .iconBtn').click();
                    await wait();
                    if(q('.imageViewer')||!q('#dialog[open]')||input.value!=='临时批注')return '返回详情';
                    q('.detailImage').click();
                    return q('.imageViewer[open]')?'ok':'从图片进入';
                    """)
                guard result as? String == "ok" else { throw NSError(domain:"原图查看器 \(result ?? "")",code:1) }
                print("通过：原图地址、100% 显示、适应窗口、缩放平移、关闭保留编辑及再次预览");exit(0)
            }
            if env["CANVAS_TEST_BOARD_TREE"] == "1" {
                guard let port = env["CANVAS_TEST_PORT"], port != "47831" else { exit(8) }
                let result = try await run("""
                    const q=s=>document.querySelector(s),wait=()=>new Promise(resolve=>setTimeout(resolve,80));
                    q('.enterStudio').click();q('#boards').click();
                    const menu=q('#projectMenu'),key=key=>q('.boardResize').dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
                    if(menu.offsetWidth<=428||!q('.boardResize'))return '尺寸';
                    const w=menu.offsetWidth;key('ArrowLeft');
                    if(menu.offsetWidth!==w-24)return '缩小';
                    q('.boardGroupBtn').click();
                    const form=q('.projectForm');
                    form.elements.title.value='子画布验收';form.requestSubmit();
                    for(let i=0;i<100&&!menu.hidden;i++)await wait();
                    if(!menu.hidden||q('#boardName').textContent!=='子画布验收')return '新建';
                    q('#boards').click();
                    if(menu.offsetWidth!==w-24||!q('.boardRow[data-current=true]').dataset.parent)return '层级';
                    q('.boardFold').click();
                    if(q('.boardPickerList').children.length!==1)return '收起';
                    q('.boardFold').click();key('Enter');
                    if(menu.offsetWidth!==w||q('.boardPickerList').children.length!==2)return '展开';
                    q('.boardRow[data-current=true] .boardMark').click();
                    if(document.querySelectorAll('.markerIcon').length!==10)return '标记数';
                    q('.markerColor[data-color=ice]').click();q('.markerIcon[data-glyph=clap]').click();q('.markerDone').click();
                    for(let i=0;i<80&&!q('#boards [data-glyph=clap]');i++)await wait();
                    return q('.boardRow[data-current=true] .boardMark[data-glyph=clap]')&&q('#boards [data-glyph=clap]')?'OK':'保存标记';
                    """)
                guard result as? String == "OK" else { throw NSError(domain:"子画布 " + String(describing:result),code:12) }
                print("通过：Mac 新建子画布、独立切换、展开收起、大小调整与恢复、标记与顶栏同步");exit(0)
            }
            if env["CANVAS_TEST_EVA_BANANA"] == "1" {
                guard let port = env["CANVAS_TEST_PORT"], port != "47831" else { exit(8) }
                let result = try await run("""
                    const q=s=>document.querySelector(s),wait=()=>new Promise(resolve=>setTimeout(resolve,80));
                    q('.enterStudio').click();
                    for(const route of ['banana','eva-banana']){
                        if(!q('#genMenu [data-quick='+route+']')||!q('#createImage [data-create='+route+']'))return '图像入口';
                    }
                    q('#addNode').click();
                    q('[aria-controls=createImage]').click();
                    q('[data-create=eva-banana]').click();
                    for(let i=0;i<80&&!q('#nodeComposer .bananaInfo');i++)await wait();
                    const f=q('#nodeComposer form'),v=f.elements,btn=f.querySelector('.runRecipe');
                    f.querySelector('.settingsMode').click();
                    const change=(el,value)=>{el.value=value;for(const event of ['input','change'])el.dispatchEvent(new Event(event,{bubbles:true}));};
                    if(v.model.value!=='gemini-nano-banana-3'||v.ratio.value!=='auto'||v.resolution.value!=='4K'||!btn.disabled)return '默认参数';
                    change(v.ratio,'9:16');change(v.resolution,'8K');
                    change(v.thinkingLevel,'medium');change(v.background,'transparent');
                    f.querySelector('.promptMode').click();change(v.text,'蓝色玻璃杯');
                    if(btn.disabled||!btn.title.includes('EVA')||!f.querySelector('.editorSummary').textContent.includes('0.18'))return '参数联动';
                    f.querySelector('.saveRecipe').click();
                    for(let i=0;i<60;i++){
                        const state=await fetch('/api/state',{cache:'no-store'}).then(r=>r.json());
                        const g=state.nodes.find(n=>n.config?.route==='eva-banana'&&n.text==='蓝色玻璃杯');
                        if(g?.config.background==='transparent'&&g.config.thinkingLevel==='medium'&&g.config.resolution==='8K'&&g.config.ratio==='9:16'&&
                           !state.nodes.some(n=>n.parent===g.id))return 'OK';
                        await wait();
                    }
                    return '回存';
                    """)
                guard result as? String == "OK" else { throw NSError(domain:"EVA Banana " + String(describing:result),code:9) }
                print("通过：Mac 双图像入口、EVA 默认值、参数与估价、仅保存未生成");exit(0)
            }
            if env["CANVAS_TEST_MUSE"] == "1" {
                guard let port = env["CANVAS_TEST_PORT"], port != "47831" else { exit(8) }
                let result = try await run("""
                    const q=s=>document.querySelector(s),wait=()=>new Promise(resolve=>setTimeout(resolve,80));
                    q('.enterStudio').click();
                    if(!q('#genMenu [data-quick=muse]'))return '快捷菜单';
                    q('#addNode').click();
                    q('[aria-controls=createVideo]').click();
                    q('[data-create=muse]').click();
                    for(let i=0;i<80&&!q('#nodeComposer .museInfo');i++)await wait();
                    const f=q('#nodeComposer form'), v=f.elements, btn=f.querySelector('.runRecipe');
                    f.querySelector('.settingsMode').click();
                    const change=(el,value)=>{el.value=value;for(const event of ['input','change'])el.dispatchEvent(new Event(event,{bubbles:true}));};
                    const cost=()=>f.querySelector('.museInfo').textContent;
                    if(v.model.value!=='muse-video-v2-720p'||v.resolution.value!=='720p'||v.duration.value!=='5'||!cost().includes('0.30')||!btn.disabled)return '默认值';
                    if([...v.duration.options].some(o=>o.value==='45'))return '非法时长';
                    change(v.model,'muse-video-2');
                    if(v.resolution.value!=='480p'||v.duration.options.length!==26||v.ratio.options.length!==8)return '多分辨率';
                    change(v.model,'muse-video-v2-720p');
                    change(v.duration,'60');
                    if(v.resolution.value!=='720p'||!cost().includes('3.60'))return '720p';
                    change(v.model,'muse-video-v2-1080p');
                    change(v.duration,'5');
                    v.text.value+='林间追逐';v.text.dispatchEvent(new Event('input',{bubbles:true}));
                    if(btn.disabled||!cost().includes('0.40'))return '提示词';
                    f.querySelector('.saveRecipe').click();
                    for(let i=0;i<60;i++){
                        const state=await fetch('/api/state',{cache:'no-store'}).then(r=>r.json());
                        const g=state.nodes.find(n=>n.config?.route==='muse'&&n.text.includes('林间追逐'));
                        if(g?.config.model==='muse-video-v2-1080p'&&g.config.duration===5&&g.config.resolution==='1080p'&&
                           g.text.includes('林间追逐')&&!state.nodes.some(n=>n.kind==='video'))return 'OK';
                        await wait();
                    }
                    return '回存';
                    """)
                guard result as? String == "OK" else { throw NSError(domain:"Muse " + String(describing:result),code:8) }
                print("通过：Mac Muse 菜单、三条线路、时长与估价、提示词校验、回存，未提交生成");exit(0)
            }
            if env["CANVAS_TEST_KLING"] == "1" {
                guard let port = env["CANVAS_TEST_PORT"], port != "47831" else { exit(8) }
                let passed = try await run("""
                    const q = s => document.querySelector(s);
                    const wait = () => new Promise(resolve => setTimeout(resolve, 80));
                    q('.enterStudio').click();
                    if (!q('#genMenu [data-quick=kling]') || !q('#genMenu [data-quick=eva-happywan]')) return false;
                    q('#addNode').click();
                    q('[aria-controls=createVideo]').click();
                    q('[data-create=kling]').click();
                    for(let i=0; i<80 && !q('#nodeComposer .klingInfo'); i++) await wait();
                    const f=q('#nodeComposer form'), v=f.elements, submit=f.querySelector('.runRecipe');
                    f.querySelector('.settingsMode').click();
                    if(v.resolution.value!=='480p'||v.duration.value!=='5'||v.audio.value!=='true'||!submit.disabled) return false;
                    f.querySelector('.addInput').click();
                    if(f.querySelector('.connections select')?.value!=='firstFrame'||submit.disabled) return false;
                    if(!f.querySelector('.boardPromptRule').textContent.includes('轻微')) return false;
                    const changeLine=id=>{v.model.value=id;v.model.dispatchEvent(new Event('change',{bubbles:true}));};
                    if(v.model.options.length!==3||v.model.value!=='kling-4.5-preview-A'||v.resolution.value!=='480p'||v.duration.value!=='5')return false;
                    changeLine('kling-4.5-preview-A');
                    const role=value=>{const el=f.querySelector('.connections select');el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));};
                    role('lastFrame');
                    v.duration.value='3';v.duration.dispatchEvent(new Event('input',{bubbles:true}));
                    if(submit.disabled||v.duration.min!=='3'||!v.ratio.closest('label').hidden||!v.audio.closest('label').hidden||
                       !f.querySelector('.editorSummary').textContent.includes('尾帧')||
                       !f.querySelector('.klingInfo').textContent.includes('0.48'))return false;
                    changeLine('kling-4.5-preview');
                    if(!submit.disabled||v.duration.min!=='4'||v.duration.value!=='4'||v.ratio.closest('label').hidden)return false;
                    role('firstFrame');v.duration.value='5';
                    v.audio.value='false';
                    changeLine('kling-4-5-second-line-l');
                    if(!submit.disabled||v.ratio.options.length!==2||!v.audio.closest('label').hidden||
                       !f.querySelector('.editorSummary').textContent.includes('尾帧')||
                       !f.querySelector('.klingInfo').textContent.includes('1.10'))return false;
                    changeLine('kling-4.5-preview');
                    if(submit.disabled||v.ratio.options.length!==6||v.audio.closest('label').hidden||v.audio.value!=='false')return false;
                    v.resolution.value='1080p';v.duration.value='7';
                    v.duration.dispatchEvent(new Event('input',{bubbles:true}));
                    if(!submit.textContent.includes('正片')||!f.querySelector('.klingInfo').textContent.includes('4.90')) return false;
                    const pair=Boolean(\(env["CANVAS_TEST_KLING_PAIR"]=="1" ? "true":"false"));
                    if(pair){
                        changeLine('kling-4-5-second-line-l');
                        const source=f.querySelector('.source');
                        source.value=[...source.options].find(o=>o.textContent.includes('end')).value;
                        f.querySelector('.addInput').click();
                        if(submit.disabled||!f.querySelector('.klingInfo').textContent.includes('4.48'))return false;
                    }
                    f.querySelector('.saveRecipe').click();
                    for(let i=0;i<60;i++){
                        const state=await fetch('/api/state',{cache:'no-store'}).then(r=>r.json());
                        const g=state.nodes.find(n=>n.config?.route==='kling');
                        if(pair){
                            if(g?.config.model==='kling-4-5-second-line-l'&&g.config.audio===undefined&&
                               g.inputs.map(e=>e.role).join(',')==='firstFrame,lastFrame'&&!state.nodes.some(n=>n.kind==='video'))return true;
                            await wait();continue;
                        }
                        if(g?.config.audio===false&&g.config.resolution==='1080p'&&g.config.duration===7&&
                            g.inputs[0]?.role==='firstFrame'&&!state.nodes.some(n=>n.kind==='video'))return true;
                        await wait();
                    }
                    return false;
                    """)
                guard passed as? Bool == true else { throw NSError(domain:"可灵单首帧参数",code:5) }
                print("通过：Mac 可灵三线路切换、A 独立尾帧与画幅、缺帧拦截、样片与正片费用、参数回存，未提交生成");exit(0)
            }
            if env["CANVAS_TEST_STITCH"] == "1" {
                guard let port = env["CANVAS_TEST_PORT"], port != "47831" else { exit(8) }
                let passed = try await run("""
                    const q=s=>document.querySelector(s), click=s=>q(s).click();
                    click('.enterStudio');
                    click('#addNode');
                    click('#createMenu [data-create=stitch]');
                    for(let i=0;i<100&&!q('#nodeComposer .stitchTool');i++)
                      await new Promise(resolve=>setTimeout(resolve,60));
                    const active=s=>q(s).getAttribute('aria-pressed')==='true';
                    click('[data-layout=grid3]');
                    if(!active('[data-axis=horizontal]') || !q('.runRecipe').disabled)return false;
                    click('[data-layout=grid4]');
                    if(!q('.stitchAxis').hidden || q('.stitchRow').children.length!==4)return false;
                    click('[data-layout=grid6]');
                    click('[data-ratio="9:16"]');
                    const box=q('.stitchCanvas').getBoundingClientRect();
                    if(!box.width || Math.abs(box.width/box.height-9/16)>.01 || !active('[data-axis=vertical]'))return false;
                    click('[data-ratio=auto]');
                    if(!q('.stitchFit').hidden||q('.stitchTip').hidden||!active('[data-layout=grid6]'))return false;
                    for(const mode of ['strip','grid3','grid6','grid4']){
                      const layout='[data-layout='+mode+']';
                      if(!q(layout).getBoundingClientRect().width)return false;
                      click(layout);
                      if(!active(layout)||!active('[data-ratio=auto]')||q('.stitchAxis').hidden)return false;
                    }
                    const cell=i=>document.querySelectorAll('.stitchCell')[i].getBoundingClientRect();
                    click('[data-axis=horizontal]');
                    if(cell(1).left<=cell(0).left||cell(1).top!==cell(0).top)return false;
                    click('[data-axis=vertical]');
                    if(cell(1).top<=cell(0).top||cell(1).left!==cell(0).left)return false;
                    click('[data-ratio="9:16"]');
                    if(!active('[data-layout=grid6]') || q('.stitchRow').children.length!==6)return false;
                    click('[data-ratio=auto]');
                    return active('[data-axis=vertical]') && active('[data-layout=grid4]') && q('.runRecipe').disabled;
                    """)
                guard passed as? Bool == true else { throw NSError(domain:"拼图布局与直拼",code:1) }
                print("通过：Mac 三、四、六宫格、9:16 预览、缺图拦截、直拼和方向记忆");exit(0)
            }
            if env["CANVAS_TEST_CINEMA"] == "1" {
                guard let port = env["CANVAS_TEST_PORT"], port != "47831" else { exit(8) }
                let passed = try await run("""
                    const q = s => document.querySelector(s);
                    q('.enterStudio').click();
                    q('#addNode').click();
                    q('[aria-controls=createVideo]').click();
                    q('[data-create=happywan]').click();
                    for (let i=0; i<100 && !q('#nodeComposer .cinemaSelect'); i++)
                        await new Promise(resolve => setTimeout(resolve, 80));
                    const form=q('#nodeComposer form'), field=form.elements.text;
                    const select=form.querySelector('.cinemaSelect'), detail=form.querySelector('.cinemaDirection');
                    const preview=form.querySelector('.cinemaPreview');
                    const checks=form.querySelector('.cinemaChecks');
                    const toggle=form.querySelector('.toggleCinemaChecks');
                    const count=()=>checks.querySelectorAll('input:checked').length;
                    if (detail.hidden || select.value!=='manual' || checks.hidden || count()!==12 || toggle.hidden) return false;
                    const panel=q('#nodeComposer'), initial=panel.getBoundingClientRect(), expand=form.querySelector('.expandEditor');
                    if(initial.width<440 || field.clientHeight<125) return false;
                    expand.click();
                    if(panel.clientHeight<=initial.height || field.clientHeight<200) return false;
                    field.value='测试段落。'.repeat(600);field.scrollTop=field.scrollHeight;
                    const scroll=field.scrollTop;
                    form.querySelector('.settingsMode').click();
                    if(form.querySelector('.editorSettings').hidden) return false;
                    form.querySelector('.promptMode').click();
                    if(field.value.length!==3000 || !scroll || Math.abs(field.scrollTop-scroll)>2) return false;
                    expand.click();
                    if(Math.abs(panel.getBoundingClientRect().height-initial.height)>1) return false;
                    detail.open=true;
                    field.value='女孩在排练室跳舞。';
                    field.dispatchEvent(new Event('input',{bubbles:true}));
                    if (!preview.textContent.includes('支撑脚') || !preview.textContent.includes('投影方向')) return false;
                    select.value='auto'; select.dispatchEvent(new Event('change',{bubbles:true}));
                    if(!checks.hidden || !toggle.hidden || !preview.textContent.includes('支撑脚') || preview.textContent.includes('投影方向')) return false;
                    select.value='off'; select.dispatchEvent(new Event('change',{bubbles:true}));
                    if (preview.textContent.includes('支撑脚')) return false;
                    select.value='manual'; select.dispatchEvent(new Event('change',{bubbles:true}));
                    const framing=checks.querySelector('[value="camera-framing"]'), lighting=checks.querySelector('[value="camera-lighting"]');
                    if(count()!==12 || toggle.textContent!=='全不选')return false;
                    toggle.click();
                    if(count()!==0 || preview.textContent.includes('投影方向'))return false;
                    select.value='off'; select.dispatchEvent(new Event('change',{bubbles:true}));
                    select.value='manual'; select.dispatchEvent(new Event('change',{bubbles:true}));
                    if(count()!==0 || toggle.textContent!=='全选')return false;
                    toggle.click();
                    if(count()!==12 || !preview.textContent.includes('投影方向'))return false;
                    toggle.click(); framing.click(); lighting.click();
                    if (checks.hidden || !preview.textContent.includes('全身景别') || !preview.textContent.includes('投影方向')) return false;
                    framing.click();
                    if(preview.textContent.includes('全身景别') || !preview.textContent.includes('投影方向')) return false;
                    framing.click();
                    const testTitle='多选摄影指导验收 '+Date.now();
                    form.elements.title.value=testTitle;
                    form.querySelector('.saveRecipe').click();
                    for(let i=0;i<60;i++){
                        const state=await fetch('/api/state',{cache:'no-store'}).then(r=>r.json());
                        const saved=state.nodes.find(n=>n.title===testTitle);
                        if(JSON.stringify(saved?.config.cinemaSkill)===JSON.stringify(['camera-lighting','camera-framing'])) return true;
                        await new Promise(r=>setTimeout(r,80));
                    }
                    return false;
                    """)
                guard passed as? Bool == true else { throw NSError(domain:"摄影指导预览",code:5) }
                print("通过：Mac 视频节点摄影指导默认全选、全不选、自动匹配、撤选、预览与保存");exit(0)
            }
            if env["CANVAS_TEST_UPSCALE"] == "1" {
                guard let port = env["CANVAS_TEST_PORT"], port != "47831" else { exit(8) }
                let result = try await run("""
                    const q = s => document.querySelector(s);
                    async function until(test) {
                        for (let i = 0; i < 100; i++) {
                            if (test()) return true;
                            await new Promise(r => setTimeout(r, 80));
                        }
                        return false;
                    }
                    q('.enterStudio').click();
                    q('#addNode').click();
                    q('[aria-controls=createImage]').click();
                    q('[data-create=banana-upscale]').click();
                    if (!await until(() => q('#nodeComposer textarea[readonly]') && q('.runRecipe').disabled)) return false;
                    const preset = () => q('#nodeComposer [name=model]').value === 'nano-banana-3' &&
                        q('#nodeComposer [name=ratio]').value === 'auto' && q('#nodeComposer [name=resolution]').value === '4K';
                    if (!preset()) return false;
                    q('.dismiss').click();
                    if (!await until(() => q('.kind-image [data-quick=upscale]'))) return false;
                    if (q('.kind-image [data-quick=reveal]')?.title !== '在文件夹中显示图像') return false;
                    q('.kind-image [data-quick=upscale]').click();
                    return await until(() => q('#nodeComposer textarea[readonly]') && !q('.runRecipe').disabled &&
                        preset() && q('.editorSummary').textContent.includes('已接原图'));
                    """)
                guard result as? Bool == true else { throw NSError(domain:"banana3高清放大节点",code:4) }
                print("通过：Mac 图像文件夹按钮、banana3高清放大、auto、4K、原图连线和运行状态");exit(0)
            }
            if env["CANVAS_TEST_MUSIC"] == "1" {
                guard let port = env["CANVAS_TEST_PORT"], port != "47831" else { exit(8) }
                let point = try await run("""
                    document.querySelector('.enterStudio').click();
                    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
                    document.querySelector('#addNode').click();
                    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
                    document.querySelector('[aria-controls=createMusic]').click();
                    const r=document.querySelector('#createMenu [data-create=music]').getBoundingClientRect();
                    return [r.x+r.width/2,r.y+r.height/2];
                    """)
                guard let xy = point as? [Double], xy.count == 2 else { exit(3) }
                let location = NSPoint(x:xy[0], y:app.controls.bounds.height-xy[1])
                for type in [NSEvent.EventType.leftMouseDown,.leftMouseUp] {
                    let event = NSEvent.mouseEvent(with:type, location:location, modifierFlags:[], timestamp:ProcessInfo.processInfo.systemUptime,
                                                   windowNumber:app.window.windowNumber, context:nil, eventNumber:1, clickCount:1, pressure:1)!
                    app.window.sendEvent(event)
                    try await Task.sleep(nanoseconds:35_000_000)
                }
                let passed = try await run("""
                    const q=s=>document.querySelector(s);
                    const wait=async(fn,label)=>{for(let i=0;i<160;i++){if(await fn())return;await new Promise(r=>setTimeout(r,70))}throw Error(label)};
                    await wait(()=>q('#nodeComposer .runRecipe')?.textContent==='生成音乐','创建音乐节点');
                    const f=q('#nodeComposer form'), field=n=>f.elements.namedItem(n);
                    if(field('model').value!=='music-3.0'||field('musicMode').value!=='instrumental')return false;
                    q('#nodeComposer .settingsMode').click();
                    field('musicMode').value='lyrics';field('musicMode').dispatchEvent(new Event('input',{bubbles:true}));
                    field('lyrics').value='[Verse] 一盏灯落在雨里';field('lyrics').dispatchEvent(new Event('input',{bubbles:true}));
                    field('title').value='Mac 音乐验收';
                    q('#nodeComposer .promptMode').click();
                    field('text').value='冷色钢琴';
                    q('#nodeComposer .runRecipe').click();
                    const read=async()=>await (await fetch('/api/state?board=music-ui&client=mac')).json();
                    let output;
                    await wait(async()=>{output=(await read()).nodes.find(n=>n.kind==='audio'&&n.status==='ready'&&n.title==='Mac 音乐验收 · 输出 1');return output},'生成并回到画布');
                    const card=document.querySelector('[data-id="'+output.id+'"]');
                    await wait(()=>card?.querySelector('audio[controls]'),'画布内播放器');
                    const clip=card.querySelector('audio');clip.preload='auto';clip.load();
                    await wait(()=>clip.readyState>=2&&clip.duration>0,'输出可解码');
                    return output.config.musicMode==='lyrics' && output.config.lyrics===field('lyrics').value;
                    """)
                guard passed as? Bool == true else { throw NSError(domain:"音乐节点",code:3) }
                print("通过：Mac 菜单创建音乐、默认纯音乐、编辑歌词与参数、提交、命名、画布内音频解码");exit(0)
            }
            if let testPath = env["CANVAS_TEST_PROJECT_FOLDER"], env["CANVAS_TEST_PORT"] != "47831" {
                guard env["CANVAS_TEST_PORT"] != nil, URL(fileURLWithPath:testPath).resolvingSymlinksInPath().path.hasPrefix(URL(fileURLWithPath:"/tmp").resolvingSymlinksInPath().path+"/") else { exit(8) }
                let path = testPath
                func verify(_ js: String, _ label:String) async throws {
                    let result = try await app.controls.callAsyncJavaScript(js,arguments:["folder":path],in:nil,contentWorld:.page)
                    guard result as? Bool == true else { throw NSError(domain:label,code:9) }
                }
                try await verify("""
                    const q=s=>document.querySelector(s);
                    const usage=q('.welcomeUsage').innerText;
                    if(!['Codex','Antigravity','Claude Code','Agent Harness','vibe coding'].every(term=>usage.includes(term)) || q('.copySetup'))return false;
                    q('.enterStudio').click();q('#boards').click();
                    for(let i=0;i<50 && !q('.folderActions button');i++)await new Promise(r=>setTimeout(r,40));
                    return !!q('.folderInfo') && !q('dialog[open]') && q('.folderPath').textContent===folder && q('#boards').getAttribute('aria-expanded')==='true';
                    ""","当前项目及真实路径")
                capture("-dropdown")
                try await verify("""
                    const q=s=>document.querySelector(s);q('#workspaceSettings').click();
                    for(let i=0;i<80&&!q('[data-root]')?.textContent;i++)await new Promise(r=>setTimeout(r,40));
                    return !!q('[data-current]')?.textContent && !!q('[data-root]')?.textContent && q('.menuKeys').querySelectorAll('details[data-provider]').length===4;
                    ""","原生目录桥与 API 设置")
                capture("-settings")
                try await verify("""
                    const q=s=>document.querySelector(s);q('#newProject').click();
                    q('input[name=title]').value='目录选择验收';
                    if(!q('[data-custom-folder]') || !q('[data-default-folder]'))return false;
                    q('[data-custom-folder]').click();
                    return !q('dialog[open]') && !!q('#welcome #providerKeys');
                    ""","新项目就地表单")
                for _ in 0..<50 where app.window.attachedSheet == nil { try await Task.sleep(nanoseconds:50_000_000) }
                guard let picker=app.window.attachedSheet as? NSOpenPanel else { throw NSError(domain:"系统项目目录选择器",code:10) }
                picker.cancel(nil)
                try await Task.sleep(nanoseconds:300_000_000)
                try await verify("""
                    const q=s=>document.querySelector(s);
                    if(q('input[name=folder]').value || q('#projectMenu').hidden)return false;
                    q('#boards').click();for(let i=0;i<80&&!q('.folderActions button:last-child');i++)await new Promise(r=>setTimeout(r,40));
                    q('.folderActions button:last-child').click();q('input[name=title]').value='界面新增画布';
                    q('.projectForm').requestSubmit();for(let i=0;i<200&&q('#boardName').textContent!=='界面新增画布';i++)await new Promise(r=>setTimeout(r,50));
                    return q('#boardName').textContent==='界面新增画布' && q('#projectMenu').hidden;
                    ""","取消不创建及在当前项目创建")
                let target = URL(fileURLWithPath:NSTemporaryDirectory()).appendingPathComponent(UUID().uuidString)
                try FileManager.default.createDirectory(at:target,withIntermediateDirectories:true)
                defer { try? FileManager.default.removeItem(at:target) }
                let installed = try WorkspaceFolders(port:0).installCopy(in:target)
                guard FileManager.default.fileExists(atPath:installed.appendingPathComponent("Contents/MacOS/Studio").path) else { exit(9) }
                try FileManager.default.removeItem(at:target)
                print("通过：公告、顶部下拉、路径、设置、四组 API、选择器取消、新画布归档、安装副本签名");exit(0)
            }
            let ui = try await run("""
                document.querySelector('.enterStudio').click();
                return ['#navCanvas','#navLib','#navCut','#navNote','#bridge','#map','#zoomRange','#gen','#upload','#boards',
                    'header [data-dashboard=grs]','header [data-dashboard=minimax]'].every(s=>document.querySelector(s));
                """)
            for _ in 0..<20 where app.surface?.nodeCount == 0 { try await Task.sleep(nanoseconds: 100_000_000) }
            print("诊断",ui ?? "",app.surface?.nodeCount ?? -1,try await run("return [location.href,document.documentElement.className,document.querySelectorAll('.card').length].join(' / ')") ?? "")
            guard ui as? Bool == true, let surface = app.surface, surface.nodeCount > 0 else {
                throw NSError(domain:"工作台界面或 Metal 图层",code:2)
            }
            print("界面、公告、素材库、工具栏、仪表盘、Metal 节点和连线",surface.nodeCount,surface.linkCount)
            if let folder = env["CANVAS_TEST_WIRES"], let gpu = MTLCreateSystemDefaultDevice() {
                // A long horizontal wire and a reverse curve across three viewing scales.
                let pane = try WorkspaceSurface(gpu: gpu)
                let size = NSRect(x:0,y:0,width:720,height:360)
                let window = NSWindow(contentRect:size,styleMask:[.borderless],backing:.buffered,defer:false)
                window.contentView = pane
                window.center(); window.makeKeyAndOrderFront(nil)
                let rects: [Double] = [-3100,-25,100,25,0, 3100,-25,100,25,0, 172,36,24,25,1, -172,105,24,25,1]
                for (i,zoom) in [0.25,1.0,2.0].enumerated() {
                    pane.apply(["rects":rects,"links":[0,1,2,3] as [UInt32],"selection":[0],"hover":-1,
                                "view":[0,0,720,360,360,125,zoom,0,0] as [Double]])
                    pane.draw()
                    try await Task.sleep(nanoseconds:300_000_000)
                    let task = Process()
                    task.executableURL = URL(fileURLWithPath:"/usr/sbin/screencapture")
                    task.arguments = ["-x","-o","-l",String(window.windowNumber),folder+"/wire-"+String(i)+".png"]
                    try task.run(); task.waitUntilExit()
                    guard task.terminationStatus==0 else { exit(6) }
                }
                exit(0)
            }
            if env["CANVAS_TEST_READONLY"] == "1" {
                _ = try await run("document.querySelector('#fit').click(); return true")
                try await Task.sleep(nanoseconds: 1_000_000_000)
                var frames = [Double]()
                surface.onPresentation = { frames.append($0) }
                let interval = try await run("""
                    return await new Promise(done=>{
                        const stage=document.querySelector('#stage'),t=[],end=performance.now()+2400;
                        function step(now){
                            t.push(now);stage.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaX:3,clientX:450,clientY:400}));
                            if(now<end)requestAnimationFrame(step);else done(t.length);
                        }
                        requestAnimationFrame(step);
                    })
                    """)
                let diffs = zip(frames.dropFirst(),frames).map { ($0-$1)*1000 }.sorted()
                guard diffs.count > 10 else { throw NSError(domain:"Metal 呈现回调",code:3) }
                print("全图平移实际呈现",diffs.count,"次，p95 毫秒",diffs[Int(Double(diffs.count-1)*0.95)],"界面帧",interval ?? 0)
                // Deliver real window events to the same responder path as a left-button drag.
                guard let point = try await run("""
                    const s=document.querySelector('#stage'),r=s.getBoundingClientRect();
                    for(let yf=.15;yf<.87;yf+=.12)for(let xf=.25;xf<.8;xf+=.12){
                      const x=r.x+xf*r.width,y=r.y+yf*r.height,e=document.elementFromPoint(x,y);
                      if(e?.closest('#stage')&&!e.closest('.card,button,.dock,#nodeComposer,#map')){
                        e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:951,clientX:x,clientY:y}));
                        return [x,y];
                      }
                    }return [];
                    """) as? [Double], point.count == 2 else { exit(4) }
                try await Task.sleep(nanoseconds: 100_000_000)
                frames.removeAll()
                for step in 0...180 {
                    let type: NSEvent.EventType = step == 180 ? .leftMouseUp : .leftMouseDragged
                    let p = NSPoint(x:point[0]+Double(step)*0.8,y:app.controls.bounds.height-point[1])
                    let event = NSEvent.mouseEvent(with:type, location:p, modifierFlags:[], timestamp:ProcessInfo.processInfo.systemUptime, windowNumber:app.window.windowNumber, context:nil, eventNumber:step, clickCount:1, pressure:1)!
                    app.window.sendEvent(event)
                    try await Task.sleep(nanoseconds:8_000_000)
                }
                _ = try await run("window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:951}));document.querySelector('#fit').click();return true")
                let motion = zip(frames.dropFirst(),frames).map { ($0-$1)*1000 }.sorted()
                print("直接拖动画布",surface.directDragSamples,"次，呈现帧间隔",motion.count,"p95 毫秒",motion.isEmpty ? 0 : motion[Int(Double(motion.count-1)*0.95)])
                guard surface.directDragSamples > 30, motion.count > 30 else { exit(5) }
                capture("-overview")
                exit(0)
            }
            guard env["CANVAS_TEST_PORT"] != "47831", app.controls.url?.query?.contains("native-canvas-interaction") == true else { exit(10) }
            let report = try await run("""
                const q=s=>document.querySelector(s), sleep=ms=>new Promise(r=>setTimeout(r,ms));
                const wait=async(fn,label)=>{for(let i=0;i<180;i++){if(await fn())return;await sleep(100)}throw Error(label)};
                const state=async()=>await(await fetch('/api/state?board=native-canvas-interaction')).json();
                q('#navLib').click();
                q('#drawer [data-id="native-check-generator"]').click();
                await wait(()=>q('#nodeComposer .settingsMode'),'提示词编辑器');
                q('#nodeComposer .settingsMode').click();
                const form=q('#nodeComposer form'), names=['route','model','ratio','resolution','duration'];
                if(names.some(k=>!form.elements[k]))throw Error('模型参数缺失');
                const desired=form.elements.duration.value==='12'?13:12;
                form.elements.duration.value=desired;form.elements.duration.dispatchEvent(new Event('input',{bubbles:true}));
                q('#nodeComposer .saveRecipe').click();
                await wait(async()=>(await state()).nodes.find(n=>n.id==='native-check-generator').config.duration===desired,'参数持久化');
                q('#nodeComposer .dismiss').click();
                q('#navCut').click();if(q('#dialog[open] [data-desk]'))q('#dialog [data-desk]').click();
                await wait(()=>q('.deskPanel .deskScroll'),'剪辑台打开');
                const root=q('.deskTitle').closest('.deskPanel'), button=k=>root.querySelector('[data-action='+k+']');
                for(const k of ['play','split','undo','redo','export','addLane','bin','properties','fullscreen'])if(!button(k))throw Error(k);
                const desk=root.closest('.card').dataset.id, stored=async()=>(await state()).nodes.find(n=>n.id===desk);
                const before=(await stored()).cut.lanes?.length||0;
                root.querySelector('.deskNewKind').value='music';button('addLane').click();
                await wait(async()=>((await stored()).cut.lanes?.length||0)===before+1,'新轨未保存');
                button('undo').click();await wait(async()=>((await stored()).cut.lanes?.length||0)===before,'撤销');
                button('redo').click();await wait(async()=>((await stored()).cut.lanes?.length||0)===before+1,'重做');
                button('play').click();await wait(()=>Number(root.querySelector('.deskScreen video')?.currentTime)>.08,'视频未播放');button('play').click();
                button('fullscreen').click();
                await wait(()=>button('fullscreen').getAttribute('aria-pressed')==='true','剪辑台全屏');
                button('fullscreen').click();
                await wait(()=>button('fullscreen').getAttribute('aria-pressed')==='false','退出全屏');
                root.querySelector('[data-linked="native-check-video"]').click();
                const gain=root.querySelector('[data-field=gain]'), desiredGain=gain.value==='65'?70:65;
                gain.value=desiredGain;gain.dispatchEvent(new Event('change',{bubbles:true}));
                await wait(async()=>Math.round((await stored()).cut.picture[0].gain*100)===desiredGain,'原声音量未保存');
                root.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',shiftKey:true,bubbles:true}));
                const clipCount=(await stored()).cut.picture.length;
                button('split').click();
                await wait(async()=>(await stored()).cut.picture.length===clipCount+1,'片段分割未保存');
                button('undo').click();await wait(async()=>(await stored()).cut.picture.length===clipCount,'撤销片段分割');
                const oldExports=(await state()).nodes.filter(n=>n.parent===desk&&n.file).length;
                button('export').click();
                await wait(async()=>(await state()).nodes.filter(n=>n.parent===desk&&n.file).length>oldExports,'导出 MP4: '+root.querySelector('.deskStatus').textContent);
                q('#navCut').click();if(q('#dialog[open] [data-desk]'))q('#dialog [data-desk]').click();
                return {duration:desired,tracks:(await stored()).cut.lanes.length,exported:true};
                """)
            print("生成参数保存、剪辑台、加轨、撤销、重做、视频播放、全屏、音量、片段分割、MP4 导出",report ?? "")
            try await Task.sleep(nanoseconds: 400_000_000)
            capture("-desk")
            exit(0)
        } catch {
            let e = error as NSError
            print("FAIL",e.domain,e.code,e.localizedDescription,e.userInfo)
            capture("-failure")
            exit(1)
        }
    }
}
