// Captures the real app screens used in the project proposal.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT = '/tmp/chatsphere-live/proposal/';
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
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
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 3000 }).catch(() => {}); // V3.17 name step
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 2500 }).catch(() => {}); await page.getByRole('button', { name: 'Skip for now' }).click({ timeout: 4000 }).catch(() => {});
}
const D = { width: 1280, height: 800 };
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'] });
  const mk = async (vp = D) => { const c = await b.newContext({ viewport: vp, permissions: ['camera','microphone'] }); const p = await c.newPage(); p.on('pageerror', e => console.log('PAGEERROR', String(e))); return p; };
  const alice = await mk(), bob = await mk();
  // login screen (logged-out), desktop and mobile
  await alice.goto('http://127.0.0.1:5173/login'); await sleep(800);
  await alice.screenshot({ path: OUT + '01-login.png' });
  await alice.setViewportSize({ width: 375, height: 760 }); await sleep(300);
  await alice.screenshot({ path: OUT + '02-login-mobile.png' });
  await alice.setViewportSize(D);
  await login(bob, 'bob@example.com'); await login(alice, 'alice@example.com');
  for (const [p, n] of [[bob,'Bob Khan'],[alice,'Alice Ahmed']]) {
    await p.goto('http://127.0.0.1:5173/settings'); await sleep(800);
    await p.locator('label.field:has(span:text-is("Name")) input').fill(n);
    await p.getByRole('button', { name: /Save profile/ }).first().click(); await sleep(800);
  }
  // alice adds bob by email
  await alice.goto('http://127.0.0.1:5173/contacts'); await sleep(1200);
  await alice.getByRole('button', { name: /Find people/ }).first().click();
  await alice.getByRole('tab', { name: 'Email' }).click();
  await alice.getByPlaceholder('name@example.com').fill('bob@example.com');
  await alice.getByRole('button', { name: 'Search', exact: true }).click();
  await alice.locator('.user-row', { hasText: 'Bob Khan' }).waitFor();
  await alice.screenshot({ path: OUT + '03-find-people.png' });
  await alice.getByRole('button', { name: 'Add contact' }).click(); await sleep(800);
  await alice.keyboard.press('Escape'); await sleep(300);
  await alice.getByRole('button', { name: 'Message Bob Khan' }).click();
  await alice.waitForURL(/\/chats\/\d+/); await sleep(800);
  const say = async (p, t) => { await p.getByLabel('Message', { exact: true }).fill(t); await p.keyboard.press('Enter'); await sleep(900); };
  await say(alice, 'Hi Bob! Is the lab project proposal ready?');
  await bob.goto(alice.url()); await sleep(2500);
  await say(bob, 'Almost. I am adding screenshots of the MYY app now.');
  await say(alice, 'Great. Remember the chat is end-to-end encrypted 🔒');
  await sleep(800);
  await alice.screenshot({ path: OUT + '04-chat.png' });
  // QR dialog
  await alice.getByRole('button', { name: 'Chat info', exact: true }).click(); await sleep(900);
  await alice.screenshot({ path: OUT + '05-qr-safety.png' });
  await alice.keyboard.press('Escape'); await sleep(300);
  // AI
  await alice.goto('http://127.0.0.1:5173/ai'); await sleep(1200);
  await alice.getByRole('button', { name: /New chat/ }).first().click(); await alice.waitForURL(/\/ai\/\d+/); await sleep(600);
  await alice.getByLabel('Message the assistant').fill('Give me a short checklist for a web technology lab project');
  await alice.keyboard.press('Enter'); await alice.getByText(/short checklist/).waitFor({ timeout: 15000 }); await sleep(500);
  await alice.screenshot({ path: OUT + '06-ai.png' });
  // Notes
  await alice.goto('http://127.0.0.1:5173/notes'); await sleep(1200);
  for (const [t, body] of [['Lab checklist', 'Proposal\nScreenshots\nDemo for Sir Hassan'], ['Project ideas', 'Group video call with a shared whiteboard.']]) {
    const old = alice.url();
    await alice.getByRole('button', { name: /New note/ }).first().click(); await alice.waitForURL((u) => /\/notes\/\d+/.test(u.href) && u.href !== old); await sleep(300);
    await alice.getByLabel('Note title').fill(t); await alice.getByLabel('Note text').fill(body); await sleep(1200);
  }
  await alice.getByRole('button', { name: 'Pin note' }).click(); await sleep(800);
  await alice.screenshot({ path: OUT + '07-notes.png' });
  // Meetings
  await alice.goto('http://127.0.0.1:5173/meetings'); await sleep(1000);
  await alice.getByRole('button', { name: /New/ }).first().click();
  await alice.getByPlaceholder('Weekly sync').fill('Web Technology Lab Review');
  await alice.getByRole('button', { name: 'Create meeting' }).click(); await sleep(1200);
  await alice.screenshot({ path: OUT + '08-meetings.png' });
  await alice.locator('button.btn-primary', { hasText: /^(Start|Join)$/ }).first().click(); await alice.waitForURL(/\/meet\//); await sleep(2000);
  await alice.screenshot({ path: OUT + '09-meet-lobby.png' });
  const join = alice.getByRole('button', { name: /Start|Join|Enter/ }).first();
  await join.click().catch(() => {}); await sleep(3000);
  await alice.locator('.ctl').nth(1).click().catch(() => {}); await sleep(800);
  await alice.screenshot({ path: OUT + '10-meet-room.png' });
  // Palettes: switch attributes in place (a reload would race the rotating refresh cookie)
  await alice.goto('http://127.0.0.1:5173/settings'); await sleep(1500);
  await alice.screenshot({ path: OUT + '11-settings.png' });
  await alice.getByRole('link', { name: 'Chats' }).click(); await alice.locator('.row-item').first().waitFor({ timeout: 10000 });
  await alice.locator('.row-item').first().click(); await sleep(1000);
  const setAttrs = (p, t) => alice.evaluate(([a, b]) => { document.documentElement.setAttribute('data-palette', a); document.documentElement.setAttribute('data-theme', b); }, [p, t]);
  for (const p of ['indigo','emerald','rose','ocean']) { await setAttrs(p, 'light'); await sleep(400); await alice.screenshot({ path: OUT + `12-palette-${p}.png` }); }
  await setAttrs('indigo', 'dark'); await sleep(400);
  await alice.screenshot({ path: OUT + '13-dark.png' });
  await setAttrs('indigo', 'light');
  await alice.setViewportSize({ width: 375, height: 760 }); await sleep(600);
  await alice.getByRole('button', { name: 'Back to chats' }).click(); await sleep(800);
  await alice.screenshot({ path: OUT + '14-mobile-list.png' });
  await alice.locator('.row-item').first().click(); await sleep(1200);
  await alice.screenshot({ path: OUT + '15-mobile-chat.png' });
  console.log('done'); await b.close();
})().catch((e) => { console.log('SCRIPT ERROR', e.message.split('\n').slice(0,4).join(' | ')); process.exit(2); });
