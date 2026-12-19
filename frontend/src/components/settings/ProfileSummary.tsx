import { Avatar } from '../Avatar';
import type { Me } from '../../api/types';

/** WhatsApp-style summary at the top of Settings. Clicking it opens the Profile section. */
export function ProfileSummary({ me, onOpen }: { me: Pick<Me, 'id' | 'name' | 'about' | 'avatar_url' | 'phone' | 'email'>; onOpen: () => void }) {
  return (
    <button type="button" className="st-me" onClick={onOpen} aria-label={`${me.name}, edit profile`}>
      <Avatar name={me.name} src={me.avatar_url} id={me.id} size={64} />
      <span className="st-me-txt">
        <span className="st-me-name">{me.name}</span>
        <span className="st-me-about">{me.about || 'Add something about yourself'}</span>
        <span className="st-me-contact">{[me.phone, me.email].filter(Boolean).join('  ·  ')}</span>
      </span>
    </button>
  );
}
