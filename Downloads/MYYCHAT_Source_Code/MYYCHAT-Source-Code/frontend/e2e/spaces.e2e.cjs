const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const ok = []; const check = (n, v, x='') => { ok.push(v); console.log((v?'PASS ':'FAIL ')+n+(v?'':'  ['+x+']')); };
const BASE = 'http://127.0.0.1:5173', SH = '/tmp/chatsphere-live/shots/';
async function login(b, email, vp = { width: 1200, height: 850 }) {
  const ctx = await b.newContext({ viewport: vp });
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
  const b = await chromium.launch();
  const names = ['alice', 'bob', 'cara', 'dina', 'eve'];
  const P = {}; for (const n of names) P[n] = await login(b, `${n}@example.com`);
  execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import User, Contact
us={}
for e in ['alice','bob','cara','dina','eve']:
    u=User.objects.get(email=e+'@example.com'); u.name=e.capitalize(); u.save(); us[e]=u
for e in ['bob','cara']: Contact.objects.get_or_create(owner=us['alice'],contact=us[e])
" 2>&1 | tail -1`);
  const A = P.alice;
  // ---- Alice creates a community
  await A.goto(BASE + '/spaces'); await sleep(1500);
  await A.getByRole('button', { name: 'New community', exact: true }).click();
  await A.getByLabel('Name').fill('Web Lab Batch');
  await A.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForURL(/\/spaces\/\d+/, { timeout: 8000 });
  const sid = A.url().match(/spaces\/(\d+)/)[1];
  await A.getByText(/you are the owner/).first().waitFor({ timeout: 8000 }).catch(() => {});
  check('Creator becomes the owner', await A.getByText(/you are the owner/).count() === 1);
  // add Bob and Cara from contacts, make Bob an admin
  await A.getByRole('button', { name: 'Manage' }).click();
  await A.getByRole('button', { name: 'Choose contacts' }).click();
  await A.getByLabel('Add Bob').check(); await A.getByLabel('Add Cara').check();
  await A.getByRole('button', { name: /Add 2 selected/ }).click();
  await A.locator('[data-member="bob@example.com"]').waitFor({ timeout: 6000 });
  check('Admin sees the member list with contact details', await A.locator('[data-member="cara@example.com"]').count() === 1);
  await A.getByRole('button', { name: 'Make Bob an admin' }).click();
  await A.locator('[data-member="bob@example.com"]').getByText('Admin').waitFor({ timeout: 6000 });
  check('Several admins: Bob is promoted', true);
  const link = await A.getByLabel('Invite link').inputValue();
  check('Invite link is shown to admins', /\/join\/[\w-]+$/.test(link), link);
  await A.screenshot({ path: SH + 'space-admin.png' });
  await A.keyboard.press('Escape');

  // ---- members: Cara hidden view
  const C = P.cara, B = P.bob;
  await C.goto(`${BASE}/spaces/${sid}`); await B.goto(`${BASE}/spaces/${sid}`); await sleep(2000);
  check('Member cannot post (read-only bar, no composer)', await C.getByText('Only admins can post here.').count() === 1 && await C.getByLabel('Write a post').count() === 0);
  await C.getByRole('button', { name: 'Info' }).click();
  const ctext = await C.getByRole('dialog').innerText();
  check('Member sees only a count, not who is in', /3 members/.test(ctext) && !/example\.com/.test(ctext) && !/Bob|Alice/.test(ctext.replace('Web Lab Batch', '')), ctext);
  check('Member has no member list, invite link or add tools', await C.getByLabel('Invite link').count() === 0 && await C.getByRole('button', { name: 'Choose contacts' }).count() === 0);
  const apiStatus = await C.evaluate(async (id) => { const t = Object.keys(sessionStorage).concat(Object.keys(localStorage)); const r = await fetch(`/api/spaces/${id}/members/`, { credentials: 'include' }); return r.status; }, sid);
  console.log('   (members endpoint without token ->', apiStatus, ')');
  await C.keyboard.press('Escape');

  // ---- posting: owner and second admin, live to member
  await A.getByLabel('Write a post').fill('Welcome to the batch'); await A.getByRole('button', { name: 'Post', exact: true }).click();
  await C.locator('.space-post', { hasText: 'Welcome to the batch' }).waitFor({ timeout: 6000 }).then(() => check('Owner post reaches members live', true)).catch(() => check('Owner post reaches members live', false));
  await B.getByLabel('Write a post').fill('Lab on Monday from Bob'); await B.getByRole('button', { name: 'Post', exact: true }).click();
  await C.locator('.space-post', { hasText: 'Lab on Monday' }).waitFor({ timeout: 6000 }).then(() => check('A second admin can post too', true)).catch(() => check('A second admin can post too', false));
  check('Community posts show which admin wrote them', (await C.locator('.space-post', { hasText: 'Lab on Monday' }).innerText()).includes('Bob'));
  // reaction + comment
  await C.locator('.space-post', { hasText: 'Welcome' }).getByRole('button', { name: 'React 👍' }).click();
  await A.locator('.space-post', { hasText: 'Welcome' }).locator('.react', { hasText: '👍' }).locator('i').waitFor({ timeout: 6000 }).then(() => check('Reactions update for everyone as counts', true)).catch(() => check('Reactions update for everyone as counts', false));
  await C.locator('.space-post', { hasText: 'Welcome' }).getByRole('button', { name: /comment/ }).click();
  await C.getByLabel('Write a comment').fill('Thanks, see you'); await C.getByRole('button', { name: 'Send comment' }).click();
  await A.locator('.space-post', { hasText: 'Welcome' }).getByRole('button', { name: /1 comment/ }).waitFor({ timeout: 12000 });
  await A.locator('.space-post', { hasText: 'Welcome' }).getByRole('button', { name: /comment/ }).click();
  const comm = await A.locator('.comment', { hasText: 'Thanks, see you' }).innerText();
  check('Comment shows the name but never email or phone', /Cara/.test(comm) && !/@|\+\d/.test(comm), comm);
  // edit/pin
  await A.locator('.space-post', { hasText: 'Welcome' }).getByRole('button', { name: 'Pin' }).click();
  await C.locator('.pinned-bar', { hasText: 'Welcome' }).waitFor({ timeout: 6000 }).then(() => check('Pinned post shows for members', true)).catch(() => check('Pinned post shows for members', false));
  await C.screenshot({ path: SH + 'space-member.png' });
  // unread badge for a member who is elsewhere
  await C.goto(BASE + '/contacts'); await sleep(800);
  await A.getByLabel('Write a post').fill('Quiz on Thursday'); await A.getByRole('button', { name: 'Post', exact: true }).click(); await sleep(1500);
  check('Unread count shows on the Groups tab', (await C.getByRole('link', { name: 'Communities' }).innerText()).includes('1') || await C.getByLabel(/1 unread/).count() > 0);

  // ---- channel
  await A.goto(BASE + '/spaces'); await sleep(1000);
  await A.getByRole('button', { name: 'New channel', exact: true }).click();
  await A.getByRole('textbox', { name: 'Name' }).fill('Campus News');
  await A.getByRole('switch').click();
  await A.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForURL(/\/spaces\/\d+/); const cid = A.url().match(/spaces\/(\d+)/)[1];
  const D = P.dina, E = P.eve;
  await D.goto(BASE + '/spaces'); await sleep(1200);
  await D.getByRole('button', { name: 'Find channels' }).first().click();
  await D.getByLabel('Search public channels').fill('campus');
  await D.getByRole('button', { name: 'Follow' }).click();
  await D.waitForURL(new RegExp('/spaces/' + cid), { timeout: 8000 });
  check('A public channel can be found by name and followed', true);
  await D.getByLabel('Search public channels').count();
  await E.goto(BASE + '/spaces'); await sleep(1000);
  await E.getByRole('button', { name: 'Find channels' }).first().click(); await E.getByLabel('Search public channels').fill('web lab'); await sleep(900);
  check('Communities never appear in channel search', await E.getByText('Web Lab Batch').count() === 0);
  await E.keyboard.press('Escape');
  await E.getByRole('button', { name: 'Find channels' }).first().click(); await E.getByLabel('Search public channels').fill('campus');
  await E.getByRole('button', { name: 'Follow' }).click(); await E.waitForURL(new RegExp('/spaces/' + cid), { timeout: 8000 });
  await A.getByLabel('Write a post').fill('Library open late'); await A.getByRole('button', { name: 'Post', exact: true }).click();
  await D.locator('.space-post', { hasText: 'Library open late' }).waitFor({ timeout: 6000 });
  check('Followers read channel posts, author hidden', !(await D.locator('.space-post', { hasText: 'Library open late' }).innerText()).includes('Alice'));
  check('Channel followers cannot comment', await D.getByRole('button', { name: /comment/ }).count() === 0);
  await sleep(1500); await D.getByRole('button', { name: 'Info' }).click();
  const dtext = await D.getByRole('dialog').innerText();
  check('Followers see only a follower count', /3 followers/.test(dtext) && !/example\.com/.test(dtext), dtext);
  await D.keyboard.press('Escape');
  await A.getByRole('button', { name: 'Manage' }).click();
  await A.locator('[data-member="dina@example.com"]').waitFor({ timeout: 6000 }).then(() => check('The channel admin sees every follower', true)).catch(() => check('The channel admin sees every follower', false));
  await A.keyboard.press('Escape');

  // ---- invite link for the private community
  await E.goto(link); await sleep(1500);
  check('Invite page shows name and count only', await E.getByText('Web Lab Batch').count() > 0 && /3 members/.test(await E.locator('.join-card').innerText()));
  await E.getByRole('button', { name: 'Join' }).click();
  await E.waitForURL(new RegExp('/spaces/' + sid), { timeout: 8000 });
  await E.getByText('Quiz on Thursday').first().waitFor({ timeout: 8000 }).catch(() => {});
  check('Joining by invite link works', await E.getByText('Quiz on Thursday').count() > 0);
  // owner leaves -> needs another admin; remove member by admin
  await C.goto(`${BASE}/spaces/${sid}`); await sleep(1500);
  await A.goto(`${BASE}/spaces/${sid}`); await sleep(1200);
  await A.getByRole('button', { name: 'Manage' }).click();
  await A.getByRole('button', { name: 'Remove Cara' }).click();
  await C.waitForURL(/\/spaces$/, { timeout: 8000 }).then(() => check('A removed member loses access immediately', true)).catch(() => check('A removed member loses access immediately', false));
  console.log(ok.filter(Boolean).length + '/' + ok.length + ' checks passed');
  await b.close(); process.exit(ok.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
