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

const SCREENS = ['/chats','/spaces','/feed','/meetings','/calls','/notes','/notifications','/contacts','/ai','/settings'];
(async () => {
  const tag = process.argv[2] || 'before';
  const b = await chromium.launch();
  const { page: A } = await login(b, 'alice@example.com');
  const { page: B } = await login(b, 'bob@example.com');
  execSync(`cd ../backend && python manage.py shell -c "
from accounts.models import User, Contact
from chat.services import get_or_create_direct
a=User.objects.get(email='alice@example.com'); a.name='Alice'; a.save()
b=User.objects.get(email='bob@example.com'); b.name='Bob'; b.save()
Contact.objects.get_or_create(owner=a,contact=b); Contact.objects.get_or_create(owner=b,contact=a)
get_or_create_direct(a,b)
" 2>&1 | tail -1`);
  await A.goto(BASE + '/chats'); await B.goto(BASE + '/chats'); await sleep(2500);
  await A.getByText('Bob', { exact: true }).first().click();
  await B.getByText('Alice', { exact: true }).first().click(); await sleep(800);
  const say = async (p, t) => { await p.locator('textarea').first().fill(t); await p.keyboard.press('Enter'); await sleep(500); };
  await say(A, 'Hey Bob, are we still meeting at 5?'); await say(B, 'Yes! I will bring the slides.'); await say(A, 'Perfect, see you then 👍'); await say(B, 'Also, check the doc I sent earlier.'); await sleep(1000);
  await A.getByRole('button', { name: 'React', exact: true }).first().click({ force: true }).catch(() => {});
  await A.keyboard.press('Escape');
  for (const [mode, vp] of [['light',{width:1280,height:800}],['dark',{width:1280,height:800}],['phone',{width:390,height:800}]]) {
    await A.setViewportSize(vp);
    await A.evaluate((m) => { localStorage.setItem('chatsphere.theme', m === 'dark' ? 'dark' : 'light'); }, mode);
    for (const s of SCREENS) { await A.goto(BASE + s); await sleep(1200); await A.screenshot({ path: `${SH}${tag}-${mode}-${s.slice(1)}.png` }); }
    await A.goto(BASE + '/chats'); await sleep(1500); await A.getByText('Bob', { exact: true }).first().click().catch(() => {}); await sleep(900);
    await A.screenshot({ path: `${SH}${tag}-${mode}-chat.png` });
  }
  await A.goto(BASE + '/login'); await sleep(300);
  await b.close();
})();
