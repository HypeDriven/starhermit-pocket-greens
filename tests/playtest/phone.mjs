// First-time phone playtest: real UI via touch. Logs the accessibility mirror at each step.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, statSync, mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const OUT = join(dir, 'out/playtest/phone'); mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'log.txt'), '');
const log = (s) => { console.log(s); appendFileSync(join(OUT, 'log.txt'), s + '\n'); };
const { chromium } = createRequire(join(dir, 'package.json'))('playwright-core');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.md': 'text/plain' };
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
const { browser, gpu, close } = await launchChrome(chromium);
log(`# chrome on ${gpu}`);
const W = 390, H = 844;
const ctx = await browser.newContext({ viewport: { width: W, height: H }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log(`console ${m.type()}: ${m.text().slice(0, 200)}`); });
page.on('pageerror', (e) => log(`pageerror: ${e.message}`));
const cdp = await ctx.newCDPSession(page);
const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
let n = 0;
const snap = async (label) => {
  const num = String(n++).padStart(2, '0');
  await page.screenshot({ path: join(OUT, `${num}.png`) }).catch(() => {});
  const info = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button,[role=button],[role=checkbox],[role=switch]')].map((x) => {
      const r = x.getBoundingClientRect(); return `[${(x.getAttribute('aria-label') || x.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 90)}${x.disabled ? ' (disabled)' : ''}@${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}]`;
    });
    const txt = (document.body.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 700);
    const live = [...document.querySelectorAll('[aria-live],[role=status],[role=alert]')].map((x) => x.textContent.trim()).filter(Boolean).join(' | ').slice(0, 300);
    return { btn, txt, live };
  }).catch((e) => ({ btn: [], txt: 'ERR ' + e.message, live: '' }));
  log(`\n== ${num} ${label}\nBUTTONS: ${info.btn.join(' ')}\nTEXT: ${info.txt}\nLIVE: ${info.live}`);
};
const press = async (name) => {
  const el = page.getByRole('button', { name }).first();
  if (!(await el.waitFor({ timeout: 15000 }).then(() => true, () => false))) { log(`!! button ${name} not found`); return false; }
  await el.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
  const b = await el.boundingBox();
  if (b) { await touch('touchStart', b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(80); await touch('touchEnd'); }
  await page.waitForTimeout(700);
  if (await el.isVisible().catch(() => false)) await el.tap({ timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(500);
  if (await el.isVisible().catch(() => false)) await el.click({ timeout: 3000, force: true }).catch(() => {});
  await page.waitForTimeout(500);
  return true;
};
const swipe = async (x0, y0, x1, y1, label) => {
  await touch('touchStart', x0, y0);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', x0 + ((x1 - x0) * i) / 10, y0 + ((y1 - y0) * i) / 10); await page.waitForTimeout(40); }
  await snap(`aiming ${label}`);
  await touch('touchEnd');
  await page.waitForTimeout(1200); await snap(`rolling ${label}`);
  await page.waitForTimeout(4500);
};
try {
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
  await page.waitForTimeout(12000);
  await snap('title');
  const mode = process.env.MODE || 'practice';
  if (mode === 'practice') { await press(/^Practice\./); await page.waitForTimeout(1500); await snap('after Practice'); if (!(await page.getByRole('button', { name: /^Start$/ }).count())) await press(/^Practice\./); await snap('setup'); await press(/^Start$/); }
  await page.waitForTimeout(3500); await snap('hole start');
  // vary pull-backs: pulling down-screen sends the ball up-screen; try several directions/powers
  const tries = [[0.5, 0.55, 0.5, 0.42], [0.5, 0.55, 0.5, 0.3], [0.5, 0.5, 0.65, 0.35], [0.5, 0.5, 0.35, 0.35], [0.5, 0.45, 0.5, 0.6], [0.5, 0.5, 0.5, 0.38], [0.4, 0.5, 0.6, 0.45], [0.5, 0.6, 0.8, 0.5], [0.5, 0.6, 0.2, 0.5], [0.5, 0.55, 0.5, 0.2]];
  let i = 0;
  for (const t of tries) {
    await swipe(t[0] * W, t[1] * H, t[2] * W, t[3] * H, `#${++i}`);
    await snap(`after stroke ${i}`);
    if (await page.getByRole('button', { name: /next|results|continue|again/i }).count()) { log('-- a result/next button appeared'); await snap('result'); break; }
  }
  await press(/Pause/); await snap('paused'); await press(/^Resume$/);
  await snap('end');
} catch (e) { log(`FAIL ${e.message}`); await snap('failure'); }
await close(); server.close(); process.exit(0);
