import Cocoa
import ImageIO

typealias JSON = [String: Any]

struct BoardEntry { let id: String; let title: String }
struct Card {
    let id: String, kind: String, title: String, text: String, file: String?, version: Int
    let inputs: [String], parent: String?, status: String, model: String
    let ratio: CGFloat, fixedSize: CGSize?, trackInfo: String
    var frame: CGRect
    var previewFile: String?
    var kindNumber: Float { Float(["note","image","video","audio","generator","desk"].firstIndex(of: kind) ?? 0) }
    var label: String {
        ["note":"便签", "image":"图片", "video":"视频", "audio":"音频", "generator":"生成", "desk":"剪辑台"][kind] ?? kind
    }
    init?(_ d: JSON, aspect: CGFloat?) {
        guard let id = d["id"] as? String, let kind = d["kind"] as? String else { return nil }
        self.id=id; self.kind=kind; title=d["title"] as? String ?? ""; text=d["text"] as? String ?? ""
        file=d["file"] as? String; version=d["version"] as? Int ?? 0; parent=d["parent"] as? String
        inputs=(d["inputs"] as? [JSON] ?? []).compactMap { $0["source"] as? String }
        status=d["status"] as? String ?? ""; let cfg=d["config"] as? JSON
        model=cfg?["model"] as? String ?? ""
        let parts=((cfg?["ratio"] as? String) ?? (d["ratio"] as? String) ?? "").split(separator:":").compactMap { Double($0) }
        let r = aspect ?? (parts.count == 2 && parts[1]>0 ? parts[0]/parts[1] : 16.0/9.0)
        ratio=max(0.04,min(24,r)); previewFile=["video","image"].contains(kind) ? file : nil
        let w=d["width"] as? Double, h=d["height"] as? Double
        fixedSize = w.flatMap { width in h.map { CGSize(width:width,height:$0) } }
        var size=CGSize(width:340,height:175)
        switch kind {
        case "video": size.width=min(340,420*ratio);size.height=27+size.width/ratio
        case "image": size.width=max(100,min(340,300*ratio));size.height=27+min(300,size.width/ratio)
        case "note": size.width=w ?? 340; size.height=25+(h ?? min(240,max(125,CGFloat(text.count)/17*20)))
        case "audio": size.height=125
        case "desk": size=CGSize(width:w ?? 780,height:27+(h ?? 500))
        default: break
        }
        let cut=d["cut"] as? JSON, clips=cut?["picture"] as? [JSON] ?? []
        let end=clips.map { ($0["at"] as? Double ?? 0)+($0["end"] as? Double ?? 0)-($0["start"] as? Double ?? 0) }.max() ?? 0
        trackInfo="画面轨 · \(clips.count) 段　\(Int(end)/60):"+String(format:"%02d",Int(end)%60)+"　"+(cut?["ratio"] as? String ?? "")
        frame=CGRect(origin:CGPoint(x:d["x"] as? Double ?? 0,y:d["y"] as? Double ?? 0),size:size)
    }
}
struct Graph {
    var id: String; var boards: [BoardEntry]; var cards: [Card]
    let index: [String:Int], links: [SIMD2<UInt32>]
    var bounds: CGRect { cards.reduce(CGRect.null) { $0.union($1.frame) } }
    init(_ data: Data, aspect: (String)->CGFloat?) throws {
        guard let root=try JSONSerialization.jsonObject(with:data) as? JSON,
              let nodes=root["nodes"] as? [JSON] else { throw ServiceError("工作台数据格式异常") }
        id=root["board"] as? String ?? ""
        boards=(root["boards"] as? [JSON] ?? []).compactMap { row in
            guard let key=row["id"] as? String else{return nil};return BoardEntry(id:key,title:row["title"] as? String ?? key)
        }
        var items=nodes.compactMap { row in Card(row,aspect:(row["file"] as? String).flatMap(aspect)) }
        let lookup=Dictionary(uniqueKeysWithValues:items.enumerated().map { ($1.id,$0) })
        index=lookup
        var paths=[SIMD2<UInt32>](), outputs=[String:String]()
        for (i,c) in items.enumerated() {
            for source in c.inputs + [c.parent].compactMap({$0}) {
                if let a=lookup[source] { paths.append(SIMD2(UInt32(a),UInt32(i))) }
            }
            if let p=c.parent, let f=c.previewFile, c.status=="ready" { outputs[p]=f }
        }
        for i in items.indices where items[i].kind=="generator" {
            let fallback=items[i].inputs.compactMap{lookup[$0]}.compactMap{items[$0].previewFile}.first
            items[i].previewFile=outputs[items[i].id] ?? fallback
        }
        cards=items;links=paths
    }
}
struct ServiceError: LocalizedError {let message:String;init(_ s:String){message=s};var errorDescription:String?{message}}
class Service {
    let base: URL, mediaFolder: URL
    private let decodeQueue=DispatchQueue(label:"studio.graph",qos:.userInitiated)
    private var aspects=[String:CGFloat]()
    init(port:Int=47831, folder: URL?=nil){
        base=URL(string:"http://127.0.0.1:\(port)")!
        mediaFolder=folder ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/重子TV/media")
    }
    func url(_ prefix:String,_ file:String)->URL { base.appendingPathComponent(prefix).appendingPathComponent(file) }
    func thumbnail(_ file:String)->URL {
        let cached=mediaFolder.appendingPathComponent(file+".jpg")
        return FileManager.default.fileExists(atPath:cached.path) ? cached : url("thumb",file)
    }
    func request(_ route:String,method:String="GET",body:JSON?=nil,query:[URLQueryItem]=[],etag:String?=nil)->URLRequest {
        var parts=URLComponents(url:base.appendingPathComponent(route),resolvingAgainstBaseURL:false)!
        if !query.isEmpty {parts.queryItems=query}
        var r=URLRequest(url:parts.url!,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:15)
        r.httpMethod=method;r.setValue("1",forHTTPHeaderField:"X-Canvas-Client")
        if let tag=etag {r.setValue(tag,forHTTPHeaderField:"If-None-Match")}
        if let body {r.httpBody=try? JSONSerialization.data(withJSONObject:body);r.setValue("application/json",forHTTPHeaderField:"Content-Type")}
        return r
    }
    func checked(_ response:URLResponse?,_ data:Data?) throws->HTTPURLResponse{
        guard let http=response as? HTTPURLResponse else {throw ServiceError("本机服务未响应")}
        guard http.statusCode==304 || (200..<300).contains(http.statusCode) else {
            let obj=data.flatMap{try? JSONSerialization.jsonObject(with:$0) as? JSON}
            throw ServiceError(obj?["error"] as? String ?? "工作台请求失败（\(http.statusCode)）")
        }
        return http
    }
    func load(_ board:String,etag:String?,done:@escaping(Result<(Graph?,String?),Error>)->Void){
        let r=request("api/state",query:board.isEmpty ? [] : [.init(name:"board",value:board)],etag:etag)
        URLSession.shared.dataTask(with:r){data,response,error in
            self.decodeQueue.async {
                let result=Result{() throws -> (Graph?,String?) in
                    if let error {throw error};let http=try self.checked(response,data)
                    if http.statusCode==304{return (nil,etag)}
                    let graph=try Graph(data ?? Data()){f in
                        if let ratio=self.aspects[f]{return ratio}
                        let url=self.mediaFolder.appendingPathComponent(f+".jpg")
                        guard FileManager.default.fileExists(atPath:url.path),let src=CGImageSourceCreateWithURL(url as CFURL,nil),
                              let p=CGImageSourceCopyPropertiesAtIndex(src,0,nil) as? [CFString:Any],
                              let w=p[kCGImagePropertyPixelWidth] as? Double,let h=p[kCGImagePropertyPixelHeight] as? Double,h>0 else{return nil}
                        self.aspects[f]=w/h;return w/h
                    }
                    return(graph,http.value(forHTTPHeaderField:"ETag"))
                }
                DispatchQueue.main.async {done(result)}
            }
        }.resume()
    }
    func send(_ route:String,method:String="POST",body:JSON,done:@escaping(Result<Void,Error>)->Void){
        URLSession.shared.dataTask(with:request(route,method:method,body:body)){data,response,error in
            let result=Result{if let error {throw error};_=try self.checked(response,data)}
            DispatchQueue.main.async{done(result)}
        }.resume()
    }
}
