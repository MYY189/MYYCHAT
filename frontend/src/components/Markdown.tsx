import { Fragment, type ReactNode } from 'react';

/** Small, safe Markdown renderer: code fences, headings, lists, **bold**, *italic*, `code`, links. Builds React nodes, never HTML. */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${i++}`;
    if (m[1]) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k}>{t.slice(2, -2)}</strong>);
    else if (m[3]) out.push(<em key={k}>{t.slice(1, -1)}</em>);
    else {
      const mm = /^\[([^\]]+)\]\((.+)\)$/.exec(t)!;
      out.push(<a key={k} href={mm[2]} target="_blank" rel="noopener noreferrer nofollow">{mm[1]}</a>);
    }
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  return (
    <div className="md-code">
      <div className="md-code-head">
        <span>{lang || 'code'}</span>
        <button type="button" className="btn-link" onClick={() => void navigator.clipboard?.writeText(code)}>Copy</button>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  );
}

function Block({ text, k }: { text: string; k: string }) {
  const lines = text.split('\n');
  const nodes: ReactNode[] = [];
  let i = 0;
  let n = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { nodes.push(<p key={`${k}-${n++}`} className="md-h">{inline(h[2], `${k}-h${n}`)}</p>); i++; continue; }
    const ul = /^\s*[-*•]\s+/.test(line);
    const ol = /^\s*\d+[.)]\s+/.test(line);
    if (ul || ol) {
      const items: string[] = [];
      const rx = ul ? /^\s*[-*•]\s+(.*)$/ : /^\s*\d+[.)]\s+(.*)$/;
      while (i < lines.length && rx.test(lines[i])) { items.push(rx.exec(lines[i])![1]); i++; }
      const lis = items.map((t, j) => <li key={j}>{inline(t, `${k}-l${n}-${j}`)}</li>);
      nodes.push(ul ? <ul key={`${k}-${n++}`}>{lis}</ul> : <ol key={`${k}-${n++}`}>{lis}</ol>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*[-*•]\s|\s*\d+[.)]\s)/.test(lines[i])) para.push(lines[i++]);
    nodes.push(<p key={`${k}-${n++}`}>{para.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l, `${k}-p${n}-${j}`)}</Fragment>)}</p>);
  }
  return <>{nodes}</>;
}

export function Markdown({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const re = /```([\w+-]*)\n?([\s\S]*?)(?:```|$)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(<Block key={`b${i}`} k={`b${i}`} text={text.slice(last, m.index)} />);
    parts.push(<CodeBlock key={`c${i}`} lang={m[1]} code={m[2].replace(/\n$/, '')} />);
    last = m.index + m[0].length;
    i++;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (last < text.length) parts.push(<Block key="tail" k="tail" text={text.slice(last)} />);
  return <div className="md">{parts}</div>;
}
