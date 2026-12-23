# Check Frames yourself

## Quick check, a few seconds

You need Python 3.10 or newer. It works offline and changes nothing.

On Windows, double-click **Verify.cmd**. On any system:

```
python verify.py
```

You should see one PASS line for each check, then `ALL QUICK CHECKS PASSED`.

| Check | What it shows |
| --- | --- |
| integrity | every file matches `SHA256SUMS` |
| page | every script the page needs is here |
| models and samples | the packed files hold exactly the models, runtime and photos listed in [THIRD_PARTY.md](THIRD_PARTY.md) |
| worker | the packed worker matches its readable source |
| privacy | our own code has no upload, tracking or remote address |
| licences | the licence, the credit notice and every third-party licence are present |
| documentation | the links between these pages work |
| lens maths | needs [Node.js](https://nodejs.org), skipped without it |

`python verify.py --hashes` checks integrity only. Matching hashes show that the files are unchanged. They do not show that the pictures are right.

If you changed a file on purpose, the integrity check will stop. That is expected.

## Lens maths

```
node tests/optics_test.mjs
```

This takes the camera maths out of `engine/app.js`, runs it for every camera and lens, and compares it with the thin-lens formula. [RESULT.md](RESULT.md) explains the result.

## Full test in a browser

```
pip install playwright
playwright install chromium
python tests/browser_test.py
```

This opens Frames from disk with the network off, loads a photo, lets the models run, and clicks a near and a far point. To use a browser you already have, add its path at the end. Without a graphics card it can take many minutes.

## Rebuild the model files

The scripts in `tools/` say where each original file came from, give its hash, and repeat our conversion. `convert_depth.py` needs `onnx` and `numpy`. `convert_fill.py` also needs `onnxsim`, and another version of it may write a file with different bytes that gives the same results.

## What we ran

Before release, on 23 December 2026, on Ubuntu Linux with Python 3.13, Node.js 22 and Chrome for Testing 159, without a graphics card:

- the quick check, with the lens maths: passed
- the full test in a browser, with the network off: passed. The models ran on the processor
- the three conversion scripts, from the original files: each result matched the file in this release byte for byte
- the twelve refocused pictures in `media/` were rendered with this version of the app, at 320 rays per pixel. The app itself exports at 1,024. For the demo pictures the depth and fill had been saved from earlier runs of the same two models

**Not tested by us before release:** this exact version on Windows, macOS or Linux with a graphics card, and in Firefox or Safari. The shaders are identical to an earlier version that was used on a Windows computer.
