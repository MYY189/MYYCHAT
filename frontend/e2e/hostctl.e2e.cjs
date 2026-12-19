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
  await ctx.addInitScript('delete window.showSaveFilePicker;');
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
m=services.create_meeting(a, {'title':'Host tools','settings':{'allow_screen_share':'host','waiting_room':False}})
print('CODE='+m.code)
" 2>&1 | grep CODE=`).toString().trim().split('=')[1];
  for (const p of [A, B, C]) { await p.goto(`${BASE}/meet/${code}`); await p.getByRole('button', { name: 'Join meeting' }).click(); }
  await sleep(4000);
  check('Three people are in the meeting', await A.locator('.tile').count() === 3);

  // screen access
  await B.getByRole('button', { name: 'Share screen' }).click();
  check('Participant is refused when screen sharing is host-only', await B.getByText(/Only the host can share/).count() > 0);
  await A.getByRole('button', { name: 'People' }).click();
  await A.getByRole('button', { name: 'Allow Bob to share their screen' }).click(); await sleep(800);
  check('Host can grant one person screen access', await A.getByRole('button', { name: 'Block Bob from sharing their screen' }).count() === 1);
  await A.getByRole('button', { name: 'Ask Bob to share their screen' }).click();
  await B.getByText(/asked you to share your screen/).waitFor({ timeout: 6000 }).then(() => check('Host can ask a participant to share', true)).catch(() => check('Host can ask a participant to share', false));
  await B.screenshot({ path: SH + 'host-ask.png' });
  await A.getByRole('button', { name: 'Block Bob from sharing their screen' }).click(); await sleep(800);
  await B.getByRole('button', { name: 'Not now' }).click();
  await B.getByRole('button', { name: 'Share screen' }).click();
  check('Host can take screen access away again', await B.getByText(/Only the host can share/).count() > 0);
  await C.getByRole('button', { name: 'People' }).click();
  check('Participants do not see host screen controls', await C.getByRole('button', { name: /Allow Bob to share/ }).count() === 0 && await C.getByRole('button', { name: /Block Bob/ }).count() === 0);

  // recording
  check('Host sees a Record button', await A.getByRole('button', { name: 'Record meeting' }).count() === 1);
  check('Participants have no Record button', await C.getByRole('button', { name: /Record meeting/ }).count() === 0);
  await A.getByRole('button', { name: 'Record meeting' }).click();
  await B.getByText(/is recording this meeting/).waitFor({ timeout: 6000 }).then(() => check('Everyone is told the meeting is recorded', true)).catch(() => check('Everyone is told the meeting is recorded', false));
  check('Recording chip is visible to participants', await C.locator('.chip.rec-live').count() === 1);
  check('Host sees a running REC timer', /REC \d+:\d\d/.test(await A.locator('.chip.rec-live').innerText()));
  await B.screenshot({ path: SH + 'host-recording.png' });
  await sleep(6000);
  const [dl] = await Promise.all([A.waitForEvent('download', { timeout: 20000 }), A.getByRole('button', { name: /Stop recording/ }).click()]);
  const path = '/tmp/chatsphere-live/media/recorded.webm';
  await dl.saveAs(path);
  const size = fs.statSync(path).size;
  check('Recording downloads as a file', size > 20000, String(size));
  const probe = JSON.parse(execSync(`ffprobe -v error -show_streams -show_format -of json ${path}`).toString());
  const kinds = probe.streams.map((s) => s.codec_type);
  const dec = execSync(`ffmpeg -v error -stats -i ${path} -f null - 2>&1 | tr '\\r' '\\n' | grep -o 'time=[0-9:.]*' | tail -1`).toString().trim().replace('time=','');
  const [hh, mm, ss] = (dec || '0:0:0').split(':').map(parseFloat); const dur = hh * 3600 + mm * 60 + ss;
  check('File contains video and audio', kinds.includes('video') && kinds.includes('audio'), kinds.join());
  check('File is about as long as the recording', dur >= 4, String(dur));
  await B.getByText('Recording stopped').waitFor({ timeout: 5000 }).then(() => check('Others are told recording stopped', true)).catch(() => check('Others are told recording stopped', false));
  execSync(`ffmpeg -y -loglevel error -ss 3 -i ${path} -frames:v 1 /tmp/chatsphere-live/shots/host-rec-frame.png`);
  const fails = ok.filter((x) => !x).length;
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  await b.close();
})().catch((e) => { console.log('SCRIPT ERROR', String(e).slice(0, 500)); process.exit(1); });
