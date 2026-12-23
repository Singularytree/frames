"""How the background fill model file was made from MI-GAN 512 Places2 (MIT).

    pip install onnx onnxsim numpy
    python tools/convert_fill.py migan_pipeline_v2.onnx fill.onnx
    python tools/pack_asset.py pack fill.onnx engine/fill.onnx.js

Input: migan_pipeline_v2.onnx from https://huggingface.co/andraniksargsyan/migan
       SHA-256 6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b
Change: only the generator is kept (Frames does its own cropping and blending), and the weights are
stored as half precision. The maths still runs in full precision. The weights are not retrained.
"""
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper
from onnxsim import simplify

if len(sys.argv) != 3:
    raise SystemExit(__doc__)
model = onnx.load(sys.argv[1])
graph = model.graph
nodes = list(graph.node)
output = [n for n in nodes if n.name.startswith('/model/')][-1].output[0]
start = '/Concat_23_output_0'
keep, wanted = [], {output}
for node in reversed(nodes):
    if any(o in wanted for o in node.output):
        keep.append(node)
        wanted |= {i for i in node.input if i != start}
part = helper.make_graph(
    keep[::-1], 'migan',
    [helper.make_tensor_value_info(start, TensorProto.FLOAT, [1, 4, 512, 512])],
    [helper.make_tensor_value_info(output, TensorProto.FLOAT, [1, 3, 512, 512])],
    [t for t in graph.initializer if t.name in wanted])
small, _ = simplify(helper.make_model(part, opset_imports=model.opset_import, ir_version=model.ir_version))
graph = small.graph
for node in graph.node:
    node.input[:] = ['x' if i == start else i for i in node.input]
    node.output[:] = ['y' if o == output else o for o in node.output]
graph.input[0].name, graph.output[0].name = 'x', 'y'
casts, weights = [], []
for tensor in graph.initializer:
    array = numpy_helper.to_array(tensor)
    if array.dtype == np.float32 and array.size > 64:
        weights.append(numpy_helper.from_array(array.astype(np.float16), tensor.name + '_h'))
        casts.append(helper.make_node('Cast', [tensor.name + '_h'], [tensor.name], to=TensorProto.FLOAT))
    else:
        weights.append(tensor)
rest = list(graph.node)
del graph.node[:]
graph.node.extend(casts + rest)
del graph.initializer[:]
graph.initializer.extend(weights)
del graph.value_info[:]
onnx.checker.check_model(small)
onnx.save(small, sys.argv[2])
