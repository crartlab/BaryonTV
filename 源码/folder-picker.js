// Runs under the macOS JavaScript for Automation runtime.
ObjC.import('AppKit');
function run([action, initial]) {
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  const panel = $.NSOpenPanel.openPanel;
  panel.canChooseDirectories = true; panel.canChooseFiles = false;
  panel.canCreateDirectories = true; panel.allowsMultipleSelection = false;
  panel.directoryURL = $.NSURL.fileURLWithPath(initial);
  panel.prompt = action === 'install' ? '安装到此处' : '选择文件夹';
  panel.message = action === 'install' ? '选择工作台的安装目录' :
    action === 'setDefault' ? '选择新建项目时默认打开的目录' : '选择本项目的文件夹，也可以新建文件夹。';
  app.activateIgnoringOtherApps(true);
  return JSON.stringify(panel.runModal === $.NSModalResponseOK ? ObjC.unwrap(panel.URL.path) : null);
}
