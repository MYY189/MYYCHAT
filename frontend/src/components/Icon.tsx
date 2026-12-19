const P: Record<string, string> = {
  chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z',
  users: 'M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19M10 11a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4ZM20 19v-1.4a3.4 3.4 0 0 0-2.5-3.3M15.5 4.8a3.2 3.2 0 0 1 0 6.2',
  video: 'M3 7.5A2.5 2.5 0 0 1 5.5 5h7A2.5 2.5 0 0 1 15 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 3 16.5v-9ZM15 10l6-3v10l-6-3',
  videoOff: 'M3 3l18 18M10 5h2.5A2.5 2.5 0 0 1 15 7.5V10l6-3v10l-3.2-1.6M15 15v1.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 3 16.5v-9A2.5 2.5 0 0 1 5.5 5',
  phone: 'M5 4h3l2 5-2.5 1.5a11 11 0 0 0 6 6L15 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z',
  phoneOff: 'M3 3l18 18M5 4h3l2 5-2.5 1.5c.5 1 1.2 1.9 2 2.7M20 16v3a2 2 0 0 1-2 2c-3 0-5.8-1-8-2.7M15 14l5 2',
  phoneMissed: 'M5 4h3l2 5-2.5 1.5a11 11 0 0 0 6 6L15 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2ZM22 2l-6.500 6.500M15.500 4.500v4h4',
  play: 'M8 5.500v13l10.500-6.500L8 5.500Z',
  pause: 'M8.500 5v14M15.500 5v14',
  note: 'M6 3h9l4 4v14H6V3ZM14 3v5h5M9 12h7M9 16h7',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM18 16l.8 2.2L21 19l-2.2.8L18 22l-.8-2.2L15 19l2.2-.8L18 16Z',
  cc: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM10.5 10a2 2 0 1 0 0 4M17 10a2 2 0 1 0 0 4',
  record: 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z',
  screenLock: 'M3 5h18v11H3zM8 20h8M12 16v4M9 10.5h6',
  pinMap: 'M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21ZM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  contactCard: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM9 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM5.8 16.5a3.3 3.3 0 0 1 6.4 0M14 9.5h4M14 13h3',
  pollBars: 'M5 20V10M12 20V4M19 20v-7',
  gif: 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM9.5 10.5H8a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1h1.5V12H8.6M12 10v4M15 14v-4h2.5M15 12h2',
  doc: 'M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 3v5h5M9 13h6M9 17h6',
  image: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM21 16l-5-5-8 8',
  camera: 'M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1ZM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
  rotate: 'M4 12a8 8 0 1 0 2.5-5.8M4 4v4.5h4.5',
  crop: 'M7 3v14h14M3 7h14v14',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  forward: 'M14 5l7 7-7 7M21 12H8a4 4 0 0 0-4 4v2',
  zoomIn: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM21 21l-4.5-4.5M11 8v6M8 11h6',
  volume: 'M4 10v4h4l5 4V6L8 10H4ZM16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11',
  volumeOff: 'M4 10v4h4l5 4V6L8 10H4ZM17 9.5l4 5M21 9.5l-4 5',
  fullscreen: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  exitFs: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  back10: 'M5 12a7 7 0 1 1 2 5M5 7v5h5M10.5 15.5v-3l-1 .6M13.5 12.5h1.3a.9.9 0 0 1 .9.9v1.2a.9.9 0 0 1-.9.9h-1.3a.9.9 0 0 1-.9-.9v-1.2a.9.9 0 0 1 .9-.9Z',
  fwd10: 'M19 12a7 7 0 1 0-2 5M19 7v5h-5M10.5 15.5v-3l-1 .6M13.5 12.5h1.3a.9.9 0 0 1 .9.9v1.2a.9.9 0 0 1-.9.9h-1.3a.9.9 0 0 1-.9-.9v-1.2a.9.9 0 0 1 .9-.9Z',
  gauge: 'M4.5 17a8.5 8.5 0 1 1 15 0M12 13l4-4',
  chevL: 'M15 5l-7 7 7 7',
  chevR: 'M9 5l7 7-7 7',
  live: 'M12 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M5.5 18.5a9 9 0 0 1 0-13M18.5 5.5a9 9 0 0 1 0 13',
  scissors: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM8.1 7.9L20 17M8.1 16.1L20 7',
  rooms: 'M3 4h8v7H3V4ZM13 4h8v7h-8V4ZM3 13h8v7H3v-7ZM13 13h8v7h-8v-7Z',
  hangup: 'M5 4h3l2 5-2.500 1.500a11 11 0 0 0 6 6L15 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z',
  qr: 'M4 4h6v6H4V4ZM14 4h6v6h-6V4ZM4 14h6v6H4v-6ZM14 14h3v3h-3v-3ZM20 14v3M14 20h3M20 20h.01',
  scan: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16',
  mic: 'M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3ZM6 11a6 6 0 0 0 12 0M12 17v4',
  micOff: 'M3 3l18 18M15 9.3V6a3 3 0 0 0-5.9-.8M9 9v3a3 3 0 0 0 4.5 2.6M6 11a6 6 0 0 0 9.5 4.8M18 11a6 6 0 0 1-.6 2.6M12 17v4',
  screen: 'M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM8 21h8M12 17v4M12 13V8m0 0-2.5 2.5M12 8l2.5 2.5',
  hand: 'M8 12V5.5a1.5 1.5 0 0 1 3 0V11m0-1V4a1.5 1.5 0 0 1 3 0v6m0-4.5a1.5 1.5 0 0 1 3 0V13m0-4.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.6-2.2L4 14.5a1.6 1.6 0 0 1 2.4-2L8 14',
  board: 'M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM8 21l2-4M16 21l-2-4M7 12l3-3 2 2 4-4',
  send: 'M4 12 20 4l-4 16-4.5-6.5L4 12Zm7.5 1.5L20 4',
  attach: 'm20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.5a1.7 1.7 0 0 1-2.4-2.4L14 7',
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8.5 14a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01',
  lock: 'M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1ZM8 11V8a4 4 0 0 1 8 0v3',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM21 21l-4.8-4.8',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.5 10 17.5 19 7',
  more: 'M12 6h.01M12 12h.01M12 18h.01',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 13.5a7.7 7.7 0 0 0 0-3l2-1.5-2-3.5-2.3.9a7.6 7.6 0 0 0-2.6-1.5L14 2.5h-4l-.5 2.4A7.6 7.6 0 0 0 6.9 6.4L4.6 5.5l-2 3.5 2 1.5a7.700 7.700 0 0 0 0 3l-2 1.500 2 3.500 2.300-.9a7.600 7.600 0 0 0 2.600 1.500l.5 2.400h4l.5-2.400a7.600 7.600 0 0 0 2.600-1.500l2.300.9 2-3.500-2-1.500Z',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.600 17.600 19 19M5 19l1.400-1.400M17.600 6.400 19 5',
  moon: 'M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500Z',
  back: 'M15 5l-7 7 7 7',
  reply: 'M9 8 4 13l5 5M4 13h9a7 7 0 0 1 7 7',
  edit: 'M4 20h4L19 9a2.800 2.800 0 0 0-4-4L4 16v4ZM13.500 6.500l4 4',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  pin: 'M9 4h6l-1 6 3 3H7l3-3-1-6ZM12 13v7',
  bell: 'M6 10a6 6 0 0 1 12 0c0 3 1 5 2 6H4c1-1 2-3 2-6ZM10 20a2 2 0 0 0 4 0',
  bellOff: 'M3 3l18 18M8.500 4.500A6 6 0 0 1 18 10c0 3 1 5 2 6H8M6 10c0 3-1 5-2 6h2M10 20a2 2 0 0 0 4 0',
  archive: 'M4 5h16v4H4V5ZM5 9v10h14V9M10 13h4',
  copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1ZM16 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3',
  download: 'M12 4v11m0 0-4-4m4 4 4-4M5 20h14',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  pen: 'M4 20l1-4L16 5a2.800 2.800 0 0 1 4 4L9 20l-5 0ZM14 7l4 4',
  line: 'M5 19 19 5',
  rect: 'M5 6h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z',
  ellipse: 'M12 6c4.400 0 8 2.700 8 6s-3.600 6-8 6-8-2.700-8-6 3.600-6 8-6Z',
  text: 'M5 6V4h14v2M12 4v16M9 20h6',
  eraser: 'M8 20h12M5 15l9-9a2 2 0 0 1 3 0l3 3a2 2 0 0 1 0 3l-7 7H9l-4-4Z',
  switch: 'M4 8h13l-3-3M20 16H7l3 3',
  cloud: 'M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 9.500 4.300 4.300 0 0 1 17 18H7Z',
  ban: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM5.600 5.600l12.800 12.800',
  mail: 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm0 1 8 6 8-6',
  logout: 'M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M15 8l4 4-4 4M19 12H9',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5M12 8h.01',
  grid: 'M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z',
  speaker: 'M3 5h18v10H3V5ZM6 19h3m3 0h6',
  heart: 'M12 20s-7.500-4.600-7.500-10.200A4.200 4.200 0 0 1 12 7.600a4.200 4.200 0 0 1 7.500 2.200C19.500 15.400 12 20 12 20Z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM5 20a7 7 0 0 1 14 0',
  calendar: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM4 10h16M8 3v4M16 3v4',
  link: 'M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1',
  stop: 'M7 7h10v10H7z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
  refresh: 'M20 11a8 8 0 0 0-14.500-3.500M4 5v4h4M4 13a8 8 0 0 0 14.500 3.500M20 19v-4h-4',
  callIn: 'M18 6 6 18M6 9v9h9',
  callOut: 'M6 18 18 6M9 6h9v9',
  pinFill: 'M12 3l2.500 5.500L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.500-.5L12 3Z',
};
export type IconName = keyof typeof P;

export function Icon({ name, size = 20, className, filled }: { name: IconName; size?: number; className?: string; filled?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d={P[name]} transform={name === 'hangup' ? 'rotate(135 12 12)' : undefined} />
    </svg>
  );
}

export function Ticks({ state }: { state: 'sending' | 'failed' | 'sent' | 'delivered' | 'read' }) {
  if (state === 'sending') return <Icon name="clock" size={13} className="tick" />;
  if (state === 'failed') return <span className="tick tick-failed" title="Not sent">!</span>;
  const double = state !== 'sent';
  return (
    <svg width="18" height="13" viewBox="0 0 18 13" className={`tick ${state === 'read' ? 'tick-read' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-label={state}>
      <path d="M1.500 7 5 10.500 11.500 2.500" />
      {double && <path d="M7 10.500 8 11.500 16 2.500" />}
    </svg>
  );
}
