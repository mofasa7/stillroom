import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import {
  curveSlopes,
  evaluateCurve,
  tonalKnots,
  whiteBalanceMatrix,
} from '../src/engine/color-math';

test('smooth curves preserve bounds, extrema, derivative continuity and neutral WB', () => {
  let maxDerivativeJump = 0;
  for (const y of [
    [0, 0.1, 0.52, 0.9, 1],
    [0, 0.8, 0.2, 0.9, 1],
    [0, 0.4, 0.4, 0.4, 1],
  ]) {
    const m = curveSlopes(y);
    for (let i = 0; i < 1000; i++) {
      const x = i / 1000,
        j = Math.min(3, Math.floor(x * 4)),
        v = evaluateCurve(y, m, x);
      expect(v).toBeGreaterThanOrEqual(Math.min(y[j], y[j + 1]) - 1e-9);
      expect(v).toBeLessThanOrEqual(Math.max(y[j], y[j + 1]) + 1e-9);
    }
    for (const x of [0.25, 0.5, 0.75]) {
      const e = 1e-5,
        left = (evaluateCurve(y, m, x) - evaluateCurve(y, m, x - e)) / e,
        right = (evaluateCurve(y, m, x + e) - evaluateCurve(y, m, x)) / e;
      maxDerivativeJump = Math.max(maxDerivativeJump, Math.abs(left - right));
    }
  }
  expect(maxDerivativeJump).toBeLessThan(0.001);
  expect(whiteBalanceMatrix(0, 0)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  for (const h of [-100, 0, 100])
    for (const s of [-100, 0, 100]) {
      const y = tonalKnots(h, s),
        m = curveSlopes(y);
      let previous = -1;
      for (let i = 0; i <= 1000; i++) {
        const v = evaluateCurve(y, m, i / 1000);
        expect(v).toBeGreaterThanOrEqual(previous - 1e-10);
        previous = v;
      }
    }
});

test('controlled old/new color study with separate synthetic validation set', async ({ page }) => {
  await page.goto('/');
  const study = await page.evaluate(async () => {
    const { GradingRenderer: New } = await import('/src/engine/renderer.ts');
    const { GradingRenderer: Old } = await import('/tests/fixtures/legacy-renderer.ts');
    const { neutral } = await import('/src/engine/settings.ts');
    const w = 768,
      h = 256,
      source = document.createElement('canvas');
    source.width = w;
    source.height = h;
    const ctx = source.getContext('2d', { colorSpace: 'srgb' })!;
    const skin = [
      [198, 134, 100],
      [85, 57, 45],
      [224, 173, 145],
      [142, 94, 71],
      [245, 208, 182],
      [110, 72, 62],
    ];
    for (let x = 0; x < w; x++) {
      const p = x / (w - 1);
      ctx.fillStyle = `rgb(${p * 255},${p * 255},${p * 255})`;
      ctx.fillRect(x, 0, 1, 32);
      ctx.fillStyle = `rgb(${8 + p * 56},${8 + p * 56},${8 + p * 56})`;
      ctx.fillRect(x, 32, 1, 32);
      ctx.fillStyle = `rgb(${185 + p * 65},${185 + p * 65},${185 + p * 65})`;
      ctx.fillRect(x, 64, 1, 32);
      ctx.fillStyle = `hsl(${p * 360} 85% 48%)`;
      ctx.fillRect(x, 96, 1, 32);
      ctx.fillStyle = `hsl(${p * 360} 28% 55%)`;
      ctx.fillRect(x, 128, 1, 32);
      const sw = skin[Math.min(5, Math.floor(p * 6))],
        gain = 0.6 + (0.4 * (x % 128)) / 127;
      ctx.fillStyle = `rgb(${sw.map((v) => v * gain).join(',')})`;
      ctx.fillRect(x, 160, 1, 48);
      for (let y = 208; y < h; y++) {
        const b = x < w / 2 ? 24 : 225,
          detail = Math.sin(x * 0.8) * Math.sin(y * 0.8) * 8;
        ctx.fillStyle = `rgb(${b + detail},${b + detail},${b + detail})`;
        ctx.fillRect(x, y, 1, 1);
      }
    }
    const nCanvas = document.createElement('canvas'),
      oCanvas = document.createElement('canvas');
    const newer = new New(nCanvas),
      older = new Old(oCanvas),
      read = document.createElement('canvas');
    read.width = w;
    read.height = h;
    const r = read.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })!;
    const get = (
      renderer: any,
      canvas: HTMLCanvasElement,
      s: any,
      input: HTMLCanvasElement = source,
    ) => {
      renderer.render(input, input.width, input.height, s);
      read.width = input.width;
      read.height = input.height;
      r.drawImage(canvas, 0, 0);
      return r.getImageData(0, 0, input.width, input.height).data;
    };
    const decode = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
    const lab = (a: ArrayLike<number>, i: number) => {
      const R = decode(a[i] / 255),
        G = decode(a[i + 1] / 255),
        B = decode(a[i + 2] / 255);
      const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B),
        m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B),
        s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
      return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
      ];
    };
    const stats = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
      let lightness = 0,
        hue = 0,
        count = 0,
        clips = 0,
        grayError = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (
          b[i] === 0 ||
          b[i + 1] === 0 ||
          b[i + 2] === 0 ||
          b[i] === 255 ||
          b[i + 1] === 255 ||
          b[i + 2] === 255
        )
          clips++;
        const x = lab(a, i),
          y = lab(b, i);
        lightness += Math.abs(x[0] - y[0]);
        if (Math.hypot(x[1], x[2]) > 0.03 && Math.hypot(y[1], y[2]) > 0.03) {
          let d = Math.abs(Math.atan2(x[2], x[1]) - Math.atan2(y[2], y[1]));
          hue += (Math.min(d, 2 * Math.PI - d) * 180) / Math.PI;
          count++;
        }
        if (a[i] === a[i + 1] && a[i] === a[i + 2])
          grayError = Math.max(
            grayError,
            Math.max(b[i], b[i + 1], b[i + 2]) - Math.min(b[i], b[i + 1], b[i + 2]),
          );
      }
      return {
        meanLightnessDrift: lightness / (a.length / 4),
        meanHueDriftDegrees: hue / Math.max(1, count),
        hueSampleCount: count,
        channelBoundaryFraction: clips / (a.length / 4),
        grayError,
      };
    };
    const gradient = (a: Uint8ClampedArray, row = 0) => {
      const values = Array.from({ length: w }, (_, x) => a[(row * w + x) * 4]);
      let reversals = 0,
        maxJump = 0,
        longestPlateau = 1,
        run = 1;
      for (let i = 1; i < w; i++) {
        const d = values[i] - values[i - 1];
        if (d < 0) reversals++;
        maxJump = Math.max(maxJump, Math.abs(d));
        run = d === 0 ? run + 1 : 1;
        longestPlateau = Math.max(longestPlateau, run);
      }
      return {
        reversals,
        maxJump,
        longestPlateau,
        distinctLevels: new Set(values).size,
        clippedPixels: values.filter((v, i) => i > 2 && i < w - 3 && (v === 0 || v === 255)).length,
      };
    };
    const cases = [
      { name: 'neutral', s: neutral() },
      { name: 'contrast-75', s: { ...neutral(), contrast: 75 } },
      { name: 'recover', s: { ...neutral(), exposure: 0.8, highlights: -80, shadows: 65 } },
      { name: 'saturation-60', s: { ...neutral(), saturation: 60 } },
      { name: 'vibrance-70', s: { ...neutral(), vibrance: 70 } },
      { name: 'tint-40', s: { ...neutral(), tint: 40 } },
      { name: 'warm-40', s: { ...neutral(), temperature: 40 } },
      {
        name: 'mixer-lightness',
        s: { ...neutral(), mixer: neutral().mixer.map((m) => ({ ...m, luminance: 45 })) },
      },
      {
        name: 'curve',
        s: { ...neutral(), curve: [0, 0.1, 0.52, 0.9, 1].map((y, i) => ({ x: i / 4, y })) },
      },
    ];
    const original = ctx.getImageData(0, 0, w, h).data,
      images: any[] = [{ name: 'source-development', url: source.toDataURL() }],
      results: any[] = [];
    for (const item of cases) {
      const before = get(older, oCanvas, item.s),
        after = get(newer, nCanvas, item.s);
      results.push({
        name: item.name,
        settings: item.s,
        old: stats(original, before),
        new: stats(original, after),
        oldGradient: gradient(before),
        newGradient: gradient(after),
        oldHighlightLevels: gradient(before, 64).distinctLevels,
        newHighlightLevels: gradient(after, 64).distinctLevels,
      });
      images.push(
        { name: `${item.name}-old`, url: oCanvas.toDataURL() },
        { name: `${item.name}-new`, url: nCanvas.toDataURL() },
      );
    }
    const identity = get(newer, nCanvas, neutral());
    let neutralMaxError = 0;
    for (let i = 0; i < identity.length; i++)
      neutralMaxError = Math.max(neutralMaxError, Math.abs(identity[i] - original[i]));
    // Independent validation: deterministic irregular colors, not samples from the development chart.
    const hold = document.createElement('canvas');
    hold.width = 64;
    hold.height = 64;
    const hc = hold.getContext('2d')!,
      hd = hc.createImageData(64, 64);
    let seed = 0x6024;
    const random = () => {
      seed = (1664525 * seed + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < hd.data.length; i += 4) {
      for (let c = 0; c < 3; c++) hd.data[i + c] = Math.round(12 + random() * 231);
      hd.data[i + 3] = 255;
    }
    hc.putImageData(hd, 0, 0);
    images.push({ name: 'source-validation', url: hold.toDataURL() });
    const validation = [];
    for (const amount of [-45, 20, 70]) {
      const s = { ...neutral(), saturation: amount };
      validation.push({
        saturation: amount,
        old: stats(hd.data, get(older, oCanvas, s, hold)),
        new: stats(hd.data, get(newer, nCanvas, s, hold)),
      });
    }
    // Every basic control, both extremes, plus difficult combined tonal settings.
    const sweep = [];
    for (const key of ['contrast', 'highlights', 'shadows', 'whites', 'blacks'])
      for (const value of [-100, 100])
        sweep.push({ key, value, s: { ...neutral(), [key]: value } });
    for (const hi of [-100, 100])
      for (const sh of [-100, 100])
        for (const co of [-100, 100])
          sweep.push({
            key: 'combined',
            value: co,
            s: { ...neutral(), highlights: hi, shadows: sh, contrast: co, whites: -35, blacks: 15 },
          });
    const toneChecks = sweep.map((item) => ({
      key: item.key,
      value: item.value,
      ...gradient(get(newer, nCanvas, item.s)),
    }));
    const tint = get(newer, nCanvas, { ...neutral(), tint: 40 }),
      i = 128 * 4;
    const tintRGB = Array.from(tint.slice(i, i + 3));
    const bw = get(newer, nCanvas, { ...neutral(), saturation: -100 });
    let monochromeError = 0;
    for (let i = 0; i < bw.length; i += 4)
      monochromeError = Math.max(
        monochromeError,
        Math.max(bw[i], bw[i + 1], bw[i + 2]) - Math.min(bw[i], bw[i + 1], bw[i + 2]),
      );
    // PNG must reproduce the same staged photo preview exactly at original resolution.
    const { exportPhoto } = await import('/src/engine/export.ts');
    const photo = new Image();
    photo.src = source.toDataURL();
    await photo.decode();
    const combined = {
      ...neutral(),
      exposure: 0.25,
      temperature: 17,
      tint: 12,
      contrast: 24,
      highlights: -40,
      shadows: 30,
      whites: -10,
      blacks: -8,
      vibrance: 30,
      saturation: 12,
      curve: cases[8].s.curve,
      mixer: neutral().mixer.map((m, i) => ({
        ...m,
        hue: i === 0 ? 12 : 0,
        luminance: i === 1 ? 20 : 0,
      })),
    };
    const expected = get(newer, nCanvas, combined),
      png = await exportPhoto(photo, combined, 'png', 1),
      bitmap = await createImageBitmap(png);
    read.width = w;
    read.height = h;
    r.drawImage(bitmap, 0, 0);
    const actual = r.getImageData(0, 0, w, h).data;
    let pngMaxError = 0;
    for (let i = 0; i < actual.length; i++)
      pngMaxError = Math.max(pngMaxError, Math.abs(actual[i] - expected[i]));
    bitmap.close();
    const glError = newer.gl.getError();
    newer.dispose();
    older.dispose();
    return {
      description:
        'Synthetic SDR sRGB old/new comparison; NO Lightroom reference outputs. Skin-like swatches are synthetic, not a skin dataset.',
      neutralMaxError,
      monochromeError,
      pngMaxError,
      tintRGB,
      glError,
      results,
      validation,
      toneChecks,
      images,
    };
  });
  const dir = 'artifacts/color-study';
  await fs.mkdir(dir, { recursive: true });
  for (const image of study.images)
    await fs.writeFile(`${dir}/${image.name}.png`, Buffer.from(image.url.split(',')[1], 'base64'));
  const { images, ...metrics } = study;
  await fs.writeFile(`${dir}/metrics.json`, JSON.stringify(metrics, null, 2));
  await fs.writeFile(
    `${dir}/index.html`,
    `<!doctype html><meta charset="utf-8"><title>Stillroom color study</title><style>body{background:#191c19;color:#dee4d8;font:16px/1.5 system-ui;max-width:1500px;margin:40px auto;padding:20px}img{width:100%;image-rendering:auto}section{display:grid;grid-template-columns:1fr 1fr;gap:16px}h2{grid-column:1/-1}figure{margin:0}a{color:#ddebaf}code{font-size:13px}</style><h1>Stillroom: previous renderer / improved renderer</h1><p>${study.description}</p><p>All images use identical settings and sources. Each row: grayscale, dark ramp, bright ramp, saturated hue sweep, muted hue sweep, synthetic skin-like tones, textured edge. See <a href="metrics.json">measured results and exact settings</a>.</p><img src="source-development.png" alt="Unmodified development chart">${study.results.map((c) => `<section><h2>${c.name}</h2><figure><figcaption>Previous Stillroom</figcaption><img src="${c.name}-old.png"></figure><figure><figcaption>Improved Stillroom</figcaption><img src="${c.name}-new.png"></figure></section>`).join('')}<h2>Separate validation source</h2><p>Fixed-seed irregular RGB colors; saturation tested at -45, +20, +70, separate from development settings. These test numerical invariants, not photographic realism or Lightroom fidelity.</p><img style="width:512px;image-rendering:pixelated" src="source-validation.png">`,
  );
  expect(study.neutralMaxError).toBeLessThanOrEqual(1);
  expect(study.monochromeError).toBeLessThanOrEqual(1);
  expect(study.pngMaxError).toBeLessThanOrEqual(1);
  expect(study.glError).toBe(0);
  expect(study.tintRGB[0]).toBeGreaterThan(study.tintRGB[1]);
  expect(study.tintRGB[2]).toBeGreaterThan(study.tintRGB[1]);
  const contrast = study.results.find((c) => c.name === 'contrast-75')!;
  expect(contrast.newGradient.clippedPixels).toBeLessThan(contrast.oldGradient.clippedPixels);
  expect(contrast.newHighlightLevels).toBeGreaterThan(contrast.oldHighlightLevels);
  for (const r of study.validation) {
    expect(r.new.meanLightnessDrift).toBeLessThan(0.003);
    expect(r.new.meanHueDriftDegrees).toBeLessThan(1);
    expect(r.new.meanLightnessDrift).toBeLessThan(r.old.meanLightnessDrift);
  }
  for (const r of study.toneChecks) expect(r.reversals).toBe(0);
  console.log(
    'Color study',
    JSON.stringify({
      neutralMaxError: study.neutralMaxError,
      pngMaxError: study.pngMaxError,
      monochromeError: study.monochromeError,
      tintRGB: study.tintRGB,
      validation: study.validation,
      contrast: {
        old: contrast.oldGradient,
        new: contrast.newGradient,
        oldHighlightLevels: contrast.oldHighlightLevels,
        newHighlightLevels: contrast.newHighlightLevels,
      },
    }),
  );
});
