# Stillroom · Esthete Atelier

A local-first photo and video color-grading editor built for the browser. Explore light, color and tone with a shared GPU pipeline, instant comparison and full-resolution export.

![Esthete Atelier editing workspace with original and edited comparison](docs/images/workspace.png)

## Why I built it

I wanted to understand how familiar photographic adjustments change an image, then turn that understanding into an editor of my own. The project began with an **AI-assisted black-box reverse-engineering approach** — reasoning backward from original and edited images, together with the adjustment settings, to form hypotheses about the transformations behind the visual result.

AI helped me explore those hypotheses and develop an independent implementation. This investigation led to experiments with exposure, tonal response, white balance, color mixing, curves and gamut handling. The repository includes controlled image tests and a reference-comparison workflow for checking those ideas against known exports. A measured match to Lightroom remains future validation work.

## What I worked on

- Shaping the editing workflow and visual interface, with AI-assisted implementation and iteration.
- Exploring color transformations through before-and-after analysis and controlled experiments.
- Bringing photo and video processing into the same renderer so previews and exports use the same grading logic.
- Developing local media import, adjustment controls, comparison, saved recipes and export workflows.

## Features

| Editing | Workflow |
| --- | --- |
| Exposure, contrast, highlights, shadows, whites and blacks | Local photo and video import |
| Relative temperature and tint | Original/edited and split comparison |
| Saturation and vibrance | Histogram, zoom, pan and focus mode |
| Eight-band color mixer | Undo/redo and adjustment JSON recipes |
| Smooth RGB tone curve | Full-resolution PNG/JPEG export |
| WebGL2 grading shared across preview and export | MP4/WebM video export with explicit audio selection |

Media processing takes place on the device. Source files are read locally, and adjustments are saved separately from the original media.

## Run

Requires **Node.js 22.12+** and a current desktop Chrome or Edge browser. The existing browser tests target installed Google Chrome on Windows.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Import a supported image or video, or use the included motion study to explore the controls. Save your adjustment recipe before closing the page.

```sh
npm run build
npm run preview
npm test
```

For deployment, serve the contents of `dist/` over HTTPS. Codec support depends on the browser and operating system.

## Architecture

**React · TypeScript · Vite · WebGL2 · WebCodecs · Mediabunny**

The WebGL2 renderer handles both photo and video grading. The pipeline converts sRGB into linear RGB, applies exposure and relative white balance, performs tonal and curve adjustments, and applies perceptual color operations before mapping the result back to sRGB.

Video export processes source frames with their presentation timestamps. It uses WebCodecs through Mediabunny and disk-backed temporary output, with explicit handling of audio selection and cancellation.

| Location | Responsibility |
| --- | --- |
| `src/App.tsx` | Editor workflow, history, media and export state |
| `src/components/` | Adjustment controls, histogram and identity |
| `src/engine/` | Color math, shaders, media decoding and export |
| `tests/` | Browser, pixel, media-timing and workflow regressions |
| `scripts/` | Local export and reference-comparison tools |
| `docs/` | Processing details, measurements and calibration procedure |

## Research and verification

The production build passes. On the verification run in installed Chrome on Windows, **14 browser tests passed** and one optional private-media test was skipped because its source file was not supplied. The tests exercise neutral pixel identity, exposure, curve behavior, photo export, video timestamps, audio retention, cancellation, portrait layout and editor interactions. Generated reports and test media stay outside version control.

To compare a supplied reference export with the editor output, copy the example manifest, describe the source, adjustment settings and reference file, then run

```sh
npm run compare:reference -- path/to/manifest.json
```

The comparison reports image differences without fitting parameters automatically. Controlled exports and recorded settings are needed to distinguish adjustment behavior from resizing, compression or profile differences.

[Color pipeline](docs/color-pipeline.md) · [Measured experiments](docs/color-results.md) · [Reference export procedure](docs/lightroom-calibration.md) · [Implementation details](docs/implementation.md)

## Scope

The current editor works with 8-bit SDR media. RAW development, HDR output, masks, denoising and multi-clip timelines are outside the current implementation. Video export requires supported codecs, WebCodecs, WebGL2 and writable browser storage. Adjustments need to be saved explicitly before a reload.

Stillroom is the project name. The current interface is branded **Esthete Atelier**, and existing Stillroom adjustment recipes remain compatible. Lightroom is referenced as an inspiration and comparison target. The color pipeline is independently implemented.
