const { chromium } = require('playwright');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const res = []; const check = (n, ok, x='') => { res.push(ok); console.log((ok?'PASS ':'FAIL ')+n+(ok?'':'  ['+x+']')); };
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
(async () => {
  const b = await chromium.launch();
  const mk = async (w) => { const c = await b.newContext({ viewport: { width: w, height: 800 } }); const p = await c.newPage(); p.on('pageerror', e => console.log('PAGEERROR', String(e))); return p; };
  const A = await mk(1280), B = await mk(1280);
  await login(A, 'nalice@example.com'); await login(B, 'nbob@example.com');
  const api = (p) => async (method, path, body) => p.evaluate(async ([m, u, bd]) => {
    const r = await fetch('/api/auth/refresh/', { method: 'POST', credentials: 'include' });
    const t = (await r.json()).access;
    const x = await fetch(u, { method: m, headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: bd ? JSON.stringify(bd) : undefined });
    let j = null; try { j = await x.json(); } catch {}
    return { s: x.status, j };
  }, [method, path, body]);
  const ca = api(A), cb = api(B);
  const meA = (await ca('GET', '/api/social/me/')).j; await cb('GET', '/api/social/me/');
  const meAcc = (await ca('GET', '/api/me/')).j; const bId = (await cb('GET', '/api/me/')).j.id;
  const post = (await ca('POST', '/api/social/posts/', { text: 'hello world from A' })).j;
  const postId = post.id || (post.post && post.post.id);
  check('A created a post', !!postId, JSON.stringify(post).slice(0, 200));

  await A.goto('http://127.0.0.1:5173/notifications'); await sleep(1500);
  check('Empty state shown first', await A.getByText('No notifications yet').count() > 0);
  const nav = A.getByRole('link', { name: /^Notifications/ });
  check('Nav has Notifications item', await nav.count() > 0);

  await cb('POST', '/api/social/posts/', { text: 'hey @' + meA.handle + ' look', mentions: [{ id: meAcc.id }] });
  await cb('POST', '/api/social/posts/', { text: 'nice post', parent_id: postId });
  await A.getByText(/mentioned you/).first().waitFor({ timeout: 8000 }).catch(() => {});
  check('Mention appears live', await A.getByText(/mentioned you/).count() > 0);
  check('Reply appears live', await A.getByText(/replied to your post/).count() > 0);
  check('Nav badge shows 2', await A.getByRole('link', { name: 'Notifications, 2 unread' }).count() > 0);
  check('Unread rows highlighted', await A.locator('.nt-item.is-unread').count() === 2);
  check('Grouped under Today', await A.getByRole('heading', { name: 'Today' }).count() > 0);
  await A.screenshot({ path: '/tmp/chatsphere-live/shots/notif-1280.png' });

  await A.getByRole('button', { name: 'Mentions' }).click(); await sleep(800);
  check('Mentions filter shows 1 row', await A.locator('.nt-item').count() === 1);
  await A.getByRole('button', { name: /^Replies/ }).click(); await sleep(800);
  check('Replies filter shows 1 row', await A.locator('.nt-item').count() === 1);
  await A.getByRole('button', { name: /^All/ }).click(); await sleep(800);

  await A.locator('.nt-main', { hasText: 'replied' }).click();
  await A.waitForURL(/\/feed\/post\/\d+/, { timeout: 8000 }).catch(() => {});
  check('Click navigates to the post', /\/feed\/post\/\d+/.test(A.url()), A.url());
  const cnt = (await ca('GET', '/api/notifications/unread-count/')).j.count;
  check('Click marked it read (1 left)', cnt === 1, String(cnt));

  // meeting invite for B
  await ca('POST', '/api/contacts/', { user_id: bId });
  const m = (await ca('POST', '/api/meetings/', { title: 'Standup' })).j;
  const code = m.code || (m.meeting && m.meeting.code);
  await B.goto('http://127.0.0.1:5173/notifications'); await sleep(1500);
  await ca('POST', `/api/meetings/${code}/invite/`, { user_ids: [bId] });
  await B.getByText(/invited you to Standup/).waitFor({ timeout: 8000 }).catch(() => {});
  check('Invite appears live for invitee', await B.getByText(/invited you to Standup/).count() > 0);
  await B.getByRole('button', { name: /^Invites/ }).click(); await sleep(600);
  check('Invites filter shows it', await B.locator('.nt-item').count() === 1);
  // hover delete
  await B.locator('.nt-row').hover(); await B.getByRole('button', { name: /^Delete notification/ }).click(); await sleep(600);
  check('Delete removes the row', await B.locator('.nt-item').count() === 0);

  await A.goto('http://127.0.0.1:5173/notifications'); await sleep(1500);
  await A.getByRole('button', { name: 'Mark all read' }).click(); await sleep(800);
  check('Mark all read clears unread', await A.locator('.nt-item.is-unread').count() === 0 && (await ca('GET', '/api/notifications/unread-count/')).j.count === 0);
  check('Badge gone', await A.getByRole('link', { name: 'Notifications', exact: true }).count() > 0);

  await ca('POST', '/api/social/posts/', { text: 'another @' + meA.handle, mentions: [{ id: meAcc.id }] }).catch(()=>{});
  await cb('POST', '/api/social/posts/', { text: 'phone check @' + meA.handle + ' with a quite long line of text to wrap', mentions: [{ id: meAcc.id }] });
  const S = A; await S.setViewportSize({ width: 375, height: 740 });
  await S.goto('http://127.0.0.1:5173/notifications'); await sleep(1500);
  await S.screenshot({ path: '/tmp/chatsphere-live/shots/notif-375.png' });
  check('No horizontal scroll at 375px', await S.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log(`\n${res.filter(Boolean).length}/${res.length} passed`);
  await b.close(); process.exit(res.every(Boolean) ? 0 : 1);
})().catch((e) => { console.log('SCRIPT ERROR', e.message.split('\n').slice(0,3).join(' | ')); process.exit(2); });
