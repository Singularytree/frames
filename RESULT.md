# What Frames does, and how we know

Frames is software, not a theorem. These are the claims we make for version 1.0.0, what supports each one, and where it stops.

| Claim | Evidence you can check | Limits |
| --- | --- | --- |
| The size of the blur follows a thin lens with the chosen sensor, focal length, stop and focus distance. | `tests/optics_test.mjs` runs the app's own maths over 17,820 combinations of 11 cameras and 12 lenses and compares them with the textbook formula. | We leave out the factor s/(s-f), the small growth in image size at close focus. An 85 mm lens focused at 1.5 m draws blur 5.7 percent smaller than the exact formula. At 4 m it is 2.1 percent. |
| The printed limits of sharpness are the usual near and far limits, for a tolerance of the sensor diagonal divided by 1500. | The same test compares 90 limits. | They agree with the exact formula to 0.44 percent. |
| Frames runs from a double-click and does not use the network. | `tests/browser_test.py` runs the app from disk with the network off and records every request. `verify.py` scans our code for remote addresses. | The one web address in the app is a link to this page. It opens only if you click it. |
| Clicking a place puts that place in focus. | `tests/browser_test.py` clicks a near and a far point and checks both. | Focus goes to the estimated depth at that point. If the estimate is wrong, so is the focus. |
| The bundled models are the published ones, converted and not retrained. | `tools/convert_depth.py`, `tools/convert_fill.py` and `tools/prepare_ort.py` contain the exact steps. `verify.py` checks the hashes. | We changed number formats. We did not measure the effect on published benchmark scores. |

## Modelled, not measured

- **Lens character.** Blade counts, stops, squeeze and sensor sizes follow published data. Cat's-eye shapes, spherical aberration, fringes, vignetting and breathing are our approximations. A Frames picture is not proof of how a particular lens behaves.
- **Distance.** The depth model gives proportions, not metres. Frames sets a sensible scale by itself. Type in one distance you know to correct it.
- **Hidden background.** What appears behind a soft edge is invented by a model. It is meant to look right, not to be true.

## Not claimed

- That Frames is the first tool of its kind, or better than any other. We have not run a comparison.
- That it recovers detail from a blurred picture.
- Any independent review. See [REFEREE.md](REFEREE.md).

## Open points

- Accuracy on hair, wires, glass and smoke has not been measured.
- Speed depends on the graphics card and we have not published benchmarks.
- Automated tests ran in Chrome on Linux only. See [VERIFY.md](VERIFY.md).
