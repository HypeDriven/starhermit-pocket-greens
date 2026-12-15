// Competitive desktop playtest. node tests/playtest/desktop.mjs [GAME_DIR]
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve(process.argv[2] || '.');
const OUT = join(dir, 'out/playtest/desktop'); mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'log.txt'), '');
function findPW() {
  for (const r of [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('no playwright-core');
}
const { chromium } = findPW();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };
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
const log = (s) => { console.log(s); appendFileSync(join(OUT, 'log.txt'), s + '\n'); };
log(`# chrome on ${gpu}`);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log(`CONSOLE ${m.type()}: ${m.text().slice(0, 200)}`); });
page.on('pageerror', (e) => log(`PAGEERROR ${e.message}`));
let n = 0;
const snap = async (label) => {
  n++;
  const num = String(n).padStart(2, '0');
  await page.screenshot({ path: join(OUT, `${num}.png`) }).catch(() => {});
  const info = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button,[role=button]')].filter((b) => b.offsetParent !== null || true).map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 90)).filter(Boolean);
    const txt = (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 900);
    const live = [...document.querySelectorAll('[aria-live],[role=status],[role=alert]')].map((e) => e.textContent.trim().replace(/\s+/g, ' ').slice(0, 200)).filter(Boolean);
    return { btn, txt, live };
  }).catch((e) => ({ btn: [], txt: 'ERR ' + e.message, live: [] }));
  log(`\n[${num}] ${label}\n  BUTTONS: ${info.btn.join(' | ')}\n  LIVE: ${info.live.join(' || ')}\n  TEXT: ${info.txt}`);
  return info;
};
const has = (re) => page.getByRole('button', { name: re }).count().then((c) => c > 0).catch(() => false);
const press = async (re, label) => {
  const el = page.getByRole('button', { name: re }).first();
  try { await el.waitFor({ timeout: 15000 }); await el.click({ timeout: 5000 }); log(`CLICK ${re}`); await page.waitForTimeout(1500); return true; }
  catch { log(`NOCLICK ${re}`); return false; }
};
const key = async (k, hold = 100) => { await page.keyboard.down(k); await page.waitForTimeout(hold); await page.keyboard.up(k); await page.waitForTimeout(150); };
const hud = () => page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 700)).catch(() => '');

async function playHole(tag, maxShots = 8) {
  for (let s = 0; s < maxShots; s++) {
    const before = await hud();
    if (/Round complete|Hole finished|Next stage|Results|Holed in/i.test(before) && !(await has(/^Strike/))) { log(`${tag}: hole ended: ${before.slice(0, 200)}`); return 'done'; }
    if (s === 0 || s % 3 === 0) { await key('KeyH'); await press(/^Hint/); }
    // aim sweep variety
    const turns = [0, 6, -6, 12, -12, 20, -20, 3][s % 8];
    for (let i = 0; i < Math.abs(turns); i++) await key(turns > 0 ? 'ArrowRight' : 'ArrowLeft', 40);
    const ups = [4, 2, 6, 3][s % 4];
    for (let i = 0; i < ups; i++) await key('ArrowUp', 40);
    if (s % 2 === 1) for (let i = 0; i < 3; i++) await key('ArrowDown', 40);
    await snap(`${tag} shot ${s + 1} aimed`);
    await key('Space'); await page.waitForTimeout(400);
    if (/Strokes 0\b/.test(await hud())) { log('Space did not strike; using Strike button'); await press(/^Strike/); }
    await page.waitForTimeout(600);
    await key('KeyF'); await page.waitForTimeout(2500);
    await snap(`${tag} shot ${s + 1} result`);
  }
  return 'cap';
}

try {
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
  await page.waitForTimeout(12000);
  await snap('title');
  await press(/^Help|How to play/i); await snap('help'); await press(/^(Back|Close|Done)$/);
  await snap('title2');
  // Daily
  if (await press(/Daily/i)) {
    await snap('daily setup'); await press(/^Start$/); await page.waitForTimeout(3500); await snap('daily hole');
    await playHole('daily', 6);
    await key('KeyP'); await snap('paused'); await press(/^Leave round$/);
  }
  // 18-hole round
  if (await press(/18-hole round/i)) {
    await snap('18 setup'); await press(/^Start$/); await page.waitForTimeout(3500); await snap('18 hole1');
    await playHole('r18', 14);
    await key('KeyP'); await press(/^Leave round$/);
  }
  // Journey
  if (await press(/Journey|Play — continue/i)) {
    await snap('journey'); await press(/^Start$/); await page.waitForTimeout(3500);
    await playHole('journey', 10);
    await key('KeyP'); await press(/^Leave round$/);
  }
  await snap('final');
} catch (e) { log('FAIL ' + e.message); await snap('fail'); }
await close(); server.close(); process.exit(0);
