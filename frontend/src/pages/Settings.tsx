import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { authApi, meApi } from '../api/endpoints';
import { errMessage } from '../api/client';
import type { AuthConfig, Privacy, Visibility } from '../api/types';
import { b64 } from '../lib/crypto';
import { BACKUP_FILE_NAME, makeBackupFile, requestDriveToken, saveToDrive } from '../lib/driveBackup';
import { useAuth, useMe } from '../contexts/AuthContext';
import { useKeys } from '../contexts/KeyContext';
import { PALETTES, useTheme } from '../contexts/ThemeContext';
import { WallpaperPicker } from '../components/WallpaperPicker';
import { setWallpaper, useWallpaper } from '../lib/wallpaper';
import { useToast } from '../contexts/ToastContext';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/Icon';
import { Dialog } from '../components/Dialog';
import { PhoneVerify } from '../components/PhoneVerify';
import { useInstall } from '../lib/install';
import { LinkedDevices } from '../components/LinkedDevices';
import { AccordionRow } from '../components/settings/AccordionRow';
import { ProfileSummary } from '../components/settings/ProfileSummary';
import { E164, fmtDateTime, normalizePhone, saveBlob } from '../lib/util';

const VIS: { v: Visibility; label: string }[] = [
  { v: 'everyone', label: 'Everyone' },
  { v: 'contacts', label: 'My contacts' },
  { v: 'nobody', label: 'Nobody' },
];

