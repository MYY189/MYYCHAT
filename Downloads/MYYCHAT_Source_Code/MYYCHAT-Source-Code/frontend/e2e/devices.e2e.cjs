const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const ok = []; const check = (n, v, x='') => { ok.push(v); console.log((v?'PASS ':'FAIL ')+n+(v?'':'  ['+x+']')); };
const BASE = 'http://127.0.0.1:5173', SH = '/tmp/chatsphere-live/shots/', PASS = 'correct horse battery';
async function login(b, email, expectGate = false) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 850 }, acceptDownloads: true });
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
  if (expectGate) await page.getByText('Restore your encryption key').waitFor({ timeout: 15000 });
  else { await page.waitForURL(/\/chats/, { timeout: 15000 }); await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 3000 }).catch(() => {}); await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 2500 }).catch(() => {}); await page.getByRole('button', { name: 'Skip for now' }).click({ timeout: 4000 }).catch(() => {}); }
  return page;
}
const msg = (p, t) => p.locator('p.text', { hasText: t });
const send = async (p, t) => { await p.getByPlaceholder('Write a message').fill(t); await p.keyboard.press('Enter'); };
const openBob = async (p) => { await p.goto(BASE + '/chats'); await sleep(2500); await p.getByText('Bob', { exact: true }).first().click(); await sleep(1500); };

(async () => {
  const b = await chromium.launch();
  const A = await login(b, 'alice@example.com'), B = await login(b, 'bob@example.com');
  execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import User, Contact
from chat.services import get_or_create_direct
a=User.objects.get(email='alice@example.com'); a.name='Alice'; a.save()
b=User.objects.get(email='bob@example.com'); b.name='Bob'; b.save()
Contact.objects.get_or_create(owner=a,contact=b); Contact.objects.get_or_create(owner=b,contact=a)
get_or_create_direct(a,b)
" 2>&1 | tail -2`);
  await openBob(A); await B.goto(BASE + '/chats'); await sleep(2000); await B.getByText('Alice', { exact: true }).first().click(); await sleep(1000);
  await send(A, 'secret one from device one'); await send(B, 'bob replies privately');
  await msg(A, 'bob replies privately').waitFor({ timeout: 8000 });
  check('Chat works on device 1', true);

  // backup
  await A.goto(BASE + '/settings'); await sleep(1200);
  await A.getByLabel('Passphrase', { exact: true }).fill(PASS); await A.getByLabel('Repeat passphrase').fill(PASS);
  await A.getByRole('button', { name: 'Create backup' }).click();
  await A.getByText('Backup saved', { exact: true }).waitFor({ timeout: 10000 });
  check('Passphrase backup is created', true);
  check('Drive button is shown but Google is not configured here', await A.getByRole('button', { name: /Google Drive/ }).count() === 1 && await A.getByText(/Google Drive is not set up on this server/).count() === 1);
  const [dl] = await Promise.all([A.waitForEvent('download'), A.getByRole('button', { name: 'Download backup file' }).click()]);
  const file = '/tmp/chatsphere-live/myy-key-backup.json'; await dl.saveAs(file);
  const txt = fs.readFileSync(file, 'utf8'); const j = JSON.parse(txt);
  check('Backup file holds only encrypted data', j.app === 'MYY' && !!j.backup.ciphertext && !txt.includes(PASS) && !/secret/.test(txt));
  const sk = await A.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('chatsphere.sk.'))[1]);
  check('Raw private key is not in the backup file', !txt.includes(sk));

  // device 2: restore with server copy
  const D2 = await login(b, 'alice@example.com', true);
  check('New device asks to restore the key', await D2.getByRole('button', { name: 'Restore from Google Drive' }).count() === 1 && await D2.getByText('Choose backup file').count() === 1);
  await D2.getByLabel('Backup passphrase').fill('wrong wrong wrong'); await D2.getByRole('button', { name: 'Restore key' }).click();
  check('Wrong passphrase is refused', await D2.getByText(/does not unlock/).count() > 0 || await D2.getByText(/does not unlock/).waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
  await D2.getByLabel('Backup passphrase').fill(PASS); await D2.getByRole('button', { name: 'Restore key' }).click();
  await D2.getByText('Restore your encryption key').waitFor({ state: 'hidden', timeout: 20000 });
  await openBob(D2);
  check('Device 2 shows the same old messages', await msg(D2, 'secret one from device one').count() > 0 && await msg(D2, 'bob replies privately').count() > 0);
  await send(D2, 'hello from device two');
  await msg(B, 'hello from device two').waitFor({ timeout: 8000 }).then(() => check('Message sent from device 2 reaches Bob', true)).catch(() => check('Message sent from device 2 reaches Bob', false));
  await A.goto(BASE + '/chats'); await sleep(1500); await A.getByText('Bob', { exact: true }).first().click(); await sleep(1200);
  check('Device 1 sees what device 2 sent', await msg(A, 'hello from device two').count() > 0);
  const pk = async (p) => p.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('chatsphere.sk.'))[1]);
  check('Both devices hold the same key (no key change)', (await pk(A)) === (await pk(D2)));

  // device 3: restore from the backup FILE
  const D3 = await login(b, 'alice@example.com', true);
  await D3.locator('input[type=file]').setInputFiles(file);
  await D3.getByText(/unlock the copy from the backup file/).waitFor({ timeout: 5000 });
  await D3.getByLabel('Backup passphrase').fill(PASS); await D3.getByRole('button', { name: 'Restore key' }).click();
  await D3.getByText('Restore your encryption key').waitFor({ state: 'hidden', timeout: 20000 });
  await openBob(D3);
  check('Device 3 restored from the file sees the same messages', await msg(D3, 'hello from device two').count() > 0 && await msg(D3, 'secret one from device one').count() > 0);
  await D3.goto(BASE + '/settings'); await sleep(1500);
  check('Settings shows 3 of 3 devices in use', await D3.getByText(/up to 3 devices at once \(3 in use\)/).count() === 1);
  await D3.locator('section[aria-labelledby=s-enc]').screenshot({ path: SH + 'dev-backup.png' });
  await D3.locator('section[aria-labelledby=s-sess]').screenshot({ path: SH + 'dev-sessions.png' });
  await D2.goto(BASE + '/chats'); await sleep(500); // keep device 2 recently used

  // device 4 pushes out the least recently used (device 1)
  const D4 = await login(b, 'alice@example.com', true);
  await D4.getByLabel('Backup passphrase').fill(PASS); await D4.getByRole('button', { name: 'Restore key' }).click();
  await D4.getByText('Restore your encryption key').waitFor({ state: 'hidden', timeout: 20000 });
  const live = JSON.parse(execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import RefreshSession as R
print('N='+str(R.objects.filter(user__email='alice@example.com',revoked_at__isnull=True).count()))" 2>&1 | grep N=`).toString().trim().split('=')[1]);
  check('Never more than 3 devices are signed in', live === 3, String(live));
  await A.reload(); await sleep(2500);
  check('The least recently used device is signed out', /\/login/.test(A.url()), A.url());
  check('Newest device works', await D4.getByText('Chats').count() > 0);
  console.log(ok.filter(Boolean).length + '/' + ok.length + ' checks passed');
  await b.close(); process.exit(ok.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
