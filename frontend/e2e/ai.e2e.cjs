const { chromium } = require('playwright');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const res = []; const check = (n, ok, x='') => { res.push(ok); console.log((ok?'PASS ':'FAIL ')+n+(ok?'':'  ['+x+']')); };
const mock = () => fs.readFileSync('/tmp/chatsphere-live/mock_llm.log','utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
(async () => {
  const b = await chromium.launch();
  const page = await (await b.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
  page.on('pageerror', e => console.log('PAGEERROR', String(e)));
  const email = 'ai@example.com';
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
  await page.goto('http://127.0.0.1:5173/ai'); await sleep(1500);
  await page.screenshot({ path: '/tmp/chatsphere-live/shots/dbg.png' });
  await page.getByRole('button', { name: /New chat/ }).first().click();
  await page.waitForURL(/\/ai\/\d+/); await sleep(800);
  check('Model picker lists the configured provider', (await page.locator('select.ai-model option').allInnerTexts()).join().includes('Llama'));
  // settings: instructions + memory reach the model
  await page.getByRole('button', { name: 'Assistant settings' }).click();
  await page.getByLabel('How should it answer?').fill('Answer in one line.');
  await page.getByLabel('Things to remember about me').fill('I live in Lahore.');
  await page.getByRole('button', { name: 'Save', exact: true }).click(); await sleep(800);
  // send
  await page.getByLabel('Message the assistant').fill('Hello assistant');
  await page.keyboard.press('Enter');
  await page.getByText('You said: Hello assistant').waitFor({ timeout: 15000 }).then(() => check('Assistant reply appears', true)).catch(() => check('Assistant reply appears', false));
  check('Markdown list rendered', await page.locator('.md li').count() === 2);
  check('Markdown bold rendered', await page.locator('.md strong', { hasText: 'bold' }).count() === 1);
  check('Code block rendered', await page.locator('.md-code pre code', { hasText: "print('hello')" }).count() === 1);
  const first = mock().pop();
  const sys = first.messages[0].content;
  check('System prompt carries instructions and memory', sys.includes('Answer in one line.') && sys.includes('I live in Lahore.'));
  check('Model name sent to provider', first.model === 'mock-llama');
  check('Chat auto-titled from first message', await page.locator('.row-item strong', { hasText: 'Hello assistant' }).count() === 1);
  // history is sent on the next turn
  await page.getByLabel('Message the assistant').fill('And again');
  await page.keyboard.press('Enter');
  await page.getByText('You said: And again').waitFor({ timeout: 15000 });
  const second = mock().pop();
  check('Conversation history is sent', second.messages.filter((m) => m.role !== 'system').length === 3, JSON.stringify(second.messages.map(m=>m.role)));
  // persistence
  await page.reload(); await sleep(1500);
  check('History persists after reload', await page.getByText('You said: Hello assistant').count() === 1);
  // error handling
  await page.getByLabel('Message the assistant').fill('please FAIL now');
  await page.keyboard.press('Enter'); await sleep(1500);
  check('Provider error is shown, draft kept', await page.getByLabel('Message the assistant').inputValue() === 'please FAIL now' && await page.locator('.toast-error').count() > 0);
  await page.screenshot({ path: '/tmp/chatsphere-live/shots/ai-1200.png' });
  // quota shown
  check('Daily quota shown', await page.getByText(/left today/).count() > 0);
  // rename
  await page.getByRole('button', { name: /rename chat/ }).click();
  await page.getByLabel('Chat title').fill('My renamed chat'); await page.keyboard.press('Enter'); await sleep(800);
  check('RENAME updates the list', await page.locator('.row-item strong', { hasText: 'My renamed chat' }).count() === 1);
  // delete chat
  await page.getByRole('button', { name: 'Delete chat' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click(); await sleep(800);
  check('DELETE removes the chat', await page.getByText('Ask anything').count() > 0);
  // mobile
  await page.setViewportSize({ width: 375, height: 740 });
  await page.getByRole('button', { name: /New chat/ }).first().click(); await page.waitForURL(/\/ai\/\d+/); await sleep(600);
  await page.getByLabel('Message the assistant').fill('Hi on mobile'); await page.keyboard.press('Enter');
  await page.getByText('You said: Hi on mobile').waitFor({ timeout: 15000 });
  await page.screenshot({ path: '/tmp/chatsphere-live/shots/ai-375.png' });
  check('No horizontal overflow on mobile', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  console.log(`\n${res.filter(Boolean).length}/${res.length} passed`);
  await b.close(); process.exit(res.every(Boolean) ? 0 : 1);
})().catch((e) => { console.log('SCRIPT ERROR', e.message.split('\n').slice(0,3).join(' | ')); process.exit(2); });
