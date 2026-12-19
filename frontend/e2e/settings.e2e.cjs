const { chromium } = require('playwright');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const res = []; const check = (n, ok, x='') => { res.push(ok); console.log((ok?'PASS ':'FAIL ')+n+(ok?'':'  ['+x+']')); };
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
}
const SHOTS = '/tmp/chatsphere-live/shots'; fs.mkdirSync(SHOTS, { recursive: true });
async function go(p, url) {
  await p.goto(url); await sleep(700);
  const nk = p.getByRole('button', { name: /Start with a new key/ });
  if (await nk.isVisible().catch(() => false)) {
    await nk.click(); await sleep(400);
    await p.locator('.dialog .btn-danger, .btn-danger').first().click().catch(() => {});
    await sleep(1200);
  }
  await p.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 3000 }).catch(() => {}); // V3.17 name step
  await p.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 2500 }).catch(() => {}); await p.getByRole('button', { name: 'Skip for now' }).click({ timeout: 2500 }).catch(() => {});
  await sleep(300);
}
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('PAGEERROR', String(e)));
  await login(p, 'settings@example.com');
  await go(p, 'http://127.0.0.1:5173/settings'); await sleep(800);
  const trig = p.locator('button.st-trigger');
  check('8 section headings', (await trig.count()) === 8);
  const expanded = async () => p.locator('button.st-trigger[aria-expanded="true"]').count();
  check('all collapsed initially', (await expanded()) === 0);
  check('collapsed content not reachable', !(await p.getByLabel('Name', { exact: true }).isVisible()));
  await p.getByRole('button', { name: /^Privacy/ }).click(); await sleep(500);
  check('Privacy opens alone', (await expanded()) === 1 && (await p.locator('#privacy-btn').getAttribute('aria-expanded')) === 'true');
  check('hash is #privacy', p.url().endsWith('#privacy'));
  check('privacy content visible', await p.getByText('Read receipts', { exact: true }).isVisible());
  await p.getByRole('button', { name: /^Install the app/ }).click(); await sleep(500);
  check('another closes the previous', (await expanded()) === 1 && (await p.locator('#privacy-btn').getAttribute('aria-expanded')) === 'false');
  await p.locator('#install-btn').focus(); await p.keyboard.press('Enter'); await sleep(400);
  check('keyboard toggles closed', (await expanded()) === 0);
  await go(p, 'http://127.0.0.1:5173/settings#appearance'); await sleep(900);
  check('deep link #appearance opens it', (await p.locator('#appearance-btn').getAttribute('aria-expanded')) === 'true' && (await expanded()) === 1);
  check('only the Modern template remains (no template picker)', (await p.getByRole('radiogroup', { name: 'Design template' }).count()) === 0 && (await p.evaluate(() => document.documentElement.getAttribute('data-template'))) === 'modern');
  check('16 colour palettes offered', (await p.getByRole('radiogroup', { name: 'Colour palette' }).getByRole('radio').count()) === 16);
  await p.getByRole('radio', { name: /^Teal/ }).click(); await sleep(300);
  check('palette change applies', (await p.evaluate(() => document.documentElement.getAttribute('data-palette'))) === 'teal');
  await p.getByRole('radio', { name: /^Indigo/ }).click();
  await p.locator('#appearance-btn').click(); await sleep(400);
  await p.locator('#profile-btn').click(); await sleep(500);
  const nm = 'Setty ' + Date.now() % 10000;
  await p.getByLabel('Name', { exact: true }).fill(nm);
  await p.getByRole('button', { name: 'Save profile' }).click();
  await p.getByText('Profile saved').waitFor({ timeout: 5000 }).catch(() => {});
  await go(p, 'http://127.0.0.1:5173/settings#profile'); await sleep(500);
  check('profile name saved (summary card)', (await p.locator('.st-me-name').innerText()) === nm);
  check('reload keeps #profile open', (await p.locator('#profile-btn').getAttribute('aria-expanded')) === 'true');
  check('Log out row present', await p.locator('button.st-logout').isVisible());
  for (const [w, h] of [[1280, 900], [375, 740]]) for (const th of ['light', 'dark']) {
    await p.setViewportSize({ width: w, height: h });
    await p.evaluate((t) => { localStorage.setItem('chatsphere.theme', t); document.documentElement.setAttribute('data-theme', t); }, th);
    await go(p, 'http://127.0.0.1:5173/settings'); await sleep(600);
    await p.screenshot({ path: `${SHOTS}/settings-${w}-${th}-closed.png`, fullPage: false });
    await go(p, 'http://127.0.0.1:5173/settings#appearance'); await sleep(900);
    await p.screenshot({ path: `${SHOTS}/settings-${w}-${th}-open.png` });
    const ov = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth || document.querySelector('.page').scrollWidth > innerWidth);
    check(`no horizontal overflow ${w} ${th}`, !ov);
  }
  await p.setViewportSize({ width: 320, height: 640 }); await go(p, 'http://127.0.0.1:5173/settings#profile'); await sleep(800);
  check('no horizontal overflow 320', !(await p.evaluate(() => document.querySelector('.page').scrollWidth > innerWidth)));
  console.log(`\n${res.filter(Boolean).length}/${res.length} passed`);
  await b.close(); process.exit(res.every(Boolean) ? 0 : 1);
})().catch((e) => { console.log('SCRIPT ERROR', e.message.split('\n').slice(0,3).join(' | ')); process.exit(2); });
