const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const ok = []; const check = (n, v, x='') => { ok.push(v); console.log((v?'PASS ':'FAIL ')+n+(v?'':'  ['+x+']')); };
const BASE = 'http://127.0.0.1:5173', M = '/tmp/chatsphere-live/media/', SH = '/tmp/chatsphere-live/shots/';

async function login(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 850 }, permissions: ['geolocation'], geolocation: { latitude: 31.52, longitude: 74.35, accuracy: 20 } });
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
  return { page, ctx };
}
const attach = async (p, item, file) => {
  await p.getByRole('button', { name: 'Attach', exact: true }).click();
  if (file) { const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('menuitem', { name: item }).click()]); await fc.setFiles(file); }
  else await p.getByRole('menuitem', { name: item }).click();
};
const tab = (p, n) => p.locator('.ed-tabs').getByRole('button', { name: n }).click();

(async () => {
  const b = await chromium.launch();
  const { page: A, ctx: cA } = await login(b, 'alice@example.com'); global.__A = A;
  const { page: B } = await login(b, 'bob@example.com');
  execSync(`cd ../../backend && python manage.py shell -c "
from accounts.models import User, Contact
from chat.services import get_or_create_direct
a=User.objects.get(email='alice@example.com'); a.name='Alice'; a.save()
b=User.objects.get(email='bob@example.com'); b.name='Bob'; b.save()
Contact.objects.get_or_create(owner=a,contact=b); Contact.objects.get_or_create(owner=b,contact=a)
get_or_create_direct(a,b)
" 2>&1 | tail -2`);
  await A.goto(BASE + '/chats'); await B.goto(BASE + '/chats'); await sleep(2500);
  await A.getByText('Bob', { exact: true }).first().click();
  await B.getByText('Alice', { exact: true }).first().click(); await sleep(1000);

  // 1. photo editor
  await attach(A, 'Photos & videos', M + 'photo.png');
  await A.locator('.ed').waitFor();
  check('Photo editor opens before sending', true);
  await tab(A, 'Crop');
  await A.getByRole('button', { name: 'Rotate 90°' }).click();
  await A.getByRole('button', { name: 'Square', exact: true }).click();
  await tab(A, 'Filters'); await A.locator('.ed-filter', { hasText: 'Mono' }).click();
  await tab(A, 'Text'); await A.getByRole('button', { name: 'Add text' }).click();
  await A.getByLabel('Text', { exact: true }).fill('Hello MYY');
  check('Text overlay is added to the preview', await A.locator('.ed-item', { hasText: 'Hello MYY' }).count() === 1);
  await tab(A, 'Stickers'); await A.getByRole('button', { name: 'Add 🔥' }).click();
  await tab(A, 'Draw');
  const bb = await A.locator('.ed-draw').boundingBox();
  await A.mouse.move(bb.x + 30, bb.y + 30); await A.mouse.down(); await A.mouse.move(bb.x + 120, bb.y + 90, { steps: 8 }); await A.mouse.up();
  await A.screenshot({ path: SH + 'rich-editor.png' });
  await A.getByLabel('Caption').fill('Edited photo');
  await A.locator('.ed-go').click();
  await B.locator('.att-img').first().waitFor({ timeout: 15000 });
  const dim = await B.locator('.att-img').first().evaluate((i) => new Promise((r) => { const f = () => r([i.naturalWidth, i.naturalHeight]); i.complete ? f() : (i.onload = f); }));
  check('Edited photo arrives cropped to a square', Math.abs(dim[0] - dim[1]) <= 2 && dim[0] > 100, JSON.stringify(dim));
  check('Caption arrives with the photo', await B.getByText('Edited photo').count() > 0);

  // 2. viewer
  await B.locator('.att-open').first().click();
  await B.locator('.mv').waitFor();
  await B.locator('.mv-zoom').dblclick();
  check('Viewer zooms on double click', await B.locator('.mv-zoom-badge').count() === 1);
  check('Viewer shows the caption', await B.locator('.mv-caption', { hasText: 'Edited photo' }).count() === 1);
  await B.screenshot({ path: SH + 'rich-viewer.png' });
  await B.keyboard.press('Escape'); await sleep(300);
  check('Viewer closes with Escape', await B.locator('.mv').count() === 0);

  // 3. video editor + trim
  await attach(A, 'Photos & videos', M + 'clip.webm');
  await A.locator('.ed-strip').waitFor(); await sleep(1500);
  await A.getByRole('slider', { name: 'Trim start' }).focus();
  for (let i = 0; i < 10; i++) await A.keyboard.press('ArrowRight');
  await A.getByRole('slider', { name: 'Trim end' }).focus();
  for (let i = 0; i < 10; i++) await A.keyboard.press('ArrowLeft');
  const len = await A.locator('.ed-len').innerText();
  check('Trim handles shorten the clip to 3 s', /0:03/.test(len), len);
  await tab(A, 'Filters'); await A.locator('.ed-filter', { hasText: 'Warm' }).click();
  await A.screenshot({ path: SH + 'rich-video-editor.png' });
  await A.locator('.ed-go').click();
  await A.locator('.ed-busy').waitFor({ timeout: 5000 }).then(() => check('Export shows progress', true)).catch(() => check('Export shows progress', false));
  await B.locator('.card-video').first().waitFor({ timeout: 30000 }).then(() => check('Edited video is delivered', true)).catch(() => check('Edited video is delivered', false));
  const cd = await B.locator('.cv-dur').first().innerText().catch(() => '');
  check('Delivered video is about 3 s long', /0:0[2-4]/.test(cd), cd);

  // 4. cinematic player
  await B.locator('.card-video').first().click();
  await B.locator('.vp').waitFor();
  await B.locator('.vp-big').click().catch(() => {});
  await sleep(1200);
  const t1 = await B.locator('.vp-video').evaluate((v) => v.currentTime);
  check('Player plays the video', t1 > 0.3, String(t1));
  await B.locator('.vp').hover();
  await B.getByRole('button', { name: 'Playback speed' }).click();
  await B.getByRole('menuitemradio', { name: '1.5×' }).click();
  check('Speed menu changes playback rate', await B.locator('.vp-video').evaluate((v) => v.playbackRate) === 1.5);
  await B.getByRole('button', { name: 'Quality' }).click();
  check('Quality menu lists the available source', await B.getByRole('menuitemradio', { name: 'Original' }).count() === 1);
  await B.keyboard.press('Escape');
  await B.locator('.vp').focus(); await B.keyboard.press('0'); await B.keyboard.press('k'); await sleep(600); await B.keyboard.press('k'); await sleep(300);
  check('Keyboard K pauses', await B.locator('.vp-video').evaluate((v) => v.paused));
  await B.keyboard.press('ArrowRight');
  await B.locator('.vp-bar').hover({ position: { x: 100, y: 10 } });
  check('Timeline hover shows a thumbnail preview', await B.locator('.vp-tip canvas').count() === 1);
  await B.screenshot({ path: SH + 'rich-player.png' });
  await B.keyboard.press('Escape'); await B.keyboard.press('Escape'); await sleep(300);
  if (await B.locator('.mv').count()) await B.getByRole('button', { name: 'Close viewer' }).click();

  // 5. location + live location
  await attach(A, 'Location');
  await A.getByRole('button', { name: 'Send current location' }).click();
  await B.locator('.card-loc').first().waitFor({ timeout: 10000 });
  check('Current location arrives as a map card', /31\.52000, 74\.35000/.test(await B.locator('.card-loc').first().innerText()));
  await attach(A, 'Location');
  await A.getByRole('button', { name: /Share live location/ }).click();
  await B.locator('.card-loc strong', { hasText: /^Live location$/ }).waitFor({ timeout: 10000 });
  check('Live location shows as live for the receiver', true);
  await cA.setGeolocation({ latitude: 31.53, longitude: 74.36, accuracy: 15 });
  await B.waitForFunction(() => [...document.querySelectorAll('.loc-text small')].some((a) => /Updated/.test(a.textContent)), null, { timeout: 40000 })
    .then(() => check('Live location shows fresh updates on the receiver\'s card', true)).catch(() => check('Live location shows fresh updates on the receiver\'s card', false));
  await A.getByRole('button', { name: 'Stop sharing' }).click();
  await B.locator('.card-loc strong', { hasText: 'Live location ended' }).waitFor({ timeout: 8000 }).then(() => check('Stopping live location ends it for the receiver', true)).catch(() => check('Stopping live location ends it for the receiver', false));
  await B.screenshot({ path: SH + 'rich-location.png' });

  // 6. contact
  await attach(A, 'Contact');
  await A.locator('.pick-list li', { hasText: 'Bob' }).getByRole('button', { name: 'Send' }).click();
  await B.locator('.card-contact').first().waitFor({ timeout: 8000 }).then(() => check('Contact card is delivered', true)).catch(() => check('Contact card is delivered', false));

  await B.screenshot({ path: SH + 'rich-contact.png' }); await A.screenshot({ path: SH + 'rich-contact-A.png' });
  // 7. poll
  await attach(A, 'Poll');
  await A.getByLabel('Question').fill('Lunch?');
  await A.getByLabel('Option 1').fill('Pizza'); await A.getByLabel('Option 2').fill('Sushi');
  await A.getByRole('button', { name: 'Send poll' }).click();
  await B.locator('.card-poll').first().waitFor({ timeout: 8000 });
  await B.locator('.card-poll .poll-opt', { hasText: 'Sushi' }).click();
  await A.waitForFunction(() => [...document.querySelectorAll('.poll-opt')].some((o) => o.textContent.includes('Sushi') && o.querySelector('.poll-n')?.textContent === '1'), null, { timeout: 8000 })
    .then(() => check('Vote shows up live for the poll creator', true)).catch(() => check('Vote shows up live for the poll creator', false));
  await A.getByRole('button', { name: 'End poll' }).click();
  await sleep(800);
  check('Ended poll is locked for voters', await B.locator('.card-poll .poll-opt').first().isDisabled());
  await B.screenshot({ path: SH + 'rich-poll.png' });

  // 8. GIF
  await attach(A, 'GIF');
  const [fc] = await Promise.all([A.waitForEvent('filechooser'), A.getByRole('button', { name: /Choose a GIF from your device/ }).click()]);
  await fc.setFiles(M + 'anim.gif');
  await sleep(2500);
  check('GIF file is delivered and displayed', await B.locator('.att-img').count() >= 2);

  // 9. reaction + forward
  const bubble = B.locator('.msg.theirs .bubble').filter({ hasText: 'Edited photo' }).first();
  await bubble.hover();
  await bubble.getByRole('button', { name: 'React' }).click();
  await bubble.getByRole('menuitem', { name: 'React 👍' }).click();
  await A.locator('.react-chip', { hasText: '👍' }).first().waitFor({ timeout: 8000 }).then(() => check('Reaction reaches the sender in real time', true)).catch(() => check('Reaction reaches the sender in real time', false));
  const ab = A.locator('.msg.mine .bubble').filter({ hasText: 'Edited photo' }).first();
  await ab.hover(); await ab.getByRole('button', { name: 'More actions' }).click();
  await ab.getByRole('menuitem', { name: 'Forward' }).click();
  await A.locator('.dialog li', { hasText: 'Bob' }).locator('input').check();
  await A.getByRole('button', { name: /^Forward/ }).click();
  await B.locator('.fwd-tag').first().waitFor({ timeout: 15000 }).then(() => check('Forwarded photo arrives labelled "Forwarded"', true)).catch(() => check('Forwarded photo arrives labelled "Forwarded"', false));

  // 10. phone width editor
  await A.setViewportSize({ width: 375, height: 740 });
  await attach(A, 'Photos & videos', M + 'photo.png');
  await A.locator('.ed').waitFor(); await sleep(600);
  check('Editor has no horizontal scroll at 375 px', !(await A.evaluate(() => document.querySelector('.ed').scrollWidth > innerWidth + 1)));
  await A.screenshot({ path: SH + 'rich-editor-375.png' });
  const fails = ok.filter((x) => !x).length;
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  await b.close();
})().catch(async (e) => { console.log('SCRIPT ERROR', String(e).slice(0,300)); try { const pg = global.__A; if (pg) { await pg.screenshot({ path: SH + 'rich-fail.png' }); console.log((await pg.locator('.ed').innerHTML().catch(()=>'')).slice(0,1500)); } } catch {} process.exit(1); });
