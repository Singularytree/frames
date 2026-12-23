# Self-review

This is our own critical review of Frames 1.0.0. **No independent person has reviewed it.** If you do, please open an issue and tell us what you find.

## "This is a blur filter with a depth map"

The input is the same: one picture and one depth map. The difference is how the blur is made. A filter mixes neighbouring pixels. Frames keeps a front layer and a filled layer behind it, and sends rays from each output pixel through an iris into both. That is why a soft foreground lets the background show through. It is still two layers and not a full 3D scene, so a few overlapping objects can share a layer and blur together.

*Check it:* open a sample, focus on something far away and look at the edge of the nearest object. The shaders are in `engine/engine.js`.

## "The numbers look precise, but the depth is a guess"

Correct. The lens maths is exact enough to test, but it works on estimated depth. The metres on screen are only as good as the scale. Type in a known distance under Optics to correct it.

## "The lenses are not the real lenses"

Correct. We use published sensor sizes, focal lengths, stops and blade counts, and we model the rest. We have not photographed test charts with these lenses. Treat the names as a description of the look.

## "The background behind the edges is invented"

Correct. MI-GAN fills areas the camera never saw. Do not use Frames where a picture has to serve as evidence.

## "You only show pictures that worked"

The examples were chosen because they show the effect well, and they are AI-generated images with clear depth. Expect more mistakes with hair, wires, glass, mirrors, smoke and pictures that were already blurred. The sample photos in the app are real photographs.

## "It says private, but it is a web page"

Run `tests/browser_test.py`, which switches the network off. Or unplug the cable and use the app.

## Known gaps

- No automated test on Windows, macOS, Firefox or Safari.
- No measured comparison with a real lens or with other software.
- No accessibility audit. Most controls have labels and work with a keyboard, but choosing a focus point needs a pointer.
