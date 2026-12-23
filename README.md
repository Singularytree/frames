# Frames: change the focus after the shot

**Singularitree** · working app, tested by us, not independently reviewed · v1.0.0

We propose Frames, a free browser app that moves the focus of a photo or video you have already taken. We read the depth of the picture, put a real camera and lens in front of it, and trace the light through that lens on your own graphics card. You click what should be sharp and everything else falls out of focus the way that lens would do it. The depth is estimated from a single picture, so hair, glass and thin wires can still show small mistakes.

[![Frames in 20 seconds: a flat photo, its depth, and the focus moving from one subject to the next](media/Frames-film-preview.webp)](media/Frames-film.mp4)

<p align="center"><a href="media/Frames-film.mp4"><b>Watch the film with sound</b></a> · <a href="https://github.com/Singularytree/frames/releases/latest"><b>Download the app</b></a> · <a href="VERIFY.md">Check it yourself</a> · <a href="#licence-and-credit">Licence and credit</a></p>

## One photo, any focus

Each row is one picture. The first column is the photo as it was given. The other two were rendered by Frames.

| The photo | Focus here | Or here |
| :---: | :---: | :---: |
| <a href="media/herdsman-photo.jpg"><img src="media/herdsman-photo.jpg" width="290" alt="Herdsman and bull. The original photo"></a><br>Herdsman and bull<br><sub>original</sub> | <a href="media/herdsman-focus-a.jpg"><img src="media/herdsman-focus-a.jpg" width="290" alt="Herdsman and bull. Focus on the man"></a><br>Focus on the man<br><sub>85 mm, T1.5, 4.9 m</sub> | <a href="media/herdsman-focus-b.jpg"><img src="media/herdsman-focus-b.jpg" width="290" alt="Herdsman and bull. Focus on the bull"></a><br>Focus on the bull<br><sub>85 mm, T1.5, 1.7 m</sub> |
| <a href="media/climbers-photo.jpg"><img src="media/climbers-photo.jpg" width="290" alt="Climbers above the clouds. The original photo"></a><br>Climbers above the clouds<br><sub>original</sub> | <a href="media/climbers-focus-a.jpg"><img src="media/climbers-focus-a.jpg" width="290" alt="Climbers above the clouds. Focus on the mountain"></a><br>Focus on the mountain<br><sub>65 mm, T1.5, 17.9 m</sub> | <a href="media/climbers-focus-b.jpg"><img src="media/climbers-focus-b.jpg" width="290" alt="Climbers above the clouds. Focus on the leader"></a><br>Focus on the leader<br><sub>65 mm, T1.5, 1.3 m</sub> |
| <a href="media/crowd-photo.jpg"><img src="media/crowd-photo.jpg" width="290" alt="Faces in a crowd. The original photo"></a><br>Faces in a crowd<br><sub>original</sub> | <a href="media/crowd-focus-a.jpg"><img src="media/crowd-focus-a.jpg" width="290" alt="Faces in a crowd. Focus on the back row"></a><br>Focus on the back row<br><sub>85 mm, T1.5, 8.4 m</sub> | <a href="media/crowd-focus-b.jpg"><img src="media/crowd-focus-b.jpg" width="290" alt="Faces in a crowd. Focus on her eyes"></a><br>Focus on her eyes<br><sub>85 mm, T1.5, 2.9 m</sub> |
| <a href="media/cheetahs-photo.jpg"><img src="media/cheetahs-photo.jpg" width="290" alt="Cheetah and cubs. The original photo"></a><br>Cheetah and cubs<br><sub>original</sub> | <a href="media/cheetahs-focus-a.jpg"><img src="media/cheetahs-focus-a.jpg" width="290" alt="Cheetah and cubs. Focus on the mother"></a><br>Focus on the mother<br><sub>65 mm, T1.5, 1.2 m</sub> | <a href="media/cheetahs-focus-b.jpg"><img src="media/cheetahs-focus-b.jpg" width="290" alt="Cheetah and cubs. Focus on the cub"></a><br>Focus on the cub<br><sub>65 mm, T1.5, 1.9 m</sub> |
| <a href="media/boatman-photo.jpg"><img src="media/boatman-photo.jpg" width="290" alt="Boatman and pigeons. The original photo"></a><br>Boatman and pigeons<br><sub>original</sub> | <a href="media/boatman-focus-a.jpg"><img src="media/boatman-focus-a.jpg" width="290" alt="Boatman and pigeons. Focus on the pigeon"></a><br>Focus on the pigeon<br><sub>85 mm, T1.5, 1.9 m</sub> | <a href="media/boatman-focus-b.jpg"><img src="media/boatman-focus-b.jpg" width="290" alt="Boatman and pigeons. Focus on the boatman"></a><br>Focus on the boatman<br><sub>85 mm, T1.5, 3.5 m</sub> |
| <a href="media/bison-photo.jpg"><img src="media/bison-photo.jpg" width="290" alt="Bison under a storm. The original photo"></a><br>Bison under a storm<br><sub>original</sub> | <a href="media/bison-focus-a.jpg"><img src="media/bison-focus-a.jpg" width="290" alt="Bison under a storm. Focus on the herd"></a><br>Focus on the herd<br><sub>65 mm, T1.5, 7.1 m</sub> | <a href="media/bison-focus-b.jpg"><img src="media/bison-focus-b.jpg" width="290" alt="Bison under a storm. Focus on the bison"></a><br>Focus on the bison<br><sub>65 mm, T1.5, 1.9 m</sub> |

Camera: ARRI ALEXA Mini LF. Lens: ZEISS Supreme Prime. Both simulated. Click a picture to see it large.

## Start in one minute

