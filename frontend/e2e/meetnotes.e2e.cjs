const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const ok = []; const check = (n, v, x='') => { ok.push(v); console.log((v?'PASS ':'FAIL ')+n+(v?'':'  ['+x+']')); };
const BASE = 'http://127.0.0.1:5173', SH = '/tmp/chatsphere-live/shots/';
async function login(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 850 }, permissions: ['microphone','camera'], acceptDownloads: true });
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
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const A = await login(b, 'alice@example.com'), B = await login(b, 'bob@example.com'), C = await login(b, 'cara@example.com');
  const code = execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import User
from meetings import services
for e,n in [('alice','Alice'),('bob','Bob'),('cara','Cara')]:
    u=User.objects.get(email=e+'@example.com'); u.name=n; u.save()
a=User.objects.get(email='alice@example.com')
m=services.create_meeting(a, {'title':'Notes sync','settings':{'waiting_room':False}})
print('CODE='+m.code)
" 2>&1 | grep CODE=`).toString().trim().split('=')[1];
  for (const p of [A, B, C]) { await p.goto(`${BASE}/meet/${code}`); await p.getByRole('button', { name: 'Join meeting' }).click(); }
  await sleep(3500);
  const open = async (p) => { await p.getByRole('button', { name: 'Shared notes' }).click(); await p.getByLabel('Add a note for everyone').waitFor(); };
  for (const p of [A, B, C]) await open(p);
  const note = (p, t) => p.locator('.mchat.note', { hasText: t });
  const add = async (p, t) => { await p.getByLabel('Add a note for everyone').fill(t); await p.getByRole('button', { name: 'Add note' }).click(); };

  await add(B, 'Release on Friday');
  await note(A, 'Release on Friday').waitFor({ timeout: 6000 }).then(() => check('A note written by one person appears for the host', true)).catch(() => check('A note written by one person appears for the host', false));
  check('And for the third person, with the author name', await note(C, 'Release on Friday').count() === 1 && (await note(C, 'Release on Friday').innerText()).includes('Bob'));
  await add(C, 'Cara writes the demo script');
  await add(A, 'Host: action items by Wednesday');
  await note(B, 'Host: action items').waitFor({ timeout: 6000 });
  check('Everyone sees all three notes', (await note(B, '').count()) === 3 && (await note(C, '').count()) === 3);

  // edit / remove permissions
  check('Participants cannot edit or remove other people\'s notes', await note(C, 'Release on Friday').getByRole('button').count() === 0);
  check('The host can remove anyone\'s note', await note(A, 'Release on Friday').getByRole('button', { name: /Remove note/ }).count() === 1);
  await note(B, 'Release on Friday').getByRole('button', { name: /Edit note/ }).click();
  await B.getByLabel('Edit note').fill('Release on Thursday');
  await B.getByRole('button', { name: 'Save', exact: true }).click();
  await note(C, 'Release on Thursday').waitFor({ timeout: 6000 }).then(() => check('Editing your own note updates it for everyone', true)).catch(() => check('Editing your own note updates it for everyone', false));
  check('Edited notes are marked', (await note(C, 'Release on Thursday').innerText()).includes('edited'));
  await note(A, 'Cara writes').getByRole('button', { name: /Remove note/ }).click();
  await sleep(800);
  check('Host removal disappears for everyone', await note(B, 'Cara writes').count() === 0 && await note(C, 'Cara writes').count() === 0);

  // lock
  await A.getByRole('button', { name: 'Lock notes' }).click(); await sleep(800);
  check('Locked notes cannot be added by participants', await C.getByLabel('Add a note for everyone').isDisabled() && await C.getByText(/host has locked the notes/).count() > 0);
  check('Participants have no lock button', await C.getByRole('button', { name: /Lock notes|Unlock notes/ }).count() === 0);
  await add(A, 'Host can still write'); await note(C, 'Host can still write').waitFor({ timeout: 6000 }).then(() => check('The host can still add notes while locked', true)).catch(() => check('The host can still add notes while locked', false));
  await C.screenshot({ path: SH + 'meet-notes.png' });
  await A.getByRole('button', { name: 'Unlock notes' }).click(); await sleep(800);
  check('Unlocking lets participants write again', await C.getByLabel('Add a note for everyone').isEnabled());

  // late joiner, download, save to my notes
  const D = await login(b, 'dina@example.com');
  await D.goto(`${BASE}/meet/${code}`); await D.getByRole('button', { name: 'Join meeting' }).click(); await sleep(2500);
  await open(D);
  check('Someone joining late sees the existing notes', await note(D, 'Release on Thursday').count() === 1 && await note(D, 'Host can still write').count() === 1);
  const [dl] = await Promise.all([C.waitForEvent('download'), C.getByRole('button', { name: 'Download' }).click()]);
  const f = '/tmp/chatsphere-live/notes-test.txt'; await dl.saveAs(f);
  const txt = fs.readFileSync(f, 'utf8');
  check('Download is a text file with names and notes', /Notes sync/.test(txt) && /Bob: Release on Thursday/.test(txt) && /Alice: Host can still write/.test(txt) && !/Cara writes/.test(txt), txt);
  await C.getByRole('button', { name: 'Save to my notes' }).click();
  await C.getByText(/Saved to your private notes/).waitFor({ timeout: 8000 }).then(() => check('Save to my notes confirms', true)).catch(() => check('Save to my notes confirms', false));
  const raw = JSON.parse(execSync(`cd ../../backend && python manage.py shell -c "
from notes.models import Note
from accounts.models import User
import json
n=Note.objects.filter(user__email='cara@example.com')
print('J='+json.dumps({'count':n.count(),'plain':any('Release on' in (x.ciphertext or '') for x in n)}))" 2>&1 | grep J=`).toString().trim().slice(2));
  check('The saved copy is stored encrypted, not as plain text', raw.count === 1 && raw.plain === false, JSON.stringify(raw));
  console.log(ok.filter(Boolean).length + '/' + ok.length + ' checks passed');
  await b.close(); process.exit(ok.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
