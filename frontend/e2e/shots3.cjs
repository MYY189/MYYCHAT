const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const BASE = 'http://127.0.0.1:5173', M = '/tmp/chatsphere-live/media/', OUT = '/tmp/chatsphere-live/proposal/';
const FAKE = `class F{start(){const n=window.__n||'x';this._t=setInterval(()=>{const r=[{isFinal:true,0:{transcript:'We will ship the lab project on Friday'},length:1}];this.onresult&&this.onresult({resultIndex:0,results:r});},1500);}stop(){clearInterval(this._t);}abort(){clearInterval(this._t);}}window.webkitSpeechRecognition=F;window.SpeechRecognition=F;delete window.showSaveFilePicker;`;
async function login(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone','camera'] });
  await ctx.addInitScript(FAKE);
  const page = await ctx.newPage();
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
  return page;
}
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const A = (global.__A = await login(b, 'alice@example.com')), B = await login(b, 'bob@example.com'), C = await login(b, 'cara@example.com');
  const code = execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import User, Contact
from chat.services import get_or_create_direct
from meetings import services
nm={'alice':'Alice Ahmed','bob':'Bob Khan','cara':'Cara Malik'}
us={}
for e,n in nm.items():
    u=User.objects.get(email=e+'@example.com'); u.name=n; u.save(); us[e]=u
for x in us.values():
    for y in us.values():
        if x!=y: Contact.objects.get_or_create(owner=x,contact=y)
get_or_create_direct(us['alice'],us['bob'])
m=services.create_meeting(us['alice'], {'title':'Web Technology Lab Review','settings':{'allow_screen_share':'host','waiting_room':False}})
print('CODE='+m.code)
" 2>&1 | grep CODE=`).toString().trim().split('=')[1];
  for (const p of [A, B, C]) { await p.goto(BASE + '/chats'); }
  await sleep(2500);
  // ---- rich chat ----
  await A.getByText('Bob Khan', { exact: true }).first().click();
  await B.getByText('Alice Ahmed', { exact: true }).first().click(); await sleep(800);
  const att = async (p, item, f) => { await p.getByRole('button', { name: 'Attach', exact: true }).click(); if (f) { const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('menuitem', { name: item }).click()]); await fc.setFiles(f); } else await p.getByRole('menuitem', { name: item }).click(); };
  await att(A, 'Photos & videos', M + 'photo.png'); await A.locator('.ed').waitFor();
  await A.getByLabel('Caption').fill('Design draft for the lab'); await A.locator('.ed-go').click(); await sleep(1500);
  await att(A, 'Poll'); await A.getByLabel('Question').fill('Which day for the lab demo?');
  await A.getByLabel('Option 1').fill('Monday'); await A.getByLabel('Option 2').fill('Wednesday');
  await A.getByRole('button', { name: 'Send poll' }).click(); await sleep(1200);
  await B.locator('.card-poll .poll-opt', { hasText: 'Wednesday' }).click(); await sleep(800);
  await att(A, 'Contact'); await A.locator('.pick-list li', { hasText: 'Bob' }).getByRole('button', { name: 'Send' }).click(); await sleep(1200);
  const bub = B.locator('.msg.theirs .bubble').filter({ hasText: 'Design draft' }).first();
  await bub.hover(); await bub.getByRole('button', { name: 'React' }).click(); await bub.getByRole('menuitem', { name: 'React 👍' }).click(); await sleep(800);
  await A.mouse.move(5, 5);
  await A.screenshot({ path: OUT + '14-rich-chat.png' });
  // ---- meeting: join all, cameras off ----
  for (const p of [A, B, C]) { await p.evaluate(() => { window.__n = 'x'; }); await p.goto(`${BASE}/meet/${code}`); await p.getByRole('button', { name: 'Join meeting' }).click(); }
  await sleep(3500);
  for (const p of [A, B, C]) await p.getByRole('button', { name: 'Turn camera off' }).click();
  await sleep(800);
  await A.getByRole('button', { name: 'People' }).click(); await sleep(500);
  await A.screenshot({ path: OUT + '15-meet-host-tools.png' });
  // captions + breakout room
  await A.getByRole('button', { name: 'Turn live captions on' }).click(); await sleep(2500);
  await A.getByRole('button', { name: 'Breakout rooms' }).click();
  await A.getByRole('button', { name: 'Open rooms' }).click(); await sleep(2500);
  await B.locator('.toast, [role=status].toast').first().waitFor({ timeout: 500 }).catch(() => {});
  await B.keyboard.press('Escape'); await sleep(4500);
  await B.screenshot({ path: OUT + '16-meet-captions-rooms.png' });
  // 1:1 call add person
  await A.goto(BASE + '/chats'); await B.goto(BASE + '/chats'); await C.goto(BASE + '/chats'); await sleep(2500);
  await A.getByText('Bob Khan', { exact: true }).first().click(); await sleep(600);
  await A.getByRole('button', { name: 'Voice call' }).click();
  await B.getByRole('button', { name: /Accept|Answer/ }).first().click({ timeout: 15000 });
  await A.getByRole('button', { name: 'Add someone to the call' }).waitFor({ timeout: 20000 }); await sleep(1500);
  await A.getByRole('button', { name: 'Add someone to the call' }).click(); await sleep(600);
  await A.screenshot({ path: OUT + '17-call-add-person.png' });
  await b.close();
  console.log('done');
})().catch(async (e) => { console.log('ERR', String(e).slice(0, 300)); try { await global.__A.screenshot({ path: '/tmp/chatsphere-live/shots/s3-fail.png' }); } catch {} process.exit(1); });
// debug
