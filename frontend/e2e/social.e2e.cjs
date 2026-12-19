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
  const [A, B, C, D] = [];
  const U = {};
  for (const n of ['amy', 'ben', 'cat', 'dan']) U[n] = await login(b, `${n}@example.com`);
  const { amy, ben, cat, dan } = U;
  require('child_process').execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import User
for e,n in [('amy','Amy'),('ben','Ben'),('cat','Cat'),('dan','Dan')]:
    u=User.objects.get(email=e+'@example.com'); u.name=n; u.save()
"`);
  for (const p of [amy, ben, cat, dan]) { await p.goto(BASE + '/feed'); await p.getByLabel("What's new?").waitFor(); }
  const feedText = (p) => p.locator('.soc-scroll').innerText();
  const post = async (p, t) => { await p.getByLabel("What's new?").fill(t); await p.getByRole('button', { name: 'Post', exact: true }).click(); await p.locator('.soc-post', { hasText: t }).waitFor({ timeout: 8000 }); };

  await post(amy, 'Hello from Amy');
  check('A new post appears at the top of your feed', await amy.locator('.soc-post').first().innerText().then((t) => t.includes('Hello from Amy')));
  await cat.reload(); await cat.getByLabel("What's new?").waitFor();
  check('A public post shows in For you for other people', await cat.locator('.soc-post', { hasText: 'Hello from Amy' }).waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
  await cat.getByRole('tab', { name: 'Following' }).click(); await sleep(700);
  check('It is not in Following until you follow', !(await feedText(cat)).includes('Hello from Amy'));

  // like
  await cat.getByRole('tab', { name: 'For you' }).click();
  await cat.locator('.soc-post', { hasText: 'Hello from Amy' }).getByRole('button', { name: 'Like' }).click();
  await sleep(600);
  check('Liking toggles and counts', await cat.locator('.soc-post', { hasText: 'Hello from Amy' }).getByRole('button', { name: 'Unlike' }).innerText().then((t) => t.trim() === '1'));

  // private account
  await ben.getByRole('switch', { name: /Private account/ }).click(); await sleep(800);
  check('Switching to a private account is confirmed', await ben.getByText(/Only approved followers see your posts/).count() > 0);
  await post(ben, 'Ben secret thought');
  await cat.getByRole('tab', { name: 'Following' }).click(); await cat.getByRole('tab', { name: 'For you' }).click(); await sleep(800);
  check('A private account post is not in other people\'s For you', !(await feedText(cat)).includes('Ben secret thought'));
  await cat.goto(BASE + '/feed/u/ben'); await cat.getByText('This account is private').waitFor();
  check('A private profile shows a lock and no posts', !(await feedText(cat)).includes('Ben secret thought'));
  await cat.getByRole('button', { name: 'Follow request' }).count();
  await cat.getByRole('main').getByRole('button', { name: /^Request Ben/ }).click(); await sleep(700);
  check('Following a private account sends a request', await cat.getByRole('button', { name: /Cancel request to Ben/ }).count() === 1);
  check('Still cannot read posts while pending', !(await feedText(cat)).includes('Ben secret thought'));

  // Ben approves
  await ben.goto(BASE + '/feed'); await ben.getByRole('tab', { name: 'Discover' }).click();
  await ben.getByRole('region', { name: 'Follow requests' }).waitFor({ timeout: 8000 });
  await ben.screenshot({ path: SH + 'social-requests.png' });
  await ben.getByRole('button', { name: 'Accept' }).click(); await sleep(800);
  check('The owner sees the request and accepts it', await ben.getByRole('region', { name: 'Follow requests' }).count() === 0);
  await cat.reload(); await cat.getByText('Ben secret thought').waitFor({ timeout: 8000 });
  check('After approval the follower can read the posts', true);
  await cat.goto(BASE + '/feed'); await cat.getByRole('tab', { name: 'Following' }).click(); await sleep(900);
  check('And they appear in Following', (await feedText(cat)).includes('Ben secret thought'));

  // stranger cannot open it
  await dan.goto(BASE + '/feed/u/ben'); await dan.getByText('This account is private').waitFor();
  check('A stranger sees only the private notice', !(await feedText(dan)).includes('Ben secret thought'));
  await dan.screenshot({ path: SH + 'social-private.png' });

  // replies
  await cat.goto(BASE + '/feed'); await sleep(500);
  await cat.locator('.soc-post', { hasText: 'Hello from Amy' }).locator('.soc-text').click();
  await cat.getByLabel('Reply to Amy').fill('Nice one Amy!'); await cat.getByRole('button', { name: 'Reply', exact: true }).last().click();
  await cat.locator('.soc-post', { hasText: 'Nice one Amy!' }).waitFor({ timeout: 8000 });
  await amy.goto(BASE + '/feed'); await amy.getByLabel("What's new?").waitFor();
  check('A reply is counted on the original post', await amy.locator('.soc-post', { hasText: 'Hello from Amy' }).getByRole('button', { name: 'Reply' }).innerText().then((t) => t.trim() === '1'));
  check('Replies are not in the main feed', !(await feedText(amy)).includes('Nice one Amy!'));
  await amy.locator('.soc-post', { hasText: 'Hello from Amy' }).locator('.soc-text').click();
  await amy.locator('.soc-post', { hasText: 'Nice one Amy!' }).waitFor({ timeout: 8000 });
  check('The reply shows in the thread', true);
  await amy.screenshot({ path: SH + 'social-thread.png' });
  check('Post code is not shown on the post', (await amy.locator('.post-code').count()) === 0 && !/T-[A-Z0-9]{8}/.test(await amy.locator('.soc-main').innerText()));
  await amy.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await amy.locator('button[aria-label="Share post"]').first().click(); await sleep(500);
  const shared = await amy.evaluate(() => navigator.clipboard.readText());
  check('Shared link carries the unique code', /\/feed\/post\/T-[A-Z0-9]{8}$/.test(shared));
  await ben.goto(shared); await sleep(1500);
  check('Opening the shared link shows the post', (await ben.locator('.soc-main').innerText()).includes('Hello from Amy'));


  // suggestions and search
  await amy.goto(BASE + '/feed/u/cat'); await amy.getByRole('main').getByRole('button', { name: /^Follow Cat/ }).click(); await sleep(600);
  await dan.goto(BASE + '/feed/u/amy'); await dan.getByRole('main').getByRole('button', { name: /^Follow Amy/ }).click(); await sleep(600);
  await dan.goto(BASE + '/feed'); await dan.getByRole('tab', { name: 'Discover' }).click();
  await dan.getByRole('region', { name: 'Suggested people' }).getByText('Followed by 1 person you follow').waitFor({ timeout: 8000 });
  check('Suggestions explain why (friend of someone you follow)', (await dan.getByRole('region', { name: 'Suggested people' }).innerText()).includes('Cat'));
  await dan.screenshot({ path: SH + 'social-discover.png' });
  await dan.getByLabel('Search people').fill('ca'); await dan.getByRole('region', { name: 'Search results' }).getByText('@cat').waitFor({ timeout: 8000 });
  check('Search finds people by name', true);
  await dan.getByLabel('Search people').fill('zzzz'); await dan.getByText(/No one found/).waitFor({ timeout: 8000 });
  check('Search says when nobody matches', true);

  // delete
  await amy.goto(BASE + '/feed'); amy.once('dialog', (d) => d.accept());
  await amy.locator('.soc-post', { hasText: 'Hello from Amy' }).getByRole('button', { name: 'Delete post' }).click(); await sleep(900);
  check('Deleting your post removes it', !(await feedText(amy)).includes('Hello from Amy'));
  await cat.goto(BASE + '/feed/u/cat'); await cat.locator('.soc-post', { hasText: 'Nice one' }).waitFor({ timeout: 4000 }).catch(() => {});
  await cat.goto(BASE + '/feed/u/ben'); await cat.locator('.soc-post').first().waitFor({ timeout: 8000 });
  check('Only your own posts have a delete button', await cat.getByRole('button', { name: 'Delete post' }).count() === 0);
  await dan.setViewportSize({ width: 390, height: 800 }); await dan.goto(BASE + '/feed'); await sleep(900);
  check('No sideways overflow on a phone', await dan.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await dan.screenshot({ path: SH + 'social-phone.png' });
  console.log(ok.every(Boolean) ? `ALL ${ok.length} PASSED` : `${ok.filter((x) => !x).length} FAILED`);
  await b.close();
})();
