"""Checks this copy of Frames. Needs only Python 3.10 or newer, works offline, takes a few seconds.

    python verify.py            file integrity, plus checks of the app itself
    python verify.py --hashes   file integrity only

Integrity shows that the files are the ones that were released. It does not judge the pictures.
VERIFY.md explains every check, and how to run the full test in a browser.
"""
import argparse
import base64
import hashlib
import json
import re
import shutil
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parent

# SHA-256 of the binary files inside the packed scripts, as listed in THIRD_PARTY.md
PACKED = {
    'depth.onnx': '30ca143a9b4e4bd210f1f73609bad16ba33c350b59c30dd9f9c7b8b6838dd195',
    'fill.onnx': '2116efa6674f4a65026c563dc237420878cefda7bd65f6241cfc4f1e06e60475',
    'ort.bin': '214723ccfc02fbdbe5d36a31e01c3d6af78f7f8024ed2362e6a3ee3a3ef14145',
    'ort.wasm': 'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec',
    'mills.jpg': 'e7f439099ac15535f5a69e084ab29c9063d93022c5e9a819093241601e30f315',
    'mills.dep': 'e599da39022ee79762cde8c0a4ac4c7001a8133ca66192925c5551a283f126fa',
    'mills.fil': '446e7a36ea60c5c200c8cb0e3f8299a129e1eafdf1795f3b6f7e9eb41e03d686',
    'swings.jpg': 'ce8d19abb65317035b3fcbfac4ae4823374bb346030d1fd2f7868cf3a643ba5c',
    'swings.dep': '772e081e126c4d0724f07d5db0461ed23fd6be9aa2d23597b0860a21226468b8',
    'swings.fil': '615cddd2ff0194effdf062f9bccee5754d778b8b972c84cfdc803fa70dc61612',
    'lights.jpg': 'b60e1893dcfef8c702e830850badb5b42d2fcd4c9b40ce12e5d2b9cefb79f5f6',
    'lights.dep': '5ac3f48c11be5e0b70c883ecff331d78c3f72098e73c4075377d0276c3a97765',
    'lights.fil': '3b084b7eb0f092ff43e282a6869a7cf921f794d86661bb65f10adf0f5130c943'
}


def fail(text):
    raise SystemExit('FAIL ' + text)


def integrity():
    seen = set()
    for line in (root / 'SHA256SUMS').read_text(encoding='ascii').splitlines():
        wanted, name = line.split('  ', 1)
        if (not re.fullmatch(r'[A-Za-z0-9._/-]+', name) or name in seen or name == 'SHA256SUMS'
                or any(part in ('', '.', '..') for part in name.split('/'))):
            fail('invalid or duplicate manifest entry')
        path = root
        for part in name.split('/'):
            path = path / part
            if not path.exists():
                fail('missing file ' + name)
            if path.is_symlink() or getattr(path.stat(), 'st_file_attributes', 0) & 1024:
                fail('unexpected link in ' + name)
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != wanted:
            fail('SHA-256 mismatch in ' + name)
        seen.add(name)
    if not {'README.md', 'LICENSE', 'NOTICE', 'VERIFY.md', 'verify.py', 'Verify.cmd', 'Frames.html'} <= seen:
        fail('incomplete manifest')
    print('PASS integrity:', len(seen), 'files match SHA256SUMS')
    return seen


def app(seen):
    text = {n: (root / n).read_bytes().decode('utf-8') for n in seen if n.endswith(('.js', '.html', '.md', '.cff'))
            and not n.endswith(tuple(f'{p}.js' for p in PACKED))}

    page = text['Frames.html']
    scripts = re.findall(r'<script src="([^"]+)"></script>', page)
    if len(scripts) != 7 or any(s not in seen for s in scripts):
        fail('Frames.html asks for a script that is not here')
    print('PASS page: all', len(scripts), 'scripts are present')

    for name, wanted in PACKED.items():
        raw = (root / 'engine' / (name + '.js')).read_text(encoding='ascii')
        head = f'window.__A[{json.dumps(name)}]="'
        if not raw.startswith(head) or not raw.endswith('";'):
            fail('engine/' + name + '.js is not a packed file')
        data = base64.b64decode(raw[len(head):-2], validate=True)
        if hashlib.sha256(data).hexdigest() != wanted:
            fail('the content of engine/' + name + '.js is not the recorded one')
    print('PASS models and samples:', len(PACKED), 'packed files hold exactly the recorded models, runtime and photos')

    worker = text['engine/worker.js']
    head = 'window.FRAMES_WORKER = '
    if not worker.startswith(head) or json.loads(worker[len(head):].rstrip().rstrip(';')) != text['engine/worker.src.js']:
        fail('engine/worker.js was not built from engine/worker.src.js. Run tools/build_worker.py')
    print('PASS worker: matches its readable source')

    ours = ['app.js', 'video.js', 'engine.js', 'sfx.js', 'data.js', 'worker.src.js']
    allowed = {'https://github.com/Singularytree/frames', 'http://www.w3.org/2000/svg'}
    for name in ours:
        code = text['engine/' + name]
        if set(re.findall(r'https?://[^\s\'"`)<]+', code)) - allowed:
            fail('unexpected web address in engine/' + name)
        if re.search(r'XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts', code):
            fail('network code in engine/' + name)
        if 'Copyright 2026 Singularitree' not in code[:400]:
            fail('missing copyright header in engine/' + name)
    print('PASS privacy: our code holds no upload, tracking or remote address')

    if '\nFrames\nCopyright 2026 Singularitree' not in '\n' + (root / 'NOTICE').read_text(encoding='utf-8'):
        fail('NOTICE does not carry the Singularitree credit')
    if 'Apache License' not in (root / 'LICENSE').read_text(encoding='utf-8')[:200]:
        fail('LICENSE is not the Apache License')
    for name in re.findall(r'\]\((licences/[^)]+)\)', text['THIRD_PARTY.md']):
        if name not in seen:
            fail('missing licence file ' + name)
    print('PASS licences: Apache 2.0, the credit notice and every third-party licence are here')

    links = 0
    for name in seen:
        if name.endswith('.md'):
            for link in re.findall(r'(?:\]\(|src="|href=")([^)"#\s]+)', text[name]):
                if not re.match(r'[a-z]+:', link):
                    if (Path(name).parent / link).as_posix() not in seen and not (root / Path(name).parent / link).is_dir():
                        fail(f'broken link in {name}: {link}')
                    links += 1
    print('PASS documentation:', links, 'local links work')

    node = shutil.which('node')
    if not node:
        print('SKIP lens maths: install Node.js to run tests/optics_test.mjs')
        return
    run = subprocess.run([node, str(root / 'tests' / 'optics_test.mjs')], capture_output=True, text=True, encoding='utf-8')
    print((run.stdout + run.stderr).strip())
    if run.returncode:
        fail('lens maths')


def main():
    parser = argparse.ArgumentParser(description='Check this copy of Frames.')
    parser.add_argument('--hashes', action='store_true', help='check file integrity only')
    args = parser.parse_args()
    seen = integrity()
    if args.hashes:
        return
    app(seen)
    print('ALL QUICK CHECKS PASSED')


if __name__ == '__main__':
    main()
