"""Bundle previously built independent targets, verify the Android assets, and hash outputs."""
from pathlib import Path
import zipfile
import tarfile
import shutil
import hashlib
import json
import subprocess

root = Path(__file__).resolve().parents[1]
out = root / 'dist' / 'development' / '0.6.0'
out.mkdir(parents=True,exist_ok=True)
web = root / 'apps/web'
assets = [p for p in web.iterdir() if p.is_file() and p.suffix not in ('.md',)]
if any(p.name.startswith('.') or p.suffix not in ('.html','.js','.wasm','.css','.json','.svg','.txt','.webmanifest') for p in assets):
    raise RuntimeError('Review unexpected web assets')
artifacts = []

def archive(name, paths):
    dst = out / name
    with zipfile.ZipFile(dst, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        for path, rel in paths:
            z.write(path, rel)
    with zipfile.ZipFile(dst) as z:
        assert z.testzip() is None
    artifacts.append(dst)

archive('Mygent-web.zip', [(a,a.name) for a in assets])
companions=['docs/coverage-0.4.md','tools/control-host.mjs','tools/control-worker.py','tools/control-requirements.txt',
            'tools/subscriptions.mjs','tools/claude.mjs','tools/copilot/package.json','tools/copilot/package-lock.json','tools/copilot/index.mjs','tools/antigravity.mjs','tools/codex.mjs','tools/mesh-host.mjs','tools/mcp.mjs',
            'apps/ios/lab.mjs','apps/ios/prepare_wda.py','docs/control-desktop.md','docs/ios-lab.md',
            'docs/runtime-providers.md','docs/direct.md','docs/live-workspace.md','docs/workspace-activity.md','docs/desktop-test.md','docs/android-test-actions.md','docs/peer-files.md','docs/agent-import.md','docs/plugin-studio/SKILL.md','README.md','package.json']
archive('Mygent-companions.zip', [(a,'apps/web/'+a.name) for a in assets]+[(root/name,name) for name in companions])
archive('Mygent-ios-project.zip', [(a,'apps/web/'+a.name) for a in assets]+[
    (p, p.relative_to(root).as_posix()) for p in [
        root/'apps/ios/project.yml', root/'apps/ios/Activity.md', *sorted((root/'apps/ios/Sources').glob('*.swift')),
        root/'apps/ios/package_lab.py',root/'apps/ios/test_lab.py',
        root/'docs/runtime-mobile.md',root/'docs/ios-lab.md',root/'apps/ios/lab.mjs',root/'apps/ios/prepare_wda.py'
    ]
])
apk=root/'apps/android/build/mygent-debug.apk'
if apk.is_file():
    with zipfile.ZipFile(apk) as z:
        for asset in assets:
            assert z.read('assets/'+asset.name)==asset.read_bytes(), asset
    artifacts.append(Path(shutil.copyfile(apk,out/'Mygent-android-debug.apk')))
win=root/'target/release/mygent.exe'
if win.exists():
    artifacts.append(Path(shutil.copyfile(win,out/'Mygent-windows-x64.exe')))
for target,label in [('x86_64-unknown-linux-musl','linux-x64'),
                     ('aarch64-unknown-linux-musl','linux-arm64'),
                     ('aarch64-apple-darwin','macos-apple-silicon'),
                     ('x86_64-apple-darwin','macos-intel')]:
    src=root/'target'/target/'release/mygent'
    if not src.exists():
        print('Not built',target)
        continue
    binary=src.read_bytes()
    if target.endswith('musl'):
        assert binary[:4]==b'\x7fELF'
        assert int.from_bytes(binary[18:20],'little')==(183 if target.startswith('aarch64') else 62)
    else:
        assert binary[:4]==b'\xcf\xfa\xed\xfe'
        assert int.from_bytes(binary[4:8],'little')==(0x100000c if target.startswith('aarch64') else 0x1000007)
    for asset in assets:
        assert asset.read_bytes() in binary, (target,asset)
    dst=out/('Mygent-'+label+'.tar.gz')
    with tarfile.open(dst,'w:gz') as tar:
        info=tar.gettarinfo(str(src),'mygent')
        info.mode=0o755
        info.uname=info.gname=''
        with src.open('rb') as file:
            tar.addfile(info,file)
    with tarfile.open(dst) as tar:
        assert tar.extractfile('mygent').read()==src.read_bytes()
    artifacts.append(dst)
if (root/'README.md').exists():
    artifacts.append(Path(shutil.copyfile(root/'README.md',out/'README.md')))
notices=out/'NOTICE.txt'
lines=['Mygent 0.6.0 · Third party materials',
       'wllama / wllama-compat 4.0.0 · Xuan Son NGUYEN · llama.cpp · The ggml authors · MIT',
       (root/'node_modules/@wllama/wllama/LICENCE').read_text(encoding='utf8'),
       (root/'apps/android/Shizuku-LICENSE.txt').read_text(encoding='utf8'),
       (web/'speech-transformers-license.txt').read_text(encoding='utf8'),
       (web/'speech-onnx-license.txt').read_text(encoding='utf8'),
       'Superpowers 7.1.0 · https://github.com/obra/superpowers',
       json.loads((web/'superpowers.json').read_text(encoding='utf8'))['license']]
for name in ('post-quantum','curves','hashes'):
    folder=root/'node_modules/@noble'/name
    lines.extend(['@noble/'+name, (folder/'LICENSE').read_text(encoding='utf8')])
meta=json.loads(subprocess.check_output(['cargo','metadata','--locked','--offline','--format-version=1'],cwd=root))
for package in meta['packages']:
    if package['source'] is None and package['name'] != 'tiny_http':
        continue
    lines.append(f"{package['name']} {package['version']} · {package['license']}")
    folder=Path(package['manifest_path']).parent
    for p in sorted(folder.glob('LICENSE*')):
        if p.is_file():
            lines.append(p.read_text(encoding='utf8',errors='replace'))
notices.write_text('\n\n'.join(lines),encoding='utf8')
artifacts.append(notices)
sums=[]
for p in artifacts:
    sums.append(hashlib.sha256(p.read_bytes()).hexdigest()+'  '+p.name)
    print(p.name,p.stat().st_size)
(out/'SHA256SUMS.txt').write_text('\n'.join(sums)+'\n',encoding='utf8')
