// Responsive audit: logs in, visits each page at several widths, reports horizontal overflow and tiny tap targets.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (email) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + email.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : null; };
const WIDTHS = [[320,640],[390,800],[768,1024],[1024,768],[1440,900]];
const TPL = ['modern','professional','classic','aurora','minimal','bold'];
let bad = 0;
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
  await sleep(3000); // let the encryption key finish being created
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 3000 }).catch(() => {}); // V3.17 name step
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 2500 }).catch(() => {}); await page.getByRole('button', { name: 'Skip for now' }).click({ timeout: 4000 }).catch(() => {});
  await sleep(500);
}
const probe = () => {
  const vw = document.documentElement.clientWidth;
  const over = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    if (cs.position === 'fixed' && r.right > vw + 1 || r.right > vw + 1 && cs.position !== 'fixed') {
      // ignore anything inside an element that scrolls on its own
      let p = el.parentElement, scroll = false;
      while (p && p !== document.body) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') { scroll = true; break; } p = p.parentElement; }
      if (!scroll) over.push((el.className && String(el.className).slice(0,40)) || el.tagName);
    }
  }
  const small = [...document.querySelectorAll('button, a, [role=radio], [role=tab], select, input:not([type=hidden])')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && (r.height < 32 || r.width < 32) && getComputedStyle(e).visibility !== 'hidden'; }).map((e) => (e.getAttribute('aria-label') || e.className || e.tagName).toString().slice(0,30));
  return { docOver: document.documentElement.scrollWidth > vw + 1, over: [...new Set(over)].slice(0,6), small: [...new Set(small)].slice(0,6) };
};
(async () => {
  const b = await chromium.launch();
  const page = await (await b.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', String(e)));
  const T = process.argv[2] ? [process.argv[2]] : TPL;
  const setT = (t, th) => page.evaluate(([t, th]) => { localStorage.setItem('myy.template', t); localStorage.setItem('chatsphere.theme', th); }, [t, th]);
  await page.goto('http://127.0.0.1:5173/login');
  const check = async (name, path, w, h) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('http://127.0.0.1:5173' + path); await sleep(450);
    const r = await page.evaluate(probe);
    if (r.docOver || r.over.length) { bad++; console.log(`FAIL ${name} ${path} @${w}`, JSON.stringify(r)); }
    return r;
  };
  for (const t of T) { await setT(t, 'light'); for (const [w,h] of WIDTHS) { await check(t, '/login', w, h); } }
  await login(page, 'resp@example.com');
  for (const t of T) {
    await setT(t, t === 'bold' || t === 'aurora' ? 'dark' : 'light');
    for (const path of ['/chats','/contacts','/meetings','/spaces','/feed','/ai','/notes','/settings']) {
      for (const [w,h] of WIDTHS) { await check(t, path, w, h); }
    }
  }
  console.log(bad ? `\n${bad} responsive problems` : '\nno overflow found');
  await b.close();
})();
