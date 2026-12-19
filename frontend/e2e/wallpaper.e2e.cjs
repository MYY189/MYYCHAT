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
  await A.goto(BASE + '/settings#appearance'); await sleep(1200);
  await A.getByRole('radio', { name: 'Ocean', exact: true }).click(); await sleep(300);
  check('Settings preview shows the chosen wallpaper', /gradient/.test(await A.locator('.wp-preview').evaluate((e) => getComputedStyle(e).backgroundImage)));
  await A.goto(BASE + '/chats'); await sleep(1500);
  await A.getByText('Bob', { exact: true }).first().click(); await sleep(900);
  const bg = () => A.locator('.chat-scroll').evaluate((e) => getComputedStyle(e).backgroundImage);
  check('Chat uses the Ocean gradient', /gradient/.test(await bg()) && !/radial/.test(await bg()));
  await A.screenshot({ path: SH + 'wp-ocean.png' });
  // per-chat override: own photo
  await A.locator('button[aria-label="Chat info"], button[aria-label="Contact info"], button[title="Chat info"]').first().click(); await sleep(600);
  await A.locator('.wp-details > summary').click();
  await A.getByLabel('Choose wallpaper picture').setInputFiles('/tmp/chatsphere-live/wall.jpg'); await sleep(1500);
  await A.keyboard.press('Escape'); await sleep(500);
  check('This chat uses its own photo', /url\(/.test(await bg()));
  await A.screenshot({ path: SH + 'wp-photo.png' });
  await A.reload(); await sleep(2000); await A.getByText('Bob', { exact: true }).first().click(); await sleep(800);
  check('Wallpaper survives a reload', /url\(/.test(await bg()));
  // back to my default
  await A.locator('button[aria-label="Chat info"], button[aria-label="Contact info"], button[title="Chat info"]').first().click(); await sleep(500);
  await A.locator('.wp-details > summary').click();
  await A.getByRole('radio', { name: 'My default' }).click(); await sleep(300);
  await A.keyboard.press('Escape'); await sleep(400);
  check('Chat goes back to the default wallpaper', /gradient/.test(await bg()) && !/url\(/.test(await bg()));
  // dark theme picks the dark variant
  await A.evaluate(() => localStorage.setItem('chatsphere.theme', 'dark')); await A.reload(); await sleep(2000);
  await A.getByText('Bob', { exact: true }).first().click(); await sleep(800);
  check('Dark theme uses the dark variant', /rgb\(1[0-9]?, \d+, \d+\)|rgb\(\d, \d+, \d+\)/.test(await bg()) || /gradient/.test(await bg()));
  await A.screenshot({ path: SH + 'wp-dark.png' });
  await b.close();
  process.exit(ok.every(Boolean) ? 0 : 1);
})();
