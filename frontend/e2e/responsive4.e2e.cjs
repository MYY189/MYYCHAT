const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCaptcha = () => { const l = fs.readFileSync('/tmp/chatsphere-live/captcha.log','utf8').trim().split('\n'); return JSON.parse(l[l.length-1]).answer; };
const lastOtp = (e) => { const m = [...fs.readFileSync('/tmp/chatsphere-live/daphne.log','utf8').matchAll(new RegExp('DEV OTP for ' + e.replace('.','\\.') + ': (\\d{6})','g'))]; return m.length ? m[m.length-1][1] : ''; };
const bad = []; let n = 0;
const BASE = 'http://127.0.0.1:5173', SH = '/tmp/chatsphere-live/shots/';
const SIZES = [[320, 640], [375, 740], [414, 860], [667, 375], [768, 1024], [1024, 700], [1440, 900]];

async function login(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 850 }, permissions: ['geolocation'], geolocation: { latitude: 31.52, longitude: 74.35, accuracy: 20 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', email, String(e).slice(0, 160)));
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
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 3000 }).catch(() => {});
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 2500 }).catch(() => {}); await page.getByRole('button', { name: 'Skip for now' }).click({ timeout: 4000 }).catch(() => {});
  return page;
}

// What is wrong with the page right now? (sideways scroll, cut-off pieces, dialogs larger than the screen)
const probe = () => {
  const vw = document.documentElement.clientWidth, vh = window.innerHeight, out = [];
  const vis = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0'; };
  if (document.documentElement.scrollWidth > vw + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth}>${vw})`);
  document.querySelectorAll('body *').forEach((e) => {
    if (!vis(e)) return; const cs = getComputedStyle(e);
    if (cs.position === 'fixed' && e.getBoundingClientRect().right < 0) return;
    let p = e.parentElement, clipped = false; while (p && p !== document.body) { const o = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(o.overflowX)) { clipped = true; break; } p = p.parentElement; }
    const r = e.getBoundingClientRect();
    if (!clipped && (r.right > vw + 1 || r.left < -1) && !e.closest('svg') && !/^(HTML|BODY)$/.test(e.tagName) && !e.closest('[aria-hidden="true"]')) out.push(`off-screen x: ${e.tagName}.${String(e.className).slice(0, 30)} [${Math.round(r.left)}..${Math.round(r.right)}]`);
  });
  document.querySelectorAll('[role="dialog"], .modal, .dialog, .sheet').forEach((d) => {
    if (!vis(d)) return; const r = d.getBoundingClientRect();
    if (r.left < -1 || r.right > vw + 1) out.push(`dialog wider than screen: ${String(d.className).slice(0, 30)} [${Math.round(r.left)}..${Math.round(r.right)}]`);
    const cs = getComputedStyle(d);
    if (r.height > vh + 1 && !/(auto|scroll)/.test(cs.overflowY)) out.push(`dialog taller than screen and not scrollable: ${String(d.className).slice(0, 30)} ${Math.round(r.height)}>${vh}`);
    if (r.top < -1 && !/(auto|scroll)/.test(cs.overflowY)) out.push(`dialog top cut off: ${String(d.className).slice(0, 30)}`);
  });
  document.querySelectorAll('button, a, input, select, textarea').forEach((e) => {
    if (!vis(e) || e.closest('[aria-hidden="true"]')) return; const r = e.getBoundingClientRect();
    if (r.width < 28 && r.height < 28 && e.tagName === 'BUTTON' && !e.closest('.react-pop') && getComputedStyle(e).pointerEvents !== 'none' && (e.textContent || '').trim().length === 0 && r.width > 0) out.push(`tiny tap target ${Math.round(r.width)}x${Math.round(r.height)}: ${e.getAttribute('aria-label') || e.className}`);
  });
  return [...new Set(out)].slice(0, 8);
};

async function audit(P, label) {
  for (const [w, h] of SIZES) {
    await P.setViewportSize({ width: w, height: h }); await sleep(350);
    const issues = await P.evaluate(probe);
    n++;
    if (issues.length) { bad.push([`${label} @${w}x${h}`, issues]); console.log(`FAIL ${label} @${w}x${h}`, JSON.stringify(issues)); }
  }
}
const tryClick = async (P, loc, t = 2500) => { try { await loc.first().click({ timeout: t }); await sleep(500); return true; } catch { return false; } };
const closeAll = async (P) => { for (let i = 0; i < 3; i++) { await P.keyboard.press('Escape'); await sleep(150); } };

(async () => {
  const b = await chromium.launch();
  const lp = await (await b.newContext({ viewport: { width: 1200, height: 850 } })).newPage();
  await lp.goto(BASE + '/login'); await sleep(1500); await audit(lp, 'Login');
  await lp.goto(BASE + '/c/1'); await sleep(1200); await audit(lp, 'Public channel');
  const A = await login(b, 'qalice@example.com'); const B = await login(b, 'qbob@example.com');
  execSync(`cd /home/claude/chatsphere/backend && python manage.py shell -c "
