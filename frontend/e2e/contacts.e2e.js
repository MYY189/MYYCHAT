const { chromium } = require('playwright');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (email) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + email.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const results = [];
const check = (n, ok, x='') => { results.push(ok); console.log((ok?'PASS ':'FAIL ')+n+(ok?'':'  ['+x+']')); };

async function login(page, email) {
  await page.goto('http://127.0.0.1:5173/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Type the characters above').waitFor();
  await sleep(500);
  await page.getByLabel('Type the characters above').fill(lastCaptcha());
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').waitFor();
  await sleep(500);
  await page.getByLabel('6-digit code').fill(lastOtp(email));
  await page.getByRole('button', { name: /Verify and continue/ }).click();
  await page.waitForURL(/\/chats/, { timeout: 15000 });
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 3000 }).catch(() => {}); // V3.17 name step
  await page.getByRole('button', { name: 'Skip for now' }).click({ timeout: 4000 }).catch(() => {});
}

(async () => {
  const b = await chromium.launch();
  const mk = async () => { const c = await b.newContext({ viewport: { width: 1200, height: 800 }, permissions: [] }); const p = await c.newPage(); p.on('pageerror', e => console.log('PAGEERROR', String(e))); return p; };
  const bob = await mk(), alice = await mk();

  await login(bob, 'bob@example.com');
  check('Bob logs in through the UI', true);
  await bob.goto('http://127.0.0.1:5173/settings');
  await bob.getByPlaceholder('+14155550123').fill('+923001234567');
  await bob.locator('label.field:has(span:text-is("Name")) input').fill('Bob Khan').catch(()=>{});
  await bob.getByRole('button', { name: /Save/ }).first().click();
  await bob.getByText('Profile saved').waitFor({ timeout: 8000 }).then(() => check('Bob saves his phone number', true)).catch(() => check('Bob saves his phone number', false, 'no toast'));
  await bob.goto('http://127.0.0.1:5173/chats');

  await login(alice, 'alice@example.com');
  check('Alice logs in through the UI', true);
  await alice.goto('http://127.0.0.1:5173/contacts');
  await alice.getByRole('button', { name: /Find people/ }).first().click();
  await alice.screenshot({ path: '/tmp/chatsphere-live/find1.png' });
  // phone search, typed the local way
  await alice.getByPlaceholder('300 1234567').fill('0300 1234567');
  await alice.getByRole('button', { name: 'Search', exact: true }).click();
  await alice.locator('.user-row', { hasText: 'Bob Khan' }).waitFor({ timeout: 8000 }).then(() => check('Phone search "0300 1234567" finds Bob (default +92)', true)).catch(() => check('Phone search finds Bob', false));
  await alice.screenshot({ path: '/tmp/chatsphere-live/find2.png' });
  await alice.getByRole('button', { name: 'Add contact' }).click();
  await alice.getByText('✓ In contacts').waitFor({ timeout: 6000 }).then(() => check('Add contact shows "In contacts"', true)).catch(() => check('Add contact shows In contacts', false));
  // email search
  await alice.getByRole('tab', { name: 'Email' }).click();
  await alice.getByPlaceholder('name@example.com').fill('bob@example.com');
  await alice.getByRole('button', { name: 'Search', exact: true }).click();
  await alice.locator('.user-row', { hasText: 'Bob Khan' }).last().waitFor({ timeout: 8000 }).then(() => check('Email search finds Bob', true)).catch(() => check('Email search finds Bob', false));
  // wrong email -> nothing
  await alice.getByPlaceholder('name@example.com').fill('nobody@example.com');
  await alice.getByRole('button', { name: 'Search', exact: true }).click();
  await alice.getByText(/No one found/).waitFor({ timeout: 8000 }).then(() => check('Unknown email shows "No one found"', true)).catch(() => check('Unknown email shows No one found', false));
  // close dialog, contacts list + search
  await alice.keyboard.press('Escape');
  await sleep(400);
  if (await alice.getByRole('dialog').count()) await alice.getByRole('button', { name: /close/i }).first().click().catch(()=>{});
  await alice.locator('.panel .user-row', { hasText: 'Bob Khan' }).first().waitFor({ timeout: 6000 }).then(() => check('Bob appears in Alice\'s contacts', true)).catch(() => check('Bob appears in contacts', false));
  check('Contact row shows his full phone number', await alice.locator('.panel .user-row', { hasText: '+923001234567' }).count() > 0);
  const search = alice.getByLabel('Search your contacts');
  await search.fill('0300123');
  check('Contacts search by phone digits matches', await alice.locator('.panel .user-row', { hasText: 'Bob Khan' }).count() > 0);
  await search.fill('bob@exa');
  check('Contacts search by email matches', await alice.locator('.panel .user-row', { hasText: 'Bob Khan' }).count() > 0);
  await search.fill('zzz');
  check('Contacts search with no match hides the row', await alice.locator('.panel .user-row', { hasText: 'Bob Khan' }).count() === 0);
  await search.fill('');
  await alice.screenshot({ path: '/tmp/chatsphere-live/contacts.png' });
  // message him
  await alice.getByRole('button', { name: 'Message Bob Khan' }).click();
  await alice.waitForURL(/\/chats\/\d+/, { timeout: 10000 });
  await alice.getByLabel('Message', { exact: true }).fill('Hello Bob from MYY');
  await alice.keyboard.press('Enter');
  await bob.reload(); await sleep(1500);
  await bob.getByText(/Alice/).first().click().catch(()=>{});
  await bob.getByText('Hello Bob from MYY').waitFor({ timeout: 10000 }).then(() => check('Bob receives and decrypts Alice\'s message', true)).catch(() => check('Bob receives message', false));
  await bob.screenshot({ path: '/tmp/chatsphere-live/bobchat.png' });
  console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
  await b.close();
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.log('SCRIPT ERROR', e.message.split('\n')[0]); process.exit(2); });
