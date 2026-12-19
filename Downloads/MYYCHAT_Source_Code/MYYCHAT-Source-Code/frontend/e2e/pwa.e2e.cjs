const { chromium } = require('playwright');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = []; const check = (n, v, x='') => { ok.push(v); console.log((v?'PASS ':'FAIL ')+n+(v?'':'  ['+x+']')); };
const URL = 'http://127.0.0.1:4173', SH = '/tmp/chatsphere-live/shots/';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', String(e)));
  await page.goto(URL + '/login'); await sleep(2500);

  const link = await page.evaluate(() => document.querySelector('link[rel=manifest]')?.href);
  check('Page links a web app manifest', /manifest\.webmanifest$/.test(link || ''), link);
  const man = await (await page.request.get(URL + '/manifest.webmanifest')).json();
  check('Manifest has name, standalone display and start URL', man.name && man.display === 'standalone' && man.start_url === '/chats' && man.short_name === 'MYYCHAT');
  const sizes = man.icons.map((i) => i.sizes + ':' + i.purpose).join(' ');
  check('Manifest has 192, 512 and maskable icons', /192x192:any/.test(sizes) && /512x512:any/.test(sizes) && /512x512:maskable/.test(sizes), sizes);
  let allIcons = true; for (const i of man.icons) { const r = await page.request.get(URL + i.src); if (r.status() !== 200 || !/image\/png/.test(r.headers()['content-type'])) allIcons = false; }
  check('All icons load as PNG', allIcons);

  const cdp = await ctx.newCDPSession(page);
  const inst = await cdp.send('Page.getInstallabilityErrors');
  check('Chrome reports no installability problems', inst.installabilityErrors.length === 0, JSON.stringify(inst.installabilityErrors));

  await page.evaluate(() => navigator.serviceWorker.ready); 
  check('Service worker is active', await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated'));
  await page.reload(); await sleep(1500);
  check('Service worker controls the page after reload', await page.evaluate(() => !!navigator.serviceWorker.controller));

  // log in once so private API calls have happened, then check nothing private was cached
  await page.evaluate(() => fetch('/api/auth/config/').then((r) => r.json()));
  const cached = await page.evaluate(async () => { const out = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname); return out; });
  check('Nothing from /api, /media or /ws is stored', !cached.some((p) => /^\/(api|media|ws)\//.test(p)), cached.join(','));
  check('App shell and built files are stored', cached.includes('/') && cached.some((p) => p.startsWith('/assets/')), cached.join(','));

  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' }); await sleep(2000);
  const txt = await page.locator('body').innerText();
  check('Offline, the app window still opens (no browser error page)', !/ERR_INTERNET_DISCONNECTED|No internet/i.test(txt) && (await page.locator('#root *').count()) > 3, txt.slice(0, 80));
  await page.screenshot({ path: SH + 'pwa-offline.png' });
  await ctx.setOffline(false);

  // standalone look
  const s = await b.newContext({ viewport: { width: 400, height: 800 } });
  const sp = await s.newPage(); await sp.goto(URL + '/login'); await sleep(1500);
  console.log(ok.filter(Boolean).length + '/' + ok.length + ' checks passed');
  await b.close(); process.exit(ok.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
