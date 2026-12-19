import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Conversation } from '../../api/types';
import { convApi } from '../../api/endpoints';
import { errMessage } from '../../api/client';
import { useContacts } from '../../contexts/ContactsContext';
import { useMe } from '../../contexts/AuthContext';
import { useRealtime } from '../../contexts/RealtimeContext';
import { useToast } from '../../contexts/ToastContext';
import { cacheGroupKey, getGroupKey, getIdentity, getPeerPublic } from '../../lib/e2ee';
import { newGroupKey, wrapGroupKey, type Wrapped } from '../../lib/crypto';
import { convTitle, peerOf } from '../../lib/conv';
import { WallpaperPicker } from '../WallpaperPicker';
import { setChatWallpaper, useChatOverride } from '../../lib/wallpaper';
import { ImageEditor } from '../ImageEditor';
import { Avatar } from '../Avatar';
import { Dialog } from '../Dialog';
import { Icon } from '../Icon';
import { SafetyNumber } from '../SafetyNumber';
import { ConfirmDialog } from '../ConfirmDialog';
import { groupsApi } from '../../api/endpoints';
import { GroupAbout, GroupAdminPanels, MUTE_OPTIONS, isStaff } from './GroupPanels';

export function ChatInfo({ conv, onClose }: { conv: Conversation; onClose: () => void }) {
  const me = useMe();
  const rt = useRealtime();
  const contacts = useContacts();
  const toast = useToast();
  const nav = useNavigate();
  const [name, setName] = useState(conv.name ?? '');
  const [busy, setBusy] = useState(false);
  const [verify, setVerify] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'remove' | 'leave' | 'clear'; id: number; name: string } | null>(null);
  const mine = conv.members.find((m) => m.user.id === me.id);
  const admin = mine?.role === 'admin';
  const staff = mine?.role === 'admin' || mine?.role === 'moderator';
  const override = useChatOverride(conv.id);
  const peer = peerOf(conv, me.id);
  const title = convTitle(conv, me.id);
  const addable = contacts.contacts.filter((c) => !conv.members.some((m) => m.user.id === c.user.id));

  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast.success(ok);
    } catch (e) {
      toast.error(new Error(errMessage(e)));
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => rt.updateConv(await convApi.get(conv.id));

  const addMember = (uid: number) =>
    run(async () => {
      const id = getIdentity();
      if (!id) throw new Error('Encryption key unavailable');
      const gk = getGroupKey(conv, me.id, conv.key_version);
      const w = wrapGroupKey(gk, await getPeerPublic(uid), id.secretKey, id.publicKey);
      rt.updateConv(await convApi.addMember(conv.id, uid, { [String(conv.key_version)]: w }));
    }, 'Member added');

  const removeMember = (uid: number) =>
    run(async () => {
      const id = getIdentity();
      if (!id) throw new Error('Encryption key unavailable');
      const next = conv.key_version + 1;
      const gk = newGroupKey();
      const wrapped: Record<string, Wrapped> = {};
      for (const m of conv.members) {
        if (m.user.id === uid) continue;
        const pub = m.user.id === me.id ? id.publicKey : await getPeerPublic(m.user.id);
        wrapped[String(m.user.id)] = wrapGroupKey(gk, pub, id.secretKey, id.publicKey);
      }
      await convApi.removeMember(conv.id, uid, { key_version: next, wrapped_keys: wrapped });
      cacheGroupKey(conv.id, next, gk);
      await refresh();
    }, 'Member removed. The group key was rotated.');

  const setRole = (uid: number, role: 'admin' | 'moderator' | 'member') =>
    run(async () => rt.updateConv(await groupsApi.setMember(conv.id, uid, { role })), 'Role updated');
  const muteMember = (uid: number, v: string) => {
    if (!v) return;
    return run(async () => rt.updateConv(await groupsApi.setMember(conv.id, uid, { muted_until: v === 'off' ? null : new Date(Date.now() + Number(v) * 1000).toISOString() })), v === 'off' ? 'Member unmuted' : 'Member muted');
  };
  const canRemove = (m: Conversation['members'][number]) => m.user.id !== me.id && (admin || (staff && m.role === 'member'));

  const leave = () =>
    run(async () => {
      await convApi.removeMember(conv.id, me.id);
      rt.removeConv(conv.id);
      onClose();
      nav('/chats');
    }, 'You left the group');

  return (
    <Dialog title={conv.type === 'group' ? 'Group info' : 'Contact info'} onClose={onClose} wide>
      {conv.type === 'group' && (
        <ImageEditor name={title} id={`g${conv.id}`} avatarUrl={conv.avatar_url} bannerUrl={conv.banner_url} canEdit={admin}
          onUpload={async (k, f) => { rt.updateConv(await convApi.image(conv.id, k, f)); }}
          onRemove={async (k) => { rt.updateConv(await convApi.removeImage(conv.id, k)); }} />
      )}
      <div className="info-head">
        {conv.type !== 'group' && <Avatar name={title} src={peer?.avatar_url} id={peer?.id} size={72} />}
        <h3>{title}</h3>
        {peer && <p className="muted">{peer.about}</p>}
        {peer?.email && <p className="muted small">{peer.email}</p>}
      </div>

      <div className="toggles">
        <button className={`chip-btn ${conv.pinned ? 'on' : ''}`} aria-pressed={conv.pinned} onClick={() => void rt.patchConv(conv.id, { pinned: !conv.pinned })}><Icon name="pin" size={16} /> {conv.pinned ? 'Pinned' : 'Pin'}</button>
        <button className={`chip-btn ${conv.muted ? 'on' : ''}`} aria-pressed={conv.muted} onClick={() => void rt.patchConv(conv.id, { muted: !conv.muted })}><Icon name="bellOff" size={16} /> {conv.muted ? 'Muted' : 'Mute'}</button>
        <button className={`chip-btn ${conv.archived ? 'on' : ''}`} aria-pressed={conv.archived} onClick={() => void rt.patchConv(conv.id, { archived: !conv.archived })}><Icon name="archive" size={16} /> {conv.archived ? 'Archived' : 'Archive'}</button>
      </div>

      <button className="btn btn-danger" onClick={() => setConfirm({ kind: 'clear', id: conv.id, name: title })}><Icon name="trash" size={16} /> Clear chat</button>

      <details className="wp-details">
        <summary><Icon name="image" size={16} /> Chat wallpaper{override ? ' (custom for this chat)' : ''}</summary>
        <WallpaperPicker value={override} inheritLabel="My default" onChange={(w) => setChatWallpaper(conv.id, w)} />
      </details>

      {peer && (
        <>
          <hr />
          <SafetyNumber peerId={peer.id} peerName={peer.name} />
          <div className="row wrap">
            {!contacts.isContact(peer.id) && <button className="btn" onClick={() => void contacts.add(peer.id).catch(() => {})}>Add contact</button>}
            {contacts.isBlocked(peer.id) ? (
              <button className="btn" onClick={() => void contacts.unblock(peer.id).catch(() => {})}>Unblock</button>
            ) : (
              <button className="btn btn-danger" onClick={() => void contacts.block(peer.id).catch(() => {})}><Icon name="ban" size={16} /> Block</button>
            )}
          </div>
        </>
      )}

      {conv.type === 'group' && (
        <>
          <hr />
          {admin && (
            <form className="row" onSubmit={(e) => { e.preventDefault(); if (name.trim() && name.trim() !== conv.name) void rt.patchConv(conv.id, { name: name.trim() }); }}>
              <input className="grow" aria-label="Group name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
              <button className="btn" disabled={!name.trim() || name.trim() === conv.name}>Rename</button>
            </form>
          )}
          <GroupAbout conv={conv} />
          {isStaff(conv) && <GroupAdminPanels conv={conv} />}
          <h4 className="section-title">{conv.members.length} members · key v{conv.key_version}</h4>
          <ul className="rows plain">
            {conv.members.map((m) => (
              <li key={m.user.id} className="member">
                <div className="user-row">
                  <Avatar name={m.user.name} src={m.user.avatar_url} id={m.user.id} size={36} online={rt.presence[m.user.id]?.online} />
                  <span className="row-main"><strong className="ellipsis">{m.user.id === me.id ? 'You' : m.user.name}</strong><span className="muted small">{m.role}{m.muted_until ? ' · muted' : ''}</span></span>
                  {m.user.id !== me.id && <button className="btn" onClick={() => setVerify(verify === m.user.id ? null : m.user.id)}>Verify</button>}
                  {admin && m.user.id !== me.id && (
                    <select className="grp-mini" aria-label={`Role for ${m.user.name}`} disabled={busy} value={m.role} onChange={(e) => void setRole(m.user.id, e.target.value as 'admin' | 'moderator' | 'member')}>
                      <option value="member">Member</option><option value="moderator">Moderator</option><option value="admin">Admin</option>
                    </select>
                  )}
                  {staff && m.user.id !== me.id && m.role !== 'admin' && !(mine?.role === 'moderator' && m.role === 'moderator') && (
                    <select className="grp-mini" aria-label={`Mute ${m.user.name}`} disabled={busy} value="" onChange={(e) => void muteMember(m.user.id, e.target.value)}>
                      {MUTE_OPTIONS.filter(([v]) => v !== 'off' || m.muted_until).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  )}
                  {canRemove(m) && (
                    <button className="icon-btn" aria-label={`Remove ${m.user.name}`} disabled={busy} onClick={() => setConfirm({ kind: 'remove', id: m.user.id, name: m.user.name })}><Icon name="trash" /></button>
                  )}
                </div>
                {verify === m.user.id && <SafetyNumber peerId={m.user.id} peerName={m.user.name} />}
              </li>
            ))}
          </ul>
          {admin && addable.length > 0 && (
            <>
              <h4 className="section-title">Add from contacts</h4>
              <ul className="rows plain">
                {addable.map(({ user }) => (
                  <li key={user.id} className="user-row">
                    <Avatar name={user.name} src={user.avatar_url} id={user.id} size={32} />
                    <span className="row-main"><strong className="ellipsis">{user.name}</strong></span>
                    <button className="btn" disabled={busy} onClick={() => void addMember(user.id)}>Add</button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <hr />
          <button className="btn btn-danger" disabled={busy} onClick={() => setConfirm({ kind: 'leave', id: me.id, name: title })}><Icon name="logout" size={16} /> Leave group</button>
        </>
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm.kind === 'clear' ? 'Clear this chat?' : confirm.kind === 'leave' ? 'Leave this group?' : `Remove ${confirm.name}?`}
          body={confirm.kind === 'clear' ? 'All messages in this chat are removed from your device and account view. Other people keep their copy.' : confirm.kind === 'leave' ? 'You will no longer receive messages from this group.' : 'They lose access to new messages. A new encryption key is generated for everyone who remains.'}
          confirmLabel={confirm.kind === 'clear' ? 'Clear chat' : confirm.kind === 'leave' ? 'Leave' : 'Remove'}
          danger
          onClose={() => setConfirm(null)}
          onConfirm={() => (confirm.kind === 'clear' ? rt.clearChat(conv.id).then(() => toast.success('Chat cleared')).catch((e) => toast.error(new Error(errMessage(e)))) : confirm.kind === 'leave' ? leave() : removeMember(confirm.id))}
        />
      )}
    </Dialog>
  );
}
