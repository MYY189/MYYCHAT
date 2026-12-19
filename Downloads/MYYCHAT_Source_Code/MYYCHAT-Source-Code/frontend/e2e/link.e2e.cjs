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
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 3000 }).catch(() => {}); // V3.17 name step
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 2500 }).catch(() => {}); await page.getByRole('button', { name: 'Skip for now' }).click({ timeout: 4000 }).catch(() => {});
}
(async () => {
  const b = await chromium.launch();
  const mk = async () => { const c = await b.newContext({ viewport: { width: 375, height: 740 } }); const p = await c.newPage(); p.on('pageerror', e => console.log('PAGEERROR', String(e))); return p; };
  const alice = await mk(), dev1 = await mk(), dev2 = await mk();
  await login(dev1, 'lbob@example.com'); await login(alice, 'lalice@example.com');
  await alice.goto('http://127.0.0.1:5173/contacts'); await sleep(1500);
  await alice.getByRole('button', { name: /Find people/ }).first().click({ timeout: 10000 });
  await alice.getByRole('tab', { name: 'Email' }).click();
  await alice.getByPlaceholder('name@example.com').fill('lbob@example.com');
  await alice.getByRole('button', { name: 'Search', exact: true }).click();
  await alice.getByRole('button', { name: 'Add contact' }).click();
  await alice.getByText('✓ In contacts').waitFor({ timeout: 8000 });
  await alice.keyboard.press('Escape'); await sleep(300);
  await alice.getByRole('button', { name: /^Message / }).first().click();
  await alice.waitForURL(/\/chats\/\d+/);
  await alice.getByLabel('Message', { exact: true }).fill('secret hello 42'); await alice.keyboard.press('Enter'); await sleep(1000);
  const chatUrl = alice.url();
  await dev1.goto(chatUrl); await sleep(2000);
  check('device 1 reads the message', await dev1.getByText('secret hello 42').count() > 0);

  // device 2: Login > Link with QR code
  await dev2.goto('http://127.0.0.1:5173/login');
  await dev2.getByRole('button', { name: 'Link with QR code' }).click();
  await dev2.locator('svg.qr').waitFor();
  await dev2.locator('details.link-fallback summary').click();
  const payload = (await dev2.getByTestId('link-payload').innerText()).trim();
  check('payload has myy-link format', /^myy-link:[\w-]+:[A-Za-z0-9+/]{43}=$/.test(payload), payload);
  await dev2.screenshot({ path: '/tmp/chatsphere-live/shots/link-new-375.png' });

  // device 1: Settings > Linked devices > Link a device
  await dev1.goto('http://127.0.0.1:5173/settings'); await sleep(1000);
  await dev1.getByRole('button', { name: /Linked devices/ }).click();
  await dev1.getByRole('button', { name: /Link a device/ }).click();
  await dev1.getByLabel('Or paste the code').fill('garbage');
  await dev1.getByRole('button', { name: 'Continue' }).click();
  check('bad code is refused', await dev1.getByText(/not a MYYCHAT link code/).count() > 0);
  await dev1.screenshot({ path: '/tmp/chatsphere-live/shots/link-scan-375.png' });
  await dev1.getByLabel('Or paste the code').fill(payload);
  await dev1.getByRole('button', { name: 'Continue' }).click();
  await dev1.getByText(/to your account\?/).waitFor({ timeout: 8000 });
  check('confirmation shows the new device label', await dev1.locator('.link-label').count() > 0);
  await dev1.screenshot({ path: '/tmp/chatsphere-live/shots/link-confirm-375.png' });
  await dev1.getByRole('button', { name: 'Link this device' }).click();
  await dev1.getByText('Device approved').waitFor({ timeout: 8000 });

  await dev2.waitForURL(/\/chats/, { timeout: 20000 });
  check('device 2 signed in without passphrase', true);
  await dev2.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 3000 }).catch(() => {}); // V3.17 name step
  await dev2.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 2500 }).catch(() => {}); await dev2.getByRole('button', { name: 'Skip for now' }).click({ timeout: 3000 }).catch(() => {});
  await dev2.goto(chatUrl); await sleep(3000);
  check('device 2 decrypts the existing message', await dev2.getByText('secret hello 42').count() > 0);
  check('device 2 did not hit the passphrase restore screen', await dev2.getByText(/passphrase/i).count() === 0);
  const same = await dev2.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('chatsphere.sk.')).length);
  check('key stored locally on device 2', same === 1);
  // code is single use
  const r = await dev2.evaluate(async (p) => { const code = p.split(':')[1]; const x = await fetch('/api/auth/link/' + code + '/?secret=x'); return x.status; }, payload);
  check('used code is gone', r === 404);
  await dev1.getByRole('button', { name: 'Close' }).click().catch(() => {});
  console.log(`\n${res.filter(Boolean).length}/${res.length} passed`);
  await b.close(); process.exit(res.every(Boolean) ? 0 : 1);
})().catch((e) => { console.log('SCRIPT ERROR', e.message.split('\n').slice(0,3).join(' | ')); process.exit(2); });