export function Settings() {
  const me = useMe();
  const { setUser, logout } = useAuth();
  const keys = useKeys();
  const { theme, setTheme, palette, setPalette } = useTheme();
  const wallpaper = useWallpaper();
  const toast = useToast();
  const nav = useNavigate();
  const loc = useLocation();

  const [name, setName] = useState(me.name);
  const [about, setAbout] = useState(me.about);
  const [phone, setPhone] = useState(me.phone ?? '');
  const [changePhone, setChangePhone] = useState(false);
  const [saving, setSaving] = useState(false);
  const [profErr, setProfErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [bkBusy, setBkBusy] = useState(false);
  const [confirm, setConfirm] = useState<null | 'delete'>(null);
  const [delText, setDelText] = useState('');

  const inst = useInstall();
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [driveSaved, setDriveSaved] = useState(false);
  useEffect(() => {
    void authApi.config().then(setCfg).catch(() => undefined);
  }, []);
  const saveDrive = async () => {
    if (!keys.backup || !keys.pair) return;
    setCloudBusy(true);
    try {
      const token = await requestDriveToken(cfg?.google_client_id ?? '');
      await saveToDrive(token, makeBackupFile(b64(keys.pair.publicKey), keys.backup));
      setDriveSaved(true);
      toast.success('Encrypted backup saved to your Google Drive');
    } catch (x) {
      toast.error(x);
    } finally {
      setCloudBusy(false);
    }
  };
  const downloadBackupFile = () => {
    if (!keys.backup || !keys.pair) return;
    saveBlob(new Blob([JSON.stringify(makeBackupFile(b64(keys.pair.publicKey), keys.backup), null, 2)], { type: 'application/json' }), BACKUP_FILE_NAME);
  };

  const SECTIONS = ['profile', 'privacy', 'backup', 'devices', 'install', 'appearance', 'plan', 'data'];
  const hash = decodeURIComponent(loc.hash.replace(/^#/, ''));
  const open = SECTIONS.includes(hash) ? hash : null;
  const toggle = (id: string) => nav({ hash: open === id ? '' : `#${id}` }, { replace: true, preventScrollReset: true });

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfErr(null);
    const p = normalizePhone(phone);
    if (p && !E164.test(p)) return setProfErr('Enter the phone number in international format, for example +14155550123.');
    setSaving(true);
    try {
      setUser(await meApi.update({ name: name.trim(), about, ...(me.phone_required ? {} : { phone: p || null }) }));
      toast.success('Profile saved');
    } catch (x) {
      setProfErr(errMessage(x));
    } finally {
      setSaving(false);
    }
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) return toast.error('Pick an image under 2 MB');
    try {
      setUser(await meApi.avatar(f));
      toast.success('Photo updated');
    } catch (x) {
      toast.error(x);
    }
  };
  const setPrivacy = async (patch: Partial<Privacy>) => {
    try {
      setUser(await meApi.update({ privacy: patch }));
    } catch (x) {
      toast.error(x);
    }
  };
  const backup = async (e: FormEvent) => {
    e.preventDefault();
    if (pass.length < 8) return toast.error('Use a passphrase of at least 8 characters');
    if (pass !== pass2) return toast.error('Passphrases do not match');
    setBkBusy(true);
    try {
      await keys.saveBackup(pass);
      setPass('');
      setPass2('');
      toast.success('Encrypted key backup saved');
    } catch (x) {
      toast.error(x);
    } finally {
      setBkBusy(false);
    }
  };
  const exportData = async () => {
    try {
      saveBlob(await meApi.export(), 'myy-export.json');
    } catch (x) {
      toast.error(x);
    }
  };

  const logoutNow = () => void logout().then(() => nav('/login'));
  return (
    <div className="page settings-page">
      {changePhone && (
        <Dialog title="Change phone number" onClose={() => setChangePhone(false)}>
          <PhoneVerify initialPhone={null} onCancel={() => setChangePhone(false)} onDone={(m) => { setUser(m); setChangePhone(false); toast.success('Phone number confirmed'); }} />
        </Dialog>
      )}
      <div className="st-wrap">
        <header className="st-head">
          <Link to="/chats" className="icon-btn" aria-label="Back to chats"><Icon name="back" /></Link>
          <h1 className="grow">Settings</h1>
          <button className="btn" onClick={logoutNow}><Icon name="logout" size={18} /> Log out</button>
        </header>

        <ProfileSummary me={me} onOpen={() => toggle('profile')} />

        <div className="st-list">
          <AccordionRow id="profile" icon="user" tone="brand" title="Profile" subtitle="Photo, name, about, phone" open={open === 'profile'} onToggle={toggle}>
            <div className="avatar-row">
              <Avatar name={me.name} src={me.avatar_url} id={me.id} size={72} />
              <div>
                <button className="btn" type="button" onClick={() => file.current?.click()}>Change photo</button>
                <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
                <p className="hint">JPG or PNG, up to 2 MB.</p>
              </div>
            </div>
            <form className="stack" onSubmit={saveProfile}>
              <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} /></label>
              <label className="field"><span>About</span><textarea value={about} onChange={(e) => setAbout(e.target.value)} rows={2} maxLength={200} /></label>
              {me.phone_required ? (
                <div className="field"><span>Phone</span>
                  <div className="row-between"><b>{me.phone}</b> <button type="button" className="btn btn-sm" onClick={() => setChangePhone(true)}>Change number</button></div>
                  <small className="hint">Confirmed by text message. Changing it needs a new code.</small></div>
              ) : (
                <label className="field"><span>Phone</span><input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="+14155550123" /><small className="hint">International E.164 format: + country code and number. Lets friends find you.</small></label>
              )}
              <label className="field"><span>Email</span><input value={me.email} readOnly /></label>
              {profErr && <p className="field-error" role="alert">{profErr}</p>}
              <div><button className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save profile'}</button></div>
            </form>
          </AccordionRow>

          <AccordionRow id="privacy" icon="lock" tone="ok" title="Privacy" subtitle="Who finds you, last seen, read receipts" open={open === 'privacy'} onToggle={toggle}>
            {(['find_by_phone', 'find_by_email'] as const).map((k) => (
              <label className="field inline" key={k}>
                <span>{k === 'find_by_phone' ? 'Who can find me by phone' : 'Who can find me by email'}</span>
                <select value={me.privacy[k]} onChange={(e) => void setPrivacy({ [k]: e.target.value as Visibility })}>
                  {VIS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
                </select>
              </label>
            ))}
            <label className="toggle-row"><span><b>Show last seen</b><small>Others can see when you were last online.</small></span>
              <input type="checkbox" role="switch" checked={me.privacy.show_last_seen} onChange={(e) => void setPrivacy({ show_last_seen: e.target.checked })} /></label>
            <label className="toggle-row"><span><b>Read receipts</b><small>Send and see blue ticks.</small></span>
              <input type="checkbox" role="switch" checked={me.privacy.read_receipts} onChange={(e) => void setPrivacy({ read_receipts: e.target.checked })} /></label>
          </AccordionRow>

          <AccordionRow id="backup" icon="cloud" tone="info" title="Encryption key backup" subtitle={keys.hasBackup ? 'Backup saved' : 'No backup yet'} open={open === 'backup'} onToggle={toggle}>
            <p className="hint">Messages are end-to-end encrypted with a key that lives on your devices. A backup encrypts that key with a passphrase so you can restore it on a new device. We cannot recover the passphrase.</p>
            <p className={`pill ${keys.hasBackup ? 'ok' : 'warn'}`}><Icon name="lock" size={14} /> {keys.hasBackup ? 'Backup saved' : 'No backup yet'}</p>
            <div className="row wrap">
              <button type="button" className="btn" disabled={!keys.backup || cloudBusy} onClick={() => void saveDrive()}>
                <Icon name="cloud" size={16} /> {cloudBusy ? 'Saving…' : driveSaved ? 'Update Google Drive copy' : 'Save a copy to Google Drive'}
              </button>
              <button type="button" className="btn" disabled={!keys.backup} onClick={downloadBackupFile}>
                <Icon name="download" size={16} /> Download backup file
              </button>
            </div>
            <p className="hint">{keys.backup ? 'Copies stay encrypted with your passphrase. Google can store them but cannot read them. Drive uses a hidden app folder, not your normal files.' : 'Create the passphrase backup first, then you can save copies to Google Drive or a file.'}{!cfg?.google_client_id && ' Google Drive is not set up on this server, so only the file option works.'}</p>
            <form className="stack" onSubmit={backup}>
              <label className="field"><span>Passphrase</span><input type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} /></label>
              <label className="field"><span>Repeat passphrase</span><input type="password" autoComplete="new-password" value={pass2} onChange={(e) => setPass2(e.target.value)} /></label>
              <div><button className="btn btn-primary" disabled={bkBusy || !pass}>{bkBusy ? 'Encrypting...' : keys.hasBackup ? 'Replace backup' : 'Create backup'}</button></div>
            </form>
          </AccordionRow>

          <AccordionRow id="devices" icon="link" tone="accent" title="Linked devices" subtitle="Where you are signed in" open={open === 'devices'} onToggle={toggle}>
            <LinkedDevices />
          </AccordionRow>

          <AccordionRow id="install" icon="download" tone="warn" title="Install the app" subtitle={inst.installed ? 'Installed on this device' : 'Add MYYCHAT to your home screen or desktop'} open={open === 'install'} onToggle={toggle}>
            {inst.installed ? (
              <p className="pill ok"><Icon name="check" size={14} /> MYYCHAT is installed on this device</p>
            ) : (
              <>
                <p className="hint">Add MYYCHAT to your computer or phone. It opens in its own window with its own icon, like a normal app, and loads faster. Your messages still need an internet connection.</p>
                {inst.canPrompt ? (
                  <div><button type="button" className="btn btn-primary" onClick={() => void inst.install().then((ok) => ok && toast.success('MYYCHAT is being installed'))}><Icon name="download" size={16} /> Install MYYCHAT</button></div>
                ) : inst.platform === 'ios' ? (
                  <ol className="hint install-steps"><li>Open this site in <b>Safari</b>.</li><li>Tap the <b>Share</b> button.</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol>
                ) : inst.platform === 'android' ? (
                  <ol className="hint install-steps"><li>Open this site in <b>Chrome</b>.</li><li>Tap the <b>⋮</b> menu.</li><li>Choose <b>Install app</b> (or <b>Add to Home screen</b>).</li></ol>
                ) : (
                  <ol className="hint install-steps"><li>Use <b>Chrome</b> or <b>Edge</b>.</li><li>Click the <b>install icon</b> at the right end of the address bar, or open the browser menu.</li><li>Choose <b>Install MYYCHAT</b>.</li></ol>
                )}
                <p className="hint">The install option appears only on the secure (https) website, not when opened from a file.</p>
              </>
            )}
          </AccordionRow>

          <AccordionRow id="appearance" icon="sliders" tone="brand" title="Appearance" subtitle={`${PALETTES.find((x) => x.id === palette)?.label ?? 'Indigo'} palette, ${theme} theme`} open={open === 'appearance'} onToggle={toggle}>
            <h3 className="opt-label">Theme</h3>
            <div className="seg" role="radiogroup" aria-label="Theme">
              {(['light', 'dark'] as const).map((t) => (
                <button key={t} role="radio" aria-checked={theme === t} className={theme === t ? 'on' : ''} onClick={() => setTheme(t)}><Icon name={t === 'light' ? 'sun' : 'moon'} size={16} /> {t === 'light' ? 'Light' : 'Dark'}</button>
              ))}
            </div>
            <h3 className="opt-label">Chat wallpaper</h3>
            <p className="hint">Applies to all your chats. You can also pick a different one for a single chat from its info panel.</p>
            <WallpaperPicker value={wallpaper} onChange={(w) => setWallpaper(w ?? { id: 'default', dim: 0 })} />
            <h3 className="opt-label">Colour palette</h3>
            <div className="palette-grid" role="radiogroup" aria-label="Colour palette">
              {PALETTES.map((p) => {
                const on = palette === p.id;
                return (
                  <button key={p.id} type="button" role="radio" aria-checked={on} aria-label={`${p.label}: ${p.note}`} className={`palette-opt ${on ? 'on' : ''}`} onClick={() => setPalette(p.id)}>
                    <span className="palette-prev" aria-hidden="true" style={{ background: `oklch(0.975 0.008 ${p.h})` }}>
                      <i className="pp-rail" style={{ background: `oklch(0.52 0.2 ${p.h})` }} />
                      <i className="pp-bub in" style={{ background: `oklch(0.995 0.004 ${p.h})`, boxShadow: `0 0 0 1px oklch(0.89 0.018 ${p.h})` }} />
                      <i className="pp-bub out" style={{ background: `oklch(0.9 0.07 ${p.h})` }} />
                      <i className="pp-btn" style={{ background: `oklch(0.72 0.17 ${p.ah})` }} />
                    </span>
                    <span className="palette-name">{p.label}</span>
                    <span className="palette-check" aria-hidden="true">{on && <Icon name="check" size={14} />}</span>
                  </button>
                );
              })}
            </div>
          </AccordionRow>

          <AccordionRow id="plan" icon="gauge" tone="info" title="Plan and limits" subtitle={`${me.plan} plan, meetings up to ${me.limits.max_meeting_minutes} min`} open={open === 'plan'} onToggle={toggle}>
            <p><span className="pill ok cap">{me.plan}</span></p>
            <dl className="kv">
              <div><dt>Max people per meeting</dt><dd>{me.limits.max_meeting_participants}</dd></div>
              <div><dt>Max meeting length</dt><dd>{me.limits.max_meeting_minutes} min</dd></div>
              <div><dt>Member since</dt><dd>{fmtDateTime(me.created_at)}</dd></div>
            </dl>
          </AccordionRow>

          <AccordionRow id="data" icon="doc" tone="danger" title="Your data" subtitle="Export or delete your account" open={open === 'data'} onToggle={toggle}>
            <div className="row wrap">
              <button className="btn" onClick={() => void exportData()}><Icon name="download" size={18} /> Export my data</button>
            </div>
            <div className="danger-zone">
              <h3>Delete account</h3>
              <p className="hint">Permanently deletes your profile, contacts and messages. This cannot be undone.</p>
              <button className="btn btn-danger" onClick={() => { setDelText(''); setConfirm('delete'); }}>Delete my account</button>
            </div>
          </AccordionRow>
        </div>

        <button type="button" className="st-logout" onClick={logoutNow}>
          <span className="st-ico" data-tone="danger" aria-hidden="true"><Icon name="logout" size={20} /></span>
          <span>Log out</span>
        </button>
      </div>

      {confirm === 'delete' && (
        <Dialog title="Delete your account?" onClose={() => setConfirm(null)} footer={
          <>
            <button className="btn" onClick={() => setConfirm(null)}>Cancel</button>
            <button className="btn btn-danger" disabled={delText !== 'DELETE'} onClick={async () => { try { await meApi.remove(); await logout(); nav('/login'); } catch (x) { toast.error(x); } }}>Delete forever</button>
          </>
        }>
          <p>All your data will be removed for good. Type <b>DELETE</b> to confirm.</p>
          <input className="del-input" aria-label="Type DELETE to confirm" placeholder="DELETE" value={delText} onChange={(e) => setDelText(e.target.value)} />
        </Dialog>
      )}
    </div>
  );
}
