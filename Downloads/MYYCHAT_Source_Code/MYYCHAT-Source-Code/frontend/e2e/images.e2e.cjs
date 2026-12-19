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



(async () => {
  const b = await chromium.launch();
  const { page: A } = await login(b, 'alice@example.com');
  const { page: B } = await login(b, 'bob@example.com');
  execSync(`cd ../backend && python manage.py shell -c "
from accounts.models import User, Contact
from chat.models import Conversation, ConversationMember
a=User.objects.get(email='alice@example.com'); a.name='Alice'; a.save()
b=User.objects.get(email='bob@example.com'); b.name='Bob'; b.save()
Contact.objects.get_or_create(owner=a,contact=b)
g=Conversation.objects.create(type='group',name='Study Group',created_by=a)
ConversationMember.objects.create(conversation=g,user=a,role='admin'); ConversationMember.objects.create(conversation=g,user=b)
" 2>&1 | tail -1`);
  await A.goto(BASE + '/spaces'); await sleep(1500);
  await A.getByRole('button', { name: 'New community', exact: true }).click();
  await A.getByRole('textbox', { name: 'Name' }).fill('Photo Lab');
  await A.getByRole('button', { name: 'Create', exact: true }).click();
  await A.waitForURL(/\/spaces\/\d+/, { timeout: 8000 });
  await A.getByRole('button', { name: 'Manage' }).click();
  await A.getByLabel('Choose banner image').setInputFiles('/tmp/chatsphere-live/banner.png');
  await A.locator('.imged-banner img').waitFor({ timeout: 8000 });
  check('Banner shows in the editor after upload', await A.locator('.imged-banner img').count() === 1);
  await A.getByLabel('Choose photo', { exact: true }).setInputFiles('/tmp/chatsphere-live/photo.png');
  await A.locator('.imged-avatar img').waitFor({ timeout: 8000 });
  check('Photo shows in the editor after upload', await A.locator('.imged-avatar img').count() === 1);
  await A.screenshot({ path: SH + 'img-editor.png' });
  await A.keyboard.press('Escape'); await sleep(600);
  check('Space header uses the photo', await A.locator('.sx-head .avatar img').count() === 1);
  check('Cover banner appears in the space', await A.locator('.sx-cover img').count() === 1);
  check('Photo appears in the list', await A.locator('.spaces-panel .row-item .avatar img').count() === 1);
  await A.screenshot({ path: SH + 'img-space.png' });
  await A.getByRole('button', { name: 'Manage' }).click();
  await A.getByRole('button', { name: 'Remove', exact: true }).first().click(); await sleep(1200);
  check('Banner can be removed', await A.locator('.imged-banner img').count() === 0);
  await A.keyboard.press('Escape');
  const url = A.url();
  // a member cannot edit
  await execSync(`cd ../backend && python manage.py shell -c "
from accounts.models import User
from spaces.models import Space, SpaceMember
s=Space.objects.get(name='Photo Lab'); b=User.objects.get(email='bob@example.com')
SpaceMember.objects.get_or_create(space=s,user=b)
" 2>&1 | tail -1`);
  await B.goto(url); await sleep(1500);
  await B.getByRole('button', { name: 'Info' }).click(); await sleep(600);
  check('Members see no edit buttons', await B.getByLabel('Add photo').count() === 0 && await B.getByLabel('Change photo').count() === 0 && await B.getByText(/banner/i).filter({ hasText: /Add|Change/ }).count() === 0);
  await B.keyboard.press('Escape');
  // group chat
  await A.goto(BASE + '/chats'); await sleep(1500);
  await A.getByText('Study Group', { exact: true }).first().click(); await sleep(900);
  await A.getByRole('button', { name: /info/i }).first().click(); await sleep(700);
  await A.getByLabel('Choose photo', { exact: true }).setInputFiles('/tmp/chatsphere-live/photo.png');
  await A.locator('.imged-avatar img').waitFor({ timeout: 8000 });
  check('Group admin can set the group photo', true);
  await A.keyboard.press('Escape'); await sleep(500);
  check('Group photo shows in the chat list', await A.locator('.row-item .avatar img').count() >= 1);
  await b.close();
  process.exit(ok.every(Boolean) ? 0 : 1);
})();
