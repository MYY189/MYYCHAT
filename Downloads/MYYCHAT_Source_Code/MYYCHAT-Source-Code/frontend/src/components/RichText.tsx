import { Fragment } from 'react';
import { useNavigate } from 'react-router-dom';
import { splitMentions, type Mention } from '../lib/mentions';

/** Plain text with @mentions highlighted. `people` are the tagged people; `meId` makes your own tag stronger. */
export function RichText({ text, people, meId, className }: { text: string; people: Mention[]; meId?: number; className?: string }) {
  const nav = useNavigate();
  const parts = splitMentions(text, people);
  return (
    <p className={className}>
      {parts.map((p, i) => typeof p === 'string' ? <Fragment key={i}>{p}</Fragment> : (
        p.mention?.handle ? (
          <button key={i} type="button" className={`mention${p.mention.id === meId ? ' me' : ''}`} onClick={(e) => { e.stopPropagation(); nav(`/feed/u/${p.mention!.handle}`); }}>{p.name}</button>
        ) : <span key={i} className={`mention${p.mention?.id === meId ? ' me' : ''}`}>{p.name}</span>
      ))}
    </p>
  );
}
