import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Camera, CameraOff, CheckCircle2, IdCard, LockKeyhole, Moon, ShieldCheck, Sun, Upload, UserRound } from 'lucide-react';

function ImageField({ id, label, hint, file, onChange, preview, required = true }) {
  return <label className="identity-upload" htmlFor={id}>
    <input id={id} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => onChange(event.target.files?.[0] || null)} required={required && !file} />
    {preview ? <img src={preview} alt={`${label} preview`} /> : <span className="identity-upload-icon"><Upload size={18} /></span>}
    <span className="identity-upload-copy"><b>{file?.name || label}</b><small>{file ? `${(file.size / 1024 / 1024).toFixed(1)} MB selected` : hint}</small></span>
  </label>;
}

export default function AccountSetup({ user, api, onComplete, onCancel, isResubmission = false, badgeApplication = false, theme, setTheme }) {
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const requiresIdentityApplication = !isSuperAdmin || badgeApplication;
  const [phone, setPhone] = useState(user?.phone_number || '+254');
  const [nationalId, setNationalId] = useState('');
  const [front, setFront] = useState(null);
  const [back, setBack] = useState(null);
  const [selfie, setSelfie] = useState(null);
  const [selfieConsent, setSelfieConsent] = useState(false);
  const [cameraStream, setCameraStream] = useState(null);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef(null);
  const [picture, setPicture] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const frontPreview = useMemo(() => front ? URL.createObjectURL(front) : '', [front]);
  const backPreview = useMemo(() => back ? URL.createObjectURL(back) : '', [back]);
  const picturePreview = useMemo(() => picture ? URL.createObjectURL(picture) : '', [picture]);
  const selfiePreview = useMemo(() => selfie ? URL.createObjectURL(selfie) : '', [selfie]);
  useEffect(() => () => [frontPreview, backPreview, picturePreview, selfiePreview].filter(Boolean).forEach((url) => URL.revokeObjectURL(url)), [frontPreview, backPreview, picturePreview, selfiePreview]);
  useEffect(() => {
    if (videoRef.current && cameraStream) videoRef.current.srcObject = cameraStream;
  }, [cameraStream]);
  useEffect(() => () => cameraStream?.getTracks().forEach((track) => track.stop()), [cameraStream]);

  async function startCamera() {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live selfie capture requires HTTPS (or localhost) and a supported browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      setCameraStream(stream);
    } catch (error) {
      setCameraError(error.name === 'NotAllowedError' ? 'Camera permission was declined. Allow camera access and try again.' : 'The front camera could not start. Try another supported device or browser.');
    }
  }

  function stopCamera() {
    cameraStream?.getTracks().forEach((track) => track.stop());
    setCameraStream(null);
  }

  function captureSelfie() {
    const video = videoRef.current;
    if (!video?.videoWidth || !video?.videoHeight) {
      setCameraError('The camera is still starting. Try capture again in a moment.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) { setCameraError('The browser could not capture this frame.'); return; }
      setSelfie(new File([blob], `identity-selfie-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      setCameraError('');
      stopCamera();
    }, 'image/jpeg', 0.9);
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const payload = new FormData();
      payload.append('phone_number', phone.trim());
      if (requiresIdentityApplication) {
        payload.append('national_id_number', nationalId.trim());
        payload.append('id_front', front);
        payload.append('id_back', back);
        payload.append('selfie_image', selfie);
        payload.append('selfie_consent', String(selfieConsent));
      }
      if (badgeApplication) payload.append('apply_for_badge', 'true');
      if (picture) payload.append('profile_picture', picture);
      const saved = await api('/api/v1/auth/profile/complete', { method: 'POST', body: payload });
      onComplete(saved);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <main className="account-setup-page">
    <header className="account-setup-topbar"><a className="account-setup-brand" href="/"><img src="/brand/flood-gate-mark.svg" alt="" /><span><b>FLOOD GATE</b><small>ACCOUNT PROFILE</small></span></a><div><span>Secure account setup</span><button className="theme-button" title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => setTheme((value) => value === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button></div></header>
    <section className="account-setup-content">
      <div className="account-setup-intro"><span className="account-step"><ShieldCheck size={15} /> {badgeApplication ? 'VERIFIED BADGE · APPLICATION' : isResubmission ? 'IDENTITY REVIEW · UPDATED SUBMISSION' : 'FIRST SIGN-IN · PROFILE VERIFICATION'}</span><h1>{badgeApplication ? 'Apply for a verified badge' : isResubmission ? 'Update identity submission' : 'Complete your account'}</h1><p>{badgeApplication ? 'Submit your national ID and a live selfie. An authorized administrator will review the evidence; your badge appears only after approval. Super Admin access does not bypass this review.' : isSuperAdmin ? 'Add your contact number and optional profile photo. Identity documents are optional during Super Admin account setup; apply separately if you want a community verification badge.' : isResubmission ? 'Submit updated national ID images and take a new live selfie. The new submission will return your status to pending administrator review.' : 'Set your contact number, submit your national ID and take a live selfie for a secure administrator comparison. You can browse public information without an account, but personal tools open after this step.'}</p><div className="setup-progress"><i /><i /><i /></div><small>{badgeApplication ? 'Step 1 of 1 · Identity application' : isSuperAdmin ? 'Step 1 of 1 · Contact profile' : isResubmission ? 'Step 1 of 1 · New identity evidence' : 'Step 1 of 1 · Profile and identity submission'}</small></div>
      <form className="account-setup-form" onSubmit={submit}>
        <section className="setup-section"><div className="setup-section-title"><span><UserRound size={17} /></span><div><h2>Contact and profile</h2><p>WhatsApp alerts use this number after verification and opt-in.</p></div></div><div className="setup-form-grid"><label className="setup-field">Phone number<input type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+254712345678" required pattern="\+[1-9][0-9]{7,14}" /><small>Use international format, for example +2547XXXXXXXX.</small></label><ImageField id="profile-picture" label="Profile picture (optional)" hint="JPG, PNG or WebP · up to 2 MB" file={picture} onChange={setPicture} preview={picturePreview} required={false} /></div></section>
        {requiresIdentityApplication && <section className="setup-section"><div className="setup-section-title"><span><IdCard size={17} /></span><div><h2>National identity documents</h2><p>Enter the number and upload clear front and back images for review.</p></div></div><label className="setup-field">National ID number<input type="text" inputMode="text" autoComplete="off" value={nationalId} onChange={(event) => setNationalId(event.target.value)} maxLength={20} required /><small>FLOOD GATE encrypts this value before saving it.</small></label><div className="identity-document-grid"><ImageField id="id-front" label="Front of national ID" hint="JPEG, PNG or WebP · up to 5 MB" file={front} onChange={setFront} preview={frontPreview} /><ImageField id="id-back" label="Back of national ID" hint="JPEG, PNG or WebP · up to 5 MB" file={back} onChange={setBack} preview={backPreview} /></div><div className="identity-selfie"><div><h3>Live identity selfie</h3><p>Use the front camera with your face clearly visible, then capture the current camera frame.</p></div>{cameraStream ? <><video ref={videoRef} className="identity-selfie-preview" autoPlay muted playsInline aria-label="Live front-camera selfie preview" /><div className="button-row"><button className="primary" type="button" onClick={captureSelfie}><Camera size={15} /> Capture selfie</button><button className="secondary" type="button" onClick={stopCamera}><CameraOff size={15} /> Stop camera</button></div></> : <button className="secondary" type="button" onClick={startCamera}><Camera size={16} /> Open front camera</button>}{cameraError && <p className="setup-error" role="alert">{cameraError}</p>}{selfiePreview && <div className="identity-selfie-captured"><img src={selfiePreview} alt="Captured identity selfie for review" /><div><b>Selfie captured</b><small>{(selfie.size / 1024).toFixed(0)} KB · encrypted when submitted</small></div><button className="secondary" type="button" onClick={() => setSelfie(null)}>Retake</button></div>}<label className="consent-row"><input type="checkbox" checked={selfieConsent} onChange={(event) => setSelfieConsent(event.target.checked)} required /> I consent to encrypted storage of this selfie and review by an authorized administrator, who may compare it with my ID photo. I understand this camera capture does not perform automated face matching or spoof detection.</label></div><div className="identity-privacy"><LockKeyhole size={17} /><p>Identity documents and the captured selfie are encrypted in storage. Only authorized administrators can open them, and each review is recorded. Submission sets your status to <b>Pending review</b>; a person must make the verification decision.</p></div></section>}
        {error && <p className="setup-error" role="alert">{error}</p>}
        <div className="setup-submit-row"><span><CheckCircle2 size={15} /> You can verify your phone after submitting this form.</span><div className="button-row">{onCancel && <button className="secondary" type="button" disabled={busy} onClick={onCancel}>Cancel</button>}<button className="enterprise-primary" disabled={busy || (requiresIdentityApplication && (!front || !back || !selfie || !selfieConsent))}>{busy ? 'Saving securely…' : badgeApplication ? 'Submit badge application' : isResubmission ? 'Submit new identity evidence' : 'Submit profile'} <ArrowRight size={16} /></button></div></div>
      </form>
      <p className="setup-account-line">Creating profile for <b>{user?.email}</b></p>
    </section>
  </main>;
}
