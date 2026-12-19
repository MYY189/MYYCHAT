const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const ok = []; const check = (n, v, x='') => { ok.push(v); console.log((v?'PASS ':'FAIL ')+n+(v?'':'  ['+x+']')); };
const BASE = 'http://127.0.0.1:5173', M = '/tmp/chatsphere-live/media/', SH = '/tmp/chatsphere-live/shots/';

async function login(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 850 }, permissions: ['geolocation'], geolocation: { latitude: 31.52, longitude: 74.35, accuracy: 20 } });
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
  await page.waitForURL(/\/chats/, { timeout: 15000 });
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 3000 }).catch(() => {}); // V3.17 name step
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 2500 }).catch(() => {}); await page.getByRole('button', { name: 'Skip for now' }).click({ timeout: 4000 }).catch(() => {});
  return { page, ctx };
}




(async () => {
  const b = await chromium.launch();
  const { page: A } = await login(b, 'alice@example.com');
  execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import User
a=User.objects.get(email='alice@example.com'); a.name='Alice'; a.save()
" 2>&1 | tail -1`);
  await A.goto(BASE + '/spaces'); await sleep(1500);
  await A.getByRole('button', { name: 'New community', exact: true }).click();
  await A.getByRole('textbox', { name: 'Name' }).fill('Poll Lab');
  await A.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForURL(/\/spaces\/\d+/, { timeout: 8000 });
  await A.getByRole('button', { name: 'Add poll', exact: true }).click();
  await A.getByText('Create a poll').waitFor({ timeout: 5000 });
  const send = A.locator('[class*=dialog], [role=dialog]').last().getByRole('button', { name: 'Add poll', exact: true });
  check('Add poll is off at the start', await send.isDisabled());
  await A.getByLabel('Option 1').fill('Pizza');
  await A.getByLabel('Option 2').fill('pizza');
  await sleep(200);
  check('Duplicate option warns as you type', await A.getByText(/Same as option 1/).count() === 1);
  check('A reason is shown while the button is off', await A.locator('.poll-hint').count() === 1);
  await A.getByLabel('Option 2').fill('x'.repeat(95));
  await sleep(200);
  check('Too-long option warns instead of being cut off', await A.getByText(/Too long/).count() === 1);
  await A.getByLabel('Option 2').fill('Pasta');
  await A.getByLabel('Question').fill('');
  await A.getByLabel('Question').focus(); await A.getByLabel('Option 1').focus();
  await sleep(200);
  check('Empty question warns after leaving the field', await A.getByText(/Write the question/).count() === 1);
  await A.screenshot({ path: SH + 'poll-warn.png' });
  await A.getByLabel('Question').fill('Lunch?');
  await sleep(200);
  check('Button turns on when everything is valid', await send.isEnabled() && await A.locator('.form-warn').count() === 0);
  await b.close();
  process.exit(ok.every(Boolean) ? 0 : 1);
})();
