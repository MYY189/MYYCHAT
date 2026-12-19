const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const ok = []; const check = (n, v, x='') => { ok.push(v); console.log((v?'PASS ':'FAIL ')+n+(v?'':'  ['+x+']')); };
const BASE = 'http://127.0.0.1:5173';
const FAKE_SPEECH = `
class FakeSR { start(){ const n=window.__speaker||'someone'; this._t=setInterval(()=>{ const r=[{isFinal:true,0:{transcript:'We decided to ship on Friday from '+n},length:1}]; this.onresult&&this.onresult({resultIndex:0,results:r}); },1500); } stop(){clearInterval(this._t);} abort(){clearInterval(this._t);} }
window.webkitSpeechRecognition = FakeSR; window.SpeechRecognition = FakeSR;`;

async function login(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 800 }, permissions: ['microphone','camera'] });
  await ctx.addInitScript(FAKE_SPEECH);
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
  return page;
}
const spa = (page, url) => page.evaluate((u) => { history.pushState({}, '', u); dispatchEvent(new PopStateEvent('popstate')); }, url);

(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const A = await login(b, 'alice@example.com');
  const B = await login(b, 'bob@example.com');
  const C = await login(b, 'cara@example.com');
  // Dina exists but never opens the app, so she is offline
  execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import User, Contact
from chat.services import get_or_create_direct
names={'alice':'Alice','bob':'Bob','cara':'Cara'}
for k,v in names.items():
    u=User.objects.get(email=k+'@example.com'); u.name=v; u.save()
d=User.objects.filter(email='dina@example.com').first() or User.objects.create_user(email='dina@example.com', name='Dina')
d.name='Dina'; d.save()
us={u.name:u for u in User.objects.all()}
for a in ['Alice','Bob','Cara']:
    for c in ['Alice','Bob','Cara','Dina']:
        if a<c: Contact.objects.get_or_create(owner=us[a],contact=us[c])
get_or_create_direct(us['Alice'],us['Bob']); get_or_create_direct(us['Alice'],us['Dina'])
" 2>&1 | tail -3`);
  for (const [p, n] of [[A,'Alice'],[B,'Bob'],[C,'Cara']]) { await p.evaluate((x) => { window.__speaker = x; }, n); }
  await spa(A, '/chats'); await sleep(300);
  for (const p of [A,B,C]) { await p.goto(BASE + '/chats'); }
  await sleep(2500);

  // ---- 1. offline contact ----
  await A.getByText('Dina', { exact: true }).first().click(); await sleep(800);
  await A.getByRole('button', { name: 'Voice call' }).click(); await sleep(800);
  check('Calling an offline user shows an offline notice', await A.getByText(/Dina is offline/).count() > 0);
  check('No outgoing call screen appears for offline user', await A.getByRole('button', { name: 'End call' }).count() === 0);
  await A.screenshot({ path: '/tmp/chatsphere-live/shots/mp-offline.png' });

  // ---- 2. 1:1 call, add a participant ----
  await A.getByText('Bob', { exact: true }).first().click(); await sleep(800);
  await A.getByRole('button', { name: 'Video call' }).click();
  await B.getByRole('button', { name: /Accept|Answer/ }).first().click({ timeout: 15000 });
  await A.getByRole('button', { name: 'Add someone to the call' }).waitFor({ timeout: 20000 });
  check('Add-person button appears in the active call', true);
  await A.getByRole('button', { name: 'Add someone to the call' }).click();
  await sleep(500);
  const dinaBtn = A.locator('.pick-list li', { hasText: 'Dina' }).getByRole('button');
  check('Offline contact is disabled in the picker', await dinaBtn.isDisabled() && /Offline/.test(await dinaBtn.innerText()));
  check('Online contact can be added', await A.locator('.pick-list li', { hasText: 'Cara' }).getByRole('button', { name: 'Add' }).isEnabled());
  await A.screenshot({ path: '/tmp/chatsphere-live/shots/mp-picker.png' });
  await A.locator('.pick-list li', { hasText: 'Cara' }).getByRole('button', { name: 'Add' }).click();
  await A.waitForURL(/\/meet\//, { timeout: 15000 });
  check('Caller moves into the meeting', true);
  const code = A.url().split('/meet/')[1];
  await B.getByText(/invited you to a group call/).waitFor({ timeout: 10000 });
  await C.getByText(/invited you to a group call/).waitFor({ timeout: 10000 });
  check('Existing peer and new person both get the invitation', true);
  await B.getByRole('button', { name: 'Join', exact: true }).click();
  await C.getByRole('button', { name: 'Join', exact: true }).click();
  await A.getByRole('button', { name: 'Join meeting' }).click();
  await B.getByRole('button', { name: 'Join meeting' }).click();
  await C.getByRole('button', { name: 'Join meeting' }).click();
  await sleep(4000);
  check('All three are in the meeting', await A.locator('.tile').count() === 3 && await C.locator('.tile').count() === 3, String(await A.locator('.tile').count()));
  await A.screenshot({ path: '/tmp/chatsphere-live/shots/mp-meeting.png' });

  // ---- 3. captions + transcript ----
  await A.getByRole('button', { name: 'People' }).click();
  await A.getByLabel(/Save a transcript/).click(); await sleep(600);
  check('Others are told a transcript is saved', await B.getByText(/transcript of this meeting is being saved/).count() > 0);
  await B.getByRole('button', { name: 'Turn live captions on' }).click();
  await B.locator('.captions p', { hasText: 'ship on Friday' }).first().waitFor({ timeout: 12000 }).then(() => check('Live captions show spoken text', true)).catch(() => check('Live captions show spoken text', false));
  await C.locator('.captions p', { hasText: /ship on Friday from \w+/ }).first().waitFor({ timeout: 8000 }).then(() => check('Captions reach another participant', true)).catch(() => check('Captions reach another participant', false));
  await C.screenshot({ path: '/tmp/chatsphere-live/shots/mp-captions.png' });
  await sleep(1500);

  // ---- 4. breakout rooms ----
  await A.getByRole('button', { name: 'Breakout rooms' }).click();
  await A.getByRole('button', { name: 'Open rooms' }).click(); await sleep(2500);
  const bRoom = await B.locator('.notice-bar', { hasText: /You are in/ }).innerText().catch(() => '');
  const cRoom = await C.locator('.notice-bar', { hasText: /You are in/ }).innerText().catch(() => '');
  check('Participants are placed in different rooms', /Room [12]/.test(bRoom) && /Room [12]/.test(cRoom) && bRoom !== cRoom, bRoom + ' | ' + cRoom);
  check('Each room hides the others', await B.locator('.tile').count() === 1 && await C.locator('.tile').count() === 1);
  await B.screenshot({ path: '/tmp/chatsphere-live/shots/mp-room.png' });
  await A.getByRole('button', { name: 'Manage rooms' }).click();
  await A.getByLabel('Room for Cara').selectOption({ label: /Room [12]/.test(bRoom) ? bRoom.match(/Room [12]/)[0] : 'Room 1' }); await sleep(3500);
  check('Moving a person puts them with the other', await B.locator('.tile').count() === 2 && await C.locator('.tile').count() === 2, await B.locator('.tile').count() + ',' + await C.locator('.tile').count());
  await A.getByRole('button', { name: 'Close all rooms' }).click(); await sleep(3500);
  check('Closing rooms returns everyone', await B.locator('.tile').count() === 3 && await B.locator('.notice-bar', { hasText: /You are in/ }).count() === 0);

  // ---- 5. AI summary ----
  await A.getByRole('button', { name: 'Leave meeting' }).click(); await sleep(800);
  await spa(A, `/meetings/${code}/summary`); await sleep(1500);
  check('Summary page knows transcript lines were saved', await A.getByText(/\d+ lines? saved/).count() > 0);
  await A.getByRole('button', { name: 'Generate summary' }).click();
  await A.locator('.summary-card').waitFor({ timeout: 20000 }).then(() => check('AI summary is generated', true)).catch(() => check('AI summary is generated', false));
  const req = fs.readFileSync('/tmp/chatsphere-live/mock_llm.log','utf8').trim().split('\n').filter(Boolean).map(JSON.parse).pop();
  check('Transcript text reached the model', JSON.stringify(req.messages).includes('ship on Friday'));
  await A.screenshot({ path: '/tmp/chatsphere-live/shots/mp-summary.png' });

  // ---- 6. phone width ----
  await B.setViewportSize({ width: 375, height: 740 }); await sleep(500);
  const over = await B.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  check('Meeting room has no horizontal scroll at 375px', !over);
  await B.screenshot({ path: '/tmp/chatsphere-live/shots/mp-375.png' });
  const fails = ok.filter((x) => !x).length;
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  await b.close();
})().catch((e) => { console.log('SCRIPT ERROR', e); process.exit(1); });
