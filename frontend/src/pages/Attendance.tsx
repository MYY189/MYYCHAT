import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { meetApi } from '../api/endpoints';
import { errMessage } from '../api/client';
import type { AttendanceReport } from '../api/types';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/Icon';
import { Empty, Loading } from '../components/Feedback';
import { useToast } from '../contexts/ToastContext';
import { fmtDateTime, fmtElapsed, fmtMinutes, saveBlob } from '../lib/util';

export function Attendance() {
  const { code = '' } = useParams();
  const toast = useToast();
  const [data, setData] = useState<AttendanceReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      setData(await meetApi.attendance(code));
      setErr(null);
    } catch (e) {
      setErr(errMessage(e));
    } finally {
      setBusy(false);
    }
  }, [code]);
  useEffect(() => {
    void load();
  }, [load]);

  const download = async () => {
    try {
      saveBlob(await meetApi.exportCsv(code), `attendance-${code}.csv`);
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
            <p className="eyebrow">Attendance</p>
            <h1>{data?.meeting.title || `Meeting ${code}`}</h1>
          </div>
          <Link to={`/meetings/${code}/summary`} className="btn"><Icon name="spark" size={18} /> AI summary</Link>
          <button className="btn" onClick={() => void load()} disabled={busy}><Icon name="refresh" size={18} /> Refresh</button>
          <button className="btn btn-primary" onClick={() => void download()} disabled={!data}><Icon name="download" size={18} /> Download CSV</button>
        </header>
        {err && <p className="field-error" role="alert">{err}</p>}
        {!data && !err && <Loading label="Loading attendance" />}
        {data && (
          <>
            <section className="stat-row">
              <div className="stat"><span>Meeting length</span><b>{fmtElapsed(data.duration_seconds * 1000)}</b></div>
              <div className="stat"><span>Present threshold</span><b>{data.threshold_pct}%</b></div>
              <div className="stat"><span>Attendees</span><b>{data.rows.length}</b></div>
              <div className="stat"><span>Present</span><b>{data.rows.filter((r) => r.status === 'present').length}</b></div>
              <div className="stat"><span>Status</span><b className="cap">{data.meeting.status}</b></div>
            </section>
            {data.rows.length === 0 ? <Empty title="No attendance yet">Nobody has joined this meeting.</Empty> : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>Name</th><th>Email</th><th>First join</th><th>Last leave</th><th className="num">Minutes</th><th>Attendance</th><th>Status</th><th className="num">Hands</th></tr>
                  </thead>
                  <tbody>
                    {data.rows.map((r) => (
                      <tr key={r.user.id}>
                        <td><span className="cellname"><Avatar name={r.user.name} src={r.user.avatar_url} id={r.user.id} size={28} />{r.user.name}</span></td>
                        <td>{r.user.email ?? '—'}</td>
                        <td>{fmtDateTime(r.first_join)}</td>
                        <td>{fmtDateTime(r.last_leave)}</td>
                        <td className="num">{fmtMinutes(r.total_seconds)}</td>
                        <td>
                          <div className="pct" role="img" aria-label={`${Math.round(r.percentage)} percent`}>
                            <div className="pct-bar"><i className={r.status} style={{ width: `${Math.min(100, r.percentage)}%` }} /><s style={{ left: `${data.threshold_pct}%` }} /></div>
                            <span>{Math.round(r.percentage)}%</span>
                          </div>
                        </td>
                        <td><span className={`badge-status ${r.status}`}>{r.status}</span></td>
                        <td className="num">{r.hand_raises}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
