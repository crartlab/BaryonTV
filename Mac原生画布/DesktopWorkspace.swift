import AppKit
import MetalKit
import WebKit

private final class WorkspaceContent: NSView {
    override var isFlipped: Bool { true }
}

private final class WorkspaceWindow: NSWindow {
    weak var canvasSurface: WorkspaceSurface?
    override func sendEvent(_ event: NSEvent) {
        switch event.type {
        case .leftMouseDragged, .otherMouseDragged:
            if let contentView {
                canvasSurface?.pan(to: contentView.convert(event.locationInWindow, from: nil))
            }
        case .leftMouseUp, .otherMouseUp:
            canvasSurface?.endPan()
        default: break
        }
        super.sendEvent(event)
    }
}

final class DesktopWorkspace: NSObject, NSApplicationDelegate, NSWindowDelegate,
                              WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    private(set) var window: NSWindow!
    private(set) var controls: WKWebView!
    private(set) var surface: WorkspaceSurface?
    var openExternalURL: (URL) -> Void = { NSWorkspace.shared.open($0) }
    private var initialBoard: String?
    private var initialDesk: UUID?
    private var port = 47831
    private var closing = false, checkingClose = false
    private var booting = false
    private var base: URL { URL(string: "http://127.0.0.1:\(port)")! }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let args = CommandLine.arguments
        if let i = args.firstIndex(of: "--board"), i+1 < args.count { initialBoard = args[i+1] }
        if let i = args.firstIndex(of: "--desk"), i+1 < args.count { initialDesk = UUID(uuidString: args[i+1]) }
        #if DESKTOP_TEST
        port = Int(ProcessInfo.processInfo.environment["CANVAS_TEST_PORT"] ?? "") ?? port
        #endif
        let cfg = WKWebViewConfiguration()
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.preferences.isElementFullscreenEnabled = true
        do {
            if let gpu = MTLCreateSystemDefaultDevice() { surface = try WorkspaceSurface(gpu: gpu) }
        } catch { NSLog("Metal: %@", error.localizedDescription) }
        if surface != nil { cfg.userContentController.add(self, name: "workspace") }
        let folders = WorkspaceFolders(port: port)
        cfg.userContentController.addScriptMessageHandler(folders, contentWorld: .page, name: "workspaceFolders")
        controls = WKWebView(frame: .zero, configuration: cfg)
        controls.navigationDelegate = self
        controls.uiDelegate = self
        controls.underPageBackgroundColor = .clear
        if surface != nil { controls.setValue(false, forKey: "drawsBackground") }
        controls.autoresizingMask = [.width, .height]
        window = WorkspaceWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 800),
                          styleMask: [.titled, .resizable, .closable, .miniaturizable],
                          backing: .buffered, defer: false)
        (window as? WorkspaceWindow)?.canvasSurface = surface
        folders.window = window
        window.minSize = NSSize(width: 760, height: 470)
        window.title = "重子工作台"
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = .black
        window.isReleasedWhenClosed = false
        window.delegate = self
        let content = WorkspaceContent()
        window.contentView = content
        if let surface { content.addSubview(surface) }
        controls.frame = content.bounds
        content.addSubview(controls)
        installMenus()
        window.center()
        window.setFrameAutosaveName("DesktopWorkspace")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        start()
        #if DESKTOP_TEST
        verifyWorkspace(self)
        #endif
    }

    private func start() {
        guard !booting else { return }
        booting = true
        let service = Bundle.main.resourceURL!.appendingPathComponent("Service", isDirectory: true)
        let script = service.appendingPathComponent("canvas.py")
        #if arch(arm64)
        let architecture = "arm64"
        #else
        let architecture = "x86_64"
        #endif
        let python = service.appendingPathComponent("runtime/\(architecture)/python/bin/python3")
        let process = Process()
        process.executableURL = FileManager.default.isExecutableFile(atPath: python.path) ? python : URL(fileURLWithPath: "/usr/bin/python3")
        process.arguments = ["-B", "-E", script.path, "start"]
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
        env["ZTV_PORT"] = String(port)
        process.environment = env
        process.standardOutput = FileHandle.nullDevice
        let diagnostics = Pipe()
        process.standardError = diagnostics
        process.terminationHandler = { [weak self] proc in
            let message = String(data: diagnostics.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
                .trimmingCharacters(in: .whitespacesAndNewlines)
            DispatchQueue.main.async {
                guard let self else { return }
                self.booting = false
                if proc.terminationStatus == 0 { self.loadWorkspace() }
                else { self.showFailure(message.flatMap { $0.isEmpty ? nil : $0 } ?? "本机工作台服务启动失败。请检查发布包是否完整。") }
            }
        }
        do { try process.run() }
        catch { booting = false; showFailure(error.localizedDescription) }
    }
    private func loadWorkspace() {
        var url = URLComponents(url: base, resolvingAgainstBaseURL: false)!
        if let board = initialBoard ?? UserDefaults.standard.string(forKey: "lastBoard"), !board.isEmpty {
            url.queryItems = [.init(name: "board", value: board)]
            // Import the previous native camera once, if this board has no desktop view yet.
            if let a = UserDefaults.standard.array(forKey: "camera-"+board) as? [Double],
               a.count == 3, a.allSatisfy(\.isFinite), a[2] > 0,
               let json = try? JSONSerialization.data(withJSONObject: ["x":a[0],"y":a[1],"z":a[2]]),
               let initial = String(data: json, encoding: .utf8) {
                let seed = "const b=new URL(location.href).searchParams.get('board');if(b&&!localStorage.getItem('ztv-camera:'+b))localStorage.setItem('ztv-camera:'+b,JSON.stringify("+initial+"));"
                controls.configuration.userContentController.removeAllUserScripts()
                controls.configuration.userContentController.addUserScript(WKUserScript(source: seed, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            }
        }
        if let desk = initialDesk {
            url.fragment = "desk="+desk.uuidString.lowercased()
            initialDesk = nil
        }
        do {
            let html = try String(contentsOf: Bundle.main.url(forResource: "Desktop", withExtension: "html")!, encoding: .utf8)
            controls.loadSimulatedRequest(URLRequest(url: url.url!), responseHTML: html)
        } catch { showFailure(error.localizedDescription) }
    }
    private func showFailure(_ message: String) {
        let a = NSAlert()
        a.messageText = "无法打开工作台"; a.informativeText = message
        a.addButton(withTitle: "重试"); a.addButton(withTitle: "关闭")
        a.beginSheetModal(for: window) { result in
            if result == .alertFirstButtonReturn { self.start() }
            else { self.window.performClose(nil) }
        }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        initialBoard = UserDefaults.standard.string(forKey: "lastBoard")
        loadWorkspace()
    }
    private func local(_ url: URL?) -> Bool {
        url?.scheme == base.scheme && url?.host == base.host && url?.port == port
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, local(message.frameInfo.request.url),
              let data = message.body as? [String: Any] else { return }
        surface?.apply(data)
        if let board = data["board"] as? String, !board.isEmpty {
            UserDefaults.standard.set(board, forKey: "lastBoard")
        }
    }
    private func installMenus() {
        let bar = NSMenu()
        NSApp.mainMenu = bar
        func menu(_ name: String) -> NSMenu {
            let submenu = NSMenu(title: name)
            let item = NSMenuItem()
            item.submenu = submenu; bar.addItem(item)
            return submenu
        }
        func control(_ menu: NSMenu, _ title: String, _ selector: String, _ key: String = "") {
            let item = menu.addItem(withTitle: title, action: #selector(pressControl(_:)), keyEquivalent: key)
            item.target = self; item.representedObject = selector
        }
        let app = menu("重子工作台")
        control(app, "设置…", "#workspaceSettings", ",")
        control(app, "工作台公告", "#showWelcome")
        app.addItem(.separator())
        app.addItem(withTitle: "退出重子工作台", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = menu("画布")
        control(file, "新建项目…", "#newProject", "N")
        control(file, "我的画布", "#boards")
        control(file, "导出画布…", "#exportBoard")
        control(file, "导入画布…", "#importBoard")
        control(file, "导入素材…", "#upload", "o")
        control(file, "添加节点", "#addNode", "n")
        control(file, "素材库", "#navLib", "f")
        control(file, "剪辑台", "#navCut")
        control(file, "适应画布", "#fit", "0")
        let edit = menu("编辑")
        for (title, sel, key) in [("撤销","undo:","z"), ("重做","redo:","Z"), ("剪切","cut:","x"), ("复制","copy:","c"), ("粘贴","paste:","v"), ("全选","selectAll:","a")] {
            let entry = edit.addItem(withTitle: title, action: NSSelectorFromString(sel), keyEquivalent: key)
            if sel == "copy:" {
                entry.target = self
                entry.action = #selector(copySelection(_:))
            }
            if sel == "undo:" || sel == "redo:" {
                entry.target = self
                entry.action = #selector(editHistory(_:))
                entry.representedObject = sel == "undo:" ? "undo" : "redo"
            }
        }
        let api = menu("仪表盘")
        control(api, "GRS AI · 图像与视频", "header [data-dashboard=grs]")
        control(api, "MiniMax · 音频", "header [data-dashboard=minimax]")
        control(api, "阿里云百炼 · HappyWan", "header [data-dashboard=aliyun]")
        control(api, "EVA · 可灵 / Midjourney / Suno", "header [data-dashboard=eva]")
    }
    @objc private func copySelection(_ sender: NSMenuItem) {
        let copyText = { NSApp.sendAction(NSSelectorFromString("copy:"), to: nil, from: sender) }
        guard window.isKeyWindow, let responder = window.firstResponder as? NSView,
              responder === controls || responder.isDescendant(of: controls) else {
            _ = copyText()
            return
        }
        controls.evaluateJavaScript("window.baryonCopySelection?.()") { value, _ in
            guard let handle = value as? String, handle.hasPrefix("baryontv://nodes/") else {
                _ = copyText()
                return
            }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(handle, forType: .string)
        }
    }
    @objc private func editHistory(_ sender: NSMenuItem) {
        guard let action = sender.representedObject as? String else { return }
        controls.callAsyncJavaScript("""
            const el=document.activeElement;
            if(el?.matches('input:not([type=range]),textarea,[contenteditable=true]'))return false;
            const button=el?.closest('.deskPanel')?.querySelector('[data-action='+action+']');
            if(!button)return window.canvasShortcut?.(action) ?? false;
            button.click();return true;
            """, arguments: ["action":action], in: nil, in: .page) { result in
            if case .success(let handled) = result, handled as? Bool == true { return }
            NSApp.sendAction(NSSelectorFromString(action+":"), to: nil, from: sender)
        }
    }
    @objc private func pressControl(_ sender: NSMenuItem) {
        guard let selector = sender.representedObject as? String else { return }
        controls.callAsyncJavaScript("document.querySelector(selector)?.click()", arguments: ["selector":selector], in: nil, in: .page, completionHandler: nil)
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if local(url), action.shouldPerformDownload { decisionHandler(.download); return }
        if local(url), action.targetFrame != nil { decisionHandler(.allow); return }
        if action.navigationType == .linkActivated || action.targetFrame == nil,
           let url, url.scheme == "https" || (local(url) && url.path == "/support-qr.png") {
            openExternalURL(url)
        }
        decisionHandler(.cancel)
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel(); panel.nameFieldStringValue = suggestedFilename
        panel.beginSheetModal(for: window) { result in completionHandler(result == .OK ? panel.url : nil) }
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.beginSheetModal(for: window) { result in completionHandler(result == .OK ? panel.urls : nil) }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert(); alert.messageText = message
        alert.addButton(withTitle: "确定"); alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window) { result in completionHandler(result == .alertFirstButtonReturn) }
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if closing { return true }
        NSApp.terminate(nil)
        return false
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if closing || controls.url == nil { return .terminateNow }
        guard !checkingClose else { return .terminateLater }
        checkingClose = true
        controls.callAsyncJavaScript("return await window.prepareStudioClose?.()", arguments: [:], in: nil, in: .page) { result in
            func finish(_ yes: Bool) {
                self.checkingClose = false; self.closing = yes
                NSApp.reply(toApplicationShouldTerminate: yes)
            }
            let reason: String
            switch result {
            case .success(let value):
                guard value as? Bool == true else { finish(true); return }
                reason = "生成节点或文本还有未保存的编辑。"
            case .failure(let error): reason = error.localizedDescription
            }
            let alert = NSAlert()
            alert.messageText = "关闭工作台前"; alert.informativeText = reason
            alert.addButton(withTitle: "返回编辑"); alert.addButton(withTitle: "放弃更改并退出")
            alert.beginSheetModal(for: self.window) { result in finish(result == .alertSecondButtonReturn) }
        }
        return .terminateLater
    }
}
