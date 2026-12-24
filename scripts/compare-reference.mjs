import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Uses real, user-supplied files only. This script never generates reference images.
const [manifestPath, outputPath] = process.argv.slice(2);
if (!manifestPath || manifestPath === '--help') {
  console.log(
    'Usage: npm run compare:reference -- <manifest.json> [output-directory]\nSee docs/lightroom-calibration.md. Images stay on this machine.',
  );
  process.exit(manifestPath === '--help' ? 0 : 1);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(resolve(manifestPath), 'utf8'));
if (
  !['Adobe Lightroom', 'synthetic pipeline self-check'].includes(manifest.referenceApplication) ||
  !manifest.version ||
  manifest.colorSpace !== 'sRGB' ||
  !manifest.profile ||
  !manifest.exportSettings ||
  !manifest.cases?.length
) {
  throw new Error(
    'Record referenceApplication, version, colorSpace (sRGB), profile, exportSettings and cases. Unknown reference provenance is not calibration data.',
  );
}
const base = dirname(resolve(manifestPath)),
  dest = resolve(outputPath || 'artifacts/reference-comparison');
await mkdir(dest, { recursive: true });
let server, browser;
try {
  server = await createServer({ root, server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
  await page.evaluate(() => {
    for (const id of ['comparison-source', 'comparison-reference']) {
      const el = document.createElement('input');
      el.type = 'file';
      el.id = id;
      document.body.append(el);
    }
  });
  const results = [];
  for (const item of manifest.cases) {
    if (
      !item.name ||
      !['development', 'validation'].includes(item.split) ||
      !item.settings ||
      !item.referenceSettings
    )
      throw new Error(
        'Each case needs name, split (development/validation), source, reference, Stillroom settings and recorded referenceSettings.',
      );
    const source = resolve(base, item.source),
      reference = resolve(base, item.reference);
    await page.locator('#comparison-source').setInputFiles(source);
    await page.locator('#comparison-reference').setInputFiles(reference);
    const measured = await page.evaluate(async (settings) => {
      const { GradingRenderer } = await import('/src/engine/renderer.ts');
      const { sanitize } = await import('/src/engine/settings.ts');
      const load = async (id) => {
        const file = document.getElementById(id).files[0],
          url = URL.createObjectURL(file),
          image = new Image();
        try {
          image.src = url;
          await image.decode();
          return image;
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      const [source, ref] = await Promise.all([
        load('comparison-source'),
        load('comparison-reference'),
      ]);
      const w = source.naturalWidth,
        h = source.naturalHeight;
      if (w !== ref.naturalWidth || h !== ref.naturalHeight)
        throw new Error(
          'Reference dimensions differ. Disable cropping/resizing and use the identical source.',
        );
      const stage = new OffscreenCanvas(w, h),
        ctx = stage.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      ctx.drawImage(source, 0, 0);
      const output = new OffscreenCanvas(w, h),
        renderer = new GradingRenderer(output);
      try {
        renderer.render(stage, w, h, sanitize(settings));
        ctx.drawImage(output, 0, 0);
        const a = ctx.getImageData(0, 0, w, h).data;
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(ref, 0, 0);
        const b = ctx.getImageData(0, 0, w, h).data;
        const decode = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
        const xyzLab = (v, i) => {
          const r = decode(v[i] / 255),
            g = decode(v[i + 1] / 255),
            b = decode(v[i + 2] / 255);
          const X = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047,
            Y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b,
            Z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
          const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
          return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z)), Y];
        };
        let mae = 0,
          max = 0,
          linearY = 0,
          boundaryNew = 0,
          boundaryRef = 0;
        // Fixed regular sampling bounds metric memory on large photos; encoded RGB MAE uses every pixel.
        const stride = Math.max(1, Math.ceil((w * h) / 100000)),
          deltas = [];
        for (let p = 0; p < w * h; p++) {
          const i = p * 4;
          if (a[i + 3] !== 255 || b[i + 3] !== 255)
            throw new Error('Use opaque calibration images.');
          for (let c = 0; c < 3; c++) {
            const e = Math.abs(a[i + c] - b[i + c]);
            mae += e;
            max = Math.max(max, e);
          }
          if ([a[i], a[i + 1], a[i + 2]].some((x) => x === 0 || x === 255)) boundaryNew++;
          if ([b[i], b[i + 1], b[i + 2]].some((x) => x === 0 || x === 255)) boundaryRef++;
          if (p % stride === 0) {
            const x = xyzLab(a, i),
              y = xyzLab(b, i);
            deltas.push(Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]));
            linearY += Math.abs(x[3] - y[3]);
          }
        }
        deltas.sort((a, b) => a - b);
        return {
          width: w,
          height: h,
          rgbMAE: mae / (w * h * 3),
          rgbMaxError: max,
          meanLinearYError: linearY / deltas.length,
          deltaE76D65Mean: deltas.reduce((a, b) => a + b, 0) / deltas.length,
          deltaE76D65P95: deltas[Math.floor((deltas.length - 1) * 0.95)],
          metricSamples: deltas.length,
          newChannelBoundaryFraction: boundaryNew / (w * h),
          referenceChannelBoundaryFraction: boundaryRef / (w * h),
        };
      } finally {
        renderer.dispose();
      }
    }, item.settings);
    const hash = async (file) =>
      createHash('sha256')
        .update(await readFile(file))
        .digest('hex');
    results.push({
      ...item,
      sourceSHA256: await hash(source),
      referenceSHA256: await hash(reference),
      measured,
    });
    console.log(item.name, measured);
  }
  const report = {
    ...manifest,
    measuredAt: new Date().toISOString(),
    notes:
      'Reference provenance/profile are supplied by the operator, not inferred or independently authenticated. Browser-decoded 8-bit sRGB comparison; JPEG error is included. Delta E is CIE76 with D65, NOT CIEDE2000. Channel boundaries do not alone prove lost detail. No fitting performed; development and validation labels retained.',
    cases: results,
  };
  await writeFile(resolve(dest, 'metrics.json'), JSON.stringify(report, null, 2));
  console.log(`Saved ${resolve(dest, 'metrics.json')}`);
} finally {
  await browser?.close();
  await server?.close();
}
