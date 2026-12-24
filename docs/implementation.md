# Esthete Atelier

The Atelier identity uses a mirrored-E monogram, Bodoni Moda wordmark, deep taupe header, and aubergine controls around a neutral preview stage. Fonts and the SVG favicon are bundled locally.

Use **F** to focus the preview and **\\** to compare the original when focus is outside a control. Jump between Light, Color, Mixer, and Curve from the adjustment navigation. Each adjusted slider has a reset button. Photos use the full workspace without a video timeline. Save adjustments before closing the page; existing Stillroom JSON recipes remain compatible.

A working, local-first SDR video and photo color-grading editor built with React, TypeScript, Vite, WebGL2, WebCodecs, and Mediabunny. Independent approximations inspired by familiar photographic controls; no Adobe algorithms or assets.

## Run

Requires Node.js 22.12+ (or a newer supported Node release).

```sh
npm ci
npm run dev
```

Open the printed localhost URL in **current desktop Chrome or Edge**. Click **Try the motion study** for a locally generated four-second video with audio, or import your own media. No account, upload, API key, or backend is required. Fonts and application dependencies are bundled locally.

```sh
npm run build
npm run preview
npm test
```

Tests use installed Google Chrome and a local Vite server on port 5180. See `playwright.config.ts`. A deployed build needs HTTPS; localhost is a secure context for development. Deploy the contents of `dist/` to a static host.

## Workflow

- Import or drop a video, JPEG, PNG, or browser-supported WebP. Importing a new source starts a fresh grade.
- Play/pause, drag the timeline, step through actual presentation frames, and change playback speed. Space plays; arrow keys step when focus is outside controls.
- Light, Color, eight-band Color Mixer, and a linked RGB tone curve all affect the image. Tone-curve points have fixed input positions and draggable output levels; focused points also respond to arrow keys.
- Sliders accept numeric input and reset on double-click. Undo/redo group continuous gestures and retain up to 100 history entries. Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z redoes.
- Original/Edited and a draggable split view compare the same frame. Backslash toggles Original. The histogram measures the displayed comparison, including its original side.
- Preview resolution affects preview only. Zoom and drag to pan; Fit resets the view. Zoom percentages are relative to the fitted image, not source pixels.
- Export freezes a snapshot of the grade and uses original display dimensions by default. **Audio** defaults to all source tracks; you may explicitly choose a single soundtrack. The dialog lists each track's codec and explains which tracks will be excluded. Cancel releases temporary output and encoding resources.
- Save/load adjustment JSON separately from your source. Adjustments are not automatically saved across reloads. The original file is never changed.

## Processing architecture

`src/engine/renderer.ts` owns the WebGL2 shader; UI components do not implement color processing. Video and photo previews, video encoding, and full-resolution photo export all use `GradingRenderer`.

Browser decoding and an explicit sRGB Canvas2D staging surface convert source SDR YUV / tagged image colors into display-oriented sRGB pixels. Video source matrix/range/color metadata is interpreted by the browser decoder. Browser image decoding applies supported ICC profiles and EXIF orientation. This is an SDR display pipeline, not RAW or scene-referred camera color management.

Processing order:

1. Decode sRGB to linear RGB; apply exact `2^EV` exposure and a relative Bradford white-balance matrix.
2. Apply monotonic luminance-based contrast and highlight/shadow curves, followed by distinct white/black point controls. Keep exposure headroom until the output stage.
3. Apply the linked RGB tone curve with smooth, shape-preserving cubic interpolation. The displayed curve uses the same interpolation.
4. Apply eight circular color selections with perceptual hue/chroma/lightness adjustments, saturation and skin-hue-weighted vibrance. Soften chroma increases near the sRGB gamut boundary.
5. Map remaining out-of-gamut colors at constant Oklab hue/lightness, encode sRGB, and quantize to the output surface.

Photo preview, video preview, PNG/JPEG export and MP4/WebM export share this renderer. Photo export now uses the same explicit sRGB staging as preview. All shader arithmetic is highp floating point with no intermediate 8-bit grading passes. Input/output remain 8-bit SDR; this does not add RAW recovery, HDR, or spatial highlight/shadow processing. Neutral is pixel-identical in tested charts. Nonlinear grading at a smaller preview size can differ from downsampling a full-resolution export.

See [research, algorithm details and limitations](color-pipeline.md), [how to export real Lightroom references](lightroom-calibration.md), and [measured color results](color-results.md). The initial AI-assisted exploration used 12 original/edited photograph pairs and their settings. The automated results linked here measure independent artifact reductions within Stillroom; a measured Lightroom match remains unverified. Saved grades from the previous engine may look different, particularly Tint (its direction was corrected), contrast, curves and color intensity.

