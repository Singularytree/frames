"""How the depth model file was made from Depth Anything V2 Small (Apache 2.0).

    pip install onnx numpy
    python tools/convert_depth.py model_quantized.onnx depth.onnx
    python tools/pack_asset.py pack depth.onnx engine/depth.onnx.js

Input: onnx/model_quantized.onnx from https://huggingface.co/onnx-community/depth-anything-v2-small
       SHA-256 fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d
Change: the dynamic-int8 operators, which graphics cards cannot run, become plain float MatMul and Conv.
The weights stay stored as int8 and are expanded once at load. The weights are not retrained.
"""
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

if len(sys.argv) != 3:
    raise SystemExit(__doc__)
model = onnx.load(sys.argv[1])
graph = model.graph
init = {t.name: t for t in graph.initializer}
producer = {out: node for node in graph.node for out in node.output}
users = {}
for node in graph.node:
    for name in node.input:
        users.setdefault(name, []).append(node)

replace, drop = {}, set()
for node in graph.node:
    if node.op_type not in ('MatMulInteger', 'ConvInteger'):
        continue
    is_conv = node.op_type == 'ConvInteger'
    quant = producer[node.input[0]]
    weight = numpy_helper.to_array(init[node.input[1]])
    zero = numpy_helper.to_array(init[node.input[3]]) if len(node.input) > 3 and node.input[3] else 0
    cast = users[node.output[0]][0]
    mul = users[cast.output[0]][0]
    scale_mul = producer[[i for i in mul.input if i != cast.output[0]][0]]
    scale_name = [i for i in scale_mul.input if i != quant.output[1]][0]
    scale = numpy_helper.to_array(init[scale_name]).astype(np.float32)
    zero = np.array(zero)
    if is_conv and scale.size > 1:
        scale = scale.reshape(-1, 1, 1, 1)
    if is_conv and zero.size > 1:
        zero = zero.reshape(-1, 1, 1, 1)
    zero = zero.astype(np.int16)
    if weight.dtype == np.uint8:
        weight = (weight.astype(np.int16) - 128).astype(np.int8)
        zero = zero - 128
    q = node.name.replace('/', '_')
    stored = numpy_helper.from_array(weight, q + '_w8')
    init[q + '_w8'] = stored
    graph.initializer.append(stored)
    graph.initializer.extend([
        numpy_helper.from_array(scale, q + '_s'),
        numpy_helper.from_array(np.asarray(zero, np.float32), q + '_z'),
    ])
    nodes = [
        helper.make_node('Cast', [q + '_w8'], [q + '_f'], to=TensorProto.FLOAT),
        helper.make_node('Sub', [q + '_f', q + '_z'], [q + '_g']),
        helper.make_node('Mul', [q + '_g', q + '_s'], [q + '_W']),
        helper.make_node('Conv' if is_conv else 'MatMul', [quant.input[0], q + '_W'], [mul.output[0]], name=node.name + '_fp'),
    ]
    if is_conv:
        nodes[-1].attribute.extend(node.attribute)
    replace[id(cast)] = nodes
    drop |= {id(node), id(cast), id(mul), id(scale_mul), id(quant)}

result = []
for node in graph.node:
    if id(node) in replace:
        result += replace[id(node)]
    elif id(node) not in drop:
        result.append(node)
del graph.node[:]
graph.node.extend(result)
used = {name for node in graph.node for name in node.input}
keep = [t for t in graph.initializer if t.name in used]
del graph.initializer[:]
graph.initializer.extend(keep)
onnx.checker.check_model(model)
onnx.save(model, sys.argv[2])
