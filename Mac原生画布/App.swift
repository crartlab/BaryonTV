import Cocoa
import AVKit
import MetalKit
import ImageIO

final class Studio: NSObject, NSApplicationDelegate, NSSearchFieldDelegate, NSWindowDelegate {
    let service:Service
    var window:NSWindow!,canvas:MetalCanvas!
    private let boards=NSPopUpButton(),status=NSTextField(labelWithString:"正在读取本机画布…"),zoomLabel=NSTextField(labelWithString:"100%"),search=NSSearchField()
    private let grs=NSButton(),minimax=NSButton()
    private var urls=[String:URL](),announcement=""
    private var previewWindow:NSWindow?, player:AVPlayer?
    private var ticket=0,loading=false,writing=false,triedStart=false,etag:String?,poll:Timer?,saveCamera:Timer?,current="",lastSnapshot:Graph?
    private var cameraStore=UserDefaults.standard
    private var searchResults=[Card](),searchIndex=0
    private var boardArgs:String? {
        let a=CommandLine.arguments
        return a.firstIndex(of:"--board").flatMap { $0+1<a.count ? a[$0+1]:nil }
    }
    override init(){
        #if CANVAS_PERF
        let env=ProcessInfo.processInfo.environment
        service=Service(port:Int(env["CANVAS_TEST_PORT"] ?? "") ?? 47831,folder:env["CANVAS_TEST_MEDIA"].map{URL(fileURLWithPath:$0)})
        #else
        service=Service()
        #endif
        super.init()
    }
    func applicationDidFinishLaunching(_ note:Notification){
        guard let gpu=MTLCreateSystemDefaultDevice() else{alert("这台 Mac 无法使用 Metal");NSApp.terminate(nil);return}
        do{canvas=try MetalCanvas(device:gpu,service:service)}catch{alert(error.localizedDescription);NSApp.terminate(nil);return}
        current=boardArgs ?? cameraStore.string(forKey:"lastBoard") ?? ""
        window=NSWindow(contentRect:NSRect(x:0,y:0,width:1280,height:800),styleMask:[.titled,.closable,.resizable,.miniaturizable],backing:.buffered,defer:false)
        window.minSize=NSSize(width:760,height:470);window.title="重子工作台";window.isReleasedWhenClosed=false;window.delegate=self
        window.appearance=NSAppearance(named:.darkAqua)
        let content=NSView(), stack=NSStackView();stack.orientation = .horizontal;stack.spacing=9
        stack.edgeInsets=NSEdgeInsets(top:0,left:14,bottom:0,right:14)
        let brand=NSTextField(labelWithString:"重子工作台");brand.font = .systemFont(ofSize:15,weight:.semibold)
        boards.target=self;boards.action=#selector(changeBoard);boards.setContentCompressionResistancePriority(.defaultLow,for:.horizontal)
        search.placeholderString="查找节点";search.delegate=self;search.target=self;search.action=#selector(findNext)
        search.sendsSearchStringImmediately=false
        let fit=button("全览",#selector(fitAll)), minus=button("−",#selector(zoomOut)), plus=button("＋",#selector(zoomIn))
        let spacer=NSView();spacer.setContentHuggingPriority(.defaultLow,for:.horizontal)
        for (btn,title,sel) in [(grs,"GRS AI · 图像与视频",#selector(openGRS)),(minimax,"MiniMax · 音频",#selector(openMiniMax))]{
            btn.title=title;btn.bezelStyle = .rounded;btn.target=self;btn.action=sel
        }
        for v in [brand,boards,search,spacer,minus,zoomLabel,plus,fit,grs,minimax] as [NSView]{stack.addArrangedSubview(v)}
        zoomLabel.font = .monospacedDigitSystemFont(ofSize:12,weight:.regular);zoomLabel.alignment = .center
        status.font = .systemFont(ofSize:12);status.textColor = .secondaryLabelColor;status.lineBreakMode = .byTruncatingTail
        for v in [stack,canvas!,status] as [NSView]{v.translatesAutoresizingMaskIntoConstraints=false;content.addSubview(v)}
        NSLayoutConstraint.activate([stack.topAnchor.constraint(equalTo:content.topAnchor),stack.leadingAnchor.constraint(equalTo:content.leadingAnchor),stack.trailingAnchor.constraint(equalTo:content.trailingAnchor),stack.heightAnchor.constraint(equalToConstant:48),
        boards.widthAnchor.constraint(lessThanOrEqualToConstant:300),search.widthAnchor.constraint(lessThanOrEqualToConstant:175),search.widthAnchor.constraint(greaterThanOrEqualToConstant:82),zoomLabel.widthAnchor.constraint(equalToConstant:45),
        canvas.topAnchor.constraint(equalTo:stack.bottomAnchor),canvas.bottomAnchor.constraint(equalTo:status.topAnchor,constant:-5),canvas.leadingAnchor.constraint(equalTo:content.leadingAnchor),canvas.trailingAnchor.constraint(equalTo:content.trailingAnchor),
        status.leadingAnchor.constraint(equalTo:content.leadingAnchor,constant:14),status.trailingAnchor.constraint(equalTo:content.trailingAnchor,constant:-14),status.bottomAnchor.constraint(equalTo:content.bottomAnchor,constant:-5)])
        window.contentView=content;menus();window.center();window.makeKeyAndOrderFront(nil);NSApp.activate(ignoringOtherApps:true);window.makeFirstResponder(canvas)
        canvas.moved={ [weak self] cards,dx,dy in self?.move(cards,dx:dx,dy:dy) }
        canvas.selectionChanged={ [weak self] in self?.showStatus() }
        canvas.cameraChanged={ [weak self] in self?.cameraDidChange() }
        canvas.openCard={ [weak self] in self?.open($0) }
        canvas.menuForCard={ [weak self] in self?.context($0) }
        canvas.acceptFiles={ [weak self] urls,p in self?.upload(urls,p) }
        loadProviderInfo()
        refresh(force:true);poll=Timer.scheduledTimer(withTimeInterval:2,repeats:true){ [weak self] _ in
            if NSApp.isActive{self?.refresh()}
        }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool{true}
    func applicationWillTerminate(_ n:Notification){storeCamera();player?.pause()}
    func windowWillClose(_ n:Notification){if (n.object as? NSWindow) === previewWindow{player?.pause();player=nil;previewWindow=nil}}
    func button(_ title:String,_ sel:Selector)->NSButton{NSButton(title:title,target:self,action:sel)}
    func menuItem(_ title:String,_ action:Selector,_ key:String="")->NSMenuItem{let i=NSMenuItem(title:title,action:action,keyEquivalent:key);i.target=self;return i}
    func menus(){
        let bar=NSMenu();NSApp.mainMenu=bar
        func group(_ title:String)->NSMenu{let m=NSMenu(title:title),i=NSMenuItem();bar.addItem(i);i.submenu=m;return m}
        let app=group("重子工作台");app.addItem(menuItem("工作台公告",#selector(showAnnouncement)));app.addItem(.separator());app.addItem(withTitle:"退出重子工作台",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let f=group("画布");f.addItem(menuItem("导入素材…",#selector(importFiles),"o"));f.addItem(menuItem("新建便签…",#selector(addNote),"n"));f.addItem(menuItem("新建视频生成节点…",#selector(addGenerator)));f.addItem(menuItem("刷新画布",#selector(reload),"r"));f.addItem(menuItem("查找节点",#selector(focusSearch),"f"));f.addItem(menuItem("全览",#selector(fitAll),"0"))
        let edit=group("编辑");for (name,act,key) in [("撤销","undo:","z"),("剪切","cut:","x"),("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")]{edit.addItem(withTitle:name,action:NSSelectorFromString(act),keyEquivalent:key)}
        let api=group("API 仪表盘");api.addItem(menuItem("GRS AI · 图像与视频",#selector(openGRS)));api.addItem(menuItem("MiniMax · 音频",#selector(openMiniMax)))
        let help=group("帮助");help.addItem(menuItem("工作台公告与操作",#selector(showAnnouncement)))
    }
    func loadProviderInfo(){
        func apply(_ data:Data?){guard let data,let info=try? JSONSerialization.jsonObject(with:data) as? JSON else{return}
            announcement=["aboutTitle","message","mission","nonprofit","apiPolicy","slogan","license"].compactMap{info[$0] as? String}.joined(separator:"\n\n")
            if let links=info["dashboardURLs"] as? [String:String]{
                for (k,s) in links{if let u=URL(string:s),u.scheme=="https",u.host != nil{urls[k]=u}}
            }
            grs.isEnabled=urls["grs"] != nil;minimax.isEnabled=urls["minimax"] != nil
        }
        if let u=Bundle.main.url(forResource:"announcement",withExtension:"json"){apply(try? Data(contentsOf:u))}
        URLSession.shared.dataTask(with:service.url("","announcement.json")){data,_,_ in DispatchQueue.main.async{apply(data)}}.resume()
    }
    @objc func openGRS(){if let u=urls["grs"]{NSWorkspace.shared.open(u)}}
    @objc func openMiniMax(){if let u=urls["minimax"]{NSWorkspace.shared.open(u)}}
    @objc func showAnnouncement(){alert(announcement+"\n\n拖动空白处或双指滑动以平移画布，双指捏合以缩放。Shift 点击可多选，⌘ 拖动可框选。双击预览素材，按 F 查看全图。",title:"重子工作台公告")}
    func alert(_ message:String,title:String="重子工作台"){let a=NSAlert();a.messageText=title;a.informativeText=message;a.addButton(withTitle:"好");a.runModal()}
    func refresh(force:Bool=false){
        if writing || canvas.interacting || (loading && !force){return}
        ticket+=1;let id=ticket,requested=current;loading=true
        service.load(current,etag:force ? nil:etag){[weak self] result in
            guard let s=self,s.ticket==id,s.current==requested else{return};s.loading=false
            guard !s.writing && !s.canvas.interacting else{s.etag=nil;return}
            switch result{
            case .failure(let e):
                s.status.stringValue=e.localizedDescription+"　·　正在重新连接"
                if !s.triedStart && (e as NSError).code==NSURLErrorCannotConnectToHost{s.triedStart=true;s.startService()}
                else if s.canvas.graph==nil && !requested.isEmpty && e.localizedDescription.contains("画布不存在"){s.current="";s.refresh(force:true)}
            case .success(let (graph,tag)):
                s.etag=tag;guard let graph else{return};let first=s.canvas.graph?.id != graph.id
                s.lastSnapshot=graph;s.current=graph.id;s.canvas.canMove=true;s.canvas.install(graph)
                s.boards.removeAllItems();for b in graph.boards{s.boards.addItem(withTitle:b.title);s.boards.lastItem?.representedObject=b.id}
                s.boards.select(s.boards.itemArray.first(where:{$0.representedObject as? String==graph.id}))
                s.cameraStore.set(graph.id,forKey:"lastBoard")
                if first{
                    if let a=s.cameraStore.array(forKey:"camera-"+graph.id) as? [Double],a.count==3,a.allSatisfy(\.isFinite),a[2]>0{
                        s.canvas.offset=CGPoint(x:a[0],y:a[1]);s.canvas.zoom=a[2];s.canvas.needsDisplay=true;s.cameraDidChange()
                    }else if let recent=graph.cards.last(where:{$0.file != nil}){s.canvas.focus(recent)}else{s.canvas.fit()}
                }
                s.updateSearch();s.showStatus()
                #if CANVAS_PERF
                if first{startBench(studio:s)}
                #else
                if !s.didWelcome{s.didWelcome=true;s.presentWelcome()}
                #endif
            }
        }
    }
    private func startService(){
        let installed=FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Documents/Codex/重子工作台/canvas.py")
        let script=FileManager.default.fileExists(atPath:installed.path) ? installed:Bundle.main.resourceURL!.appendingPathComponent("Service/canvas.py")
        DispatchQueue.global(qos:.utility).async{
            let p=Process();p.executableURL=URL(fileURLWithPath:"/usr/bin/python3");p.arguments=[script.path,"start"];var env=ProcessInfo.processInfo.environment;env["PATH"]="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";p.environment=env;p.standardOutput=FileHandle.nullDevice
            try? p.run();if p.isRunning{p.waitUntilExit()};DispatchQueue.main.async{self.refresh(force:true)}
        }
    }
    private func showStatus(){
        guard let g=canvas.graph,!writing else{return}
        let title=canvas.selection.count==1 ? "　·　"+canvas.selection[0].title : canvas.selected.isEmpty ? "":"　·　已选 \(canvas.selected.count) 项"
        status.stringValue="\(g.cards.count) 个节点　·　\(g.links.count) 条连线"+title
    }
    private func storeCamera(){guard let id=canvas?.graph?.id else{return};cameraStore.set([Double(canvas.offset.x),Double(canvas.offset.y),Double(canvas.zoom)],forKey:"camera-"+id)}
    private var didWelcome=false
    private func presentWelcome(){
        let a=NSAlert();a.messageText="欢迎使用重子工作台";a.informativeText=announcement
        a.addButton(withTitle:"进入画布");a.beginSheetModal(for:window){ _ in self.window.makeFirstResponder(self.canvas) }
    }
    private func cameraDidChange(){let s="\(Int((canvas.zoom*100).rounded()))%";if zoomLabel.stringValue != s{zoomLabel.stringValue=s}
        if saveCamera==nil{saveCamera=Timer.scheduledTimer(withTimeInterval:0.35,repeats:false){[weak self] _ in self?.saveCamera=nil;self?.storeCamera()}}
    }
    @objc func fitAll(){canvas.fit()}
    @objc func zoomIn(){canvas.zoomBy(1.25,around:CGPoint(x:canvas.bounds.midX,y:canvas.bounds.midY))}
    @objc func zoomOut(){canvas.zoomBy(0.8,around:CGPoint(x:canvas.bounds.midX,y:canvas.bounds.midY))}
    @objc func reload(){refresh(force:true)}
    @objc func changeBoard(){guard !writing,let b=boards.selectedItem?.representedObject as? String else{return};storeCamera();canvas.canMove=false;current=b;etag=nil;refresh(force:true)}
    @objc func focusSearch(){window.makeFirstResponder(search)}
    func controlTextDidChange(_ notification:Notification){updateSearch()}
    func updateSearch(){searchIndex=0;let q=search.stringValue.trimmingCharacters(in:.whitespacesAndNewlines);searchResults=q.isEmpty ? []:(canvas.graph?.cards.filter{$0.title.localizedCaseInsensitiveContains(q)} ?? [])}
    @objc func findNext(){guard !searchResults.isEmpty else{return};canvas.focus(searchResults[searchIndex % searchResults.count]);searchIndex+=1;status.stringValue="匹配 \((searchIndex-1)%searchResults.count+1) / \(searchResults.count)　·　回车查看下一个"}
    func mutate(_ route:String,method:String="POST",body:JSON){
        guard !writing,current==canvas.graph?.id else{return}
        writing=true;canvas.canMove=false;boards.isEnabled=false;ticket+=1;loading=false;status.stringValue="正在保存…"
        service.send(route,method:method,body:body){[weak self] r in
            guard let s=self else{return};s.writing=false;s.canvas.canMove=true;s.boards.isEnabled=true
            if case .failure(let e)=r{if let prior=s.lastSnapshot{s.canvas.install(prior)};s.alert(e.localizedDescription,title:"更改未确认")}
            else{s.lastSnapshot=s.canvas.graph}
            s.etag=nil;s.refresh(force:true)
        }
    }
    func move(_ cards:[Card],dx:Int,dy:Int){mutate("api/boards/"+current+"/selection/move",body:["nodes":cards.map{["id":$0.id,"x":$0.frame.minX,"y":$0.frame.minY] as JSON},"dx":dx,"dy":dy])}
    func open(_ c:Card){
        if let f=c.file,["video","audio","image"].contains(c.kind){preview(c,file:f);return}
        if c.kind=="desk"{
            if let export=canvas.graph?.cards.last(where:{$0.parent==c.id && $0.kind=="video" && $0.file != nil}),let f=export.file{preview(export,file:f);return}
            alert(c.trackInfo,title:c.title);return
        }
        editText(c)
    }
    func preview(_ c:Card,file:String){
        previewWindow?.close();player?.pause()
        let w=NSWindow(contentRect:NSRect(x:0,y:0,width:c.kind=="audio" ? 560:760,height:c.kind=="audio" ? 135:520),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
        w.isReleasedWhenClosed=false;w.title=c.title;w.delegate=self;w.center();previewWindow=w
        if c.kind=="image"{
            let v=NSImageView();v.imageScaling = .scaleProportionallyUpOrDown;w.contentView=v
            let url=service.url("media",file)
            URLSession.shared.dataTask(with:url){data,_,_ in
                guard let data,let src=CGImageSourceCreateWithData(data as CFData,nil),
                      let pic=CGImageSourceCreateThumbnailAtIndex(src,0,[kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceCreateThumbnailWithTransform:true,kCGImageSourceThumbnailMaxPixelSize:3200] as CFDictionary) else{return}
                DispatchQueue.main.async{v.image=NSImage(cgImage:pic,size:.zero)}
            }.resume()
        }else{let p=AVPlayer(url:service.url("media",file)),v=AVPlayerView();v.controlsStyle = .floating;v.player=p;player=p;w.contentView=v;p.play()}
        w.makeKeyAndOrderFront(nil)
    }
    @objc func addNote(){editText(nil)}
    @objc func addGenerator(){editText(nil,newGenerator:true)}
    private func editText(_ c:Card?,newGenerator:Bool=false){
        guard !writing,canvas.graph != nil else{return}
        let a=NSAlert();a.messageText=c?.label ?? (newGenerator ? "新建视频生成节点":"新建便签")
        a.addButton(withTitle:"保存");a.addButton(withTitle:"取消")
        let panel=NSView(frame:NSRect(x:0,y:0,width:480,height:240))
        let name=NSTextField(string:c?.title ?? (newGenerator ? "视频生成":"创作便签"));name.frame=NSRect(x:0,y:209,width:480,height:26);panel.addSubview(name)
        let ratio=NSPopUpButton(),duration=NSPopUpButton(),quality=NSPopUpButton()
        if newGenerator{
            ratio.addItems(withTitles:["9:16","16:9","1:1"]);quality.addItems(withTitles:["720p","480p","1080p"]);duration.addItems(withTitles:(2...30).map{"\($0) 秒"});duration.selectItem(at:16)
            for (i,v) in [ratio,quality,duration].enumerated(){v.frame=NSRect(x:i*118,y:168,width:112,height:28);panel.addSubview(v)}
        }
        let scroll=NSScrollView(frame:NSRect(x:0,y:0,width:480,height:newGenerator ? 158:200));scroll.hasVerticalScroller=true
        let text=NSTextView(frame:scroll.bounds);text.isRichText=false;text.isVerticallyResizable=true;text.autoresizingMask = .width;text.string=c?.text ?? "";text.font = .systemFont(ofSize:14)
        scroll.documentView=text;panel.addSubview(scroll);a.accessoryView=panel
        guard a.runModal() == .alertFirstButtonReturn, !name.stringValue.trimmingCharacters(in:.whitespaces).isEmpty else{return}
        if let c{mutate("api/nodes/"+c.id,method:"PATCH",body:["title":name.stringValue,"text":text.string,"version":c.version])}
        else{
            let p=canvas.world(CGPoint(x:canvas.bounds.midX,y:canvas.bounds.midY))
            var payload:JSON=["board":current,"title":name.stringValue,"text":text.string,"x":p.x,"y":p.y]
            if newGenerator{payload["config"]=["route":"wan","model":"wan-3.0","ratio":ratio.titleOfSelectedItem ?? "9:16","resolution":quality.titleOfSelectedItem ?? "720p","duration":duration.indexOfSelectedItem+2] as JSON}
            mutate(newGenerator ? "api/generators":"api/note",body:payload)
        }
    }
    func context(_ c:Card?)->NSMenu?{
        let m=NSMenu();if let c{
            let open=menuItem("打开「"+c.title+"」",#selector(contextOpen(_:)));open.representedObject=c.id;m.addItem(open)
            let edit=menuItem("编辑名称与内容…",#selector(contextEdit(_:)));edit.representedObject=c.id;m.addItem(edit)
            if c.kind=="generator"{
                let run=menuItem("按现有参数生成…",#selector(runGenerator(_:)));run.representedObject=c.id;m.addItem(run)
            }
            if c.kind=="generator",let s=canvas.selection.first,canvas.selected.count==1,s.id != c.id{
                let item=menuItem("接入所选素材",#selector(connect(_:)));item.representedObject=[s.id,c.id];m.addItem(item)
            }
            if c.kind=="desk" || c.kind=="generator"{
                let item=menuItem(c.kind=="desk" ? "打开完整多轨剪辑台…":"打开完整生成设置…",#selector(fullEditor(_:)));item.representedObject=c.id;m.addItem(item)
            }
        }else{m.addItem(menuItem("导入素材…",#selector(importFiles)));m.addItem(menuItem("新建便签…",#selector(addNote)))}
        return m
    }
    func card(_ sender:NSMenuItem)->Card?{guard let id=sender.representedObject as? String,let g=canvas.graph,let i=g.index[id] else{return nil};return g.cards[i]}
    @objc func contextOpen(_ sender:NSMenuItem){if let c=card(sender){open(c)}}
    @objc func contextEdit(_ sender:NSMenuItem){if let c=card(sender){editText(c)}}
    @objc func runGenerator(_ sender:NSMenuItem){
        guard let c=card(sender),!writing else{return}
        let confirm=NSAlert();confirm.messageText="运行「"+c.title+"」？";confirm.informativeText="使用此节点已保存的模型、参数和 \(c.inputs.count) 条输入。在线生成按当前 API 账户计费。"
        confirm.addButton(withTitle:"生成");confirm.addButton(withTitle:"取消")
        if confirm.runModal() == .alertFirstButtonReturn{mutate("api/generators/"+c.id+"/run",body:["version":c.version,"runKey":UUID().uuidString])}
    }
    @objc func connect(_ sender:NSMenuItem){guard let ids=sender.representedObject as? [String],let g=canvas.graph,let target=g.index[ids[1]] else{return};mutate("api/generators/"+ids[1]+"/inputs",body:["source":ids[0],"version":g.cards[target].version])}
    @objc func fullEditor(_ sender:NSMenuItem){guard let c=card(sender) else{return};var u=URLComponents(url:service.base,resolvingAgainstBaseURL:false)!;u.queryItems=[.init(name:"board",value:current)];u.fragment=(c.kind=="desk" ? "desk=":"node=")+c.id;if let url=u.url{NSWorkspace.shared.open(url)}}
    @objc func importFiles(){let p=NSOpenPanel();p.canChooseDirectories=false;p.allowsMultipleSelection=true
        if p.runModal() == .OK{upload(p.urls,canvas.world(CGPoint(x:canvas.bounds.midX,y:canvas.bounds.midY)))}
    }
    func upload(_ urls:[URL],_ pos:CGPoint){
        guard !writing,!urls.isEmpty,current==canvas.graph?.id else{return}
        writing=true;canvas.canMove=false;boards.isEnabled=false;ticket+=1;loading=false
        let board=current
        func next(_ i:Int){
            guard i<urls.count else{writing=false;canvas.canMove=true;boards.isEnabled=true;refresh(force:true);return}
            let url=urls[i];status.stringValue="导入 \(i+1) / \(urls.count)　"+url.lastPathComponent
            let r=service.request("api/upload",method:"POST",query:[.init(name:"board",value:board),.init(name:"name",value:url.lastPathComponent),.init(name:"x",value:String(Double(pos.x)+Double(i%3)*385)),.init(name:"y",value:String(Double(pos.y)+Double(i/3)*450))])
            URLSession.shared.uploadTask(with:r,fromFile:url){data,res,error in DispatchQueue.main.async{
                do{if let error{throw error};_=try self.service.checked(res,data);next(i+1)}catch{self.alert(error.localizedDescription,title:"导入失败 · "+url.lastPathComponent);next(i+1)}
            }}.resume()
        }
        next(0)
    }
}
