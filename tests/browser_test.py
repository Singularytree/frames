"""Optional full test: opens Frames in a real browser, from disk, with the network switched off.

    pip install playwright && playwright install chromium
    python tests/browser_test.py

It loads a photo the way a user does, lets the bundled models read its depth, clicks two places and checks
that the focus distance changes, that the clicked place turns sharp and that nothing asked for the network.
A computer without a graphics card needs several minutes.
"""
import base64
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root / 'tools'))
from pack_asset import unpack  # noqa: E402

def main() -> None:
    chrome = sys.argv[1] if len(sys.argv) > 1 else None
    flags = ['--no-sandbox', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--allow-file-access-from-files']
    asked, errors = [], []
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
        photo = Path(folder) / 'windmills.jpg'
        photo.write_bytes(unpack(root / 'engine' / 'mills.jpg.js'))
        browser = pw.chromium.launch(executable_path=chrome, args=flags)
        context = browser.new_context(viewport={'width': 960, 'height': 540}, offline=True)
        page = context.new_page()
        page.set_default_timeout(900_000)
        page.on('request', lambda r: asked.append(r.url) if r.url.startswith(('http', 'ws')) else None)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto((root / 'Frames.html').as_uri())
        page.wait_for_function('typeof scene !== "undefined" && !!scene && !!O')
        print('PASS starts from disk', flush=True)
        page.set_input_files('#file', str(photo))
        page.wait_for_function('name === "windmills" && !!fills && depthRaw.w > 1000')
        print('PASS depth read and background filled by the bundled models, on the', page.evaluate("aiInfo.ep==='webgpu'?'graphics card':'processor'"), flush=True)

        def focus(u, v):
            # where this place of the photo is on screen now: the picture breathes slightly with focus, as a lens does
            spot = page.evaluate('''([u,v]) => [(rect[0] + (u * O.w - O.org[0]) / O.vw * rect[2]) / devicePixelRatio,
                (rect[1] + (v * O.h - O.org[1]) / O.vh * rect[3]) / devicePixelRatio]''', [u, v])
            page.mouse.click(*spot)
            page.wait_for_timeout(2500)
            page.wait_for_function('!anim && Math.abs(O.s - optics().s) < 1e-6 * O.s')
            wanted = page.evaluate(f'depthAtPoint({u},{v})')
            return page.evaluate('S.foc'), wanted, page.evaluate('optics().s')

        near, far = page.evaluate("""() => {let n=[0,0,-1],f=[0,0,1e9];for(let u=.15;u<.86;u+=.05)for(let v=.2;v<.75;v+=.05){
            const d=depthAtPoint(u,v);if([[-1,0],[1,0],[0,-1],[0,1]].some(([x,y])=>Math.abs(depthAtPoint(u+x*.01,v+y*.01)-d)>.05*d))continue;
            if(d>n[2])n=[u,v,d];if(d>.05&&d<f[2])f=[u,v,d]}return[n,f]}""")
        a = focus(near[0], near[1])
        b = focus(far[0], far[1])
        for name, got in (('near', a), ('far', b)):
            if abs(got[0] - got[1]) > 0.05 * max(got[1], 0.05):
                raise SystemExit(f'FAIL {name}: focused at {got[0]:.3f}, clicked {got[1]:.3f}')
        if not b[2] > a[2]:
            raise SystemExit('FAIL focus distance did not grow for the farther point')
        print(f'PASS click to focus: {a[2]:.2f} m, then {b[2]:.2f} m', flush=True)
        blur = page.evaluate('([d,f])=>{S.foc=f;const o=optics();return[o.K*Math.abs(o.inv(d)-o.foc),o.K*Math.abs(o.inv(f)-o.foc)]}', [near[2], far[2]])
        if not (blur[1] < 0.01 < blur[0]):
            raise SystemExit(f'FAIL blur radii {blur}')
        print(f'PASS near point {blur[0]:.1f} px out of focus while the far point is sharp', flush=True)
        browser.close()
    if errors:
        raise SystemExit('FAIL page errors: ' + '; '.join(errors))
    if asked:
        raise SystemExit('FAIL network requests: ' + ', '.join(asked))
    print('PASS no page errors, no network requests')


if __name__ == '__main__':
    main()
