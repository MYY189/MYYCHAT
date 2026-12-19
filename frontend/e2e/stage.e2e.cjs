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
  await page.waitForURL(/\/chats/, { timeout: 15000 });
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 3000 }).catch(() => {}); // V3.17 name step
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 2500 }).catch(() => {}); await page.getByRole('button', { name: 'Skip for now' }).click({ timeout: 3000 }).catch(() => {});
  return page;
}
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const N = 6;
  const names = Array.from({ length: N }, (_, i) => `u${i}`);
  const pages = [];
  for (const n of names) pages.push(await login(b, `${n}@example.com`));
  const code = execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import User
from meetings import services
for i in range(${N}):
    u=User.objects.get(email='u%d@example.com'%i); u.name='User%d'%i; u.save()
a=User.objects.get(email='u0@example.com')
m=services.create_meeting(a, {'title':'Town hall','settings':{'waiting_room':False}})
print('CODE='+m.code)
" 2>&1 | grep CODE=`).toString().trim().split('=')[1];
  for (const [i, p] of pages.entries()) { console.log('join', i); await p.goto(`${BASE}/meet/${code}`); await p.getByRole('button', { name: 'Join meeting' }).click({ timeout: 8000 }).catch(async () => { console.log('NOJOIN', i, p.url(), (await p.locator('body').innerText()).slice(0, 200)); }); await sleep(900); }
  await sleep(4000);
  const [H, ...rest] = pages;
  const early = rest[0], late = rest[N - 2], late2 = rest[N - 3];
  check('Everyone can join', (await Promise.all(pages.map((p) => p.locator('.meet-bar').count()))).every((c) => c === 1));
  check('Host grid shows only the 3 on stage', await H.locator('.grid .tile, .grid > *').count() === 3, String(await H.locator('.grid > *').count()));
  check('Audience see the banner', await late.getByText(/You are in the audience/).count() === 1);
  check('Early joiner is not audience', await early.getByText(/You are in the audience/).count() === 0);
  check('Audience mic, camera and share are disabled', await late.getByRole('button', { name: /Unmute microphone|Mute microphone/ }).isDisabled() && await late.getByRole('button', { name: /Turn camera/ }).isDisabled() && await late.getByRole('button', { name: /Share screen/ }).isDisabled());
  check('Audience note shown on host screen', await H.getByText(/3 in the audience/).count() === 1);
  const rtc = (p) => p.evaluate(() => 0);
  await H.getByRole('button', { name: /People/ }).first().click().catch(() => {});
  await sleep(500);
  check('Host panel shows On stage 3/3', await H.getByText('On stage 3/3').count() === 1);
  check('Bring on stage is disabled while the stage is full', await H.getByRole('button', { name: 'Bring on stage' }).first().isDisabled());
  // audience sees stage video: count playing video elements
  const liveVids = (p) => p.locator('video').evaluateAll((vs) => vs.filter((v) => v.srcObject && v.srcObject.getTracks().some((t) => t.readyState === 'live')).length);
  check('Audience receives the stage media', await poll(async () => (await liveVids(late)) >= 3), String(await liveVids(late)));
  const diag = async (p, tag) => console.log(tag, JSON.stringify(await p.locator('.grid > *').evaluateAll((ts) => ts.map((t) => (t.innerText.replace(/\n/g, ' ').slice(0, 40)) + ':' + (t.querySelector('video') && t.querySelector('video').srcObject ? t.querySelector('video').srcObject.getTracks().map((x) => x.kind[0] + x.readyState[0]).join('') : 'none')))));
  await diag(late, 'AUD'); await diag(H, 'HOST'); await diag(early, 'EARLY');
  // move one stage member to audience, bring the audience member on
  await H.locator('.plist li', { hasText: 'User2' }).getByRole('button', { name: 'To audience' }).click();
  check('Demoted person sees the audience banner', await poll(async () => (await rest[1].getByText(/You are in the audience/).count()) === 1));
  check('Stage is now 2/3', await poll(async () => (await H.getByText('On stage 2/3').count()) === 1));
  await H.screenshot({ path: SH + 'dbg-host.png' });
  await late.getByRole('button', { name: 'Raise hand' }).click();
  await sleep(600);
  await H.locator('.plist li', { hasText: 'User5' }).getByRole('button', { name: 'Bring on stage' }).click();
  await sleep(3000); await H.screenshot({ path: SH + 'dbg-after-promote.png' }); console.log('HOSTTXT', (await H.locator('.plist').first().innerText()).replace(/\n/g, ' | ').slice(0, 600)); console.log('TOASTS', (await H.locator('[role=alert], .toast, .toasts').allInnerTexts()).join(' // ').slice(0, 300));
  check('Promoted person loses the audience banner', await poll(async () => (await late.getByText(/You are in the audience/).count()) === 0));
  check('Promoted person can use the mic button again', await late.getByRole('button', { name: /Mute microphone|Unmute microphone/ }).isEnabled());
  check('Hand is lowered by the promotion', await late.getByRole('button', { name: 'Raise hand' }).count() === 1);
  check('Host now receives the promoted person', await poll(async () => (await liveVids(H)) >= 3), String(await liveVids(H)));
  check('Participants cannot see the stage buttons', await early.getByRole('button', { name: /Bring on stage|To audience/ }).count() === 0);
  await late2.screenshot({ path: SH + 'meet-audience.png' });
  await H.screenshot({ path: SH + 'meet-stage-host.png' });
  console.log(ok.every(Boolean) ? `ALL ${ok.length} PASSED` : `${ok.filter((x) => !x).length} FAILED`);
  await b.close();
})();
