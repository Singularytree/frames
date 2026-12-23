# Work by others in Frames

Every part below keeps its own licence. The full texts are in the `licences/` folder. If you share Frames, share those too. We checked each licence in December 2026, at its source or in the published package. All of them allow commercial use.

## Models

| | Depth Anything V2 Small | MI-GAN 512 Places2 |
| --- | --- | --- |
| What it does here | estimates depth from one picture | fills the background behind soft edges |
| Authors | Lihe Yang, Bingyi Kang, Zilong Huang, Zhen Zhao, Xiaogang Xu, Jiashi Feng, Hengshuang Zhao | Picsart AI Research (PAIR) |
| Licence | Apache License 2.0, [full text](licences/Depth-Anything-V2-Small.Apache-2.0.txt) | MIT, [code](licences/MI-GAN-code.MIT.txt) and [weights](licences/MI-GAN-weights.MIT.txt) |
| Home | [github.com/DepthAnything/Depth-Anything-V2](https://github.com/DepthAnything/Depth-Anything-V2), [paper](https://arxiv.org/abs/2406.09414) | [github.com/Picsart-AI-Research/MI-GAN](https://github.com/Picsart-AI-Research/MI-GAN) |
| File we started from | `model_quantized.onnx` from [onnx-community](https://huggingface.co/onnx-community/depth-anything-v2-small) | `migan_pipeline_v2.onnx` from [andraniksargsyan/migan](https://huggingface.co/andraniksargsyan/migan) |
| What we changed | int8 operators became float operators so graphics cards can run them. Weights still stored as int8. Script: [convert_depth.py](tools/convert_depth.py) | only the generator is kept, stored in half precision. Script: [convert_fill.py](tools/convert_fill.py) |
| File here | `engine/depth.onnx.js` | `engine/fill.onnx.js` |

**Only the Small depth model is under Apache 2.0.** The Base, Large and Giant versions are CC BY-NC 4.0, which forbids commercial use. If you swap the model, check this first.

## Libraries

| | ONNX Runtime Web 1.31.1 | Mediabunny 1.66.8 |
| --- | --- | --- |
| What it does here | runs the two models on the graphics card or processor | reads and writes video files |
| Copyright | Microsoft Corporation | Vanilagy and contributors |
| Licence | MIT, [full text](licences/ONNX-Runtime.MIT.txt), with its [third-party notices](licences/ONNX-Runtime.ThirdPartyNotices.txt) | Mozilla Public License 2.0, [full text](licences/Mediabunny.MPL-2.0.txt) |
| Source code | [github.com/microsoft/onnxruntime](https://github.com/microsoft/onnxruntime/tree/v1.31.1) | [github.com/Vanilagy/mediabunny](https://github.com/Vanilagy/mediabunny), or the `src` folder of [version 1.66.8 on npm](https://www.npmjs.com/package/mediabunny/v/1.66.8) |
| What we changed | the script is adapted to start in a classic worker, see [prepare_ort.py](tools/prepare_ort.py). The WebAssembly file is unchanged | nothing. It is the published minified file |
| Files here | `engine/ort.bin.js`, `engine/ort.wasm.js` | `engine/media.js` |

If you change `engine/media.js` and share it, the MPL asks you to share the source of that file under the MPL. The rest of your project is not affected.

## Fonts

| Font | Where | Licence |
| --- | --- | --- |
| Barlow | embedded in `Frames.html`, and in the film | SIL Open Font License 1.1, [full text](licences/Barlow.OFL-1.1.txt) |
| Barlow Semi Condensed | embedded in `Frames.html` | SIL Open Font License 1.1, [full text](licences/Barlow-Semi-Condensed.OFL-1.1.txt) |
| Syne | the wordmark, as outlines and not as a font file | SIL Open Font License 1.1, [full text](licences/Syne.OFL-1.1.txt) |

## Sample photos

| Photo | By | File here |
| --- | --- | --- |
| Three windmills | sigisagi | `engine/mills.*` |
| Playground | Michael Johnson | `engine/swings.*` |
| Winter lights at night | Radu Galan | `engine/lights.*` |

They come from the [Ubuntu Budgie wallpapers](https://github.com/UbuntuBudgie/budgie-wallpapers), whose [copyright file](licences/Sample-photos.Ubuntu-Budgie-copyright.txt) places them under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) or any later version. We resized them to 2560 pixels wide. The depth and fill files next to them (`.dep`, `.fil`) and the small previews in `engine/data.js` were made from them and carry the same licence.

## Exact contents

`verify.py` unpacks these files and compares them with this list.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `depth.onnx` | 27,331,490 | `30ca143a9b4e4bd210f1f73609bad16ba33c350b59c30dd9f9c7b8b6838dd195` |
| `fill.onnx` | 14,045,221 | `2116efa6674f4a65026c563dc237420878cefda7bd65f6241cfc4f1e06e60475` |
| `ort.bin` | 122,445 | `214723ccfc02fbdbe5d36a31e01c3d6af78f7f8024ed2362e6a3ee3a3ef14145` |
| `ort.wasm` | 28,747,738 | `ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec` |
| `mills.jpg` | 849,499 | `e7f439099ac15535f5a69e084ab29c9063d93022c5e9a819093241601e30f315` |
| `mills.dep` | 1,457,146 | `e599da39022ee79762cde8c0a4ac4c7001a8133ca66192925c5551a283f126fa` |
| `mills.fil` | 205,798 | `446e7a36ea60c5c200c8cb0e3f8299a129e1eafdf1795f3b6f7e9eb41e03d686` |
| `swings.jpg` | 1,298,059 | `ce8d19abb65317035b3fcbfac4ae4823374bb346030d1fd2f7868cf3a643ba5c` |
| `swings.dep` | 2,101,854 | `772e081e126c4d0724f07d5db0461ed23fd6be9aa2d23597b0860a21226468b8` |
| `swings.fil` | 449,602 | `615cddd2ff0194effdf062f9bccee5754d778b8b972c84cfdc803fa70dc61612` |
| `lights.jpg` | 1,842,812 | `b60e1893dcfef8c702e830850badb5b42d2fcd4c9b40ce12e5d2b9cefb79f5f6` |
| `lights.dep` | 2,494,161 | `5ac3f48c11be5e0b70c883ecff331d78c3f72098e73c4075377d0276c3a97765` |
| `lights.fil` | 105,130 | `3b084b7eb0f092ff43e282a6869a7cf921f794d86661bb65f10adf0f5130c943` |
| `media.js` | 767,577 | `444d8b97aae51b9c702b3eba5506ac45b2aee96bc41d9e76525e7fb957bcb65d` |
