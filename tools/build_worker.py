"""Turn engine/worker.src.js into engine/worker.js. Run this after editing the worker.

A page opened from disk cannot start a worker from a file, so the worker travels as a string.
"""
import json
from pathlib import Path

engine = Path(__file__).resolve().parent.parent / 'engine'
source = (engine / 'worker.src.js').read_bytes().decode('utf-8')
(engine / 'worker.js').write_bytes(('window.FRAMES_WORKER = ' + json.dumps(source) + ';\n').encode('utf-8'))
print('engine/worker.js updated')
