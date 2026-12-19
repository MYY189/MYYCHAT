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
  const { page: B } = await login(b, 'bob@example.com');
  execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import User, Contact
from chat.services import get_or_create_direct
a=User.objects.get(email='alice@example.com'); a.name='Alice'; a.save()
b=User.objects.get(email='bob@example.com'); b.name='Bob'; b.save()
Contact.objects.get_or_create(owner=a,contact=b); Contact.objects.get_or_create(owner=b,contact=a)
get_or_create_direct(a,b)
" 2>&1 | tail -1`);
  let reqs=0; A.on('request', r => { if (/\/api\//.test(r.url())) { reqs++; } });
  // Alice has NO live socket, like PythonAnywhere
  await A.addInitScript(() => {
    window.WebSocket = class { constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 3; this.onerror && this.onerror(new Event('error')); this.onclose && this.onclose(new CloseEvent('close', { code: 1006 })); }, 50); } send() {} close() {} addEventListener() {} removeEventListener() {} };
    window.WebSocket.OPEN = 1; window.WebSocket.CONNECTING = 0; window.WebSocket.CLOSED = 3; window.WebSocket.CLOSING = 2;
  });
  await A.goto(BASE + '/chats'); await B.goto(BASE + '/chats'); await sleep(2500);
  await A.getByText('Bob', { exact: true }).first().click();
  await B.getByText('Alice', { exact: true }).first().click(); await sleep(800);
  await B.locator('textarea').first().fill('hello without sockets'); await B.keyboard.press('Enter');
  const got = await A.getByText('hello without sockets').first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
  check('A message arrives without a live socket (polling)', got);
  // a notification created on the server shows up as a card + badge
  execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import User
from notifications.services import notify
a=User.objects.get(email='alice@example.com'); b=User.objects.get(email='bob@example.com')
notify(a,'mention','Bob mentioned you','see this',link='/chats',actor=b)
" 2>&1 | tail -1`);
  const toast = await A.locator('.toast-info', { hasText: 'Bob mentioned you' }).waitFor({ timeout: 40000 }).then(() => true).catch(() => false);
  check('A notification shows as a card without a live socket', toast);
  await A.screenshot({ path: SH + 'notif-poll.png' });
  await b.close();
  process.exit(ok.every(Boolean) ? 0 : 1);
})();
