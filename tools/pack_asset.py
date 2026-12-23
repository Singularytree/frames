"""Pack a binary file into a script that Frames can load from a double-clicked page, or unpack it again.

Browsers block a page opened from disk from reading other files, but they do load scripts.
So models and sample photos travel as `window.__A["name"]="<base64>";`.

    python tools/pack_asset.py pack   depth.onnx engine/depth.onnx.js
    python tools/pack_asset.py unpack engine/depth.onnx.js depth.onnx
"""
import base64
import json
import re
import sys
from pathlib import Path


def pack(source: Path, target: Path) -> None:
    data = base64.b64encode(source.read_bytes()).decode('ascii')
    target.write_text(f'window.__A[{json.dumps(source.name)}]="{data}";', encoding='ascii', newline='\n')


def unpack(source: Path) -> bytes:
    text = source.read_text(encoding='ascii')
    match = re.match(r'window\.__A\["[^"]+"\]="', text)
    if not match or not text.endswith('";'):
        raise SystemExit(f'{source} is not a packed asset')
    return base64.b64decode(text[match.end():-2], validate=True)


if __name__ == '__main__':
    if len(sys.argv) != 4 or sys.argv[1] not in ('pack', 'unpack'):
        raise SystemExit(__doc__)
    if sys.argv[1] == 'pack':
        pack(Path(sys.argv[2]), Path(sys.argv[3]))
    else:
        Path(sys.argv[3]).write_bytes(unpack(Path(sys.argv[2])))
