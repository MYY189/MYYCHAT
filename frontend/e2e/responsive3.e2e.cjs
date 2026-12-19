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
  const { page: A } = await login(b, 'ralice@example.com');
  const { page: B } = await login(b, 'rbob@example.com');
  execSync(`cd /home/claude/chatsphere/backend && python manage.py shell -c "
from accounts.models import User, Contact
from chat.services import get_or_create_direct
a=User.objects.get(email='ralice@example.com'); a.name='Alice'; a.save()
b=User.objects.get(email='rbob@example.com'); b.name='Bob'; b.save()
Contact.objects.get_or_create(owner=a,contact=b); Contact.objects.get_or_create(owner=b,contact=a)
get_or_create_direct(a,b)
" 2>&1 | tail -2`);
  await A.goto(BASE + '/chats'); await sleep(2500);
  await A.getByText('Bob', { exact: true }).first().click({ timeout: 8000 }); await sleep(800);
  const send = async (P, t) => { await P.locator('.composer textarea, textarea').first().fill(t); await P.keyboard.press('Enter'); await sleep(900); };
  await send(A, 'hello from alice (mine)');
  await B.goto(BASE + '/chats'); await sleep(2500); await B.getByText('Alice', { exact: true }).first().click(); await sleep(800);
  await send(B, 'reply from bob');
  await A.goto(BASE + '/chats'); await sleep(1500); await A.getByText('Bob', { exact: true }).first().click(); await sleep(1500);
  const inView = (r, vw, vh) => r.left >= -0.5 && r.right <= vw + 0.5 && r.top >= -0.5 && r.bottom <= vh + 0.5;
  for (const w of [320, 375, 768, 1280]) {
    await A.setViewportSize({ width: w, height: 760 }); await sleep(500);
    for (const who of ['hello from alice', 'reply from bob']) {
      const bubble = A.locator('.msg').filter({ hasText: who }).last();
      await bubble.scrollIntoViewIfNeeded(); await bubble.hover({ force: true }); await sleep(150);
      await bubble.getByRole('button', { name: 'React', exact: true }).dispatchEvent('click'); await sleep(350);
      let r = await A.locator('.react-pop').evaluate((e) => { const x = e.getBoundingClientRect(); return { left: x.left, right: x.right, top: x.top, bottom: x.bottom }; });
      check(`reaction row inside screen @${w} (${who.split(' ')[0]})`, inView(r, w, 760), JSON.stringify(r));
      if (w === 320) await A.screenshot({ path: SH + `react-320-${who.split(' ')[0]}.png` });
      await bubble.getByRole('button', { name: 'React', exact: true }).dispatchEvent('click'); await sleep(150);
      await bubble.getByRole('button', { name: 'More actions' }).dispatchEvent('click'); await sleep(350);
      r = await bubble.locator('.popover').last().evaluate((e) => { const x = e.getBoundingClientRect(); return { left: x.left, right: x.right, top: x.top, bottom: x.bottom }; });
      check(`more menu inside screen @${w} (${who.split(' ')[0]})`, inView(r, w, 760), JSON.stringify(r));
      await bubble.getByRole('button', { name: 'More actions' }).dispatchEvent('click'); await sleep(200);
    }
  }
  // page-level horizontal overflow on every main screen
  const routes = ['/chats', '/calls', '/contacts', '/spaces', '/feed', '/meetings', '/notes', '/ai', '/notifications', '/settings'];
  for (const w of [320, 375, 768, 1024]) {
    await A.setViewportSize({ width: w, height: 760 });
    for (const rt of routes) {
      await A.goto(BASE + rt); await sleep(900);
      const o = await A.evaluate(() => {
        const vw = document.documentElement.clientWidth; const bad = [];
        document.querySelectorAll('body *').forEach((e) => {
          const r = e.getBoundingClientRect(); if (!r.width || !r.height) return;
          const cs = getComputedStyle(e); if (cs.position === 'fixed' || cs.visibility === 'hidden' || cs.display === 'none') return;
          let p = e.parentElement, scroller = false; while (p && p !== document.body) { const o = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(o.overflowX)) { scroller = true; break; } p = p.parentElement; }
          if (!scroller && r.right > vw + 1) bad.push((e.className && String(e.className).slice(0, 40)) || e.tagName);
        });
        return { sw: document.documentElement.scrollWidth, vw, bad: [...new Set(bad)].slice(0, 6) };
      });
      check(`no sideways overflow ${rt} @${w}`, o.sw <= o.vw + 1 && o.bad.length === 0, JSON.stringify(o));
    }
  }
  await b.close();
  process.exit(ok.every(Boolean) ? 0 : 1);
})();