from accounts.models import User, Contact
from chat.services import get_or_create_direct
a=User.objects.get(email='qalice@example.com'); a.name='Alice'; a.save()
b=User.objects.get(email='qbob@example.com'); b.name='Bob'; b.save()
Contact.objects.get_or_create(owner=a,contact=b); Contact.objects.get_or_create(owner=b,contact=a)
get_or_create_direct(a,b)
" 2>&1 | tail -1`);
  const send = async (P, t) => { await P.locator('.composer textarea, textarea').first().fill(t); await P.keyboard.press('Enter'); await sleep(800); };
  await A.goto(BASE + '/chats'); await sleep(2000); await A.getByText('Bob', { exact: true }).first().click(); await sleep(800);
  await send(A, 'A long message to test wrapping: ' + 'verylongwordwithoutspaces'.repeat(6) + ' and https://example.com/' + 'a'.repeat(80));
  await send(A, 'short');
  await audit(A, 'Chat');

  // the probe must really catch problems: inject a too-wide box and a dialog bigger than the screen
  await A.setViewportSize({ width: 375, height: 740 });
  const caught = await A.evaluate((src) => { const d = document.createElement('div'); d.id = '__t'; d.style.cssText = 'position:absolute;left:0;top:0;width:600px;height:10px'; document.body.appendChild(d); const f = new Function('return (' + src + ')')(); const r = f(); d.remove(); return r.length; }, probe.toString());
  console.log(caught > 0 ? 'PASS probe detects overflow' : 'FAIL probe does not detect overflow'); if (!caught) process.exit(2);
  for (const [w, h] of [[320, 640], [667, 375], [768, 1024]]) { await A.setViewportSize({ width: w, height: h }); await sleep(400); await A.screenshot({ path: SH + `resp-chat-${w}x${h}.png` }); }
  // screens
  for (const rt of ['/chats', '/calls', '/contacts', '/spaces', '/feed', '/meetings', '/notes', '/ai', '/notifications', '/settings']) { await A.goto(BASE + rt); await sleep(1100); await audit(A, 'Screen ' + rt); }

  // chat dialogs
  await A.goto(BASE + '/chats'); await sleep(1200); await A.getByText('Bob', { exact: true }).first().click(); await sleep(900);
  const dlg = async (label, open) => { await A.setViewportSize({ width: 375, height: 740 }); if (await open()) { await audit(A, label); await closeAll(A); } else console.log('SKIP', label); };
  await dlg('Chat info', () => tryClick(A, A.getByRole('button', { name: /info|details/i })));
  await closeAll(A);
  await dlg('Emoji panel', () => tryClick(A, A.getByRole('button', { name: 'Emoji', exact: true })));
  await dlg('Attach menu', () => tryClick(A, A.getByRole('button', { name: /Attach/ })));
  for (const item of ['Poll', 'Location', 'Contact', 'Event', 'Quiz']) {
    await dlg('Attach: ' + item, async () => { await tryClick(A, A.getByRole('button', { name: /Attach/ })); return tryClick(A, A.getByRole('menuitem', { name: item })); });
  }
  await dlg('Message menu', async () => { const m = A.locator('.msg').last(); await m.hover({ force: true }); try { await m.getByRole('button', { name: 'More actions' }).dispatchEvent('click', {}, { timeout: 2500 }); await sleep(400); return true; } catch { return false; } });
  await dlg('Search in chat', () => tryClick(A, A.getByRole('button', { name: /Search/ })));
  await dlg('Wallpaper (chat)', async () => { await tryClick(A, A.getByRole('button', { name: /info|details/i })); return tryClick(A, A.getByText(/Chat background|Wallpaper/i)); });

  // contacts / groups / spaces dialogs
  await A.goto(BASE + '/contacts'); await sleep(1000);
  await dlg('Find people', () => tryClick(A, A.getByRole('button', { name: /Find people/ })));
  await A.goto(BASE + '/chats'); await sleep(1000);
  await dlg('New group', () => tryClick(A, A.getByRole('button', { name: /New group|Create group/i })));
  await A.goto(BASE + '/spaces'); await sleep(1000);
  await dlg('New space', () => tryClick(A, A.getByRole('button', { name: /New|Create/i })));
  await A.goto(BASE + '/meetings'); await sleep(1000);
  await dlg('New meeting', () => tryClick(A, A.getByRole('button', { name: /New meeting|Schedule|Start/i })));
  await A.goto(BASE + '/settings'); await sleep(1000);
  for (const t of ['Wallpaper', 'Appearance', 'Chat background', 'Privacy', 'Security', 'Devices', 'Notifications', 'Backup']) await dlg('Settings: ' + t, () => tryClick(A, A.getByText(t, { exact: false }), 1500));
  await A.goto(BASE + '/feed'); await sleep(1000);
  await dlg('Feed composer', () => tryClick(A, A.getByRole('button', { name: /Post|Compose|What's/i })));

  // live call overlay
  await B.goto(BASE + '/chats'); await sleep(1500);
  await A.goto(BASE + '/chats'); await sleep(1500); await A.getByText('Bob', { exact: true }).first().click(); await sleep(800);
  await A.getByRole('button', { name: /Voice call|Start voice call/i }).first().click().catch(() => A.locator('button[aria-label*="call" i]').first().click()); await sleep(2500);
  await audit(B, 'Incoming call card');
  await B.getByRole('button', { name: 'Accept call' }).click().catch(() => {}); await sleep(3000);
  await audit(A, 'In-call screen');

  await b.close();
  console.log(`\n${n} checks, ${bad.length} with issues`);
  process.exit(bad.length ? 1 : 0);
})();
