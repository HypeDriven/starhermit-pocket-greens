// Casual 2-minute playtest. node tests/playtest/casual.mjs [GAME_DIR]
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve(process.argv[2] || '.');
const OUT = join(dir, 'out/playtest/casual'); mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'log.txt'), '');
function findPW() {
  for (const r of [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPW();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.glb': 'model/gltf-binary', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, close } = await launchChrome(chromium);
const T0 = Date.now();
const log = (m) => { const l = `[${((Date.now() - T0) / 1000).toFixed(1)}s] ${m}`; console.log(l); appendFileSync(join(OUT, 'log.txt'), l + '\n'); };
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && log('console.' + m.type() + ': ' + m.text().slice(0, 200)));
page.on('pageerror', (e) => log('pageerror: ' + e.message));
let n = 0;
const snap = async (tag) => {
  n++; const id = String(n).padStart(2, '0');
  await page.screenshot({ path: join(OUT, id + '.png') }).catch(() => {});
  const ui = await page.evaluate(() => ({
    buttons: [...document.querySelectorAll('button,[role=button]')].filter((e) => e.getClientRects().length).map((e) => e.getAttribute('aria-label') || e.textContent.trim()).slice(0, 40),
    text: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 500),
    live: [...document.querySelectorAll('[aria-live],[role=status],[role=alert]')].map((e) => e.textContent.trim()).filter(Boolean).slice(0, 5),
  })).catch(() => ({}));
  log(`SHOT ${id} ${tag}\n   buttons: ${(ui.buttons || []).join(' | ')}\n   text: ${ui.text}\n   live: ${(ui.live || []).join(' | ')}`);
};
const has = (re) => page.getByRole('button', { name: re }).count();
const click = async (re) => { const el = page.getByRole('button', { name: re }).first(); if (!(await el.count())) return false; await el.click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(800); log('clicked ' + re); return true; };
const key = async (k, hold = 100) => { await page.keyboard.down(k); await page.waitForTimeout(hold); await page.keyboard.up(k); await page.waitForTimeout(300); };
try {
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
  await page.waitForTimeout(12000);
  log('booted'); await snap('title');
  const t0 = Date.now();
  for (let i = 0; i < 6 && !(await has(/^Start$/)); i++) {
    (await click(/Daily/i)) || (await click(/^Practice\./)) || (await click(/Play|Quick|Round/i));
    await page.waitForTimeout(1000); if (i === 0) await snap('after-first-click');
  }
  await snap('setup');
  for (let i = 0; i < 8 && (await has(/^Start$/)); i++) { await click(/^Start$/); await page.waitForTimeout(3000); }
  await snap('hole-start');
  let strokes = 0, first = null;
  const end = Date.now() + 120000;
  while (Date.now() < end) {
    if (await click(/^(Next hole|Continue|Next|Got it|OK|Okay|Skip|Done|Play again)/i)) { await snap('prompt'); continue; }
    const ang = [0, -300, 300, -600, 600][strokes % 5];
    if (ang) await key(ang < 0 ? 'ArrowLeft' : 'ArrowRight', Math.abs(ang));
    await key('ArrowUp', 600); await click(/^Strike$/);
    strokes++;
    if (first === null) { first = (Date.now() - t0) / 1000; log(`FIRST STROKE ${first}s after title`); }
    await page.waitForTimeout(3500);
    if (strokes % 2 === 1) await snap('stroke ' + strokes);
  }
  await snap('final'); log('strokes=' + strokes);
} catch (e) { log('FAIL ' + e.message.split('\n')[0]); await snap('fail'); }
await close(); server.close(); process.exit(0);
