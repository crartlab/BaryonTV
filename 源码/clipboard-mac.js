// This helper runs under macOS JavaScript for Automation, using AppKit only.
ObjC.import('AppKit');

function run(args) {
  const board = $.NSPasteboard.generalPasteboard;
  const records = board.pasteboardItems;
  const files = [];
  for (let i = 0; i < records.count; i++) {
    const value = ObjC.unwrap(records.objectAtIndex(i).stringForType('public.file-url'));
    if (value) {
      const url = $.NSURL.URLWithString(value);
      if (url.isFileURL) files.push(ObjC.unwrap(url.path));
    }
  }
  if (!files.length) {
    const legacy = ObjC.deepUnwrap(board.propertyListForType('NSFilenamesPboardType'));
    if (Array.isArray(legacy)) files.push(...legacy);
  }
  if (files.length) return JSON.stringify({files: Array.from(new Set(files))});

  const types = ObjC.deepUnwrap(board.types) || [];
  const type = types.includes('public.png') ? 'public.png' : types.includes('public.tiff') ? 'public.tiff' : null;
  if (type) {
    let data = board.dataForType(type);
    if (type === 'public.tiff') {
      const bitmap = $.NSBitmapImageRep.imageRepWithData(data);
      data = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
    }
    const file = args[0] + '/剪贴板图片.png';
    if (data.writeToFileAtomically(file, true)) return JSON.stringify({files:[file]});
  }
  return JSON.stringify({text:ObjC.unwrap(board.stringForType('public.utf8-plain-text')) || ''});
}
