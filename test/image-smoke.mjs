import { createHash } from 'node:crypto';
import process from 'node:process';

const baseUrl = (process.argv[2] || process.env.IMAGE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const expectedModelSha256 = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff';

const requiredAssets = [
  ['/dist/index.js', 'text/javascript'],
  ['/example/camera.js', 'text/javascript'],
  ['/mediapipe/vision_bundle.mjs', 'text/javascript'],
  ['/mediapipe/wasm/vision_wasm_internal.js', 'text/javascript'],
  ['/mediapipe/wasm/vision_wasm_internal.wasm', 'application/wasm'],
  ['/mediapipe/face_landmarker.task', 'application/octet-stream'],
  ['/characters/d03ft.livliv', 'application/octet-stream'],
  ['/vendor/three/build/three.module.js', 'text/javascript'],
];

async function checkHttp() {
  const rootResponse = await fetch(`${baseUrl}/`);
  if (!rootResponse.ok) throw new Error(`root returned ${rootResponse.status}`);
  const rootType = rootResponse.headers.get('content-type') || '';
  if (!rootType.startsWith('text/html')) throw new Error(`unexpected root content type: ${rootType}`);
  const rootText = await rootResponse.text();
  if (!rootText.includes('window.player = player')) throw new Error('demo root marker is missing');

  const csp = rootResponse.headers.get('content-security-policy') || '';
  if (!csp.includes("connect-src 'self'")) throw new Error(`missing self-only CSP: ${csp}`);

  for (const [path, type] of requiredAssets) {
    const response = await fetch(`${baseUrl}${path}`);
    if (!response.ok) throw new Error(`${path} returned ${response.status}`);
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.startsWith(type)) throw new Error(`${path} has wrong content type: ${contentType}`);
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength === 0) throw new Error(`${path} is empty`);
  }

  const modelResponse = await fetch(`${baseUrl}/mediapipe/face_landmarker.task`);
  const modelBytes = Buffer.from(await modelResponse.arrayBuffer());
  const digest = createHash('sha256').update(modelBytes).digest('hex');
  if (digest !== expectedModelSha256) throw new Error(`face model checksum mismatch: ${digest}`);

  const missingResponse = await fetch(`${baseUrl}/definitely-missing-image-smoke`);
  if (missingResponse.status !== 404) throw new Error(`missing path returned ${missingResponse.status}, expected 404`);
}

async function checkBrowser() {
  let playwright;
  try {
    playwright = await import('playwright-core');
  } catch {
    console.warn('playwright-core is unavailable; skipping browser smoke');
    return;
  }

  const browser = await playwright.chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage();
    const externalRequests = [];
    const pageErrors = [];
    const consoleErrors = [];

    page.on('request', (request) => {
      try {
        const url = new URL(request.url());
        if (url.protocol.startsWith('http') && url.origin !== new URL(baseUrl).origin) {
          externalRequests.push(request.url());
        }
      } catch {
        // Ignore non-URL requests such as data: and blob:.
      }
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.player?.model, { timeout: 10000 });

    if (pageErrors.length) throw new Error(`page errors: ${pageErrors.join('; ')}`);
    if (consoleErrors.length) throw new Error(`console errors: ${consoleErrors.join('; ')}`);
    if (externalRequests.length) throw new Error(`unexpected external requests: ${externalRequests.join('; ')}`);

    const vrmPage = await browser.newPage();
    const vrmErrors = [];
    vrmPage.on('pageerror', (error) => vrmErrors.push(error.message));
    await vrmPage.goto(`${baseUrl}/example/vrm.html`, { waitUntil: 'networkidle' });
    if (vrmErrors.length) throw new Error(`VRM page errors: ${vrmErrors.join('; ')}`);
    await vrmPage.close();
  } finally {
    await browser.close();
  }
}

await checkHttp();
await checkBrowser();
console.log(`Docker image smoke passed: ${baseUrl}`);