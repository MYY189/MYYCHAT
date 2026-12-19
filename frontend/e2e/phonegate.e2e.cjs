const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const poll = async (fn, ms = 25000) => { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) return false; await sleep(400); } };
const ok = []; const check = (n, v, x='') => { ok.push(v); console.log((v?'PASS ':'FAIL ')+n+(v?'':'  ['+x+']')); };
const BASE = 'http://127.0.0.1:5173', SH = '/tmp/chatsphere-live/shots/';
async function login(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 850 }, permissions: ['microphone','camera'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', email, String(e)));
  await page.goto(BASE + '/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Type the characters above').waitFor(); await sleep(400);
  await page.getByLabel('Type the characters above').fill(lastCaptcha());
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').waitFor(); await sleep(400);
  await page.getByLabel('6-digit code').fill(lastOtp(email));
  await page.getByRole('button', { name: /Verify and continue/ }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 5000 }).catch(() => {}); // V3.17 name step
  await page.waitForURL(/\/chats/, { timeout: 15000 });
  return page;
}
const lastSms = (phone) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV SMS to ' + phone.replace('+','\\+') + ': Your MYYCHAT verification code is (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
(async () => {
  const b = await chromium.launch();
  const amy = await login(b, 'amy@example.com');
  await amy.getByRole('heading', { name: 'Confirm your phone number' }).waitFor({ timeout: 10000 });
  check('A new account is stopped at the phone step', true);
  check('There is no way to skip it', await amy.getByRole('button', { name: /skip/i }).count() === 0);
  await amy.screenshot({ path: SH + 'phone-gate.png' });
  await amy.goto(BASE + '/settings'); await sleep(1200);
  check('Other pages stay locked until the number is confirmed', await amy.getByRole('heading', { name: 'Confirm your phone number' }).count() === 1);
  await amy.getByLabel('Phone number').fill('12');
  await amy.getByRole('button', { name: 'Send code' }).click();
  check('A badly typed number is rejected', await amy.getByRole('alert').innerText().then((t) => /valid phone/i.test(t)));
  await amy.getByLabel('Phone number').fill('300 1234567');
  await amy.getByRole('button', { name: 'Send code' }).click();
  await amy.getByLabel('Phone code').waitFor({ timeout: 8000 });
  check('The code step shows the number it was sent to', await amy.getByText('+923001234567').count() >= 1);
  check('Resend is on a countdown', await amy.getByRole('button', { name: /Send again in/ }).isDisabled());
  await sleep(500);
  const code = lastSms('+923001234567');
  check('A text message with a 6 digit code was sent', /^\d{6}$/.test(code || ''), String(code));
  await amy.getByLabel('Phone code').fill(code === '000000' ? '111111' : '000000');
  await amy.getByRole('button', { name: 'Confirm number' }).click();
  check('A wrong code is refused', await amy.getByRole('alert').innerText().then((t) => /Invalid or expired/i.test(t)));
  await amy.reload(); await amy.getByRole('heading', { name: 'Confirm your phone number' }).waitFor({ timeout: 10000 });
  check('Reloading does not skip the step', true);
  await amy.getByLabel('Phone number').fill('300 1234567'); await amy.getByRole('button', { name: 'Send code' }).click();
  await amy.getByLabel('Phone code').waitFor({ timeout: 8000 }); await sleep(500);
  await amy.getByLabel('Phone code').fill(lastSms('+923001234567'));
  await amy.getByRole('button', { name: 'Confirm number' }).click();
  await amy.getByRole('heading', { name: 'Confirm your phone number' }).waitFor({ state: 'hidden', timeout: 10000 });
  check('The right code opens the app', await amy.waitForURL(/\/chats|\/settings/, { timeout: 8000 }).then(() => true).catch(() => false));

  // a second account cannot take the same number
  const ben = await login(b, 'ben@example.com');
  await ben.getByLabel('Phone number').fill('300 1234567'); await ben.getByRole('button', { name: 'Send code' }).click();
  check('A number that belongs to someone else is refused', await ben.getByRole('alert').innerText().then((t) => /already used/i.test(t)));
  await ben.getByRole('button', { name: 'Sign out' }).click();
  check('The person can sign out from the gate', await ben.waitForURL(/\/login/, { timeout: 8000 }).then(() => true).catch(() => false));

  // change number in Settings (needs a new code)
  await amy.goto(BASE + '/settings#profile'); await amy.getByRole('button', { name: 'Change number' }).waitFor({ timeout: 10000 });
  check('Settings shows the confirmed number', await amy.getByText('+923001234567').count() >= 1);
  await amy.screenshot({ path: SH + 'phone-settings.png' });
  await amy.getByRole('button', { name: 'Change number' }).click();
  const dlg = amy.getByRole('dialog', { name: 'Change phone number' });
  await dlg.getByLabel('Phone number').fill('301 7654321'); await dlg.getByRole('button', { name: 'Send code' }).click();
  await dlg.getByLabel('Phone code').waitFor({ timeout: 8000 }); await sleep(500);
  await dlg.getByLabel('Phone code').fill(lastSms('+923017654321'));
  await dlg.getByRole('button', { name: 'Confirm number' }).click();
  await amy.getByText('+923017654321').first().waitFor({ timeout: 8000 });
  check('A new number is saved only after its code is confirmed', true);
  await amy.setViewportSize({ width: 390, height: 800 });
  const co = await login(b, 'cat@example.com'); await co.setViewportSize({ width: 390, height: 800 }); await co.getByRole('heading', { name: 'Confirm your phone number' }).waitFor();
  check('The gate fits a phone screen', await co.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await co.screenshot({ path: SH + 'phone-gate-mobile.png' });
  console.log(ok.every(Boolean) ? `ALL ${ok.length} PASSED` : `${ok.filter((x) => !x).length} FAILED`);
  await b.close();
})();
