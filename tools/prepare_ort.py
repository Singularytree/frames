"""How engine/ort.bin.js was made from onnxruntime-web 1.31.1 (MIT, Microsoft).

    npm pack onnxruntime-web@1.31.1        (then extract the archive)
    python tools/prepare_ort.py package/dist/ort.webgpu.bundle.min.mjs ort.bin
    python tools/pack_asset.py pack ort.bin engine/ort.bin.js

The only changes: the module's exports become one `ort` object, `import.meta.url` becomes the
worker's own address, and the source map comment is dropped, so the file runs in a classic worker.
engine/ort.wasm.js is dist/ort-wasm-simd-threaded.asyncify.wasm, packed without changes.
"""
import re
import sys
from pathlib import Path

if len(sys.argv) != 3:
    raise SystemExit(__doc__)
text = Path(sys.argv[1]).read_bytes().decode('utf-8')
match = re.search(r'export\{(.*?)\};', text)
names = ','.join(f'{b}:{a}' for a, b in (item.strip().split(' as ') for item in match.group(1).split(',')))
text = text[:match.start()] + f'const ort={{{names}}};' + text[match.end():]
text = re.sub(r'//# sourceMapp.*', '', text).replace('import.meta.url', 'self.location.href')
if 'import.meta' in text:
    raise SystemExit('This onnxruntime-web build needs a different conversion')
Path(sys.argv[2]).write_bytes(text.encode('utf-8'))
