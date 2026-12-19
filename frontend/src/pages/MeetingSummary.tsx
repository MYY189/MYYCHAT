import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { meetApi, type MeetingSummary as Summary } from '../api/endpoints';
import { errMessage } from '../api/client';
import { Icon } from '../components/Icon';
import { Loading } from '../components/Feedback';
import { Markdown } from '../components/Markdown';
import { useToast } from '../contexts/ToastContext';
import { fmtDateTime, saveBlob } from '../lib/util';

export function MeetingSummary() {
  const { code = '' } = useParams();
  const toast = useToast();
  const [data, setData] = useState<Summary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await meetApi.summary(code));
      setErr(null);
    } catch (e) {
      setErr(errMessage(e));
    }
  }, [code]);
  useEffect(() => {
    void load();
  }, [load]);

  const generate = async () => {
    setBusy(true);
    try {
      setData(await meetApi.makeSummary(code));
      setErr(null);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data?.summary ?? '');
      toast.success('Summary copied');
    } catch {
      toast.error('Could not copy');
    }
  };
  const download = async () => {
    try {
      saveBlob(await meetApi.transcript(code), `transcript-${code}.txt`);
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div className="page">
      <div className="page-inner wide">
        <header className="page-head">
          <Link to="/meetings" className="icon-btn" aria-label="Back to meetings"><Icon name="back" /></Link>
          <div className="grow">
            <p className="eyebrow">Meeting {code}</p>
            <h1>AI meeting summary</h1>
          </div>
          <button className="btn" onClick={() => void download()} disabled={!data || data.lines === 0}><Icon name="download" size={18} /> Transcript</button>
          <button className="btn btn-primary" onClick={() => void generate()} disabled={busy || !data || data.lines === 0}>
            <Icon name="spark" size={18} /> {busy ? 'Writing...' : data?.summary ? 'Regenerate' : 'Generate summary'}
          </button>
        </header>
        {err && <p className="field-error" role="alert">{err}</p>}
        {!data && !err && <Loading label="Loading" />}
        {data && (
          <>
            <p className="summary-note"><Icon name="lock" size={16} /> Meeting captions and transcripts are not end-to-end encrypted. The transcript is sent to the AI model you configured to write the summary. {data.lines} line{data.lines === 1 ? '' : 's'} saved.</p>
            {data.lines === 0 && (
              <p className="hint">No transcript was saved for this meeting. Next time, open People, then Host controls and switch on <b>Save a transcript for the AI summary</b>, and ask people to turn on captions or unmute.</p>
            )}
            {data.truncated && <p className="hint warn">The meeting was long, so only the start and end of the transcript were used.</p>}
            {data.summary ? (
              <article className="card summary-card">
                <div className="row between">
                  <small className="hint">Generated {fmtDateTime(data.generated_at)}{data.provider ? ` by ${data.provider}` : ''}</small>
                  <button className="btn btn-sm" onClick={() => void copy()}><Icon name="copy" size={16} /> Copy</button>
                </div>
                <Markdown text={data.summary} />
              </article>
            ) : data.lines > 0 ? (
              <p className="hint">Press <b>Generate summary</b> to get key points, decisions and action items.</p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
