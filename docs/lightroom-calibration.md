# Real Lightroom comparisons: what to export

The initial AI-assisted exploration used 12 original/edited photograph pairs and their adjustment settings, as described in the project README. The generated automated report compares old and new Stillroom only. This recipe describes the controlled reference exports needed to measure Lightroom differences systematically.

## A small first batch

1. Import `artifacts/color-study/source-development.png` into Lightroom. This is the exact sRGB chart used in our tests. Also choose one of your ordinary SDR JPEG photographs containing a person, bright detail, shadows, and colorful objects. Keep the unedited source JPEG.
2. Reset edits. Keep the same profile for every version and write down its exact name (for rendered JPEG/PNG this may be **Color**; do not change to a RAW-only profile). Use SDR editing, no Auto, crop, masks, lens corrections, sharpening, noise reduction, texture, clarity, dehaze, grain, vignette, or output sharpening. Set the point curve to Linear. Keep white balance at its unedited rendered-image baseline.
3. Export each version below. **Reset between versions**, so only the listed adjustment changes. Use the same source/profile for all exports.

| Filename suffix           | Only change from reset                                                           |
| ------------------------- | -------------------------------------------------------------------------------- |
| `baseline`                | Nothing                                                                          |
| `exposure-plus1`          | Exposure +1.00                                                                   |
| `contrast-plus75`         | Contrast +75                                                                     |
| `highlights-minus80`      | Highlights −80                                                                   |
| `shadows-plus65`          | Shadows +65                                                                      |
| `whites-minus50`          | Whites −50                                                                       |
| `blacks-plus50`           | Blacks +50                                                                       |
| `temperature-plus20`      | Temperature +20 on the rendered-image relative scale; record the displayed value |
| `tint-plus40`             | Tint +40 on the relative scale; record the displayed value                       |
| `vibrance-plus70`         | Vibrance +70                                                                     |
| `saturation-plus60`       | Saturation +60                                                                   |
| `orange-lightness-plus45` | Color Mixer Orange Luminance +45                                                 |

Export **JPEG, quality 100, sRGB, original dimensions, no resizing, no output sharpening**. Keep filenames distinct and include the baseline. JPEG introduces compression error; the baseline quantifies the combined codec/profile floor. For a higher-precision archive, additionally save 16-bit sRGB TIFFs; the current browser comparison command needs PNG/JPEG/WebP, and does not pretend to read TIFF or evaluate 16-bit precision. Any conversion from TIFF for comparison must preserve the profile and be recorded.

Send the original sources and exports, plus Lightroom product/version, Process Version when available, profile name, export settings, and the exact edits (saved XMP/settings or screenshots). Do not send only before/after screenshots: display scaling and color management make those unsuitable as pixel references.

## Expanded tuning and independent validation

For each control above, add the opposite sign and a middle magnitude. Test each mixer band separately for Hue ±25, Saturation ±50, and Luminance ±45. For the curve, export a five-point S-curve and record every input/output coordinate; Stillroom currently fixes x at 0, .25, .5, .75, 1, so Lightroom's integer coordinate rounding must be accounted for rather than assumed exact. Add a combined grade after isolated controls are measured.

Use the development chart and a few photographs for calibration. **Hold back** `source-validation.png` and at least three different photos: a portrait with different skin tones, a saturated scene (flowers/signs/fabrics), and a backlit interior or sky with fine bright/dark detail. Use different settings on those held-out files, for example Contrast +35, Shadows +40, Highlights −50, Saturation +20/−45. Do not change coefficients based on these validation results and then describe the same files as unseen validation; create a new held-out set if tuning continues.

For video, start with an SDR Rec.709 clip and a source frame extracted without a grade. Record Lightroom's version and available video adjustments; controls unavailable for video must not be inferred from photo behavior. Export the whole clip at source resolution and document codec/frame-rate settings. Stillroom already compares its own photo/video pipeline on identical decoded inputs, but that does not prove Lightroom photo/video parity.

## Run a comparison when the files exist

Copy `docs/reference-manifest.example.json`, edit the paths and metadata to describe **actual** exports, and run:

```powershell
npm run compare:reference -- "path\to\manifest.json" "artifacts\lightroom-comparison"
```

The command reads files locally in Chrome, applies the current Stillroom settings to the original source, checks dimensions, and compares against the supplied export. It records source/reference SHA-256 hashes, metadata, full-image encoded RGB MAE/max error, sampled linear luminance error, and CIE76 ΔE with a D65 reference white (mean/p95). This is **not CIEDE2000**. Baseline error, JPEG artifacts, and profile differences must be evaluated before interpreting adjustment errors. Development/validation splits remain separate; the script does not fit any parameters.

The script cannot authenticate a file as a Lightroom export or prove its profile from the operator's description. It requires provenance fields rather than inventing them. A profile mismatch, resize, crop, unknown preset, or undocumented Auto setting invalidates calibration. Visual inspection and gradients remain necessary alongside aggregate metrics, especially for local artifacts and skin tones.
