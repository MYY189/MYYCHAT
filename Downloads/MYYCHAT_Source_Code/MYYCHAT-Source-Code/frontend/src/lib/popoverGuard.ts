/**
 * Keeps every floating menu (.popover, reaction row, dropdowns) inside the visible screen.
 * Pop-ups are anchored to their trigger with CSS; when that anchor is near an edge the pop-up would be cut off.
 * This nudges it back using the independent `translate` property (so existing transforms keep working),
 * and flips it above its trigger when there is no room below.
 */
const MARGIN = 8;
const SELECTOR = '.popover, .menu-pop, .dropdown-menu, [role="menu"]';

function clamp(el: HTMLElement) {
  if (!el.isConnected) return;
  el.style.translate = '';
  el.style.maxWidth = `calc(100vw - ${MARGIN * 2}px)`;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  let dx = 0;
  let dy = 0;
  if (r.left < MARGIN) dx = MARGIN - r.left;
  else if (r.right > vw - MARGIN) dx = vw - MARGIN - r.right;
  if (r.bottom > vh - MARGIN) {
    const parent = el.offsetParent?.getBoundingClientRect();
    // not enough room below: lift it above the trigger when that fits, otherwise just pull it up
    if (parent && parent.top - r.height - 6 >= MARGIN && getComputedStyle(el).position === 'absolute') dy = -(r.height + (parent.height || 0) + 6);
    else dy = vh - MARGIN - r.bottom;
  } else if (r.top < MARGIN) dy = MARGIN - r.top;
  if (dx || dy) el.style.translate = `${Math.round(dx)}px ${Math.round(dy)}px`;
}

export function installPopoverGuard(): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => {};
  let raf = 0;
  const pending = new Set<HTMLElement>();
  const flush = () => {
    raf = 0;
    pending.forEach(clamp);
    pending.clear();
  };
  const queue = (el: HTMLElement) => {
    pending.add(el);
    if (!raf) raf = requestAnimationFrame(flush);
  };
  const mo = new MutationObserver((list) => {
    for (const m of list) {
      m.addedNodes.forEach((n) => {
        if (!(n instanceof HTMLElement)) return;
        if (n.matches?.(SELECTOR)) queue(n);
        n.querySelectorAll?.(SELECTOR).forEach((e) => queue(e as HTMLElement));
      });
    }
  });
  mo.observe(document.body, { childList: true, subtree: true });
  const onResize = () => document.querySelectorAll<HTMLElement>(SELECTOR).forEach(queue);
  window.addEventListener('resize', onResize);
  return () => {
    mo.disconnect();
    window.removeEventListener('resize', onResize);
    if (raf) cancelAnimationFrame(raf);
  };
}
