const { chromium } = require('playwright');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const res = []; const check = (n, ok, x='') => { res.push(ok); console.log((ok?'PASS ':'FAIL ')+n+(ok?'':'  ['+x+']')); };
const SH = '/tmp/chatsphere-live/shots/';
async function login(page, email) {
  await page.goto('http://127.0.0.1:5173/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Type the characters above').waitFor(); await sleep(500);
  await page.getByLabel('Type the characters above').fill(lastCaptcha());
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').waitFor(); await sleep(500);
  await page.getByLabel('6-digit code').fill(lastOtp(email));
  await page.getByRole('button', { name: /Verify and continue/ }).click();
  await page.waitForURL(/\/chats/, { timeout: 15000 });
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 3000 }).catch(() => {}); // V3.17 name step
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 2500 }).catch(() => {}); await page.getByRole('button', { name: 'Skip for now' }).click({ timeout: 4000 }).catch(() => {});
}
(async () => {
  const b = await chromium.launch();
  const mk = async (geo) => { const c = await b.newContext({ viewport: { width: 375, height: 740 }, ...(geo ? { permissions: ['geolocation'], geolocation: { latitude: 48.8584, longitude: 2.2945, accuracy: 20 } } : {}) }); const p = await c.newPage(); p.on('pageerror', e => console.log('PAGEERROR', String(e))); return [c, p]; };
  const [, B] = await mk(false); const [aCtx, A] = await mk(true);
  await login(B, 'lbob@example.com'); await login(A, 'lalice@example.com');
  await A.goto('http://127.0.0.1:5173/contacts'); await sleep(1500);
  await A.getByRole('button', { name: /Find people/ }).first().click({ timeout: 10000 });
  await A.getByRole('tab', { name: 'Email' }).click();
  await A.getByPlaceholder('name@example.com').fill('lbob@example.com');
  await A.getByRole('button', { name: 'Search', exact: true }).click();
  await A.getByRole('button', { name: 'Add contact' }).click();
  await A.getByText('✓ In contacts').waitFor({ timeout: 8000 });
  await A.keyboard.press('Escape'); await sleep(300);
  await A.getByRole('button', { name: /^Message / }).first().click();
  await A.waitForURL(/\/chats\/\d+/);
  await A.getByLabel('Message', { exact: true }).fill('hi'); await A.keyboard.press('Enter'); await sleep(800);
  await B.goto(A.url()); await sleep(2500);

  // A shares live for 1 hour
  await A.getByRole('button', { name: /Attach/ }).first().click();
  await A.getByRole('menuitem', { name: 'Location' }).click();
  await A.getByText('Your current location').waitFor({ timeout: 15000 });
  check('Duration control offers 15 min / 1 hour / 8 hours', await A.locator('.loc-seg button').allInnerTexts().then((t) => t.join('|') === '15 minutes|1 hour|8 hours'));
  await A.locator('.loc-seg button', { hasText: '1 hour' }).click();
  await A.getByLabel('Add a caption (optional)').fill('Eiffel');
  await A.screenshot({ path: SH + 'loc-dialog-375.png' });
  await A.getByRole('button', { name: /Share live location · 1 hour/ }).click();
  await B.locator('.card-loc').first().waitFor({ timeout: 15000 }).catch(async (e) => { await A.screenshot({ path: SH + 'dbgA.png' }); await B.screenshot({ path: SH + 'dbgB.png' }); console.log('A:', (await A.locator('body').innerText()).slice(0,300)); throw e; });
  check('B sees the live location card', await B.locator('.card-loc').count() > 0);
  check('A sees the sharing banner', await A.getByTestId('live-banner').isVisible());
  await B.locator('.loc-map').first().click();
  await B.locator('.loc-viewer').waitFor();
  await B.locator('.lm-map, .lv-fallback').first().waitFor({ timeout: 15000 });
  check('Viewer shows "last updated"', await B.getByText(/Last updated/).count() > 0);
  const hasMap = await B.locator('.leaflet-container').count();
  console.log('INFO leaflet map mounted:', hasMap > 0, '(no tiles offline falls back to pin)');
  const pos = async () => B.locator('.lm-pin').first().evaluate((e) => e.style.transform).catch(() => null);
  const p1 = await pos();
  await B.screenshot({ path: SH + 'loc-viewer-375.png' });
  // A moves
  await aCtx.setGeolocation({ latitude: 48.8606, longitude: 2.3376, accuracy: 15 });
  let moved = false;
  for (let i = 0; i < 14 && !moved; i++) { await sleep(3000); const t = await B.getByText(/Last updated just now|Last updated \d+s ago/).first().innerText().catch(() => ''); const p2 = await pos(); moved = hasMap ? (p2 && p2 !== p1) : /Last updated just now/.test(t); }
  check('B sees the update arrive after A moves', moved, 'p1=' + p1);
  await B.keyboard.press('Escape');
  // A stops
  await A.getByRole('button', { name: 'Stop', exact: true }).click();
  await B.getByText('Live location ended').first().waitFor({ timeout: 15000 }).then(() => check('B sees Live location ended', true)).catch(() => check('B sees Live location ended', false));
  check('Banner disappears for A', await A.getByTestId('live-banner').count() === 0);
  await B.screenshot({ path: SH + 'loc-ended-375.png' });
  await A.screenshot({ path: SH + 'loc-a-375.png' });
  console.log(`\n${res.filter(Boolean).length}/${res.length} passed`);
  await b.close(); process.exit(res.every(Boolean) ? 0 : 1);
})().catch((e) => { console.log('SCRIPT ERROR', e.message.split('\n').slice(0,3).join(' | ')); process.exit(2); });
