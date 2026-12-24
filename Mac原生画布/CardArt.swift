import Cocoa
import CoreText
import ImageIO
import Metal

final class CardArt {
    private let cache=NSCache<NSString,AnyObject>(), workers=OperationQueue()
    private let device:MTLDevice, service:Service
    private var pending=Set<String>()
    var completed:(()->Void)?
    init(device:MTLDevice,service:Service){
        self.device=device;self.service=service;cache.totalCostLimit=96*1024*1024
        workers.maxConcurrentOperationCount=3;workers.qualityOfService = .userInitiated
    }
    func texture(for card:Card,scale:CGFloat)->MTLTexture?{
        let tier=scale>1.05 ? 2 : scale>0.35 ? 1 : 0
        let prefix="\(card.id):\(card.version):\(card.previewFile ?? ""):\(Int(card.frame.width)):\(Int(card.frame.height)):"
        let key=prefix+String(tier)
        if let hit=cache.object(forKey:key as NSString) as? MTLTexture{return hit}
        let fallback=[1,0,2].lazy.filter{$0 != tier}.compactMap{self.cache.object(forKey:(prefix+String($0)) as NSString) as? MTLTexture}.first
        guard pending.count<6,pending.insert(key).inserted else{return fallback}
        workers.addOperation { [self] in
            let texture=autoreleasepool{self.paint(card,tier:tier)}
            DispatchQueue.main.async {
                self.pending.remove(key)
                if let texture {self.cache.setObject(texture as AnyObject,forKey:key as NSString,cost:texture.width*texture.height*4)}
                self.completed?()
            }
        }
        return fallback
    }
    private func paint(_ card:Card,tier:Int)->MTLTexture?{
        let size=card.frame.size,cap:CGFloat=[240,650,1200][tier]
        let factor=min(cap/max(size.width,size.height),[0.65,1.5,2.5][tier])
        let w=max(2,Int(ceil(size.width*factor))),h=max(2,Int(ceil(size.height*factor))),row=w*4
        let color=CGColorSpaceCreateDeviceRGB()
        guard let ctx=CGContext(data:nil,width:w,height:h,bitsPerComponent:8,bytesPerRow:row,space:color,bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue),let bytes=ctx.data else{return nil}
        ctx.scaleBy(x:CGFloat(w)/size.width,y:CGFloat(h)/size.height)
        func rect(_ x:CGFloat,_ y:CGFloat,_ width:CGFloat,_ height:CGFloat)->CGRect{CGRect(x:x,y:size.height-y-height,width:width,height:height)}
        func fill(_ frame:CGRect,_ rgb:[CGFloat]){
            ctx.setFillColor(red:rgb[0],green:rgb[1],blue:rgb[2],alpha:1);ctx.fill(frame)
        }
        let palette:[[CGFloat]]=[[0.80,0.68,0.44],[0.41,0.74,0.68],[0.43,0.63,0.91],[0.73,0.51,0.79],[0.55,0.60,0.90],[0.79,0.58,0.42]]
        let accent=palette[Int(card.kindNumber)]
        func text(_ value:String,_ box:CGRect,_ fontSize:CGFloat,_ rgb:[CGFloat],oneLine:Bool=false,bold:Bool=false){
            guard box.width>2,box.height>2,!value.isEmpty else{return}
            let font=CTFontCreateWithName((bold ? "PingFangSC-Semibold":"PingFangSC-Regular") as CFString,fontSize,nil)
            let fg=CGColor(red:rgb[0],green:rgb[1],blue:rgb[2],alpha:1)
            let attr=NSAttributedString(string:value,attributes:[.font:font,.foregroundColor:fg])
            ctx.saveGState();ctx.clip(to:box);ctx.textMatrix = .identity
            if oneLine{
                let line=CTLineCreateWithAttributedString(attr)
                let mark=CTLineCreateWithAttributedString(NSAttributedString(string:"…",attributes:attr.attributes(at:0,effectiveRange:nil)))
                let trimmed=CTLineCreateTruncatedLine(line,box.width,.end,mark) ?? line
                ctx.textPosition=CGPoint(x:box.minX,y:box.maxY-fontSize);CTLineDraw(trimmed,ctx)
            }else{
                let setter=CTFramesetterCreateWithAttributedString(attr)
                let frame=CTFramesetterCreateFrame(setter,CFRange(),CGPath(rect:box,transform:nil),nil);CTFrameDraw(frame,ctx)
            }
            ctx.restoreGState()
        }
        fill(rect(0,0,size.width,size.height),[0.085,0.10,0.128])
        fill(rect(0,0,size.width,28),[0.125,0.148,0.18]);fill(rect(0,0,4,28),accent)
        text(card.title,rect(12,5,size.width-20,22),14,[0.93,0.94,0.96],oneLine:true,bold:true)
        let body=rect(2,30,size.width-4,size.height-32)
        var picture:CGImage?
        if let f=card.previewFile{
            let url=service.thumbnail(f)
            let src:CGImageSource?
            if url.isFileURL{src=CGImageSourceCreateWithURL(url as CFURL,nil)}
            else if let data=try? Data(contentsOf:url){src=CGImageSourceCreateWithData(data as CFData,nil)}else{src=nil}
            if let src{picture=CGImageSourceCreateThumbnailAtIndex(src,0,[kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceCreateThumbnailWithTransform:true,kCGImageSourceThumbnailMaxPixelSize:max(w,h),kCGImageSourceShouldCacheImmediately:true] as CFDictionary)}
        }
        let light:[CGFloat]=[0.84,0.87,0.91]
        if let im=picture{
            let pane=card.kind=="generator" ? rect(12,42,min(90,size.width*0.32),size.height-56):body
            let z=min(pane.width/CGFloat(im.width),pane.height/CGFloat(im.height))
            let frame=CGRect(x:pane.midX-CGFloat(im.width)*z/2,y:pane.midY-CGFloat(im.height)*z/2,width:CGFloat(im.width)*z,height:CGFloat(im.height)*z)
            ctx.interpolationQuality = .medium;ctx.draw(im,in:frame)
        }
        switch card.kind{
        case "note": text(String(card.text.prefix(2600)),body.insetBy(dx:14,dy:12),15,light)
        case "generator":
            let left:CGFloat=picture==nil ? 14 : 115
            text(card.model.isEmpty ? "生成节点":card.model,rect(left,42,size.width-left-10,24),18,accent,oneLine:true,bold:true)
            text(String(card.text.prefix(150)),rect(left,74,size.width-left-12,max(20,size.height-91)),14,light)
        case "audio":
            text("♪   音频",rect(16,45,size.width-30,30),20,accent,oneLine:true)
            text((card.file as NSString?)?.pathExtension.uppercased() ?? "",rect(17,86,size.width-34,21),13,light,oneLine:true)
        case "desk":
            text("多轨剪辑台",rect(28,52,size.width-56,50),30,accent,oneLine:true,bold:true)
            text(card.trackInfo,rect(30,112,size.width-60,42),22,light,oneLine:true)
        default:
            if picture==nil{text(card.status.isEmpty ? card.label:card.status,body.insetBy(dx:16,dy:12),17,accent,oneLine:true)}
        }
        let desc=MTLTextureDescriptor.texture2DDescriptor(pixelFormat:.rgba8Unorm,width:w,height:h,mipmapped:false)
        desc.usage = .shaderRead;desc.storageMode = .shared
        guard let tex=device.makeTexture(descriptor:desc) else{return nil}
        tex.replace(region:MTLRegionMake2D(0,0,w,h),mipmapLevel:0,withBytes:bytes,bytesPerRow:row)
        return tex
    }
}
