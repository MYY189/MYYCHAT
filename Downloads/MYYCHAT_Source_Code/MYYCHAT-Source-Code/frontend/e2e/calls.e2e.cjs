// Calls history: declined / missed badge / answered duration / call back / clear. Needs backend :8000 and vite :5173.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const res = []; const check = (n, ok, x='') => { res.push(ok); console.log((ok?'PASS ':'FAIL ')+n+(ok?'':'  ['+x+']')); };
const SH = '/tmp/chatsphere-live/shots';
async function login(page, email) {
  await page.goto('http://127.0.0.1:5173/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Type the characters above').waitFor(); await sleep(500);
  await page.getByLabel('Type the characters above').fill(lastCaptcha());
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').waitFor(); await sleep(500);
  await page.getByLabel('6-digit code').fill(lastOtp(email));
  await page.getByRole('button', { name: /Verify and continue/ }).click();
  await page.waitForURL(/\/chats/, { timeout: 15000 });
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 3000 }).catch(() => {});
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 2500 }).catch(() => {}); await page.getByRole('button', { name: 'Skip for now' }).click({ timeout: 4000 }).catch(() => {});
}
(async () => {
  fs.mkdirSync(SH, { recursive: true });
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'] });
  const mk = async () => { const c = await b.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['camera','microphone'] }); const p = await c.newPage(); p.on('pageerror', e => console.log('PAGEERROR', String(e))); return p; };
  const A = await mk(), B = await mk();
  await login(B, 'callb@example.com'); await login(A, 'calla@example.com');
  await A.goto('http://127.0.0.1:5173/contacts'); await sleep(1500);
  await A.getByRole('button', { name: /Find people/ }).first().click({ timeout: 10000 });
  await A.getByRole('tab', { name: 'Email' }).click();
  await A.getByPlaceholder('name@example.com').fill('callb@example.com');
  await A.getByRole('button', { name: 'Search', exact: true }).click();
  await A.getByRole('button', { name: 'Add contact' }).click();
  await A.getByText('✓ In contacts').waitFor({ timeout: 8000 });
  await A.keyboard.press('Escape'); await sleep(300);
  await A.getByRole('button', { name: /^Message / }).first().click();
  await A.waitForURL(/\/chats\/\d+/);
  await A.getByLabel('Message', { exact: true }).fill('hi'); await A.keyboard.press('Enter'); await sleep(1000);
  await B.goto('http://127.0.0.1:5173/chats'); await sleep(1500);
  const callsLink = (p) => p.getByRole('link', { name: /^Calls/ });
  const badge = async (p) => (await callsLink(p).locator('.badge').count()) ? (await callsLink(p).locator('.badge').innerText()).trim() : '';

  // 1. B declines
  await A.getByRole('button', { name: 'Voice call', exact: true }).click();
  await B.getByRole('alertdialog', { name: /Incoming voice call/ }).waitFor({ timeout: 10000 });
  await sleep(600); await B.screenshot({ path: `${SH}/ring-B.png` });
  await B.getByRole('button', { name: 'Decline call' }).click(); await sleep(1200);
  check('Declined call gives no badge', (await badge(B)) === '', await badge(B));
  await B.goto('http://127.0.0.1:5173/calls');
  await B.getByRole('button', { name: /Declined incoming voice call from/ }).waitFor({ timeout: 8000 });
  check('Declined call is listed for B', true);
  check('Missed tab is empty', await (async () => { await B.getByRole('tab', { name: 'Missed' }).click(); await sleep(600); return (await B.getByText('No missed calls').count()) > 0; })());
  await B.getByRole('tab', { name: 'All' }).click();
  await B.goto('http://127.0.0.1:5173/chats'); await sleep(1500);

  // 2. A cancels -> B missed + badge + toast
  await A.getByRole('button', { name: 'Voice call', exact: true }).click();
  await B.getByRole('alertdialog', { name: /Incoming voice call/ }).waitFor({ timeout: 10000 });
  await A.getByRole('button', { name: 'End call' }).click();
  await B.getByText(/Missed call from|Missed .*call from/).first().waitFor({ timeout: 8000 });
  check('Missed-call toast with Call back appears', await B.getByRole('button', { name: 'Call back' }).count() > 0);
  check('Missed badge shows 1', (await badge(B)) === '1', await badge(B));
  await B.screenshot({ path: `${SH}/calls-badge-1280.png` });
  await callsLink(B).click(); await B.waitForURL(/\/calls/); await sleep(1200);
  check('Badge clears when /calls opens', (await badge(B)) === '', await badge(B));
  check('Missed row is listed', await B.getByRole('button', { name: /^Missed incoming voice call from/ }).count() === 1);
  await A.goto('http://127.0.0.1:5173/calls'); await sleep(1200);
  check('Caller sees it as Cancelled, not missed', await A.getByRole('button', { name: /^Cancelled outgoing voice call to/ }).count() === 1);
  await A.goBack(); await sleep(1500);

  // 3. answered with duration
  await A.getByRole('button', { name: 'Voice call', exact: true }).click();
  await B.goto('http://127.0.0.1:5173/chats'); await sleep(100);
  await B.getByRole('alertdialog', { name: /Incoming voice call/ }).waitFor({ timeout: 15000 }).catch(() => {});
  if (!(await B.getByRole('button', { name: 'Accept call' }).count())) { await A.getByRole('button', { name: 'End call' }).click().catch(() => {}); await sleep(500); await A.getByRole('button', { name: 'Voice call', exact: true }).click(); await B.getByRole('button', { name: 'Accept call' }).waitFor({ timeout: 10000 }); }
  await B.getByRole('button', { name: 'Accept call' }).click();
  await A.getByRole('button', { name: 'End call' }).waitFor(); await sleep(3500);
  await A.screenshot({ path: `${SH}/incall-A.png` }); await A.setViewportSize({ width: 390, height: 780 }); await sleep(500); await A.screenshot({ path: `${SH}/incall-A-phone.png` }); await A.setViewportSize({ width: 1280, height: 800 });
  await A.getByRole('button', { name: 'End call' }).click(); await sleep(1200);
  await B.goto('http://127.0.0.1:5173/calls'); await sleep(1200);
  const ans = B.getByRole('button', { name: /^Answered incoming voice call from/ });
  check('Answered call is listed', await ans.count() >= 1);
  check('Answered call shows a duration', /\d:\d\d/.test(await ans.first().locator('.call-dur').innerText().catch(() => '')));
  await ans.first().hover();
  check('Exact time on hover (title)', !!(await ans.first().getAttribute('title')));
  await B.screenshot({ path: `${SH}/calls-list-1280.png` });

  // 4. call back from details
  await ans.first().click();
  await B.getByRole('dialog').getByRole('button', { name: 'Call back', exact: true }).click();
  await A.getByRole('alertdialog', { name: /Incoming voice call/ }).waitFor({ timeout: 10000 });
  check('Call back rings the other person', true);
  await A.getByRole('button', { name: 'Decline call' }).click(); await sleep(1000);
  await B.getByRole('button', { name: /^Message|Message$/ }).count();

  // 5. mobile look + clear
  await B.setViewportSize({ width: 375, height: 740 }); await sleep(500);
  await B.goto('http://127.0.0.1:5173/calls'); await sleep(1200);
  await B.screenshot({ path: `${SH}/calls-list-375.png` });
  await B.getByRole('button', { name: /^Missed incoming voice call from/ }).first().click();
  await B.screenshot({ path: `${SH}/calls-actions-375.png` });
  check('Details offer Video call back and Message', await B.getByRole('button', { name: 'Video call back' }).count() === 1 && await B.getByRole('button', { name: 'Message', exact: true }).count() === 1);
  await B.keyboard.press('Escape');
  check('No horizontal scroll at 375px', await B.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await B.getByRole('button', { name: 'Clear history' }).click();
  await B.screenshot({ path: `${SH}/calls-clear-375.png` });
  await A.goto(A.url()); await sleep(2000);
  check('Call cards render in the chat', (await A.locator('.call-card').count()) >= 2);
  await A.screenshot({ path: `${SH}/callcard-A.png` });
  await A.setViewportSize({ width: 380, height: 760 }); await sleep(500); await A.screenshot({ path: `${SH}/callcard-A-phone.png` }); await A.setViewportSize({ width: 1280, height: 800 });
  await A.emulateMedia({ colorScheme: 'dark' }); await A.evaluate(()=>document.documentElement.setAttribute('data-theme','dark')); await sleep(400); await A.screenshot({ path: `${SH}/callcard-A-dark.png` });

  await B.getByRole('dialog').getByRole('button', { name: 'Clear history' }).click(); await sleep(800);
  check('Clear history empties the list', await B.getByText('No calls yet').count() === 1);
  await B.screenshot({ path: `${SH}/calls-empty-375.png` });
  await A.goto('http://127.0.0.1:5173/calls'); await sleep(1200);
  check("Clearing does not touch the other person's list", await A.locator('.call-row').count() >= 3);
  console.log(`\n${res.filter(Boolean).length}/${res.length} passed`);
  await b.close(); process.exit(res.every(Boolean) ? 0 : 1);
})().catch((e) => { console.log('SCRIPT ERROR', e.message.split('\n').slice(0,4).join(' | ')); process.exit(2); });