Run `npm test -- tests/color-pipeline.spec.ts` to regenerate `artifacts/color-study/index.html`, sources and metrics. To compare actual reference exports later: `npm run compare:reference -- manifest.json`.

## Export architecture

`src/engine/export.ts` reads the original `File` lazily through Mediabunny `BlobSource`. It does **not** record the preview, use MediaRecorder, or depend on playback speed.

- Runtime encoder probes prefer H.264/MP4; automatic mode tries VP9/VP8 WebM if video or audio cannot be retained in MP4.
- A `VideoSampleSink` yields presentation frames. The exporter keeps one pending frame plus one lookahead, applies orientation/aspect ratio, runs the shared shader at export dimensions, and awaits `VideoSampleSource.add()` for backpressure. It supplies timestamps and durations explicitly without a fixed-frame-rate option.
- Some valid WebM packets have zero duration at cluster boundaries. Lookahead recovers duration from the next timestamp. The last frame uses track/container duration metadata when available. Irrecoverable zero-duration final frames cause an explicit error instead of silently disappearing. Container padding can extend the final held image slightly; see measured results below.
- A composable Mediabunny conversion handles **all selected audio tracks**, remuxing when possible and transcoding when required. No timestamp shift is permitted. Audio advances in half-second windows alongside video so muxer queues do not accumulate an entire soundtrack ahead of the picture. Unknown source codecs are identified by track number and container codec before allocating export resources. Intentional video-track handling is excluded from audio error messages. No audio is silently dropped.
- `StreamTarget` writes one-megabyte chunks into an Origin Private File System temporary file. MP4 is fragmented to avoid whole-file buffering. Downloads read the completed disk-backed `File`.
- Cancel closes media processing, aborts the writer, deletes the partial file, disposes the independent input and WebGL context. Completed temporary output remains available for Download again and is removed on the next export or normal app unmount. An abruptly closed/crashed tab can leave browser-managed temporary data; clear this site's storage if necessary.

The application holds no decoded whole-clip array. Library decoder/encoder queues, one-frame lookahead, bounded audio lead, and output chunks consume memory independent of clip length; container indexes still grow with packet count. Export and preview run on the page thread, so heavy 4K GPU work can make controls less responsive even though encoding awaits backpressure.

## Concrete local companion

### iPhone video with AAC and APAC audio

Some MOV files contain both an ordinary AAC soundtrack and an unsupported APAC spatial-audio track. The editor now selects **Standard audio · AAC (recommended)** automatically. Open **Export → Export & download** to retain that soundtrack with its original timing. The dialog explains that APAC spatial audio is not included and disables the unavailable all-tracks choice. If several supported soundtracks exist, Standard audio keeps all of them; individual tracks can still be selected. A file with no readable soundtrack is blocked rather than exported silently. The export API and local companion still default to all tracks and fail on unknown audio unless a supported selection is supplied; neither adds an APAC decoder.

This default path was verified on a real 1080 × 1920 HEVC MOV: all **1,945 frames** retained, timestamp error **0**, one AAC track retained, original AAC duration **32.446667 seconds**, and inspected decoded audio samples matched exactly. The separate APAC track was excluded with disclosure in the dialog. The regression test can be rerun by setting `STILLROOM_TEST_VIDEO` to the source path and running `npm test -- tests/audio-selection.spec.ts`; without that variable, the private-file check is skipped and a synthetic auxiliary-track regression still runs.

If your usual browser cannot provide WebCodecs or disk-backed OPFS, the included companion opens a separate headless **local Google Chrome**, imports the source and saved grade, and runs the same exporter. Nothing is uploaded. Requires Node, project dependencies, and Google Chrome. It is a browser-capability fallback, not an additional codec implementation.

```sh
npm run export:local -- "path/to/input.mp4" "path/to/esthete-grade.json" "path/to/output-directory"
```

The grade and output directory are optional positional arguments. With just a source path, it exports a neutral grade to the current directory. To use Playwright's bundled Chromium instead, install it with `npx playwright install chromium`, then set `STILLROOM_CHROMIUM=1`. Bundled Chromium may lack platform H.264/AAC encoders and can fall back to WebM. The companion launches a temporary loopback server and closes Chrome/server after completion or failure.

## Browser and format limits

