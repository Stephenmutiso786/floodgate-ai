import React, { useEffect, useRef, useState } from 'react';
import { BadgeCheck, Check, ExternalLink, RefreshCw, ShieldAlert, X } from 'lucide-react';
import './community-report-review.css';

function VerifiedUserLabel({ user, children }) {
  return <span className="community-verified-user">{children}{user?.badge_verified === true && <BadgeCheck aria-label="Verified account" title="Identity application approved" />}</span>;
}

export default function CommunityReportReview({ api, flash, showError }) {
  const [status, setStatus] = useState('pending');
  const [reports, setReports] = useState([]);
  const [notes, setNotes] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const apiRef = useRef(api);
  apiRef.current = api;

  async function load() {
    setLoading(true);
    setLoadError('');
    try {
      const result = await apiRef.current(`/api/v1/admin/observations?review_status=${status}&limit=200`);
      setReports(result.reports || []);
    } catch (error) {
      setLoadError(error.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [status]);

  async function review(report, nextStatus) {
    const reviewNotes = (notes[report.id] || '').trim();
    if (reviewNotes.length < 20) {
      showError?.('Record at least 20 characters describing the evidence and decision.');
      return;
    }
    if (nextStatus === 'verified' && !window.confirm('Record this report as verified from the evidence described? This does not make it a gauge reading, flood forecast, or official warning.')) return;
    setBusyId(report.id);
    try {
      await apiRef.current(`/api/v1/admin/observations/${report.id}/review`, {
        method: 'PATCH', body: { status: nextStatus, review_notes: reviewNotes },
      });
      flash?.(nextStatus === 'verified' ? 'Report review recorded as verified.' : 'Report review recorded as not corroborated.');
      setNotes((current) => ({ ...current, [report.id]: '' }));
      await load();
    } catch (error) {
      showError?.(error.message);
    } finally {
      setBusyId(null);
    }
  }

  return <section className="panel community-review-panel">
    <div className="community-review-heading">
      <div><span className="profile-card-kicker">ADMINISTRATIVE REVIEW</span><h3>Community report queue</h3><p>A reviewer records the evidence and disposition for each submitted observation.</p></div>
      <button type="button" className="secondary" onClick={load} disabled={loading}><RefreshCw size={14} /> Refresh</button>
    </div>
    <div className="community-review-notice"><ShieldAlert size={16} /><p>Review status documents human assessment only. A report remains a community submission; verification does not make it a measured gauge value, flood forecast, or official warning.</p></div>
    <div className="community-review-tabs" role="tablist" aria-label="Report review status">
      {['pending', 'verified', 'rejected', 'all'].map((value) => <button type="button" key={value} role="tab" aria-selected={status === value} className={status === value ? 'active' : ''} onClick={() => setStatus(value)}>{value === 'all' ? 'All reports' : value[0].toUpperCase() + value.slice(1)}</button>)}
    </div>
    {loading && <p className="community-review-state" role="status">Loading reports…</p>}
    {!loading && loadError && <div className="community-review-state error" role="alert">{loadError} <button type="button" onClick={load}>Retry</button></div>}
    {!loading && !loadError && reports.length === 0 && <p className="community-review-state">No {status === 'all' ? '' : `${status} `}community reports in this view.</p>}
    {!loading && !loadError && reports.map((report) => <article className="community-review-row" key={report.id}>
      <div className="community-review-row-head"><div><span className={`state-tag ${report.review_status}`}>{report.review_status}</span><h4>{report.location_name}, {report.county}</h4><small>{new Date(report.observed_at).toLocaleString()} · {report.reporter?.username ? <VerifiedUserLabel user={report.reporter}>@{report.reporter.username}</VerifiedUserLabel> : 'Reporter unavailable'}</small></div><a href={`https://www.openstreetmap.org/?mlat=${report.latitude}&mlon=${report.longitude}#map=14/${report.latitude}/${report.longitude}`} target="_blank" rel="noreferrer">View reported point <ExternalLink size={13} /></a></div>
      <p className="community-review-values">Rain: {report.rainfall_mm == null ? 'not provided' : `${report.rainfall_mm} mm`} · River level: {report.river_level_m == null ? 'not provided' : `${report.river_level_m} m`}</p>
      {report.notes && <p className="community-review-notes">Reporter notes: {report.notes}</p>}
      {report.review_status !== 'pending' && <div className="community-review-decision"><b>Reviewer note</b><p>{report.review_notes}</p><small><VerifiedUserLabel user={report.reviewer}>{report.reviewer?.full_name || 'Reviewer'}</VerifiedUserLabel> · {report.reviewed_at ? new Date(report.reviewed_at).toLocaleString() : 'time unavailable'}</small></div>}
      {report.review_status === 'pending' && <div className="community-review-action"><label className="field">Evidence reviewed and decision reason<textarea rows="3" minLength="20" maxLength="2000" value={notes[report.id] || ''} onChange={(event) => setNotes((current) => ({ ...current, [report.id]: event.target.value }))} placeholder="Describe the source or field evidence checked and why it supports or does not support this report." /></label><div className="community-review-buttons"><button type="button" className="primary" disabled={busyId === report.id || (notes[report.id] || '').trim().length < 20} onClick={() => review(report, 'verified')}><Check size={14} /> Verify from evidence</button><button type="button" className="secondary" disabled={busyId === report.id || (notes[report.id] || '').trim().length < 20} onClick={() => review(report, 'rejected')}><X size={14} /> Reject report</button>{busyId === report.id && <small>Saving review…</small>}</div></div>}
    </article>)}
  </section>;
}
