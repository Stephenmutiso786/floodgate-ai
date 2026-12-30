import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, IdCard, LockKeyhole, Moon, ShieldCheck, Sun, Upload, UserRound } from 'lucide-react';

function ImageField({ id, label, hint, file, onChange, preview, required = true }) {
  return <label className="identity-upload" htmlFor={id}>
    <input id={id} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => onChange(event.target.files?.[0] || null)} required={required && !file} />
    {preview ? <img src={preview} alt={`${label} preview`} /> : <span className="identity-upload-icon"><Upload size={18} /></span>}
    <span className="identity-upload-copy"><b>{file?.name || label}</b><small>{file ? `${(file.size / 1024 / 1024).toFixed(1)} MB selected` : hint}</small></span>
  </label>;
}

export default function AccountSetup({ user, api, onComplete, theme, setTheme }) {
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const [phone, setPhone] = useState(user?.phone_number || '+254');
  const [nationalId, setNationalId] = useState('');
  const [front, setFront] = useState(null);
  const [back, setBack] = useState(null);
  const [picture, setPicture] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const frontPreview = useMemo(() => front ? URL.createObjectURL(front) : '', [front]);
  const backPreview = useMemo(() => back ? URL.createObjectURL(back) : '', [back]);
  const picturePreview = useMemo(() => picture ? URL.createObjectURL(picture) : '', [picture]);
  useEffect(() => () => [frontPreview, backPreview, picturePreview].filter(Boolean).forEach((url) => URL.revokeObjectURL(url)), [frontPreview, backPreview, picturePreview]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const payload = new FormData();
      payload.append('phone_number', phone.trim());
      if (!isSuperAdmin) {
        payload.append('national_id_number', nationalId.trim());
        payload.append('id_front', front);
        payload.append('id_back', back);
      }
      if (picture) payload.append('profile_picture', picture);
      const saved = await api('/api/v1/auth/profile/complete', { method: 'POST', body: payload });
      onComplete(saved);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <main className="account-setup-page">
    <header className="account-setup-topbar"><a className="account-setup-brand" href="/"><img src="/brand/flood-gate-mark.svg" alt="" /><span><b>FLOOD GATE</b><small>ACCOUNT PROFILE</small></span></a><div><span>Secure account setup</span><button className="theme-button" title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => setTheme((value) => value === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button></div></header>
    <section className="account-setup-content">
      <div className="account-setup-intro"><span className="account-step"><ShieldCheck size={15} /> FIRST SIGN-IN · PROFILE VERIFICATION</span><h1>Complete your account</h1><p>{isSuperAdmin ? 'Add your contact number and optional profile photo. Your Super Admin role is verified by the platform, so identity document uploads are not required.' : 'Set your contact number and submit your national ID for a secure administrator review. You can browse public information without an account, but personal tools open after this step.'}</p><div className="setup-progress"><i /><i /><i /></div><small>{isSuperAdmin ? 'Step 1 of 1 · Contact profile' : 'Step 1 of 1 · Profile and identity submission'}</small></div>
      <form className="account-setup-form" onSubmit={submit}>
        <section className="setup-section"><div className="setup-section-title"><span><UserRound size={17} /></span><div><h2>Contact and profile</h2><p>WhatsApp alerts use this number after verification and opt-in.</p></div></div><div className="setup-form-grid"><label className="setup-field">Phone number<input type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+254712345678" required pattern="\+[1-9][0-9]{7,14}" /><small>Use international format, for example +2547XXXXXXXX.</small></label><ImageField id="profile-picture" label="Profile picture (optional)" hint="JPG, PNG or WebP · up to 2 MB" file={picture} onChange={setPicture} preview={picturePreview} required={false} /></div></section>
        {!isSuperAdmin && <section className="setup-section"><div className="setup-section-title"><span><IdCard size={17} /></span><div><h2>National identity documents</h2><p>Enter the number and upload clear front and back images for review.</p></div></div><label className="setup-field">National ID number<input type="text" inputMode="text" autoComplete="off" value={nationalId} onChange={(event) => setNationalId(event.target.value)} maxLength={20} required /><small>FLOOD GATE encrypts this value before saving it.</small></label><div className="identity-document-grid"><ImageField id="id-front" label="Front of national ID" hint="JPEG, PNG or WebP · up to 5 MB" file={front} onChange={setFront} preview={frontPreview} /><ImageField id="id-back" label="Back of national ID" hint="JPEG, PNG or WebP · up to 5 MB" file={back} onChange={setBack} preview={backPreview} /></div><div className="identity-privacy"><LockKeyhole size={17} /><p>Identity scans are encrypted in storage. Only authorized administrators can open them, and each review is recorded. Submission sets your status to <b>Pending review</b>; it does not automatically verify your identity.</p></div></section>}
        {error && <p className="setup-error" role="alert">{error}</p>}
        <div className="setup-submit-row"><span><CheckCircle2 size={15} /> You can verify your phone after submitting this form.</span><button className="enterprise-primary" disabled={busy || (!isSuperAdmin && (!front || !back))}>{busy ? 'Saving securely…' : 'Submit profile'} <ArrowRight size={16} /></button></div>
      </form>
      <p className="setup-account-line">Creating profile for <b>{user?.email}</b></p>
    </section>
  </main>;
}
