import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';

// A local Chrome companion for browsers without WebCodecs / OPFS.
// Only a loopback Vite server is opened; media is assigned through a file input.
const args = process.argv.slice(2);
if (!args[0] || args.includes('--help')) {
  console.log(
    'Usage: npm run export:local -- <source-video> [grade.json] [output-directory]\nRequires installed Google Chrome (or run npx playwright install chromium and set STILLROOM_CHROMIUM=1).',
  );
  process.exit(args.includes('--help') ? 0 : 1);
}
const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(args[0]),
  grade = args[1] ? resolve(args[1]) : null,
  destination = resolve(args[2] || '.');
await mkdir(destination, { recursive: true });
let server, browser;
try {
  server = await createServer({
    root: project,
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  });
  await server.listen();
  const address = server.httpServer.address();
  browser = await chromium.launch({
    channel: process.env.STILLROOM_CHROMIUM ? undefined : 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ acceptDownloads: true });
  await page.goto(`http://127.0.0.1:${address.port}`);
  await page.getByTestId('media-input').setInputFiles(source);
  await page.getByRole('button', { name: 'Export', exact: true }).waitFor({ state: 'visible' });
  await page.waitForFunction(
    () =>
      !Array.from(document.querySelectorAll('button')).find(
        (b) => b.textContent.trim() === 'Export',
      )?.disabled || !!document.querySelector('[role="alert"]'),
  );
  const alert = page.getByRole('alert');
  if (await alert.count()) throw new Error(await alert.innerText());
  if (grade) await page.locator('input[accept=".json"]').setInputFiles(grade);
  // Let React apply the imported adjustment state before opening export.
  if (grade)
    await page.getByRole('status').filter({ hasText: 'Saved adjustments loaded.' }).waitFor();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const downloaded = page.waitForEvent('download', { timeout: 24 * 60 * 60 * 1000 });
  await page.getByRole('button', { name: 'Export & download', exact: true }).click();
  const failure = page
    .locator('.export-error')
    .waitFor({ state: 'visible', timeout: 24 * 60 * 60 * 1000 })
    .then(async () => {
      throw new Error(await page.locator('.export-error').innerText());
    });
  const download = await Promise.race([downloaded, failure]);
  const output = resolve(destination, download.suggestedFilename());
  await download.saveAs(output);
  console.log(`Exported ${output}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
}
