import Cocoa
import QuartzCore
import AVKit

private var bench:Bench?
func startBench(studio:Studio){
    if ProcessInfo.processInfo.environment["CANVAS_TEST_INTERACTIONS"]=="1"{checkInteraction(studio);return}
    guard bench==nil else{return};bench=Bench(studio);bench?.begin()
}
private final class Bench:NSObject {
    let app:Studio, canvas:MetalCanvas
    var cycle=0,step=0,times=[Double](),results=[[String:Any]](),visible=[Int]()
    var center=CGPoint.zero,point=CGPoint.zero,start=CGPoint.zero,cluster=[Card]()
    var link:CADisplayLink?,began=0.0,paintStart=0
    let names=["平移","缩放","拖动选区","全图平移"]
    let report=ProcessInfo.processInfo.environment["CANVAS_TEST_REPORT"] ?? NSTemporaryDirectory()+"zhongzi-native-benchmark.json"
    init(_ app:Studio){self.app=app;canvas=app.canvas}
    func begin(){
        guard let graph=canvas.graph,!graph.cards.isEmpty else{exit(2)}
        // Select the busiest actual media neighbourhood at working zoom, including intersecting cards.
        let size=CGSize(width:canvas.bounds.width/0.60,height:canvas.bounds.height/0.60)
        var best = -1
        for card in graph.cards where card.previewFile != nil{
            let r=CGRect(x:card.frame.midX-size.width/2,y:card.frame.midY-size.height/2,width:size.width,height:size.height)
            let list=graph.cards.filter{r.intersects($0.frame)}
            let count=list.filter{$0.previewFile != nil}.count
            if count>best{best=count;center=CGPoint(x:card.frame.midX,y:card.frame.midY);cluster=list}
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+0.5){self.run()}
        DispatchQueue.main.asyncAfter(deadline:.now()+65){if self.cycle<4{fputs("No presented frames in time\n",stderr);exit(3)}}
    }
    func event(_ type:NSEvent.EventType,_ p:CGPoint)->NSEvent{
        NSEvent.mouseEvent(with:type,location:canvas.convert(p,to:nil),modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:app.window.windowNumber,context:nil,eventNumber:step,clickCount:1,pressure:1)!
    }
    func run(){
        let c=canvas,g=c.graph!;step=0;times=[];visible=[];paintStart=c.textureFrames
        let z:CGFloat=cycle==3 ? max(0.003,(c.bounds.width-40)/max(g.bounds.width,1)):0.6
        let anchor=cycle==3 ? CGPoint(x:g.bounds.midX,y:g.bounds.midY):center
        c.zoom=z;c.offset=CGPoint(x:c.bounds.midX-anchor.x*z,y:c.bounds.midY-anchor.y*z)
        point=CGPoint(x:c.bounds.midX,y:c.bounds.midY)
        if cycle==2{
            let world=c.world(point)
            guard let active=g.cards.last(where:{$0.frame.contains(world)}) else{exit(6)}
            c.select(Set(cluster.prefix(15).map(\.id)+[active.id]));c.mouseDown(with:event(.leftMouseDown,point))
        }else if cycle != 1{c.otherMouseDown(with:event(.otherMouseDown,point))}
        let sequence=cycle
        c.onPresented={ [weak self] t in
            guard let s=self,s.cycle==sequence,t>0 else{return};s.times.append(t)
            if s.times.count==180{s.finish()}
        }
        began=CACurrentMediaTime()
        let display=c.displayLink(target:self,selector:#selector(tick))
        display.preferredFrameRateRange=CAFrameRateRange(minimum:30,maximum:Float(c.preferredFramesPerSecond),preferred:Float(c.preferredFramesPerSecond))
        link=display;display.add(to:.main,forMode:.common)
    }
    @objc func tick(){
        let c=canvas;let a=CGFloat(CACurrentMediaTime()-began)*2.4
        let p=CGPoint(x:point.x+sin(a)*160,y:point.y+sin(a*1.3)*86)
        switch cycle{
        case 1:let target:CGFloat=0.40+0.35*(1+sin(a));c.zoomBy(target/c.zoom,around:point)
        case 2:c.mouseDragged(with:event(.leftMouseDragged,p))
        default:c.otherMouseDragged(with:event(.otherMouseDragged,p))
        }
        // Sample actual occupancy sparsely; measurements never include an unrelated empty region.
        if step%12==0{
            let view=CGRect(origin:c.world(.zero),size:CGSize(width:c.bounds.width/c.zoom,height:c.bounds.height/c.zoom))
            visible.append(c.graph!.cards.filter{view.intersects($0.frame)}.count)
        }
        step+=1
    }
    func finish(){
        link?.invalidate();link=nil
        let c=canvas;c.onPresented=nil
        if cycle==2{
            // Cancel the simulated drag. The performance test never posts a move to the production board.
            let esc=NSEvent.keyEvent(with:.keyDown,location:.zero,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:app.window.windowNumber,context:nil,characters:"\u{1b}",charactersIgnoringModifiers:"\u{1b}",isARepeat:false,keyCode:53)!
            c.keyDown(with:esc)
        }else if cycle != 1{c.otherMouseUp(with:event(.otherMouseUp,point))}
        let ordered=times.sorted(),gaps=zip(ordered.dropFirst(),ordered).map{($0-$1)*1000}.filter{$0>0}.sorted()
        guard !gaps.isEmpty else{exit(4)}
        results.append(["场景":names[cycle],"帧间隔数":gaps.count,"输入回调数":step,"实际可见节点范围":[visible.min() ?? 0,visible.max() ?? 0],"带缩略图或文字帧":c.textureFrames-paintStart,"p50毫秒":gaps[gaps.count/2],"p95毫秒":gaps[Int(Double(gaps.count)*0.95)],"最大毫秒":gaps.last!,"超过33.4毫秒":gaps.filter{$0>33.4}.count])
        cycle+=1;if cycle<4{DispatchQueue.main.asyncAfter(deadline:.now()+0.4){self.run()};return}
        let g=c.graph!
        let obj:[String:Any]=["GPU":c.device!.name,"屏幕最高刷新":c.window?.screen?.maximumFramesPerSecond ?? 0,"drawable像素宽":c.drawableSize.width,"drawable像素高":c.drawableSize.height,"节点":g.cards.count,"连线":g.links.count,"媒体":Dictionary(grouping:g.cards,by:{$0.kind}).mapValues{$0.count},"场景":results]
        do{try JSONSerialization.data(withJSONObject:obj,options:[.prettyPrinted,.sortedKeys]).write(to:URL(fileURLWithPath:report));print(report);exit(0)}catch{exit(5)}
    }
}

private var smokeStarted=false
private func checkInteraction(_ studio:Studio){
    guard !smokeStarted else{return}
    guard studio.service.base.port==47865,studio.canvas.graph?.id=="native-canvas-interaction" else{exit(9)}
    smokeStarted=true
    let canvas=studio.canvas!,g=canvas.graph!
    let note=g.cards[g.index["native-check-note"]!],image=g.cards[g.index["native-check-image"]!]
    canvas.focus(note);canvas.select([note.id,image.id])
    let z=canvas.zoom,wp=CGPoint(x:note.frame.midX,y:note.frame.midY)
    let start=CGPoint(x:wp.x*z+canvas.offset.x,y:wp.y*z+canvas.offset.y)
    let finish=CGPoint(x:start.x+50*z,y:start.y+35*z)
    func event(_ type:NSEvent.EventType,_ p:CGPoint)->NSEvent{
        NSEvent.mouseEvent(with:type,location:canvas.convert(p,to:nil),modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:studio.window.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:1)!
    }
    canvas.mouseDown(with:event(.leftMouseDown,start));canvas.mouseDragged(with:event(.leftMouseDragged,finish));canvas.mouseUp(with:event(.leftMouseUp,finish))
    func checkPlayback(_ kinds:[String]){
        guard let kind=kinds.first else{print("PASS Metal 图像纹理、双节点拖动提交与重读、AVKit 视频和音频预览");exit(0)}
        studio.open(g.cards[g.index["native-check-"+kind]!])
        func test(_ attempts:Int){
            let players=NSApp.windows.compactMap{($0.contentView as? AVPlayerView)?.player}
            if players.contains(where:{($0.currentTime().seconds)>0.1 && $0.currentItem?.status == .readyToPlay}){checkPlayback(Array(kinds.dropFirst()));return}
            guard attempts>0 else{fputs("media verification failed: "+kind+"\n",stderr);exit(10)}
            DispatchQueue.main.asyncAfter(deadline:.now()+0.25){test(attempts-1)}
        };test(36)
    }
    DispatchQueue.main.asyncAfter(deadline:.now()+1){
        studio.service.load(g.id,etag:nil){res in
            guard case .success(let (loaded?,_))=res else{exit(12)}
            for old in [note,image]{
                let current=loaded.cards[loaded.index[old.id]!]
                guard current.frame.minX==old.frame.minX+50,current.frame.minY==old.frame.minY+35,current.version>old.version else{exit(13)}
            }
            canvas.focus(loaded.cards[loaded.index[image.id]!])
            DispatchQueue.main.asyncAfter(deadline:.now()+0.7){
                print("native window",studio.window.windowNumber)
                let p=Process();p.executableURL=URL(fileURLWithPath:"/usr/sbin/screencapture");p.arguments=["-x","-o","-l",String(studio.window.windowNumber),"/tmp/zz-native-qa/canvas.png"];try? p.run()
                DispatchQueue.main.asyncAfter(deadline:.now()+0.7){checkPlayback(["video","audio"])}
            }
        }
    }
}
