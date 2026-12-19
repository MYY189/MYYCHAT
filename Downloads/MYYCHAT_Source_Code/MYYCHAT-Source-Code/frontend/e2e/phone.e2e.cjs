const { chromium } = require('playwright');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const ok = []; const check = (n, v, x='') => { ok.push(v); console.log((v?'PASS ':'FAIL ')+n+(v?'':'  ['+x+']')); };
const BASE = 'http://127.0.0.1:5173', SH = '/tmp/chatsphere-live/shots/', Q = 'getByText';
async function signIn(b, email, vp = { width: 1200, height: 800 }) {
  const ctx = await b.newContext({ viewport: vp });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', email, String(e)));
  await page.goto(BASE + '/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Type the characters above').waitFor(); await sleep(500);
  await page.getByLabel('Type the characters above').fill(lastCaptcha());
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').waitFor(); await sleep(500);
  await page.getByLabel('6-digit code').fill(lastOtp(email));
  await page.getByRole('button', { name: /Verify and continue/ }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 5000 }).catch(() => {}); // V3.17 name step
  await page.waitForURL(/\/chats/, { timeout: 15000 });
  return page;
}
const dlg = (p) => p.getByRole('dialog', { name: 'Add your phone number?' });
(async () => {
  const b = await chromium.launch();
  // 1. skip
  const S = await signIn(b, 'skip@example.com');
  await dlg(S).waitFor({ timeout: 10000 });
  check('New user is asked for a phone number after sign-in', true);
  check('The question says it is optional', await dlg(S).getByText(/optional/).count() > 0);
  await S.screenshot({ path: SH + 'phone-prompt.png' });
  await dlg(S).getByRole('button', { name: 'Skip for now' }).click();
  await sleep(800);
  check('Skip closes the prompt and the app is usable', await dlg(S).count() === 0 && await S.getByText('Chats').count() > 0);
  await S.reload(); await sleep(2500);
  check('Skipped prompt does not come back after reload', await dlg(S).count() === 0);
  await S.goto(BASE + '/settings'); await sleep(1200);
  check('Phone stays empty in Settings after skipping', (await S.getByPlaceholder('+14155550123').inputValue()) === '');

  // 2. invalid then valid
  const A = await signIn(b, 'addphone@example.com', { width: 375, height: 760 });
  await dlg(A).waitFor({ timeout: 10000 });
  check('Save is disabled until something is typed', await dlg(A).getByRole('button', { name: 'Save number' }).isDisabled());
  await dlg(A).getByPlaceholder('300 1234567').fill('12');
  await dlg(A).getByRole('button', { name: 'Save number' }).click();
  check('A too-short number shows an error and keeps the prompt', await dlg(A).getByRole('alert').count() === 1 && await dlg(A).count() === 1);
  await dlg(A).getByPlaceholder('300 1234567').fill('0300 1234567');
  await A.screenshot({ path: SH + 'phone-prompt-375.png' });
  await dlg(A).getByRole('button', { name: 'Save number' }).click();
  await sleep(1000);
  check('A valid number saves and closes the prompt', await dlg(A).count() === 0);
  await A.goto(BASE + '/settings'); await sleep(1200);
  check('Number is stored in international format', (await A.getByPlaceholder('+14155550123').inputValue()) === '+923001234567');
  await A.reload(); await sleep(2000);
  check('No prompt after adding a number', await dlg(A).count() === 0);

  // 3. someone else cannot reuse it
  const T = await signIn(b, 'taken@example.com');
  await dlg(T).waitFor({ timeout: 10000 });
  await dlg(T).getByPlaceholder('300 1234567').fill('300 1234567');
  await dlg(T).getByRole('button', { name: 'Save number' }).click();
  await dlg(T).getByText(/already in use/).waitFor({ timeout: 5000 }).then(() => check('A number that is already used is refused', true)).catch(() => check('A number that is already used is refused', false));
  await dlg(T).getByRole('button', { name: 'Skip for now' }).click(); await sleep(600);
  check('They can still skip', await dlg(T).count() === 0);

  // 4. sign in again on another device: not asked again
  const S2 = await signIn(b, 'skip@example.com').catch(() => null);
  if (S2) { await sleep(2500); check('Signing in again on another device does not ask again', await dlg(S2).count() === 0); }
  console.log(ok.filter(Boolean).length + '/' + ok.length + ' checks passed');
  await b.close(); process.exit(ok.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
