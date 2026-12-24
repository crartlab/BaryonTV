import Cocoa
let app=NSApplication.shared
app.setActivationPolicy(.regular)
#if CANVAS_PERF
let studio=Studio()
#else
let studio=DesktopWorkspace()
#endif
app.delegate=studio
app.run()
