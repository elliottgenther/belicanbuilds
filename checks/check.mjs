import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const base = (process.argv[2] || 'http://localhost:1313').replace(/\/$/, '');
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const problems = []; const bad = (where, what) => problems.push(`${where}: ${what}`);
const sizes = [[1280, 900], [867, 800], [390, 800], [320, 640]];
// Everything off-site is blocked, which also means no form can ever be sent from here.
async function open(opts) { const c = await browser.newContext(opts); await c.route(u => !u.href.startsWith(base), r => r.abort()); return c; }

const c0 = await open({}); const p0 = await c0.newPage();
await p0.goto(base + '/projects/');
const projects = await p0.$$eval('main a[href*="/projects/"]', a => [...new Set(a.map(x => new URL(x.href).pathname))].filter(x => x !== '/projects/'));
const routes = ['/', '/projects/', '/about/', '/contact/', '/how-we-work/', '/made-to-order/', '/start-a-project/', '/404.html', ...projects];
const titles = new Map(); let worst = [0, '']; let heavy = [0, ''];

for (const [width, height] of sizes) for (const r of routes) {
  const c = await open({ viewport: { width, height }, reducedMotion: 'reduce' }); const p = await c.newPage(); const at = `${r} @${width}`;
  let bytes = 0;
  p.on('pageerror', e => bad(at, 'script error ' + e.message));
  p.on('response', async s => { if (s.url().startsWith(base)) { if (s.status() >= 400) bad(at, s.status() + ' ' + s.url()); bytes += Number(s.headers()['content-length'] || 0); } });
  await p.addInitScript(() => { window.__cls = 0; new PerformanceObserver(l => l.getEntries().forEach(e => { if (!e.hadRecentInput) window.__cls += e.value; })).observe({ type: 'layout-shift', buffered: true }); });
  await p.goto(base + r, { waitUntil: 'load' });
  for (let y = 0, H = await p.evaluate(() => document.documentElement.scrollHeight); y < H; y += height * .8) { await p.evaluate(y => scrollTo(0, y), y); await p.waitForTimeout(40); }
  await p.waitForTimeout(150);
  const f = await p.evaluate(() => {
    const im = [...document.images];
    return { over: document.documentElement.scrollWidth - innerWidth, h1: document.querySelectorAll('h1').length, main: document.querySelectorAll('main').length, title: document.title, cls: window.__cls,
      nosize: im.filter(i => !i.getAttribute('width') || !i.getAttribute('height')).map(i => i.src), broken: im.filter(i => i.offsetWidth && !i.naturalWidth).map(i => i.currentSrc || i.src), noalt: im.filter(i => !i.hasAttribute('alt')).length,
      ld: [...document.querySelectorAll('script[type="application/ld+json"]')].map(s => { try { JSON.parse(s.textContent); return 1; } catch { return 0; } }), links: [...document.querySelectorAll('a[href]')].map(a => a.href) };
  });
  if (f.over > 0) bad(at, `runs ${f.over}px off the side`);
  if (f.h1 !== 1 || f.main !== 1) bad(at, `h1 ${f.h1}, main ${f.main}`);
  if (f.cls >= .05) bad(at, 'page jumps, CLS ' + f.cls.toFixed(3));
  if (f.nosize.length) bad(at, 'images without a size: ' + f.nosize.slice(0, 3));
  if (f.broken.length) bad(at, 'broken images: ' + f.broken.slice(0, 3));
  if (f.noalt || f.ld.includes(0)) bad(at, 'missing alt or bad search data');
  if (f.cls > worst[0]) worst = [f.cls, at]; if (bytes > heavy[0]) heavy = [bytes, at];
  if (width === 1280) { if (titles.has(f.title)) bad(at, 'same title as ' + titles.get(f.title)); titles.set(f.title, r); for (const l of new Set(f.links)) if (l.startsWith(base) && (await c.request.get(l)).status() >= 400) bad(at, 'dead link ' + l); }
  if (width === 1280 || width === 390) {
    await p.evaluate(axe);
    for (const v of await p.evaluate(async () => (await axe.run(document, { resultTypes: ['violations'] })).violations.map(v => v.id + ' x' + v.nodes.length + ' ' + v.nodes[0].target))) bad(at, 'accessibility ' + v);
  }
  await c.close();
}

// Keyboard: skip link first, then into the page; the phone menu opens, holds focus and closes on Escape.
{ const c = await open({ viewport: { width: 390, height: 800 } }); const p = await c.newPage(); await p.goto(base + '/');
  await p.keyboard.press('Tab'); if (!await p.evaluate(() => document.activeElement.matches('.bb-skip') && document.activeElement.getBoundingClientRect().top >= 0)) bad('keyboard', 'skip link is not first or not visible');
  await p.keyboard.press('Enter'); if (await p.evaluate(() => document.activeElement.id) !== 'main') bad('keyboard', 'skip link does not reach the page');
  await p.click('.bb-burger'); await p.waitForTimeout(500);
  for (let i = 0; i < 12; i++) { await p.keyboard.press('Tab'); if (await p.evaluate(() => document.activeElement !== document.body && !document.activeElement.closest('.bb-top'))) { bad('keyboard', 'focus leaves the open menu'); break; } }
  await p.keyboard.press('Escape'); await p.waitForTimeout(400); if (await p.getAttribute('.bb-burger', 'aria-expanded') !== 'false') bad('keyboard', 'Escape does not close the menu');
  await c.close(); }

