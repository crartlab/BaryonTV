import Cocoa
import MetalKit
import QuartzCore

private struct GPUCard { var rect:SIMD4<Float>; var flags:SIMD4<Float> }
private struct CameraUniforms { var view:SIMD4<Float>;var offset:SIMD4<Float> }
final class MetalCanvas: MTKView,MTKViewDelegate {
    private let queue:MTLCommandQueue,gridPipe:MTLRenderPipelineState,edgePipe:MTLRenderPipelineState,cardPipe:MTLRenderPipelineState
    private let white:MTLTexture, art:CardArt
    private var nodeBuffer:MTLBuffer?,edgeBuffer:MTLBuffer?
    private(set) var graph:Graph?,selected=Set<String>()
    var offset=CGPoint.zero, zoom:CGFloat=1, displacement=CGPoint.zero
    var moved:(([Card],Int,Int)->Void)?, openCard:((Card)->Void)?,selectionChanged:(()->Void)?,cameraChanged:(()->Void)?
    var gestureFinished:(()->Void)?,acceptFiles:(([URL],CGPoint)->Void)?,menuForCard:((Card?)->NSMenu?)?
    var canMove=true
    private enum Gesture {case idle,pan,move,box}
    private var gesture=Gesture.idle,down=CGPoint.zero,startOffset=CGPoint.zero,space=false,baseSelection=Set<String>()
    var interacting:Bool{gesture != .idle}
    private var box:NSBox?
    // The optional observer is used by the display benchmark, after the drawable was actually presented.
    var onPresented:((Double)->Void)?
    var textureFrames=0
    private var lastMotion:CFTimeInterval=0, motionTimer:Timer?
    override var acceptsFirstResponder:Bool{true}
    override var isFlipped:Bool{true}
    required init(coder:NSCoder){fatalError("Use init(device:service:)")}
    init(device:MTLDevice,service:Service) throws {
        guard let command=device.makeCommandQueue(),let shaderURL=Bundle.main.url(forResource:"Canvas",withExtension:"metal") else {throw ServiceError("找不到 Metal 渲染资源")}
        let lib=try device.makeLibrary(source:String(contentsOf:shaderURL,encoding:.utf8),options:nil)
        func pipeline(_ v:String,_ f:String)throws->MTLRenderPipelineState{
            let d=MTLRenderPipelineDescriptor();d.vertexFunction=lib.makeFunction(name:v);d.fragmentFunction=lib.makeFunction(name:f)
            let target=d.colorAttachments[0]!;target.pixelFormat = .bgra8Unorm;target.isBlendingEnabled=true
            target.sourceRGBBlendFactor = .sourceAlpha;target.destinationRGBBlendFactor = .oneMinusSourceAlpha
            target.sourceAlphaBlendFactor = .one;target.destinationAlphaBlendFactor = .oneMinusSourceAlpha
            return try device.makeRenderPipelineState(descriptor:d)
        }
        queue=command;gridPipe=try pipeline("background","grid");edgePipe=try pipeline("edge","ink");cardPipe=try pipeline("card","tile")
        let t=MTLTextureDescriptor.texture2DDescriptor(pixelFormat:.rgba8Unorm,width:1,height:1,mipmapped:false)
        guard let tex=device.makeTexture(descriptor:t) else{throw ServiceError("Metal 纹理创建失败")}
        white=tex;var px:UInt32=0xffffffff;tex.replace(region:MTLRegionMake2D(0,0,1,1),mipmapLevel:0,withBytes:&px,bytesPerRow:4)
        art=CardArt(device:device,service:service)
        super.init(frame:.zero,device:device)
        colorPixelFormat = .bgra8Unorm;isPaused=true;enableSetNeedsDisplay=true;framebufferOnly=true;autoResizeDrawable=true
        delegate=self;art.completed={ [weak self] in self?.needsDisplay=true }
        registerForDraggedTypes([.fileURL]);setAccessibilityLabel("重子工作台原生画布");setAccessibilityRole(.group)
    }
    override func viewDidMoveToWindow(){super.viewDidMoveToWindow();preferredFramesPerSecond=window?.screen?.maximumFramesPerSecond ?? 60}
    func mtkView(_ view:MTKView,drawableSizeWillChange size:CGSize){needsDisplay=true}
    func draw(in view:MTKView){
        guard bounds.width>1,bounds.height>1,let command=queue.makeCommandBuffer(),let drawable=currentDrawable,
              let pass=currentRenderPassDescriptor,let encoder=command.makeRenderCommandEncoder(descriptor:pass) else{return}
        var c=CameraUniforms(view:SIMD4(Float(bounds.width),Float(bounds.height),Float(zoom),0),offset:SIMD4(Float(offset.x),Float(offset.y),Float(displacement.x),Float(displacement.y)))
        encoder.setVertexBytes(&c,length:MemoryLayout<CameraUniforms>.stride,index:0)
        encoder.setFragmentBytes(&c,length:MemoryLayout<CameraUniforms>.stride,index:0)
        encoder.setRenderPipelineState(gridPipe);encoder.drawPrimitives(type:.triangle,vertexStart:0,vertexCount:6)
        if let graph,let nodeBuffer{
            encoder.setVertexBuffer(nodeBuffer,offset:0,index:1)
            if !graph.links.isEmpty,let edgeBuffer{
                encoder.setRenderPipelineState(edgePipe);encoder.setVertexBuffer(edgeBuffer,offset:0,index:2)
                encoder.drawPrimitives(type:.triangle,vertexStart:0,vertexCount:144,instanceCount:graph.links.count)
            }
            encoder.setRenderPipelineState(cardPipe);encoder.setFragmentTexture(white,index:0)
            var mode=SIMD2<UInt32>(0,0)
            if zoom<0.085{
                encoder.setVertexBytes(&mode,length:8,index:3)
                encoder.drawPrimitives(type:.triangle,vertexStart:0,vertexCount:6,instanceCount:graph.cards.count)
            }else{
                let viewport=CGRect(origin:world(.zero),size:CGSize(width:bounds.width/zoom,height:bounds.height/zoom))
                var painted=false
                for (i,card) in graph.cards.enumerated(){
                    var frame=card.frame
                    if selected.contains(card.id){frame=frame.offsetBy(dx:displacement.x,dy:displacement.y)}
                    if !frame.intersects(viewport){continue}
                    let tex=art.texture(for:card,scale:zoom)
                    painted = painted || tex != nil
                    mode=SIMD2(UInt32(i),tex == nil ? 0 : 1);encoder.setVertexBytes(&mode,length:8,index:3)
                    encoder.setFragmentTexture(tex ?? white,index:0);encoder.drawPrimitives(type:.triangle,vertexStart:0,vertexCount:6)
                }
                if painted{textureFrames+=1}
            }
        }
        encoder.endEncoding()
        if let observer=onPresented{drawable.addPresentedHandler{d in let t=d.presentedTime;DispatchQueue.main.async{observer(t)}}}
        command.present(drawable);command.commit()
    }
    func install(_ updated:Graph){
        graph=updated;selected.formIntersection(updated.index.keys)
        edgeBuffer=updated.links.withUnsafeBytes{ bytes in
            guard let base=bytes.baseAddress,!bytes.isEmpty else{return nil}
            return device?.makeBuffer(bytes:base,length:bytes.count,options:.storageModeShared)
        }
        rebuildNodes()
    }
    private func rebuildNodes(){
        guard let graph else{return}
        let list=graph.cards.map{ c in
            GPUCard(rect:SIMD4(Float(c.frame.minX),Float(c.frame.minY),Float(c.frame.width),Float(c.frame.height)),
                    flags:SIMD4(selected.contains(c.id) ? 1:0,c.kindNumber,0,0))
        }
        nodeBuffer=list.withUnsafeBytes{ bytes in
            guard let base=bytes.baseAddress,!bytes.isEmpty else{return nil}
            return device?.makeBuffer(bytes:base,length:bytes.count,options:.storageModeShared)
        }
        needsDisplay=true;selectionChanged?()
    }
    var selection:[Card]{graph?.cards.filter{selected.contains($0.id)} ?? []}
    func select(_ ids:Set<String>){guard ids != selected else{return};selected=ids;rebuildNodes()}
    func world(_ p:CGPoint)->CGPoint{CGPoint(x:(p.x-offset.x)/zoom,y:(p.y-offset.y)/zoom)}
    func fit(_ rect:CGRect?=nil){
        guard let area=rect ?? graph?.bounds,!area.isNull else{return}
        zoom=max(0.002,min(1.25,min((bounds.width-70)/max(area.width,1),(bounds.height-70)/max(area.height,1))))
        offset=CGPoint(x:bounds.midX-area.midX*zoom,y:bounds.midY-area.midY*zoom);changedCamera()
    }
    func focus(_ card:Card){select([card.id]);fit(card.frame.insetBy(dx:-95,dy:-65))}
    private func moving(){
        lastMotion=CACurrentMediaTime()
        guard motionTimer==nil else{return}
        enableSetNeedsDisplay=false;isPaused=false
        let timer=Timer(timeInterval:0.10,repeats:true){[weak self] timer in
            guard let s=self else{timer.invalidate();return}
            if CACurrentMediaTime()-s.lastMotion>0.14{
                timer.invalidate();s.motionTimer=nil;s.isPaused=true;s.enableSetNeedsDisplay=true;s.needsDisplay=true
            }
        }
        motionTimer=timer;RunLoop.main.add(timer,forMode:.common)
    }
    private func changedCamera(){moving();needsDisplay=true;cameraChanged?()}
    func zoomBy(_ factor:CGFloat,around p:CGPoint){
        let q=world(p);zoom=max(0.002,min(5,zoom*factor));offset=CGPoint(x:p.x-q.x*zoom,y:p.y-q.y*zoom);changedCamera()
    }
    private func point(_ e:NSEvent)->CGPoint{convert(e.locationInWindow,from:nil)}
    private func hit(_ p:CGPoint)->Card?{let q=world(p);return graph?.cards.last(where:{$0.frame.contains(q)})}
    override func scrollWheel(with e:NSEvent){
        let scale:CGFloat=e.hasPreciseScrollingDeltas ? 1:14
        if e.modifierFlags.contains(.command)||(!e.hasPreciseScrollingDeltas && !e.modifierFlags.contains(.shift)){
            zoomBy(exp(max(-0.55,min(0.55,e.scrollingDeltaY*scale*0.009))),around:point(e))
        }else{offset.x+=e.scrollingDeltaX*scale;offset.y+=e.scrollingDeltaY*scale;changedCamera()}
    }
    override func magnify(with e:NSEvent){zoomBy(max(0.2,1+e.magnification),around:point(e))}
    override func mouseDown(with e:NSEvent){
        window?.makeFirstResponder(self);down=point(e);startOffset=offset;displacement = .zero
        if space{gesture = .pan;return}
        if let card=hit(down){
            if e.modifierFlags.intersection([.shift,.command]).isEmpty{
                if !selected.contains(card.id){select([card.id])}
            }else{var s=selected;if s.contains(card.id){s.remove(card.id)}else{s.insert(card.id)};select(s)}
            if e.clickCount>=2{openCard?(card);return}
            gesture = canMove && selected.contains(card.id) ? .move:.idle
        }else if !e.modifierFlags.intersection([.shift,.command]).isEmpty{
            gesture = .box;baseSelection=e.modifierFlags.contains(.shift) ? selected:[]
            let b=NSBox();b.boxType = .custom;b.fillColor = .systemBlue.withAlphaComponent(0.13);b.borderColor = .systemBlue;b.borderWidth=1
            addSubview(b);box=b
        }else{gesture = .pan}
    }
    override func mouseDragged(with e:NSEvent){
        let p=point(e),dx=p.x-down.x,dy=p.y-down.y
        switch gesture{
        case .pan:offset=CGPoint(x:startOffset.x+dx,y:startOffset.y+dy);changedCamera()
        case .move:displacement=CGPoint(x:(dx/zoom).rounded(),y:(dy/zoom).rounded());moving();needsDisplay=true
        case .box:box?.frame=CGRect(x:min(p.x,down.x),y:min(p.y,down.y),width:abs(dx),height:abs(dy))
        default:break
        }
    }
    override func mouseUp(with e:NSEvent){
        let previous=gesture;gesture = .idle
        if previous == .move{
            let dx=Int(displacement.x),dy=Int(displacement.y);let moving=selection
            if dx != 0 || dy != 0{
                for c in moving{if let i=graph?.index[c.id]{graph!.cards[i].frame.origin.x+=CGFloat(dx);graph!.cards[i].frame.origin.y+=CGFloat(dy)}}
                displacement = .zero;rebuildNodes();moved?(moving,dx,dy)
            }
        }else if previous == .box, let r=box?.frame{
            let area=CGRect(origin:world(r.origin),size:CGSize(width:r.width/zoom,height:r.height/zoom))
            select(baseSelection.union(graph?.cards.filter{area.intersects($0.frame)}.map(\.id) ?? []))
        }else if previous == .pan && !space && hypot(point(e).x-down.x,point(e).y-down.y)<3{select([])}
        box?.removeFromSuperview();box=nil;needsDisplay=true;gestureFinished?()
    }
    override func otherMouseDown(with e:NSEvent){down=point(e);startOffset=offset;gesture = .pan}
    override func otherMouseDragged(with e:NSEvent){mouseDragged(with:e)}
    override func otherMouseUp(with e:NSEvent){gesture = .idle;gestureFinished?()}
    override func menu(for event:NSEvent)->NSMenu?{menuForCard?(hit(point(event)))}
    override func keyDown(with e:NSEvent){
        if e.keyCode==49{space=true;return}
        if e.keyCode==53{gesture = .idle;displacement = .zero;box?.removeFromSuperview();box=nil;select([]);needsDisplay=true;gestureFinished?();return}
        if e.keyCode==36,let c=selection.first{openCard?(c);return}
        if e.charactersIgnoringModifiers?.lowercased()=="f" && !e.modifierFlags.contains(.command){fit();return}
        if e.modifierFlags.contains(.command),e.charactersIgnoringModifiers=="a"{select(Set(graph?.index.keys.map{$0} ?? []));return}
        super.keyDown(with:e)
    }
    override func keyUp(with e:NSEvent){if e.keyCode==49{space=false}else{super.keyUp(with:e)}}
    override func resignFirstResponder()->Bool{space=false;return super.resignFirstResponder()}
    override func draggingEntered(_ sender:NSDraggingInfo)->NSDragOperation{.copy}
    override func performDragOperation(_ sender:NSDraggingInfo)->Bool{
        guard let urls=sender.draggingPasteboard.readObjects(forClasses:[NSURL.self],options:[.urlReadingFileURLsOnly:true]) as? [URL],!urls.isEmpty else{return false}
        acceptFiles?(urls,world(convert(sender.draggingLocation,from:nil)));return true
    }
}
