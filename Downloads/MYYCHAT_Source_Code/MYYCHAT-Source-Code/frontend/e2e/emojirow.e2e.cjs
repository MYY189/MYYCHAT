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
  execSync(`cd /home/claude/chatsphere/backend && python manage.py shell -c "
from accounts.models import User, Contact
from chat.services import get_or_create_direct
a=User.objects.get(email='alice@example.com'); a.name='Alice'; a.save()
b=User.objects.get(email='bob@example.com'); b.name='Bob'; b.save()
Contact.objects.get_or_create(owner=a,contact=b); Contact.objects.get_or_create(owner=b,contact=a)
get_or_create_direct(a,b)
" 2>&1 | tail -2`);
  await A.goto(BASE + '/chats'); await sleep(2500);
  await A.screenshot({ path: '/tmp/chatsphere-live/shots/dbg-list.png' }); await A.getByText('Bob', { exact: true }).first().click({ timeout: 8000 }); await sleep(800);
  const emojiBtn = A.getByRole('button', { name: 'Emoji', exact: true }), attachBtn = A.getByRole('button', { name: 'Attach', exact: true });
  await emojiBtn.click(); await sleep(200);
  check('emoji opens', await A.locator('.emoji-pop').count() === 1);
  await attachBtn.click(); await sleep(200);
  check('attach click closes emoji', await A.locator('.emoji-pop').count() === 0 && await A.locator('.attach-menu').count() === 1);
  await emojiBtn.click(); await sleep(200);
  check('emoji click closes attach', await A.locator('.attach-menu').count() === 0 && await A.locator('.emoji-pop').count() === 1);
  await emojiBtn.click();
  await A.locator('.composer textarea, textarea').first().fill('hi'); await A.keyboard.press('Enter'); await sleep(1200);
  const bubble = A.locator('.bubble, .msg').filter({ hasText: 'hi' }).last();
  await bubble.hover(); await A.getByRole('button', { name: 'React', exact: true }).last().click(); await sleep(200);
  const pop = A.locator('.react-pop');
  const boxes = await pop.locator('button').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y)]; }));
  check('reaction emojis in one row', boxes.length === 6 && new Set(boxes.map((x) => x[1])).size === 1 && new Set(boxes.map((x) => x[0])).size === 6, JSON.stringify(boxes));
  await A.screenshot({ path: '/tmp/chatsphere-live/shots/react-row.png' });
  await b.close();
  process.exit(ok.every(Boolean) ? 0 : 1);
})();