// Contact form: errors are explained, one send only, thanks on the page, and nothing typed is lost if sending fails.
for (const reply of [200, 403, 500, 'offline']) { const c = await open({ viewport: { width: 390, height: 800 } }); const p = await c.newPage(); const seen = [];
  await c.route(base + '/never-sent', r => { const kind = r.request().resourceType(); seen.push(kind); return kind === 'document' ? r.fulfill({ status: 200, contentType: 'text/html', body: 'ordinary send' }) : reply === 'offline' ? r.abort() : r.fulfill({ status: reply, contentType: 'application/json', body: '{}' }); });
  await p.goto(base + '/contact/');
  if (!(await p.getAttribute('#contact-form', 'action')).startsWith('https://formspree.io/f/')) bad('contact', 'form address changed');
  await p.evaluate(u => { document.getElementById('contact-form').action = u; }, base + '/never-sent'); // the real address is never used
  if (await p.evaluate(() => { const g = document.getElementById('gotcha'); return g.value !== '' || g.getBoundingClientRect().right > 0 || g.tabIndex !== -1; })) bad('contact', 'spam trap can be reached');
  await p.click('#contact-form [type=submit]'); if (await p.locator('.bb-errors li').count() !== 3 || await p.evaluate(() => document.activeElement.id) !== 'form-errors') bad('contact', 'error list missing');
  await p.fill('#name', 'Test'); await p.fill('#email', 'nope'); await p.fill('#message', 'Test'); await p.click('#contact-form [type=submit]'); if (await p.locator('.bb-errors li').count() !== 1) bad('contact', 'bad email accepted');
  await p.fill('#email', 'test@example.com'); await p.evaluate(() => { const f = document.getElementById('contact-form'); f.requestSubmit(); f.requestSubmit(); }); await p.waitForTimeout(500);
  if (seen.filter(k => k !== 'document').length !== 1) bad('contact', `${reply}: tried to send ${seen}`);
  if (reply === 200) { if (!await p.locator('#form-sent').isVisible() || await p.locator('#contact-form').isVisible() || await p.evaluate(() => document.activeElement.id) !== 'sent-title') bad('contact', 'no thank-you message');
    const box = await p.locator('#sent-title').boundingBox(); if (!box || box.y < 0 || box.y > 700) bad('contact', 'thank-you is off screen');
    if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
    await p.click('.bb-again'); if (!await p.locator('#contact-form').isVisible() || await p.inputValue('#message') !== '') bad('contact', 'form not cleared'); }
  else if (reply === 403) { if (!seen.includes('document')) bad('contact', 'no ordinary send after a refusal'); }
  else if (await p.inputValue('#message') !== 'Test' || !(await p.textContent('#form-status')).includes('still here')) bad('contact', `${reply}: message lost`);
  await c.close(); }

// Motion runs when allowed, is absent when the visitor asks for less, and nothing stays hidden without scripts.
for (const reducedMotion of ['no-preference', 'reduce']) { const c = await open({ reducedMotion }); const p = await c.newPage(); await p.goto(base + '/projects/bathroom-vanity/');
  const n = await p.evaluate(() => document.getAnimations().filter(a => !(a instanceof CSSTransition)).length); if ((n > 0) !== (reducedMotion === 'no-preference')) bad('motion', `${reducedMotion}: ${n} animations`); console.log(`motion ${reducedMotion}: ${n} animations`); await c.close(); }
{ const c = await open({ javaScriptEnabled: false, reducedMotion: 'reduce' }); const p = await c.newPage(); for (const r of ['/', '/about/', '/projects/fence/']) { await p.goto(base + r); if (!await p.locator('h1').isVisible() || !await p.locator('main a').first().isVisible()) bad(r, 'hidden without scripts'); } await c.close(); }
await browser.close();

if (process.argv.includes('--lighthouse')) {
  const { default: lighthouse } = await import('lighthouse'); const { launch } = await import('chrome-launcher');
  const chrome = await launch({ chromePath: CHROME, chromeFlags: ['--headless=new', '--no-sandbox'] });
  for (const r of ['/', '/projects/', '/projects/bathroom-vanity/', '/about/', '/contact/']) {
    const { lhr } = await lighthouse(base + r, { port: chrome.port, logLevel: 'silent', blockedUrlPatterns: ['*googletagmanager*', '*accounts.google*'] });
    const s = k => Math.round((lhr.categories[k]?.score || 0) * 100), a = k => lhr.audits[k].displayValue;
    console.log(`lighthouse phone ${r} speed ${s('performance')} a11y ${s('accessibility')} practices ${s('best-practices')} seo ${s('seo')} | LCP ${a('largest-contentful-paint')} CLS ${a('cumulative-layout-shift')} weight ${a('total-byte-weight')}`);
  }
  chrome.kill();
}
console.log(`${routes.length} pages x ${sizes.length} sizes. Worst CLS ${worst[0].toFixed(3)} ${worst[1]}. Heaviest ${(heavy[0] / 1e6).toFixed(1)} MB ${heavy[1]}.`);
console.log(problems.length ? problems.length + ' problems:\n' + [...new Set(problems)].join('\n') : 'No problems found.');
process.exitCode = problems.length ? 1 : 0;
