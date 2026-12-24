"""Freeze the shared controls and editor into the desktop release."""
from base64 import b64encode
import json
import re


def build_interface(public, destination):
    modules = {}
    # Resolve the same ES module graph as the web build. Preserve module scope.
    def include(name):
        key = 'studio/' + name
        if key not in modules:
            modules[key] = ''
            def dependency(match):
                return match[1] + "'" + include(match[2]) + "'"
            module = public / name
            source = re.sub(r"""(\bfrom\s*)['"]\./([\w-]+\.js)['"]""", dependency,
                            module.read_text())
            modules[key] = 'data:text/javascript;base64,' + b64encode(source.encode()).decode()
        return key

    include('app.js')
    html = (public / 'index.html').read_text()
    html = re.sub(r'<link rel="stylesheet" href="/([\w-]+\.css)">',
                  lambda m: '<style>' + (public / m[1]).read_text() + '</style>', html)
    boot = ('<script type="importmap">' + json.dumps({'imports':modules}) + '</script>'
            '<script type="module">import "studio/app.js";</script>')
    tag = '<script type="module" src="/app.js"></script>'
    if html.count(tag) != 1:
        raise ValueError('未识别工作台界面入口')
    (destination / 'Desktop.html').write_text(html.replace(tag, boot))
