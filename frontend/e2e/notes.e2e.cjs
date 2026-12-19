const { chromium } = require('playwright');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const res = []; const check = (n, ok, x='') => { res.push(ok); console.log((ok?'PASS ':'FAIL ')+n+(ok?'':'  ['+x+']')); };
const fresh = async (page) => { const old = page.url(); await page.getByRole('button', { name: /New note/ }).first().click(); await page.waitForURL((u) => /\/notes\/\d+/.test(u.href) && u.href !== old); await sleep(300); };
(async () => {
  const b = await chromium.launch();
  const page = await (await b.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
  page.on('pageerror', e => console.log('PAGEERROR', String(e)));
  const email = 'notes@example.com';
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
  await page.goto('http://127.0.0.1:5173/notes'); await sleep(1500);
  check('Empty state shown', await page.getByText('No notes yet').count() > 0);
  // CREATE
  await fresh(page);
  await page.getByLabel('Note title').fill('Groceries');
  await page.getByLabel('Note text').fill('milk, eggs, bread');
  await page.getByText('Saved', { exact: true }).waitFor({ timeout: 6000 }).then(() => check('Autosaves after typing', true)).catch(() => check('Autosaves after typing', false));
  check('Note appears in list', await page.locator('.note-row', { hasText: 'Groceries' }).count() === 1);
  // SERVER SEES ONLY CIPHERTEXT
  const raw = await page.evaluate(async () => { const t = await (await fetch('/api/auth/refresh/', { method: 'POST', credentials: 'include' })).json().catch(() => null); return t && t.access ? await (await fetch('/api/notes/', { headers: { Authorization: 'Bearer ' + t.access } })).text() : 'noauth'; });
  check('Server stores no plaintext', raw !== 'noauth' && !raw.includes('Groceries') && !raw.includes('milk'), raw.slice(0, 80));
  // READ after reload
  await page.reload(); await sleep(1500);
  await page.locator('.note-row', { hasText: 'Groceries' }).click();
  check('READ: body decrypts after reload', (await page.getByLabel('Note text').inputValue()) === 'milk, eggs, bread');
  // UPDATE
  await page.getByLabel('Note text').fill('milk, eggs, bread, rice');
  await page.getByText('Saved', { exact: true }).waitFor({ timeout: 6000 });
  await page.reload(); await sleep(1500);
  await page.locator('.note-row', { hasText: 'Groceries' }).click();
  check('UPDATE persists', (await page.getByLabel('Note text').inputValue()).includes('rice'));
  // second note + pin + search
  await fresh(page);
  await page.getByLabel('Note title').fill('Ideas'); await page.getByLabel('Note text').fill('build a rocket');
  await page.getByText('Saved', { exact: true }).waitFor({ timeout: 6000 });
  await page.getByRole('button', { name: 'Pin note' }).click(); await sleep(800);
  check('Pinned note moves to top', (await page.locator('.note-row strong').first().innerText()) === 'Ideas');
  await page.getByLabel('Search notes').fill('rice');
  check('Search finds by body text', await page.locator('.note-row').count() === 1 && await page.locator('.note-row', { hasText: 'Groceries' }).count() === 1);
  await page.getByLabel('Search notes').fill('');
  // empty note is discarded
  await fresh(page); await sleep(600);
  await page.locator('.note-row', { hasText: 'Groceries' }).click(); await sleep(1200);
  check('Never-written note is discarded', await page.locator('.note-row').count() === 2, String(await page.locator('.note-row').count()));
  // DELETE one
  await page.getByRole('button', { name: 'Delete note' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click(); await sleep(800);
  check('DELETE removes the note', await page.locator('.note-row', { hasText: 'Groceries' }).count() === 0 && await page.locator('.note-row').count() === 1);
  // DELETE all
  await page.getByRole('button', { name: 'Delete all notes' }).click();
  await page.getByRole('button', { name: 'Delete all', exact: true }).click(); await sleep(800);
  check('Delete all empties the list', await page.getByText('No notes yet').count() > 0);
  // mobile
  await page.setViewportSize({ width: 375, height: 740 });
  await fresh(page);
  await page.getByLabel('Note title').fill('Mobile note'); await sleep(1200);
  await page.screenshot({ path: '/tmp/chatsphere-live/shots/note-375.png' });
  check('No horizontal overflow on mobile', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  console.log(`\n${res.filter(Boolean).length}/${res.length} passed`);
  await b.close(); process.exit(res.every(Boolean) ? 0 : 1);
})().catch((e) => { console.log('SCRIPT ERROR', e.message.split('\n').slice(0,3).join(' | ')); process.exit(2); });
