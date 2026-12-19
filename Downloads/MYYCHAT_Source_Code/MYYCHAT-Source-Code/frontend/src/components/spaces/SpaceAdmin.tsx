import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { contactsApi, spacesApi } from '../../api/endpoints';
import { isAdminRole, proApi, type ProMemberRow, type SpaceX } from '../../api/spacesPro';
import type { ContactItem } from '../../api/types';
import { fmtDateTime } from '../../lib/util';
import { AdminSettings } from './AdminSettings';
import { CategoryChip, VerifiedBadge } from './bits';
import { useMe } from '../../contexts/AuthContext';
import { useSpaces } from '../../contexts/SpacesContext';
import { useToast } from '../../contexts/ToastContext';
import { Avatar } from '../Avatar';
import { Dialog } from '../Dialog';
import { ConfirmDialog } from '../ConfirmDialog';
import { Icon } from '../Icon';
import { ImageEditor } from '../ImageEditor';

/** Info for everyone; for admins also settings, the member list, roles and the invite link. */
export function SpaceAdmin({ space, onClose }: { space: SpaceX; onClose: () => void }) {
  const me = useMe();
  const nav = useNavigate();
  const toast = useToast();
  const sp = useSpaces();
  const isAdmin = isAdminRole(space.my_role);
  const isOwner = space.my_role === 'owner';
  const [members, setMembers] = useState<ProMemberRow[] | null>(null);
  const [name, setName] = useState(space.name);
  const [desc, setDesc] = useState(space.description);
  const [contacts, setContacts] = useState<ContactItem[] | null>(null);
  const [pick, setPick] = useState<number[]>([]);
  const [confirm, setConfirm] = useState<null | 'leave' | 'delete'>(null);
  const [q, setQ] = useState('');
  const [mq, setMq] = useState('');
  const link = space.invite_code ? `${location.origin}/join/${space.invite_code}` : '';

  const loadMembers = useCallback(async () => {
    if (!isAdmin) return;
    try {
      setMembers(await proApi.members(space.id));
    } catch (e) {
      toast.error(e);
    }
  }, [space.id, isAdmin, toast]);
  useEffect(() => {
    void loadMembers();
    void sp.reload(); // counts change without a live event when people follow or leave
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadMembers]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) toast.success(ok);
      await Promise.all([loadMembers(), sp.reload()]);
    } catch (e) {
      toast.error(e);
    }
  };
  const addable = (contacts ?? []).filter((c) => !members?.some((m) => m.user_id === c.user.id));

  return (
    <Dialog title={isAdmin ? `Manage ${space.kind}` : `About this ${space.kind}`} wide onClose={onClose}>
      <div className="stack space-admin">
        <ImageEditor name={space.name} id={space.id} avatarUrl={space.avatar_url} bannerUrl={space.banner_url} canEdit={isAdmin}
          onUpload={async (k, f) => { await spacesApi.image(space.id, k, f); await sp.reload(); }}
          onRemove={async (k) => { await spacesApi.removeImage(space.id, k); await sp.reload(); }} />
        {isAdmin ? (
          <section className="stack">
            <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></label>
            <label className="field"><span>Description</span><textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={2} maxLength={500} /></label>
            <div><button className="btn btn-primary btn-sm" disabled={!name.trim() || (name === space.name && desc === space.description)} onClick={() => void act(() => spacesApi.update(space.id, { name, description: desc }), 'Saved')}>Save details</button></div>
            {space.kind === 'channel' && (
              <label className="toggle-row"><span><b>Public channel</b><small>Anyone can find it by name and follow.</small></span>
                <input type="checkbox" role="switch" checked={space.is_public} onChange={(e) => void act(() => spacesApi.update(space.id, { is_public: e.target.checked }))} /></label>
            )}
            {space.kind === 'community' && (
              <label className="toggle-row"><span><b>Members can comment</b><small>Comments show the commenter's name, never contact details.</small></span>
                <input type="checkbox" role="switch" checked={space.comments_on} onChange={(e) => void act(() => spacesApi.update(space.id, { comments_on: e.target.checked }))} /></label>
            )}
          </section>
        ) : (
          <section className="stack">
            <h3>{space.name} {space.verified && <VerifiedBadge />} <CategoryChip category={space.category} /></h3>
            <p>{space.description || 'No description.'}</p>
            <p className="hint"><Icon name="lock" size={14} /> {space.member_count} {space.kind === 'channel' ? 'followers' : 'members'}. Only admins can see who they are, so nobody here can see you either.</p>
          </section>
        )}

        {isAdmin && (
          <>
            <section className="stack">
              <h3>Invite link</h3>
              <p className="hint">Anyone with this link can join. Reset it to stop old links working.</p>
              <div className="row wrap">
                <input readOnly value={link} aria-label="Invite link" className="grow" onFocus={(e) => e.currentTarget.select()} />
                <button className="btn btn-sm" onClick={() => void navigator.clipboard.writeText(link).then(() => toast.success('Link copied')).catch(() => toast.error('Could not copy'))}><Icon name="copy" size={14} /> Copy</button>
                <button className="btn btn-sm" onClick={() => void act(() => spacesApi.resetInvite(space.id), 'New link created')}>Reset</button>
              </div>
            </section>

            <section className="stack">
              <h3>{space.kind === 'channel' ? 'Followers' : 'Members'} ({members?.length ?? space.member_count}) <small className="muted">visible to admins only</small></h3>
              {!members ? <p className="hint">Loading…</p> : (
                <>
                  <input type="search" value={mq} onChange={(e) => setMq(e.target.value)} placeholder="Search members" aria-label="Search members" />
                  <ul className="plain-list member-list">
                    {members.filter((m) => !mq.trim() || m.name.toLowerCase().includes(mq.toLowerCase()) || m.email.toLowerCase().includes(mq.toLowerCase())).map((m) => (
                      <li key={m.user_id} className="row sx-member" data-member={m.email}>
                        <Avatar name={m.name} src={m.avatar_url} id={m.user_id} size={36} />
                        <div className="grow">
                          <b>{m.name}{m.user_id === me.id ? ' (you)' : ''}</b>
                          {(m.role === 'owner' || m.role === 'admin') && <span className="pill ok">{m.role === 'owner' ? 'Owner' : 'Admin'}</span>}
                          {m.role === 'moderator' && <span className="pill">Moderator</span>}
                          {m.role === 'editor' && <span className="pill">Editor</span>}
                          {m.muted && <span className="pill warn">Muted</span>}
                          <small className="muted block">{m.email}{m.phone ? ` · ${m.phone}` : ''}</small>
                          <small className="muted block">{m.last_active_at ? `Active ${fmtDateTime(m.last_active_at)}` : 'Not active yet'}</small>
                        </div>
                        {m.role !== 'owner' && m.user_id !== me.id && (
                          <>
                            {(m.role === 'member' || m.role === 'editor' || m.role === 'moderator') && isOwner && <button className="btn btn-sm" aria-label={`Make ${m.name} an admin`} onClick={() => void act(() => proApi.setRole(space.id, m.user_id, 'admin'))}>Make admin</button>}
                            {(m.role === 'member' || m.role === 'editor' || m.role === 'moderator') && (
                              <select className="sx-role" value={m.role} aria-label={`Role for ${m.name}`} onChange={(e) => void act(() => proApi.setRole(space.id, m.user_id, e.target.value as 'member' | 'editor' | 'moderator'), 'Role changed')}>
                                <option value="member">Member</option><option value="editor">Editor</option><option value="moderator">Moderator</option>
                              </select>
                            )}
                            {m.role === 'admin' && isOwner && <button className="btn btn-sm" aria-label={`Remove admin rights from ${m.name}`} onClick={() => void act(() => proApi.setRole(space.id, m.user_id, 'member'))}>Remove admin</button>}
                            {(m.role !== 'admin' || isOwner) && <button className="btn btn-sm btn-danger" aria-label={`Remove ${m.name}`} onClick={() => void act(() => spacesApi.removeMember(space.id, m.user_id))}>Remove</button>}
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <h3>Add from your contacts</h3>
              {contacts === null ? (
                <div><button className="btn btn-sm" onClick={() => void contactsApi.list().then(setContacts).catch((e) => toast.error(e))}>Choose contacts</button></div>
              ) : addable.length === 0 ? <p className="hint">All your contacts are already in, or you have no contacts yet.</p> : (
                <>
                  <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your contacts" aria-label="Search your contacts" />
                  <ul className="plain-list pick-list">
                    {addable.filter((c) => c.user.name.toLowerCase().includes(q.toLowerCase())).map((c) => (
                      <li key={c.user.id}><label className="row"><input type="checkbox" checked={pick.includes(c.user.id)} onChange={(e) => setPick((p) => (e.target.checked ? [...p, c.user.id] : p.filter((x) => x !== c.user.id)))} aria-label={`Add ${c.user.name}`} /> <Avatar name={c.user.name} src={c.user.avatar_url} id={c.user.id} size={28} /> {c.user.name}</label></li>
                    ))}
                  </ul>
                  <div><button className="btn btn-primary btn-sm" disabled={!pick.length} onClick={() => void act(async () => { await spacesApi.addMembers(space.id, pick); setPick([]); }, 'Added')}>Add {pick.length || ''} selected</button></div>
                </>
              )}
            </section>
            <AdminSettings space={space} />
          </>
        )}

        <section className="row wrap">
          <button className="btn" onClick={() => setConfirm('leave')}>{space.kind === 'channel' ? 'Unfollow' : 'Leave community'}</button>
          {isOwner && <button className="btn btn-danger" onClick={() => setConfirm('delete')}>Delete {space.kind}</button>}
        </section>
      </div>
      {confirm === 'leave' && (
        <ConfirmDialog title={`Leave ${space.name}?`} body={isOwner ? 'The longest-serving admin becomes the owner. You need at least one other admin first.' : 'You can join again with an invite link.'} confirmLabel="Leave" onClose={() => setConfirm(null)}
          onConfirm={async () => { try { await spacesApi.leave(space.id); await sp.reload(); nav('/spaces'); } catch (e) { toast.error(e); setConfirm(null); } }} />
      )}
      {confirm === 'delete' && (
        <ConfirmDialog title={`Delete ${space.name}?`} body="All posts are deleted for everyone. This cannot be undone." confirmLabel="Delete" danger onClose={() => setConfirm(null)}
          onConfirm={async () => { try { await spacesApi.remove(space.id); await sp.reload(); nav('/spaces'); } catch (e) { toast.error(e); setConfirm(null); } }} />
      )}
    </Dialog>
  );
}
