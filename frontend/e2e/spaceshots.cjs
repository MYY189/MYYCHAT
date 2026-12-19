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
  const tag = process.argv[2] || 'sp';
  const b = await chromium.launch();
  const { page: A } = await login(b, 'alice@example.com');
  const { page: B } = await login(b, 'bob@example.com');
  execSync(`cd ../backend && python manage.py shell -c "
from accounts.models import User, Contact
for e in ['alice','bob']:
    u=User.objects.get(email=e+'@example.com'); u.name=e.capitalize(); u.save()
a=User.objects.get(email='alice@example.com'); b=User.objects.get(email='bob@example.com')
Contact.objects.get_or_create(owner=a,contact=b)
" 2>&1 | tail -1`);
  await A.goto(BASE + '/spaces'); await sleep(1500);
  await A.getByRole('button', { name: 'New community', exact: true }).click();
  await A.getByRole('textbox', { name: 'Name' }).fill('Web Lab Batch 24');
  await A.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForURL(/\/spaces\/\d+/, { timeout: 8000 });
  for (const t of ['Welcome to the batch! Please read the pinned rules.', 'Lab session moved to Monday 10:00 in Room B2.', 'Quiz on Thursday. Chapters 4 and 5 only.']) { await A.getByLabel('Write a post').fill(t); await A.getByRole('button', { name: 'Post', exact: true }).click(); await sleep(700); }
  await A.goto(BASE + '/spaces'); await sleep(1000);
  await A.getByRole('button', { name: 'New channel', exact: true }).click();
  await A.getByRole('textbox', { name: 'Name' }).fill('Campus News');
  await A.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForURL(/\/spaces\/\d+/, { timeout: 8000 });
  await A.getByLabel('Write a post').fill('Library open until midnight during exams.'); await A.getByRole('button', { name: 'Post', exact: true }).click(); await sleep(900);
  for (const [mode, vp] of [['light',{width:1280,height:800}],['dark',{width:1280,height:800}],['phone',{width:390,height:800}]]) {
    await A.setViewportSize(vp);
    await A.evaluate((m) => { localStorage.setItem('chatsphere.theme', m === 'dark' ? 'dark' : 'light'); }, mode);
    await A.goto(BASE + '/spaces'); await sleep(1200); await A.screenshot({ path: `${SH}${tag}-${mode}-list.png` });
    await A.locator('.row-item').first().click().catch(() => {}); await sleep(1200); await A.screenshot({ path: `${SH}${tag}-${mode}-view.png` });
    if (mode === 'light') { await A.getByRole('button', { name: 'Manage' }).click().catch(() => {}); await sleep(900); await A.screenshot({ path: `${SH}${tag}-light-manage.png` }); await A.keyboard.press('Escape'); }
  }
  await A.setViewportSize({ width: 1280, height: 800 }); await A.goto(BASE + '/spaces'); await sleep(800);
  await A.getByRole('button', { name: 'New community', exact: true }).click(); await sleep(600); await A.screenshot({ path: `${SH}${tag}-light-create.png` });
  await A.keyboard.press('Escape'); await A.getByRole('button', { name: 'Find channels' }).first().click().catch(() => {}); await sleep(900); await A.screenshot({ path: `${SH}${tag}-light-discover.png` });
  await b.close();
})();
