import AppKit
import WebKit

// Only the bundled controls on our loopback origin can request a user-selected directory.
final class WorkspaceFolders: NSObject, WKScriptMessageHandlerWithReply {
    weak var window: NSWindow?
    let port: Int
    init(port: Int) { self.port = port }

    private let prefs = UserDefaults.standard
    private let files = FileManager.default
    private var defaultFolder: URL {
        if let path = prefs.string(forKey: "defaultProjectDirectory") { return URL(fileURLWithPath: path) }
        return files.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("重子工作台")
    }
    private var settings: [String: String] {
        ["install": Bundle.main.bundleURL.deletingLastPathComponent().path,
         "installedCopy": prefs.string(forKey: "installedWorkbenchPath") ?? "",
         "defaultRoot": defaultFolder.path]
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url,
              url.scheme == "http", url.host == "127.0.0.1", url.port == port,
              let action = (message.body as? [String: Any])?["action"] as? String, let window else {
            replyHandler(nil, "请在本机工作台使用目录设置"); return
        }
        if action == "settings" { replyHandler(settings, nil); return }
        guard ["chooseProject","setDefault","install"].contains(action) else {
            replyHandler(nil, "未知目录操作"); return
        }
        let picker = NSOpenPanel()
        picker.canChooseDirectories = true; picker.canChooseFiles = false
        picker.canCreateDirectories = true; picker.allowsMultipleSelection = false
        let fallback = files.urls(for: .documentDirectory, in: .userDomainMask)[0]
        picker.directoryURL = action == "install" ? Bundle.main.bundleURL.deletingLastPathComponent() :
            (files.fileExists(atPath: defaultFolder.path) ? defaultFolder : fallback)
        picker.prompt = action == "install" ? "安装到此处" : "选择文件夹"
        picker.message = action == "install" ? "选择存放重子工作台.app 的目录" :
            action == "setDefault" ? "选择新建项目时默认打开的目录" : "选择本项目的文件夹，也可以点「新建文件夹」创建。"
        picker.beginSheetModal(for: window) { [self] result in
            guard result == .OK, let selected = picker.url?.resolvingSymlinksInPath() else { replyHandler(nil,nil);return }
            guard files.isWritableFile(atPath: selected.path) else { replyHandler(nil,"所选目录不可写");return }
            if action == "setDefault" { prefs.set(selected.path, forKey:"defaultProjectDirectory") }
            if action == "install" {
                do { let copy = try installCopy(in: selected); prefs.set(copy.path, forKey:"installedWorkbenchPath") }
                catch { replyHandler(nil,error.localizedDescription);return }
            }
            replyHandler(action == "chooseProject" ? selected.path as Any : settings as Any,nil)
        }
    }
    func installCopy(in directory: URL) throws -> URL {
        let source = Bundle.main.bundleURL.resolvingSymlinksInPath().standardizedFileURL
        let target = directory.appendingPathComponent(source.lastPathComponent).standardizedFileURL
        if target.path == source.path { return source }
        if target.path.hasPrefix(source.path + "/") || files.fileExists(atPath:target.path) {
            throw NSError(domain:"Installation",code:1,userInfo:[NSLocalizedDescriptionKey:"请选择应用包以外、尚未安装同名应用的目录。"])
        }
        let temp = directory.appendingPathComponent(".workbench-"+UUID().uuidString+".app")
        defer { try? files.removeItem(at:temp) }
        try files.copyItem(at:source,to:temp)
        let verify = Process()
        verify.executableURL = URL(fileURLWithPath:"/usr/bin/codesign")
        verify.arguments = ["--verify","--strict",temp.path]
        try verify.run();verify.waitUntilExit()
        guard verify.terminationStatus == 0 else { throw NSError(domain:"Installation",code:2,userInfo:[NSLocalizedDescriptionKey:"安装副本未通过签名校验。"]) }
        try files.moveItem(at:temp,to:target)
        return target
    }
}
