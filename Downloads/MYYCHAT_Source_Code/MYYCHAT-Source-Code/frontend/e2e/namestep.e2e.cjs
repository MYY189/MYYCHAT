const { chromium } = require('playwright');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const res = []; const check = (n, ok, x='') => { res.push(ok); console.log((ok?'PASS ':'FAIL ')+n+(ok?'':'  ['+x+']')); };
async function toOtp(page, email) {
  await page.goto('http://127.0.0.1:5173/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Type the characters above').waitFor(); await sleep(500);
  await page.getByLabel('Type the characters above').fill(lastCaptcha());
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').waitFor(); await sleep(500);
  await page.getByLabel('6-digit code').fill(lastOtp(email));
  await page.getByRole('button', { name: /Verify and continue/ }).click();
}
(async () => {
  const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 390, height: 800 } }); const p = await c.newPage();
  await toOtp(p, 'namestep@example.com');
  await p.getByLabel('Your name', { exact: true }).waitFor({ timeout: 15000 });
  check('New account is asked for a name after the code', true);
  await p.getByLabel('Your name', { exact: true }).fill('Zara Khan'); await p.getByRole('button', { name: 'Continue', exact: true }).click();
  await p.getByRole('button', { name: 'Skip for now' }).click({ timeout: 6000 }).catch(() => {});
  await p.waitForURL(/\/chats/); await sleep(800);
  check('Name step does not return on reload', await p.getByLabel('Your name', { exact: true }).count() === 0 && (await p.reload(), await sleep(1500), await p.getByLabel('Your name', { exact: true }).count() === 0));
  await p.evaluate(() => fetch('/api/auth/logout/', { method: 'POST' }).catch(() => {})); await c.clearCookies(); await p.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await toOtp(p, 'namestep@example.com');
  await p.getByLabel('Your name', { exact: true }).waitFor({ timeout: 15000 });
  check('Returning sign-in shows the name step prefilled', (await p.getByLabel('Your name', { exact: true }).inputValue()) === 'Zara Khan');
  await p.getByLabel('Your name', { exact: true }).fill('Zara K.'); await p.getByRole('button', { name: 'Continue', exact: true }).click();
  await p.waitForURL(/\/chats/); await sleep(800);
  await c.clearCookies(); await p.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await toOtp(p, 'namestep@example.com');
  await p.getByLabel('Your name', { exact: true }).waitFor({ timeout: 15000 });
  check('Changed name is saved', (await p.getByLabel('Your name', { exact: true }).inputValue()) === 'Zara K.');
  await b.close(); console.log(res.every(Boolean) ? `ALL ${res.length} PASSED` : 'SOME FAILED');
})();