- **Verified environment:** installed Google Chrome on Windows, including headless rendering with software WebGL enabled. Edge, Safari, Firefox, Linux/macOS, and physical mobile devices were not tested. Browser/OS/device codec availability varies; “MP4 supported” does not guarantee that every MP4 codec is decodable or encodable.
- Video preview requires browser playback and a container recognized by Mediabunny. Export additionally requires WebCodecs decoding/encoding, WebGL2, and OPFS writable files. Private modes or storage policies can disable OPFS. There is no network fallback and no universal codec promise.
- MP4 export uses H.264 and may retain compatible source audio such as AAC **or Opus**. MP4 with Opus and fragmented MP4 are less compatible with older players/editors than conventional H.264/AAC MP4. WebM uses VP9/VP8 and a compatible retained/transcoded audio codec, typically Opus.
- HDR PQ/HLG, BT.2020, and detected wide-gamut video are rejected at import/export. Missing color metadata is flagged and SDR is assumed; untagged HDR cannot be reliably recognized. No HDR output, 10-bit pipeline, Dolby Vision processing, log transforms, or RAW decoding.
- The primary video track is edited; additional video tracks and subtitles are not exported. The UI selects all audio when all codecs are recognized, otherwise Standard audio keeps the supported tracks with explicit disclosure of exclusions. APAC spatial audio is not supported. Photo exports do not preserve EXIF/IPTC metadata or the source ICC profile: pixels are rendered to sRGB.
- Original display dimensions are retained, including rotation. Reduced output is rounded to even dimensions for codec compatibility; dimensions never upscale. Extreme resolutions are constrained by GPU texture size and available codec/storage resources.
- If a codec is reported as supported but fails mid-encode due to device or resource limits, export reports that error. It does not silently restart in another format after processing begins. Select WebM or a lower resolution and retry.
- Export progress follows processed source time; final muxing/storage work can continue at 99%. Photo processing is one full-resolution frame; cancellation is checked before download, but cannot interrupt an already running GPU draw.
- Keyboard frame stepping uses actual adjacent sample timestamps, including VFR. The browser's native video element still controls seeking/display and audio playback, so presentation tolerances vary by browser.
- This version deliberately excludes keyframes, multiclip timelines, masks, RAW, denoising, sharpening, accounts, and cloud sync.

## Verification

The automated tests generate actual local encoded video and charts, decode resulting exports, inspect timestamps/tracks/pixels, and save a downloaded MP4 plus UI screenshots under `test-results/` (ignored by Git).

Measured on this machine:

| Check                            | Result                                                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Neutral grayscale/color chart    | Maximum RGB difference 0/255                                                                         |
| +1 EV, sRGB input value 100      | Output 138, matches linear-light calculation                                                         |
| Extreme combined adjustments     | No WebGL error; output remains valid                                                                 |
| Hue wrap / smooth tonal gradient | Largest adjacent channel step 2/255; no grayscale reversals                                          |
| Four-second VFR source           | All 80 frames retained, including two missing-duration packets                                       |
| WebM timestamp error             | 0 seconds                                                                                            |
| MP4 timestamp error              | At most 3.5 microseconds                                                                             |
| WebM / MP4 decoded grade error   | Mean absolute RGB error 1.06 / 0.94 out of 255                                                       |
| Audio timeline and content       | Start 0, end 4.000 seconds retained; inspected decoded audio samples matched exactly in both formats |
| Container duration               | WebM 4.000 seconds; MP4 4.020 seconds (final-frame/container padding)                                |
| Silent source / resizing         | No audio track; 960×540 downscaled to 854×480                                                        |
| Cancel                           | Abort observed; OPFS contents equal before/after                                                     |
| Longer 30-second clip            | All 720 frames, audio track, 30.000-second duration; observed JS heap growth about 18 MB             |
| Rotation                         | 320×180 source with 90° metadata becomes correctly oriented 180×320 output                           |
| UI                               | Playback/edits, seek, adjacent frame steps, undo/redo, split divider, real download passed           |
| Photos                           | Full-resolution PNG/JPEG encoding and PNG file dimensions passed                                     |
| Responsive layout                | 390px viewport has no horizontal overflow; desktop/mobile screenshots inspected                      |
| Local companion                  | Re-imported a real exported MP4 plus a saved grade and produced another MP4                          |

The 30-second check is a bounded-memory smoke test, not a multi-hour stress test or a GPU-memory measurement. Arbitrary camera files, multi-audio-track hardware playback, hour-long footage, 4K/8K stress, HEVC/AV1 interoperability, HDR detection on real camera files, and cross-browser equivalence remain unverified.

Implementation API references: [Mediabunny samples and sinks](https://mediabunny.dev/guide/media-sinks), [conversion and composable audio conversion](https://mediabunny.dev/guide/converting-media-files), and [streaming output](https://mediabunny.dev/guide/writing-media-files). The lockfile pins the tested dependency set; use `npm ci` for reproduction.