1. [Download the latest release](https://github.com/Singularytree/frames/releases/latest) and extract the whole ZIP.
2. Double-click **Frames.html**. It opens in your browser. Current Chrome or Edge is best.
3. Drop in a photo or a video, then click what should be sharp.

There is nothing to install and no account. Your pictures never leave your computer, and Frames works with the internet switched off.

## How it works

![The photo is split by distance. A sheet of focus moves through it, and whatever it touches is sharp](media/how-it-works.jpg)

A normal photo is flat: it no longer knows what was near and what was far. Frames works that out again, in three steps.

1. **Read the depth.** A small model, [Depth Anything V2 Small](https://github.com/DepthAnything/Depth-Anything-V2), estimates how far away every part of the picture is.
2. **Fill what was hidden.** When something near goes soft, you start to see behind its edges. [MI-GAN](https://github.com/Picsart-AI-Research/MI-GAN) paints a plausible background there.
3. **Trace the lens.** For every pixel, the app sends rays through an iris of the right size and shape into those layers. The focus is one thin sheet in space. What it touches is sharp, and what lies in front or behind blurs more with distance.

| The depth Frames reads | The app |
| :---: | :---: |
| ![Depth view of the herdsman photo, red is near and blue is far](media/depth-view.jpg) | ![The app with the focus on a face in the crowd](media/app.jpg) |

## What is inside

- **11 cameras and 12 lenses**, from Super 16 to IMAX and from a Cooke S4/i to a Helios 44-2, each with its own blur.
- **Click to focus**, drag to open the iris, or slide the focus by hand. The sharp range is shown in metres or feet.
- **Focus pulls** from one subject to another, saved as video.
- **Video up to 3 minutes**, with focus keyframes on a timeline that follow the subject.
- **Five viewfinders** and camera sounds made in code, without recordings.
- **Export** as PNG, JPEG, 16-bit TIFF or a depth map.

<details><summary><b>Keyboard</b></summary>

| Key | Does |
| --- | --- |
| `O` | Open a file |
| `Space` | Hold to see the original. On video: play and pause |
| `[` and `]`, or the down and up arrows | Open or close the iris |
| Left and right arrows | Move the focus. On video: step one frame, or jump between keys with Shift |
| `1` to `5` | Change the viewfinder |
| `D` | Depth view |
| `A`, `B`, `P` | Set the start and end of a focus pull, and play it |
| `F` | Full view, on video |
| `Ctrl+Z` | Undo |

</details>

## Our contribution

Blurring a photo by its depth is an established idea, and phones have done it for years. We did not invent it, and we did not train the two models. What we made is the whole tool around it:

- an optical engine in WebGL2 that traces a thin lens through layers, with real sensor sizes, stops, blade counts, squeeze, cat's-eye edges, colour fringes and breathing
- edges that dissolve and show what is behind them, for a still or for every frame of a video
- a focus timeline for video, with keyframes that follow what you clicked
- one folder that runs offline from a double-click, with no server and no build step

[RESULT.md](RESULT.md) lists what we claim and the evidence for it. [REFEREE.md](REFEREE.md) is our own critical review.

## How it differs from earlier work

- Potmesil and Chakravarty described [a lens and aperture model for computer images](https://history.siggraph.org/?p=106416) in 1981. Our circle of confusion is the same textbook optics.
- Wadhwa and colleagues described [the depth of field behind Portrait Mode](https://arxiv.org/abs/1806.04171) on Google phones in 2018. It works at the moment of capture, on the phone. Frames starts from any finished picture, lets you choose the camera and lens, and runs in a browser.
- We have not made a full search of prior work, and we do not claim to be first.

## What is still open

- Depth from one photo is a guess about proportions. Distances in metres are only right after you type in one distance you know.
- A picture that is already blurred stays blurred. Frames can add blur but cannot bring lost detail back, so sharp, deep-focus photos work best.
- Thin wires, hair, glass, reflections and smoke are the hardest cases.
- The optical character of each lens is modelled from published data, not measured from real glass.

## Work on the code

There is no build step. Open `Frames.html`, change a file in `engine/`, and reload.

| File | What it holds |
| --- | --- |
| `Frames.html` | the page, its styles and the fonts |
| `engine/engine.js` | the optical engine and its shaders |
| `engine/app.js` | interface, camera maths and still export |
| `engine/video.js` | video, focus keyframes, tracking and video export |
| `engine/sfx.js` | camera sounds |
| `engine/data.js` | cameras, lenses and sample photos. Add your own lens here |
| `engine/worker.src.js` | runs the two models. After a change, run `python tools/build_worker.py` |
| `engine/*.onnx.js`, `ort.*.js`, `media.js` | models and libraries, see [THIRD_PARTY.md](THIRD_PARTY.md) |

## Licence and credit

Frames is open source under the [Apache License 2.0](LICENSE). You may use it, change it and sell what you build with it.

**If you share Frames or anything built from it, you must pass on the licence and the credit in [NOTICE](NOTICE).** Please keep this line where people will see it:

> Based on Frames by Singularitree, https://github.com/Singularytree/frames

Pictures and videos you make with Frames are yours. No credit is needed for those, though we would love to see them.

The models, libraries, fonts and sample photos keep their own licences: Apache 2.0, MIT, MPL 2.0, SIL OFL 1.1 and CC BY-SA. All of them allow commercial use. [THIRD_PARTY.md](THIRD_PARTY.md) lists each one. To cite Frames, use the **Cite this repository** button or [CITATION.cff](CITATION.cff).

## AI assistance

Singularitree directed the project and chose what to build. The code, sounds, film, documentation and this package were written with Claude, an AI model by Anthropic. The demo pictures are AI-generated images supplied by Singularitree, and the people in them are not real. [NOTICE.md](NOTICE.md) has the details.

Camera and lens names belong to their makers, who have no connection with this project.
