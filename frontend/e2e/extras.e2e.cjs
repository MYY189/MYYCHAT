const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const poll = async (fn, ms = 25000) => { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) return false; await sleep(400); } };
const ok = []; const check = (n, v, x='') => { ok.push(v); console.log((v?'PASS ':'FAIL ')+n+(v?'':'  ['+x+']')); };
const M = '/tmp/chatsphere-live/media/';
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
  fs.writeFileSync(M + 'notes.pdf', '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const b = await chromium.launch();
  const U = {};
  for (const n of ['amy', 'ben', 'cat']) U[n] = await login(b, `${n}@example.com`);
  const { amy, ben, cat } = U;
  const out = require('child_process').execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import User, Contact
from spaces import services as sv
from spaces.models import SpaceMember
us={}
for e,n in [('amy','Amy'),('ben','Ben'),('cat','Cat')]:
    u=User.objects.get(email=e+'@example.com'); u.name=n; u.save(); us[e]=u
for a in us.values():
    for c in us.values():
        if a!=c: Contact.objects.get_or_create(owner=a,contact=c)
com=sv.create_space(us['amy'],{'kind':'community','name':'Lab'})[0]
for e in ('ben','cat'): sv.join(com,us[e],True)
SpaceMember.objects.filter(space=com,user=us['ben']).update(role='admin')
ch=sv.create_space(us['amy'],{'kind':'channel','name':'News'})[0]
sv.join(ch,us['cat'],True)
print('IDS=%d,%d'%(com.id,ch.id))
" 2>&1 | grep IDS=`).toString().trim().split('=')[1].split(',').map(Number);
  const [COM, CH] = out;
  const attached = async (p, kind, file) => { await p.locator(`input[aria-label="${kind}"]`).last().setInputFiles(file); await sleep(900); };

  // ---------- community: admin posts photo + video + document + poll + tag
  await amy.goto(`${BASE}/spaces/${COM}`); await amy.getByLabel('Write a post').waitFor();
  await attached(amy, 'Choose photos or videos', [M + 'photo.png', M + 'clip.webm']);
  await attached(amy, 'Choose documents', M + 'notes.pdf');
  check('Photo, video and document previews appear before posting', await amy.getByRole('list', { name: 'Attached' }).locator('li').count() === 3);
  await amy.getByRole('button', { name: 'Add poll', exact: true }).first().click();
  const dlg = amy.getByRole('dialog');
  await dlg.getByLabel('Question').fill('Meeting day?');
  await dlg.getByLabel('Option 1').fill('Monday'); await dlg.getByLabel('Option 2').fill('Friday');
  await dlg.getByRole('button', { name: 'Add poll' }).click();
  check('A poll can be attached', await amy.getByText('Poll: Meeting day?').count() === 1);
  await amy.getByLabel('Write a post').fill('Welcome @Be');
  await amy.getByRole('listbox', { name: 'People you can tag' }).waitFor({ timeout: 6000 });
  const tagNames = await amy.getByRole('option').allInnerTexts();
  check('Typing @ lists only admins (members stay hidden)', tagNames.length === 1 && tagNames[0].includes('Ben'), JSON.stringify(tagNames));
  await amy.getByLabel('Write a post').press('Enter');
  check('Enter picks the person instead of sending', (await amy.getByLabel('Write a post').inputValue()) === 'Welcome @Ben ');
  await amy.getByLabel('Write a post').type('details inside');
  await amy.getByRole('button', { name: 'Post', exact: true }).click();
  const post = amy.locator('.space-post').filter({ hasText: 'details inside' });
  await post.waitFor({ timeout: 8000 });
  check('The post shows a photo, a video, a document and a poll', await post.locator('img').count() === 1 && await post.locator('video').count() === 1 && await post.locator('.pm-file').count() === 1 && await post.getByRole('group', { name: /Poll: Meeting day/ }).count() === 1);
  check('The tag is highlighted', await post.locator('.mention', { hasText: '@Ben' }).count() === 1);
  await amy.screenshot({ path: SH + 'extras-community.png' });

  // member sees it and votes
  await cat.goto(`${BASE}/spaces/${COM}`);
  const cpost = cat.locator('.space-post').filter({ hasText: 'details inside' }); await cpost.waitFor({ timeout: 8000 });
  check('A member sees the files', await cpost.locator('img').count() === 1 && await cpost.getByRole('link', { name: /Download notes.pdf/ }).count() === 1);
  await cpost.getByRole('button', { name: /Monday/ }).click(); await sleep(900);
  check('Voting works and shows 100%', await cpost.getByRole('button', { name: /Monday/ }).getAttribute('aria-pressed') === 'true' && (await cpost.getByRole('group', { name: /Poll/ }).innerText()).includes('100%'));
  await amy.reload(); await amy.locator('.space-post').filter({ hasText: 'details inside' }).waitFor();
  check('The admin sees the vote count but not who voted', (await amy.getByRole('group', { name: /Poll/ }).innerText()).includes('1 vote') && !(await amy.getByRole('group', { name: /Poll/ }).innerText()).includes('Cat'));

  // comment with tag and photo
  await cpost.getByRole('button', { name: /comments?$/ }).click();
  await cat.getByLabel('Write a comment').fill('Thanks @');
  await cat.getByRole('listbox').waitFor({ timeout: 6000 });
  const cn = await cat.getByRole('option').allInnerTexts();
  check('Comment tags offer admins only', cn.length === 2 && cn.some((x) => x.includes('Amy')) && cn.some((x) => x.includes('Ben')) && !cn.some((x) => x.includes('Cat')), JSON.stringify(cn));
  await cat.getByRole('option', { name: /Amy/ }).click();
  await cat.locator('.comments').locator('input[aria-label="Choose photos or videos"]').setInputFiles(M + 'photo.png'); await sleep(900);
  await cat.getByRole('button', { name: 'Send comment' }).click();
  const cm = cat.locator('.comment').filter({ hasText: 'Thanks' }); await cm.waitFor({ timeout: 8000 });
  check('The comment keeps the tag and the photo', await cm.locator('.mention', { hasText: '@Amy' }).count() === 1 && await cm.locator('img').count() === 1);

  // ---------- channel: document-only post
  await amy.goto(`${BASE}/spaces/${CH}`); await amy.getByLabel('Write a post').waitFor();
  await attached(amy, 'Choose documents', M + 'notes.pdf');
  check('A post can be just a file', await amy.getByRole('button', { name: 'Post', exact: true }).isEnabled());
  await amy.getByRole('button', { name: 'Post', exact: true }).click();
  await cat.goto(`${BASE}/spaces/${CH}`);
  check('Channel followers get the document', await cat.getByRole('link', { name: /Download notes.pdf/ }).waitFor({ timeout: 8000 }).then(() => true).catch(() => false));

  // ---------- feed
  for (const p of [amy, ben, cat]) { await p.goto(BASE + '/feed'); await p.getByLabel("What's new?").waitFor(); }
  await amy.getByLabel("What's new?").fill('Big news @Ca');
  await amy.getByRole('listbox').waitFor({ timeout: 6000 });
  const o = await amy.getByRole('option').allInnerTexts();
  check('The feed @ box finds people by name', o.length >= 1 && o[0].includes('Cat'), JSON.stringify(o));
  await amy.getByRole('option', { name: /Cat/ }).click();
  await amy.getByLabel("What's new?").type('look');
  await attached(amy, 'Choose photos or videos', M + 'photo.png');
  await amy.getByRole('button', { name: 'Add poll', exact: true }).first().click();
  const d2 = amy.getByRole('dialog'); await d2.getByLabel('Question').fill('Like it?'); await d2.getByLabel('Option 1').fill('Yes'); await d2.getByLabel('Option 2').fill('No'); await d2.getByRole('button', { name: 'Add poll' }).click();
  await amy.getByRole('button', { name: 'Post', exact: true }).click();
  const fp = amy.locator('.soc-post').filter({ hasText: 'Big news' }); await fp.waitFor({ timeout: 8000 });
  check('A feed post shows photo, poll and a profile link tag', await fp.locator('img').count() === 1 && await fp.getByRole('group', { name: /Poll/ }).count() === 1 && await fp.locator('button.mention', { hasText: '@Cat' }).count() === 1);
  await amy.screenshot({ path: SH + 'extras-feed.png' });
  await cat.getByRole('tab', { name: 'Mentions' }).click();
  await cat.locator('.soc-post', { hasText: 'Big news' }).waitFor({ timeout: 8000 });
  check('The tagged person finds it under Mentions', true);
  check('The tag is marked as yours', await cat.locator('.mention.me').count() === 1);
  await cat.locator('.soc-post', { hasText: 'Big news' }).getByRole('button', { name: /^Yes/ }).click(); await sleep(800);
  check('Feed polls can be voted on', (await cat.locator('.soc-post', { hasText: 'Big news' }).getByRole('group', { name: /Poll/ }).innerText()).includes('100%'));
  await ben.getByRole('tab', { name: 'Mentions' }).click(); await sleep(900);
  check('Someone who was not tagged has an empty Mentions tab', await ben.getByText('Nobody has tagged you yet').count() === 1);
  await cat.locator('.soc-post', { hasText: 'Big news' }).locator('button.mention').click();
  check('Clicking a tag opens the profile', await cat.waitForURL(/\/feed\/u\/cat/, { timeout: 5000 }).then(() => true).catch(() => false));

  // ---------- group chat tags
  await amy.goto(BASE + '/chats'); await amy.getByRole('button', { name: 'New group' }).click();
  await amy.getByLabel('Group name').fill('Crew');
  await amy.getByText('Ben', { exact: true }).click(); await amy.getByText('Cat', { exact: true }).last().click();
  await amy.getByRole('button', { name: 'Create group' }).click();
  await amy.getByLabel('Message', { exact: true }).waitFor({ timeout: 10000 });
  await amy.getByLabel('Message', { exact: true }).fill('Hi @Be');
  await amy.getByRole('listbox').waitFor({ timeout: 6000 });
  check('In a group, @ lists the other members', (await amy.getByRole('option').allInnerTexts()).length === 1);
  await amy.getByLabel('Message', { exact: true }).press('Enter');
  await amy.getByLabel('Message', { exact: true }).type('lunch?');
  await amy.getByLabel('Message', { exact: true }).press('Enter');
  await ben.goto(BASE + '/chats'); await sleep(3500);
  await ben.getByText('Crew').first().click();
  await ben.locator('.bubble', { hasText: 'lunch?' }).waitFor({ timeout: 30000 });
  check('The tagged member sees a highlighted tag', await ben.locator('.bubble .mention.me', { hasText: '@Ben' }).count() === 1);
  await cat.goto(BASE + '/chats'); await sleep(3500); await cat.getByText('Crew').first().click();
  await cat.locator('.bubble', { hasText: 'lunch?' }).waitFor({ timeout: 30000 });
  check('Other members see it as a tag too, not as yours', await cat.locator('.bubble .mention', { hasText: '@Ben' }).count() === 1 && await cat.locator('.bubble .mention.me').count() === 0);
  await ben.screenshot({ path: SH + 'extras-chat.png' });

  await cat.setViewportSize({ width: 390, height: 800 }); await cat.goto(`${BASE}/spaces/${COM}`); await sleep(1200);
  check('No sideways overflow on a phone', await cat.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await cat.screenshot({ path: SH + 'extras-phone.png' });
  console.log(ok.every(Boolean) ? `ALL ${ok.length} PASSED` : `${ok.filter((x) => !x).length} FAILED`);
  await b.close();
})();
