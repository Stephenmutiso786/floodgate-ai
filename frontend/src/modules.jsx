import React, { useEffect, useRef, useState } from 'react';
import { Activity, Camera, CameraOff, Download, Eye, EyeOff, Globe2, Leaf, LocateFixed, MapPin, Plus, RefreshCw, ShieldAlert, Trash2, TrendingUp, Waves, X } from 'lucide-react';
import { MapContainer, Marker, Polygon, Polyline, TileLayer, WMSTileLayer, useMapEvents } from 'react-leaflet';
import { countyForCoordinates, loadKenyaCounties } from './kenyaCounties.js';
import ExpandableMapFrame from './ExpandableMapFrame.jsx';

const dateText = (value) => {
  if (!value) return 'Unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString();
};

const AI_PROVIDERS = {
  gemini: { name: 'Google Gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta' },
  openai: { name: 'OpenAI', endpoint: 'https://api.openai.com/v1' },
  openrouter: { name: 'OpenRouter', endpoint: 'https://openrouter.ai/api/v1' },
  groq: { name: 'Groq', endpoint: 'https://api.groq.com/openai/v1' },
  deepseek: { name: 'DeepSeek', endpoint: 'https://api.deepseek.com' },
  custom: { name: 'Custom OpenAI-compatible provider', endpoint: '' },
};

function PageHeading({ eyebrow, title, detail, action }) {
  return <div className="section-heading agri-heading"><div><small>{eyebrow}</small><h2>{title}</h2><p>{detail}</p></div>{action}</div>;
}
function StatCard({ icon: Icon, label, value, foot }) {
  return <article className="stat-card"><div className="stat-icon"><Icon size={18} /></div><small>{label}</small><b>{value}</b><span>{foot}</span></article>;
}
function EmptyState({ title, detail }) {
  return <div className="empty-state"><div className="empty-icon"><Leaf size={22} /></div><b>{title}</b><p>{detail}</p></div>;
}
function InputField({ label, value, onChange, type = 'text', required = false, min, max, minLength, maxLength, step, placeholder }) {
  return <label className="field">{label}<input type={type} value={value ?? ''} onChange={(event) => onChange(event.target.value)} required={required} min={min} max={max} minLength={minLength} maxLength={maxLength} step={step} placeholder={placeholder} /></label>;
}
function PublicDataSources({ items }) {
  if (!Array.isArray(items) || !items.length) return null;
  return <div className="guidance-line"><b>Public references:</b>{items.map((item) => {
    const text = typeof item === 'string' ? item : '';
    const splitAt = text.lastIndexOf(' — ');
    const title = splitAt > 0 ? text.slice(0, splitAt) : text;
    const url = splitAt > 0 ? text.slice(splitAt + 3) : '';
    return <div key={text}>{url ? <a href={url} target="_blank" rel="noreferrer noopener">{title}</a> : title}</div>;
  })}</div>;
}

function LearningFeedback({ api, flash, showError, sourceKind, sourceId, existingCase }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ corrected_label: '', label_source: '', observed_outcome: '', farmer_notes: '', training_consent: false });
  const [saved, setSaved] = useState(Boolean(existingCase?.id));
  const [caseId, setCaseId] = useState(null);
  const [caseStatus, setCaseStatus] = useState(existingCase?.review_status || 'pending');
  useEffect(() => { setSaved(Boolean(existingCase?.id)); setCaseId(existingCase?.id || null); setCaseStatus(existingCase?.review_status || 'pending'); }, [existingCase?.id, existingCase?.review_status]);
  async function submit(event) {
    event.preventDefault();
    try {
      const result = await api('/api/v1/agriculture/learning-feedback', { method: 'POST', body: { ...form, source_kind: sourceKind, source_id: sourceId } });
      setCaseId(result.id); setCaseStatus(result.review_status); setSaved(true); setOpen(false); flash('Feedback submitted for administrator review.');
    } catch (error) { showError(error.message); }
  }
  if (saved) return <div className="learning-submitted"><small>Learning feedback · {caseStatus.replaceAll('_', ' ')}</small><button className="text-button" type="button" onClick={async () => { try { await api(`/api/v1/agriculture/learning-feedback/${caseId}`, { method: 'DELETE' }); setSaved(false); setCaseId(null); flash('Learning feedback withdrawn.'); } catch (error) { showError(error.message); } }}>Withdraw feedback</button></div>;
  return <div className="learning-feedback">
    {!open ? <button className="text-button" type="button" onClick={() => setOpen(true)}>Share a correction for learning</button> : <form className="learning-feedback-form" onSubmit={submit}>
      <b>Share a verified correction</b>
      <p className="muted">A correction can enter a future training export only after an administrator approves it.</p>
      <InputField label="Corrected label or actual outcome" value={form.corrected_label} onChange={(value) => setForm({ ...form, corrected_label: value })} required />
      <InputField label="Who or what verified it?" value={form.label_source} onChange={(value) => setForm({ ...form, label_source: value })} placeholder="Veterinary officer, extension officer, harvest record…" required />
      <label className="field">Observed outcome or follow-up<textarea rows="2" maxLength="3000" value={form.observed_outcome} onChange={(event) => setForm({ ...form, observed_outcome: event.target.value })} /></label>
      <label className="field">Additional notes<textarea rows="2" maxLength="2000" value={form.farmer_notes} onChange={(event) => setForm({ ...form, farmer_notes: event.target.value })} /></label>
      <label className="consent-row"><input type="checkbox" checked={form.training_consent} onChange={(event) => setForm({ ...form, training_consent: event.target.checked })} required /> I consent to this record and correction being reviewed and, if approved, used as context and included in a downloadable learning export. Exports omit account IDs and exact coordinates, but may include this record's photo and free text. Downloaded copies cannot be recalled; I will not include personal details in free text.</label>
      <div className="api-actions"><button className="primary" type="submit">Submit for review</button><button className="secondary" type="button" onClick={() => setOpen(false)}>Cancel</button></div>
    </form>}
  </div>;
}

export function CropScanner({ api, farms, busy, flash, showError }) {
  const [scans, setScans] = useState([]);
  const [scansLoading, setScansLoading] = useState(true);
  const [reanalyzing, setReanalyzing] = useState({});
  const [cropType, setCropType] = useState('');
  const [farmId, setFarmId] = useState('');
  const [notes, setNotes] = useState('');
  const [photo, setPhoto] = useState(null);
  const [consent, setConsent] = useState(false);
  const [cameraStream, setCameraStream] = useState(null);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef(null);
  const [photoPreview, setPhotoPreview] = useState('');
  useEffect(() => {
    if (!cameraStream || !videoRef.current) return undefined;
    videoRef.current.srcObject = cameraStream;
    videoRef.current.play().catch(() => {});
    return undefined;
  }, [cameraStream]);
  useEffect(() => () => cameraStream?.getTracks().forEach((track) => track.stop()), [cameraStream]);
  useEffect(() => {
    if (!photo) { setPhotoPreview(''); return undefined; }
    const url = URL.createObjectURL(photo); setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  async function startCamera() {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) { setCameraError('Live camera needs a secure HTTPS connection and a supported browser. Use photo upload instead.'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      setCameraStream(stream);
    } catch (error) {
      setCameraError(error.name === 'NotAllowedError' ? 'Camera permission was declined. Allow camera access in browser settings, or upload a photo.' : 'The camera could not start. Upload a crop photo instead.');
    }
  }
  function stopCamera() {
    cameraStream?.getTracks().forEach((track) => track.stop());
    setCameraStream(null);
  }
  function capturePhoto() {
    const video = videoRef.current;
    if (!video?.videoWidth || !video?.videoHeight) { setCameraError('The camera is still starting. Try capture again in a moment.'); return; }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) { setCameraError('The browser could not capture this frame.'); return; }
      setPhoto(new File([blob], `crop-capture-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      setCameraError(''); stopCamera();
    }, 'image/jpeg', 0.9);
  }
  async function load() {
    setScansLoading(true);
    try { setScans(await api('/api/v1/agriculture/crop-scans')); }
    catch (error) { showError(error.message); }
    finally { setScansLoading(false); }
  }
  useEffect(() => { load(); }, []);
  async function reanalyze(scan) {
    setReanalyzing((current) => ({ ...current, [scan.id]: true }));
    try {
      const updated = await api(`/api/v1/agriculture/crop-scans/${scan.id}/reanalyze`, { method: 'POST', body: { consent_to_model: true } });
      setScans((items) => items.map((item) => item.id === updated.id ? { ...item, ...updated } : item));
      flash(updated.status === 'preliminary_model_screen' ? 'Photo screened. Review the possible conditions with an extension officer.' : 'The saved photo was checked again; see its current model status.');
    } catch (error) { showError(error.message); }
    finally { setReanalyzing((current) => ({ ...current, [scan.id]: false })); }
  }
  async function submit(event) {
    event.preventDefault();
    if (!photo) { showError('Choose a crop photo first.'); return; }
    const body = new FormData(); body.append('crop_type', cropType); body.append('image', photo);
    if (farmId) body.append('farm_id', farmId);
    if (notes.trim()) body.append('notes', notes.trim());
    body.append('consent_to_model', String(consent));
    try {
      const saved = await api('/api/v1/agriculture/crop-scans', { method: 'POST', body });
      setScans((items) => [saved, ...items]); setPhoto(null); setNotes(''); setConsent(false); event.target.reset();
      flash(saved.status === 'preliminary_model_screen' ? 'Preliminary screening completed. Review it with an agricultural extension officer.' : 'Photo saved. The scan record shows why an AI result was not returned.');
    } catch (error) { showError(error.message); }
  }
  return <div className="agri-page">
    <PageHeading eyebrow="AGRICULTURE INTELLIGENCE" title="Crop disease scanner" detail="Capture or upload a crop photo, review preliminary AI screening, and keep the record with your farm. The model can suggest visible symptoms; it cannot confirm a diagnosis." />
    <div className="two-col"><section className="panel"><h3>Capture or upload a crop photo</h3><p className="muted">Take a clear leaf, stem or fruit image in good light. The same private crop scan and configured AI review flow handles live captures and uploads.</p>
      <form className="form-grid" onSubmit={submit}>
        <label className="field">Crop<select value={cropType} onChange={(event) => setCropType(event.target.value)} required><option value="">Select crop</option>{['Maize', 'Beans', 'Tomato', 'Potato', 'Wheat', 'Rice', 'Cassava', 'Sorghum', 'Coffee', 'Tea', 'Other'].map((crop) => <option key={crop}>{crop}</option>)}</select></label>
        <label className="field">Farm<select value={farmId} onChange={(event) => setFarmId(event.target.value)}><option value="">No farm selected</option>{farms.map((farm) => <option key={farm.id} value={farm.id}>{farm.name} · {farm.county}</option>)}</select></label>
        <div className="crop-camera-box full-span">{cameraStream ? <><video ref={videoRef} className="crop-camera-preview" autoPlay muted playsInline aria-label="Live crop camera preview" /><div className="button-row"><button className="primary" type="button" onClick={capturePhoto}><Camera size={15} /> Capture leaf photo</button><button className="secondary" type="button" onClick={stopCamera}><CameraOff size={15} /> Stop camera</button></div></> : <button className="secondary" type="button" onClick={startCamera}><Camera size={16} /> Open live camera</button>}</div>
        {cameraError && <p className="form-error full-span" role="alert">{cameraError}</p>}
        <label className="field full-span">Or upload from your device<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(event) => setPhoto(event.target.files?.[0] || null)} /></label>
        {photoPreview && <div className="crop-capture-result full-span"><img src={photoPreview} alt="Selected crop image for disease screening" /><span><b>{photo?.name}</b><small>{photo ? `${Math.round(photo.size / 1024)} KB · private until submitted` : ''}</small></span><button type="button" className="icon-button" onClick={() => setPhoto(null)} aria-label="Remove crop photo"><X size={15} /></button></div>}
        <label className="field full-span">What have you observed?<textarea rows="3" maxLength="2000" placeholder="Describe visible symptoms, affected plant parts and when they started." value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
        <label className="consent-row full-span"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> I agree to send this crop photo and its notes to the configured AI provider for preliminary screening. FLOOD GATE may also include administrator-added public crop references. The result is not a confirmed diagnosis.</label>
        <button className="primary form-submit" disabled={busy || !cropType || !photo}>{busy && <i className="button-spinner" />}Analyse and save crop scan</button>
      </form>
    </section><aside className="panel agri-guidance"><h3>What you’ll receive</h3><ul className="plain-list"><li>A consented preliminary screen from the configured image model, when available.</li><li>A clear status when the provider is missing or the photo is uncertain.</li><li>Referral guidance for severe or spreading crop symptoms.</li></ul><div className="safety-note"><ShieldAlert size={17} /><span>AI screening is not a confirmed diagnosis. Do not apply a pesticide or dose from an unreviewed result.</span></div></aside></div>
    <section className="panel"><div className="section-heading compact"><div><h3>Your scan history</h3><p>Refresh history reloads saved records. Older records marked “awaiting model validation” need “Re-screen saved photo” to send the image to the current provider and replace that status.</p></div><button className="secondary" onClick={load} disabled={scansLoading} aria-label="Refresh crop scan history"><RefreshCw size={14} /> Refresh history</button></div>
      {scansLoading ? <div className="skeleton-list" aria-label="Loading crop scan history"><span /><span /><span /></div> : scans.length ? <div className="agri-record-list">{scans.map((scan) => <article className="agri-record" key={scan.id}><div><span className={`state-tag ${scan.status === 'awaiting_model_validation' ? 'configured' : scan.status}`}>{scan.status === 'awaiting_model_validation' ? 'old result · re-screen needed' : scan.status.replaceAll('_', ' ')}</span><b>{scan.crop_type}</b><small>{dateText(scan.created_at)}{scan.model_provider ? ` · ${scan.model_provider}${scan.model_version ? ` ${scan.model_version}` : ''}` : ''}</small>{scan.notes && <p>{scan.notes}</p>}
        {scan.result?.possible_conditions?.length ? <div className="condition-list">{scan.result.possible_conditions.map((item, index) => <div key={`${scan.id}-${index}`}><b>{item.name}</b><span>{item.confidence == null ? 'Confidence unavailable' : `${(item.confidence * 100).toFixed(0)}% model confidence`} · {item.severity} severity</span>{item.evidence && <small>{item.evidence}</small>}</div>)}</div> : <p className="muted">{scan.result?.message || 'No model result is available for this photo yet.'}</p>}
        {scan.result?.guidance?.map((item) => <small className="guidance-line" key={item}>{item}</small>)}<PublicDataSources items={scan.result?.data_sources} /><div className="agri-record-actions"><button className="secondary small-button" type="button" disabled={reanalyzing[scan.id]} onClick={() => reanalyze(scan)}><RefreshCw className={reanalyzing[scan.id] ? 'refreshing-icon' : ''} size={13} /> {scan.status === 'awaiting_model_validation' ? 'Re-screen saved photo' : 'Run AI screen again'}</button><LearningFeedback api={api} flash={flash} showError={showError} sourceKind="crop_scan" sourceId={scan.id} existingCase={scan.learning_feedback} /></div></div><button className="icon-button danger" title="Delete saved photo and scan" onClick={async () => { try { await api(`/api/v1/agriculture/crop-scans/${scan.id}`, { method: 'DELETE' }); setScans((rows) => rows.filter((row) => row.id !== scan.id)); flash('Crop photo and scan record deleted.'); } catch (error) { showError(error.message); } }}><Trash2 size={15} /></button></article>)}</div> : <EmptyState title="No crop scans yet" detail="Your uploaded photos and their review status will appear here." />}
    </section>
  </div>;
}

function FarmBoundaryClick({ onPoint }) {
  useMapEvents({ click(event) { onPoint({ latitude: Number(event.latlng.lat.toFixed(6)), longitude: Number(event.latlng.lng.toFixed(6)) }); } });
  return null;
}

function FarmMapSizeWatcher() {
  const map = useMapEvents({});
  useEffect(() => {
    const node = map.getContainer();
    const resize = () => window.requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(node);
    window.addEventListener('orientationchange', resize);
    const timer = window.setTimeout(resize, 120);
    return () => { observer?.disconnect(); window.removeEventListener('orientationchange', resize); window.clearTimeout(timer); };
  }, [map]);
  return null;
}

function farmAreaHectares(points) {
  if (points.length < 3) return null;
  const radius = 6378137;
  const meanLatitude = points.reduce((total, point) => total + point.latitude, 0) / points.length * Math.PI / 180;
  const xy = points.map((point) => [radius * point.longitude * Math.PI / 180 * Math.cos(meanLatitude), radius * point.latitude * Math.PI / 180]);
  let doubleArea = 0;
  xy.forEach(([x, y], index) => { const [nextX, nextY] = xy[(index + 1) % xy.length]; doubleArea += x * nextY - nextX * y; });
  const hectares = Math.abs(doubleArea) / 2 / 10000;
  return Number.isFinite(hectares) && hectares > 0 ? hectares : null;
}

function PrivateFarmMedia({ item, api, onDelete, busy, showError }) {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const satelliteDate = item.media_type === 'satellite' ? item.file_name.match(/\d{4}-\d{2}-\d{2}/)?.[0] : '';
  useEffect(() => {
    let alive = true;
    let objectUrl = '';
    api(`/api/v1/farms/${item.farm_id}/media/${item.id}/content`, { responseType: 'blob' })
      .then((blob) => { if (!alive) return; objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); })
      .catch((error) => { if (alive) showError(error.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [item.id]);
  return <article className="farm-media-card">
    <div className="farm-media-preview">{loading ? <span className="skeleton-media" aria-label="Loading saved farm media" /> : url && item.media_type === 'video' ? <video src={url} controls playsInline preload="metadata" /> : url ? <img src={url} alt={`${item.media_type} saved for this farm`} loading="lazy" /> : <span>File unavailable</span>}</div>
    <div className="farm-media-caption"><div><b>{item.media_type === 'satellite' ? `NASA satellite snapshot${satelliteDate ? ` · ${satelliteDate}` : ''}` : item.file_name}</b><small>{dateText(item.created_at)}{item.source_name ? ` · ${item.source_name}` : ''}</small></div><button type="button" className="icon-button danger" onClick={() => onDelete(item)} disabled={busy} aria-label={`Delete ${item.file_name}`}><Trash2 size={14} /></button></div>
  </article>;
}

export function FarmWorkspace({ api, farms, onFarmCreated, onFarmUpdated, onFarmDeleted, onMonitorFarm, busy, flash, showError }) {
  const [farmForm, setFarmForm] = useState({ name: '', county: '', crop_type: '', latitude: '', longitude: '', area_hectares: '' });
  const [selectedFarmId, setSelectedFarmId] = useState(farms[0]?.id || null);
  const [boundary, setBoundary] = useState([]);
  const [media, setMedia] = useState([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaReload, setMediaReload] = useState(0);
  const [satelliteVisible, setSatelliteVisible] = useState(false);
  const [satelliteBusy, setSatelliteBusy] = useState(false);
  const [satelliteDate, setSatelliteDate] = useState(() => new Date(Date.now() - 86400000).toISOString().slice(0, 10));
  const selectedFarm = farms.find((farm) => farm.id === selectedFarmId) || farms[0] || null;
  useEffect(() => { if (selectedFarm) { setSelectedFarmId(selectedFarm.id); setBoundary(selectedFarm.boundary_points || []); } }, [selectedFarm?.id, selectedFarm?.boundary_points]);
  useEffect(() => {
    if (!selectedFarm) { setMedia([]); return; }
    let active = true;
    setMediaLoading(true);
    api(`/api/v1/farms/${selectedFarm.id}/media`).then((items) => { if (active) setMedia(items); }).catch((error) => { if (active) showError(error.message); }).finally(() => { if (active) setMediaLoading(false); });
    return () => { active = false; };
  }, [selectedFarm?.id, mediaReload]);

  async function locateFarm() {
    if (!navigator.geolocation) { showError('Browser location is unavailable. Enter the coordinates or choose farm corners on the map.'); return; }
    navigator.geolocation.getCurrentPosition(async (position) => {
      const latitude = Number(position.coords.latitude.toFixed(6));
      const longitude = Number(position.coords.longitude.toFixed(6));
      let county = '';
      try { county = countyForCoordinates(await loadKenyaCounties(), latitude, longitude) || ''; } catch { /* retain coordinates if the county map is unavailable */ }
      setFarmForm((current) => ({ ...current, latitude: String(latitude), longitude: String(longitude), county: county || current.county, name: current.name || (county ? `Farm · ${county}` : '') }));
      flash(county ? `Farm location filled from GPS · ${county} County.` : 'GPS coordinates filled. Enter the county if this point is outside the Kenya county map.');
    }, () => showError('Location permission was declined or unavailable. You can still select farm corners on the map.'), { enableHighAccuracy: true, timeout: 15000, maximumAge: 300000 });
  }
  async function createFarm(event) {
    event.preventDefault();
    try {
      const created = await api('/api/v1/farms', { method: 'POST', body: {
        ...farmForm, latitude: Number(farmForm.latitude), longitude: Number(farmForm.longitude),
        area_hectares: farmForm.area_hectares ? Number(farmForm.area_hectares) : null,
      } });
      onFarmCreated(created); setSelectedFarmId(created.id); setBoundary([]);
      setFarmForm({ name: '', county: '', crop_type: '', latitude: '', longitude: '', area_hectares: '' });
      flash('Farm profile saved. Mark the farm corners on the map to record its perimeter.');
    } catch (error) { showError(error.message); }
  }
  function addBoundaryPoint(point) {
    setBoundary((points) => {
      const last = points.at(-1);
      if (last && Math.abs(last.latitude - point.latitude) < 0.000001 && Math.abs(last.longitude - point.longitude) < 0.000001) return points;
      return [...points, point];
    });
  }
  function addGpsCorner() {
    if (!navigator.geolocation) { showError('Browser location is unavailable. Tap the map to place a corner.'); return; }
    navigator.geolocation.getCurrentPosition((position) => addBoundaryPoint({
      latitude: Number(position.coords.latitude.toFixed(6)), longitude: Number(position.coords.longitude.toFixed(6)),
    }), () => showError('Location permission was declined. Tap the map to place this boundary corner.'), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  }
  async function saveBoundary() {
    if (!selectedFarm || boundary.length < 3) { showError('Record at least three farm corners before saving a perimeter.'); return; }
    try {
      const area = farmAreaHectares(boundary);
      const updated = await api(`/api/v1/farms/${selectedFarm.id}/boundary`, { method: 'PUT', body: { boundary_points: boundary, area_hectares: selectedFarm.area_hectares || area } });
      onFarmUpdated(updated);
      flash(`Farm perimeter saved from ${boundary.length} corners${area ? ` · approximate area ${area.toFixed(2)} ha` : ''}.`);
    } catch (error) { showError(error.message); }
  }
  async function uploadMedia(file) {
    if (!selectedFarm || !file) return;
    const body = new FormData(); body.append('file', file);
    try {
      await api(`/api/v1/farms/${selectedFarm.id}/media`, { method: 'POST', body });
      setMediaReload((value) => value + 1); flash('Private farm media saved to this account.');
    } catch (error) { showError(error.message); }
  }
  async function removeMedia(item) {
    if (!selectedFarm) return;
    try { await api(`/api/v1/farms/${selectedFarm.id}/media/${item.id}`, { method: 'DELETE' }); setMedia((items) => items.filter((row) => row.id !== item.id)); flash('Farm media deleted.'); }
    catch (error) { showError(error.message); }
  }
  async function captureSatellite() {
    if (!selectedFarm) return;
    setSatelliteBusy(true);
    try {
      const item = await api(`/api/v1/farms/${selectedFarm.id}/satellite-snapshot?observation_date=${encodeURIComponent(satelliteDate)}`, { method: 'POST' });
      setMedia((items) => [item, ...items]); setSatelliteVisible(true);
      flash(`NASA imagery captured and saved privately · ${item.source_name || item.file_name}. It may be older than the requested date; check cloud cover and resolution before using it.`);
    } catch (error) { showError(error.message); }
    finally { setSatelliteBusy(false); }
  }
  async function removeFarm(farm) {
    if (!window.confirm(`Delete ${farm.name}, its perimeter and all saved photos/videos?`)) return;
    try { await api(`/api/v1/farms/${farm.id}`, { method: 'DELETE' }); onFarmDeleted(farm); if (selectedFarmId === farm.id) setSelectedFarmId(farms.find((row) => row.id !== farm.id)?.id || null); flash('Farm and its private media were deleted.'); }
    catch (error) { showError(error.message); }
  }
  const areaEstimate = farmAreaHectares(boundary);

  return <div className="farm-workspace">
    <PageHeading eyebrow="FARM SURVEY & AGRICULTURE" title="My farm map & records" detail="Save a farm point, walk its corners with GPS or draw its perimeter on the map, then keep private farm photos and videos with the record." />
    <div className="two-col"><section className="panel"><h3>Register a farm</h3><div className="button-row"><button type="button" className="secondary" onClick={locateFarm}><LocateFixed size={15} /> Fill location from GPS</button></div>
      <form className="form-grid" onSubmit={createFarm}><InputField label="Farm name" value={farmForm.name} onChange={(name) => setFarmForm({ ...farmForm, name })} required /><InputField label="County" value={farmForm.county} onChange={(county) => setFarmForm({ ...farmForm, county })} required /><InputField label="Main crop" value={farmForm.crop_type} onChange={(crop_type) => setFarmForm({ ...farmForm, crop_type })} /><InputField label="Area in hectares (optional)" type="number" min="0.01" step="any" value={farmForm.area_hectares} onChange={(area_hectares) => setFarmForm({ ...farmForm, area_hectares })} /><InputField label="Latitude" type="number" step="any" value={farmForm.latitude} onChange={(latitude) => setFarmForm({ ...farmForm, latitude })} required /><InputField label="Longitude" type="number" step="any" value={farmForm.longitude} onChange={(longitude) => setFarmForm({ ...farmForm, longitude })} required /><button className="primary form-submit" disabled={busy}>{busy && <i className="button-spinner" />}Save farm point</button></form>
    </section><section className="panel"><div className="section-heading compact"><div><h3>Farm records</h3><p>{farms.length} saved · private to your account</p></div></div>{farms.length ? <div className="farm-list">{farms.map((farm) => <article className={`location-card ${selectedFarm?.id === farm.id ? 'selected' : ''}`} key={farm.id}><button className="location-main" onClick={() => setSelectedFarmId(farm.id)}><div className="location-pin green"><Leaf size={18} /></div><div><b>{farm.name}</b><small>{farm.county} · {farm.crop_type || 'Crop not specified'}{farm.area_hectares ? ` · ${farm.area_hectares.toFixed(2)} ha` : ''}<br />{farm.latitude.toFixed(5)}, {farm.longitude.toFixed(5)} · {farm.boundary_points?.length || 0} recorded corners</small></div></button><button className="icon-button danger" onClick={() => removeFarm(farm)} title={`Delete ${farm.name}`}><Trash2 size={15} /></button></article>)}</div> : <EmptyState title="No farm profiles yet" detail="Use GPS once to fill the coordinates and Kenya county automatically, then save this farm." />}</section></div>
    {selectedFarm && <>
      <section className="panel farm-survey-panel"><div className="section-heading"><div><small>PERIMETER AND SATELLITE VIEW</small><h2>{selectedFarm.name} · {selectedFarm.county}</h2><p>Tap the map in order around each farm corner, or walk the perimeter and record each beacon with GPS.</p></div><span className="source-chip">{boundary.length} corners</span></div>
        <div className="farm-survey-actions"><button className="secondary" type="button" onClick={addGpsCorner}><LocateFixed size={15} /> Record current corner</button><button className="secondary" type="button" onClick={() => setBoundary((points) => points.slice(0, -1))} disabled={!boundary.length}>Undo corner</button><button className="secondary" type="button" onClick={() => setBoundary([])} disabled={!boundary.length}>Clear outline</button><button className="primary" type="button" onClick={saveBoundary} disabled={busy || boundary.length < 3}>Save farm perimeter</button><button className="secondary" type="button" onClick={() => onMonitorFarm?.(selectedFarm)} disabled={busy}><MapPin size={14} /> Monitor farm weather</button><button className="secondary" type="button" onClick={() => setSatelliteVisible((value) => !value)}>{satelliteVisible ? 'Hide NASA map layer' : 'Show NASA imagery'}</button></div>
        <ExpandableMapFrame className="farm-map-wrap" label={`${selectedFarm.name} satellite map`}><MapContainer key={selectedFarm.id} center={[selectedFarm.latitude, selectedFarm.longitude]} zoom={15} scrollWheelZoom className="farm-map"><FarmMapSizeWatcher /><TileLayer attribution="Tiles &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community" url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" />{satelliteVisible && <WMSTileLayer url="https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi" layers="VIIRS_SNPP_CorrectedReflectance_TrueColor" format="image/jpeg" transparent={false} version="1.1.1" attribution="NASA GIBS / NASA Worldview, latest published layer date" />}
          <FarmBoundaryClick onPoint={addBoundaryPoint} /><Marker position={[selectedFarm.latitude, selectedFarm.longitude]} />
          {boundary.length >= 3 ? <Polygon positions={boundary.map((point) => [point.latitude, point.longitude])} pathOptions={{ color: '#42b675', weight: 3, fillColor: '#42b675', fillOpacity: 0.18 }} /> : boundary.length >= 2 ? <Polyline positions={boundary.map((point) => [point.latitude, point.longitude])} pathOptions={{ color: '#42b675', weight: 3, dashArray: '6 5' }} /> : null}
          {boundary.map((point, index) => <Marker key={`${point.latitude}-${point.longitude}-${index}`} position={[point.latitude, point.longitude]} />)}
        </MapContainer></ExpandableMapFrame>
        <div className="satellite-capture-bar"><div><b>NASA satellite browse imagery</b><small>FLOOD GATE checks the NASA layer calendar and saves the newest available image on or before your selected date. Data can lag; cloud, revisit timing and resolution can hide farm details. It is not a boundary survey or crop diagnosis.</small>{areaEstimate && <small>Estimated perimeter area: {areaEstimate.toFixed(2)} ha · local map projection estimate</small>}</div><label className="field">Requested imagery date<input type="date" value={satelliteDate} onChange={(event) => setSatelliteDate(event.target.value)} max={new Date().toISOString().slice(0, 10)} /></label><button className="primary" type="button" onClick={captureSatellite} disabled={satelliteBusy}>{satelliteBusy && <i className="button-spinner" />}Search & save NASA view</button></div>
      </section>
        <section className="panel"><div className="section-heading compact"><div><h3>Farm photos and videos</h3><p>Capture on mobile or upload existing files. These remain private and are not sent to an AI provider.</p></div><span className="count-badge">{media.length} files</span></div><div className="farm-media-upload"><label className="field">Take or upload a farm photo<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(event) => { const file = event.target.files?.[0]; if (file) uploadMedia(file); event.target.value = ''; }} /></label><label className="field">Record or upload a farm video<input type="file" accept="video/mp4,video/webm,video/quicktime" capture="environment" onChange={(event) => { const file = event.target.files?.[0]; if (file) uploadMedia(file); event.target.value = ''; }} /></label></div><p className="muted">Photos up to 8 MB and videos up to 50 MB. Per-file upload is capped on the server. Each upload is kept in the current farm record.</p>{mediaLoading ? <div className="farm-media-grid"><span className="skeleton-media" /><span className="skeleton-media" /></div> : media.length ? <div className="farm-media-grid">{media.map((item) => <PrivateFarmMedia key={item.id} item={item} api={api} onDelete={removeMedia} busy={busy} showError={showError} />)}</div> : <EmptyState title="No farm media saved" detail="Take a wide photo of the field or upload a short video to document the farm condition." />}</section>
    </>}
  </div>;
}

export function LivestockHealth({ api, farms, busy, flash, showError }) {
  const [animals, setAnimals] = useState([]);
  const [assessments, setAssessments] = useState([]);
  const [careRecords, setCareRecords] = useState([]);
  const [selectedAnimal, setSelectedAnimal] = useState('');
  const [animalForm, setAnimalForm] = useState({ farm_id: '', species: '', name: '', tag_number: '', age_months: '', notes: '' });
  const [healthForm, setHealthForm] = useState({ animal_id: '', species: 'Cattle', symptoms: '', duration: '' });
  const [photo, setPhoto] = useState(null);
  const [consent, setConsent] = useState(false);
  const [careForm, setCareForm] = useState({ record_type: 'vaccination', event_date: new Date().toISOString().slice(0, 10), summary: '', medicine_label: '', practitioner: '', next_due_date: '', notes: '' });
  async function load() {
    try {
      const [nextAnimals, nextAssessments] = await Promise.all([api('/api/v1/livestock/animals'), api('/api/v1/livestock/assessments')]);
      setAnimals(nextAnimals); setAssessments(nextAssessments);
      if (!healthForm.animal_id && nextAnimals.length) setHealthForm((value) => ({ ...value, animal_id: String(nextAnimals[0].id), species: nextAnimals[0].species }));
    } catch (error) { showError(error.message); }
  }
  useEffect(() => { load(); }, []);
  async function addAnimal(event) {
    event.preventDefault();
    try {
      const body = { ...animalForm, farm_id: animalForm.farm_id ? Number(animalForm.farm_id) : null, age_months: animalForm.age_months ? Number(animalForm.age_months) : null };
      const saved = await api('/api/v1/livestock/animals', { method: 'POST', body });
      setAnimals((items) => [saved, ...items]); setSelectedAnimal(String(saved.id)); setHealthForm((value) => ({ ...value, animal_id: String(saved.id), species: saved.species }));
      setAnimalForm({ farm_id: '', species: '', name: '', tag_number: '', age_months: '', notes: '' }); flash('Livestock record saved.');
    } catch (error) { showError(error.message); }
  }
  async function submitAssessment(event) {
    event.preventDefault();
    const body = new FormData(); body.append('species', healthForm.species); body.append('symptoms', healthForm.symptoms);
    if (healthForm.animal_id) body.append('animal_id', healthForm.animal_id);
    if (healthForm.duration.trim()) body.append('duration', healthForm.duration.trim());
    body.append('consent_to_model', String(consent)); if (photo) body.append('image', photo);
    try {
      const saved = await api('/api/v1/livestock/assessments', { method: 'POST', body });
      setAssessments((items) => [saved, ...items]); setHealthForm((value) => ({ ...value, symptoms: '', duration: '' })); setPhoto(null); setConsent(false); event.target.reset();
      flash(saved.urgency === 'urgent' ? 'Urgent signs were reported. Contact a qualified veterinary professional now.' : 'Health record saved. This screening does not diagnose or prescribe.');
    } catch (error) { showError(error.message); }
  }
  async function loadCareRecords(animalId) {
    setSelectedAnimal(animalId);
    if (!animalId) { setCareRecords([]); return; }
    try { setCareRecords(await api(`/api/v1/livestock/animals/${animalId}/care-records`)); } catch (error) { showError(error.message); }
  }
  async function addCareRecord(event) {
    event.preventDefault(); if (!selectedAnimal) return;
    try {
      const body = { ...careForm, next_due_date: careForm.next_due_date || null, medicine_label: careForm.medicine_label || null, practitioner: careForm.practitioner || null, notes: careForm.notes || null };
      const saved = await api(`/api/v1/livestock/animals/${selectedAnimal}/care-records`, { method: 'POST', body });
      setCareRecords((items) => [saved, ...items]); setCareForm((value) => ({ ...value, summary: '', medicine_label: '', practitioner: '', next_due_date: '', notes: '' })); flash('Care record saved. This stores farmer or vet supplied history; it is not a prescription.');
    } catch (error) { showError(error.message); }
  }
  return <div className="agri-page">
    <PageHeading eyebrow="LIVESTOCK INTELLIGENCE" title="Livestock health assistant" detail="Keep animal records, log symptoms and identify emergency warning signs. Model suggestions remain possible conditions and need veterinary review." />
    <div className="two-col"><section className="panel"><h3>Register an animal</h3><form className="form-grid" onSubmit={addAnimal}>
      <label className="field">Species<select value={animalForm.species} onChange={(event) => setAnimalForm({ ...animalForm, species: event.target.value })} required><option value="">Select species</option>{['Cattle', 'Goat', 'Sheep', 'Poultry', 'Pig', 'Camel', 'Other'].map((species) => <option key={species}>{species}</option>)}</select></label>
      <label className="field">Farm<select value={animalForm.farm_id} onChange={(event) => setAnimalForm({ ...animalForm, farm_id: event.target.value })}><option value="">No farm selected</option>{farms.map((farm) => <option key={farm.id} value={farm.id}>{farm.name}</option>)}</select></label>
      <InputField label="Animal name" value={animalForm.name} onChange={(value) => setAnimalForm({ ...animalForm, name: value })} /><InputField label="Tag / ID" value={animalForm.tag_number} onChange={(value) => setAnimalForm({ ...animalForm, tag_number: value })} /><InputField label="Age (months)" type="number" min="0" value={animalForm.age_months} onChange={(value) => setAnimalForm({ ...animalForm, age_months: value })} /><label className="field full-span">Notes<textarea rows="2" maxLength="2000" value={animalForm.notes} onChange={(event) => setAnimalForm({ ...animalForm, notes: event.target.value })} /></label><button className="primary form-submit" disabled={busy || !animalForm.species}>Save animal</button>
    </form><h3 className="subsection-title">Your livestock</h3>{animals.length ? <div className="agri-record-list">{animals.map((animal) => <article className="animal-row" key={animal.id}><div><b>{animal.name || animal.species}</b><small>{animal.species}{animal.tag_number ? ` · ${animal.tag_number}` : ''}{animal.age_months != null ? ` · ${animal.age_months} months` : ''}</small></div><button className="text-button" onClick={() => { setHealthForm((value) => ({ ...value, animal_id: String(animal.id), species: animal.species })); loadCareRecords(String(animal.id)); }}>Health & records</button><button className="icon-button danger" title="Remove animal" onClick={async () => { try { await api(`/api/v1/livestock/animals/${animal.id}`, { method: 'DELETE' }); setAnimals((items) => items.filter((item) => item.id !== animal.id)); flash('Animal and its attached care records removed.'); } catch (error) { showError(error.message); } }}><Trash2 size={14} /></button></article>)}</div> : <p className="muted">No livestock records yet.</p>}</section>
    <section className="panel"><h3>Log a health concern</h3><p className="muted">Describe what you see and when it began. Do not wait for an app response if the animal is in distress.</p><form className="form-grid" onSubmit={submitAssessment}>
      <label className="field">Animal record<select value={healthForm.animal_id} onChange={(event) => { const animal = animals.find((item) => String(item.id) === event.target.value); setHealthForm({ ...healthForm, animal_id: event.target.value, species: animal?.species || healthForm.species }); }}><option value="">No animal selected</option>{animals.map((animal) => <option key={animal.id} value={animal.id}>{animal.name || animal.species} · {animal.species}</option>)}</select></label>
      {!healthForm.animal_id && <label className="field">Species<select value={healthForm.species} onChange={(event) => setHealthForm({ ...healthForm, species: event.target.value })}>{['Cattle', 'Goat', 'Sheep', 'Poultry', 'Pig', 'Camel', 'Other'].map((species) => <option key={species}>{species}</option>)}</select></label>}
      <InputField label="How long has this been happening?" value={healthForm.duration} onChange={(value) => setHealthForm({ ...healthForm, duration: value })} />
      <label className="field full-span">Symptoms<textarea rows="4" minLength="10" maxLength="5000" required placeholder="Breathing, eating, movement, wounds, fever if measured, and any other changes." value={healthForm.symptoms} onChange={(event) => setHealthForm({ ...healthForm, symptoms: event.target.value })} /></label>
      <label className="field full-span">Photo (optional)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setPhoto(event.target.files?.[0] || null)} /></label>
      <label className="consent-row full-span"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> I agree to send these symptoms and any attached photo to the configured AI provider for preliminary triage. FLOOD GATE may also include administrator-added public livestock references. This is not a diagnosis or treatment plan.</label>
      <button className="primary form-submit" disabled={busy}>{busy && <i className="button-spinner" />}Save health concern</button>
    </form><div className="safety-note"><ShieldAlert size={17} /><span>FLOOD GATE is not a veterinarian. It does not prescribe medicines or doses. A qualified vet must make treatment decisions and advise milk or meat withdrawal periods.</span></div></section></div>
    {selectedAnimal && <section className="panel"><h3>Vaccination and care history</h3><form className="form-grid" onSubmit={addCareRecord}>
      <label className="field">Record type<select value={careForm.record_type} onChange={(event) => setCareForm({ ...careForm, record_type: event.target.value })}>{['vaccination', 'treatment', 'checkup', 'other'].map((type) => <option key={type}>{type}</option>)}</select></label><InputField label="Date" type="date" value={careForm.event_date} onChange={(value) => setCareForm({ ...careForm, event_date: value })} required /><InputField label="Summary" value={careForm.summary} onChange={(value) => setCareForm({ ...careForm, summary: value })} required /><InputField label="Medicine label (record only)" value={careForm.medicine_label} onChange={(value) => setCareForm({ ...careForm, medicine_label: value })} /><InputField label="Veterinary professional" value={careForm.practitioner} onChange={(value) => setCareForm({ ...careForm, practitioner: value })} /><InputField label="Next due date" type="date" value={careForm.next_due_date} onChange={(value) => setCareForm({ ...careForm, next_due_date: value })} /><button className="primary form-submit" disabled={busy}>Save care record</button>
    </form>{careRecords.map((record) => <article className="animal-row" key={record.id}><div><b>{record.record_type}: {record.summary}</b><small>{record.event_date}{record.practitioner ? ` · ${record.practitioner}` : ''}{record.medicine_label ? ` · ${record.medicine_label}` : ''}{record.next_due_date ? ` · Next due ${record.next_due_date}` : ''}</small></div></article>)}</section>}
    <section className="panel"><div className="section-heading compact"><div><h3>Recent health screenings</h3><p>Possible model conditions are not confirmed diagnoses. Review urgent or worsening cases with a vet.</p></div><button className="secondary" onClick={load}><RefreshCw size={14} /> Refresh</button></div>{assessments.length ? assessments.map((item) => <article className="agri-record" key={item.id}><div><span className={`state-tag ${item.urgency === 'urgent' ? 'urgent' : item.status}`}>{item.urgency === 'urgent' ? 'urgent veterinary review' : item.status.replaceAll('_', ' ')}</span><b>{item.species} health concern</b><small>{dateText(item.created_at)} · {item.duration || 'Duration not recorded'}</small><p>{item.symptoms}</p>{item.result?.possible_conditions?.map((condition, index) => <p key={`${item.id}-${index}`}><b>Possible condition:</b> {condition.name}{condition.confidence != null ? ` · ${(condition.confidence * 100).toFixed(0)}% model confidence` : ''}</p>)}{item.result?.model_message && <p className="muted">{item.result.model_message}</p>}{item.result?.guidance?.map((step) => <small className="guidance-line" key={step}>{step}</small>)}<PublicDataSources items={item.result?.data_sources} /><LearningFeedback api={api} flash={flash} showError={showError} sourceKind="livestock_assessment" sourceId={item.id} existingCase={item.learning_feedback} /></div></article>) : <EmptyState title="No health concerns recorded" detail="Saved symptom reports and conservative triage will appear here." />}</section>
  </div>;
}

export function FarmPredictions({ api, farms, busy, flash, showError }) {
  const [status, setStatus] = useState(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [predictions, setPredictions] = useState([]);
  const [form, setForm] = useState({ farm_id: '', crop_type: '', planting_date: '', soil_type: '', irrigation_method: '', consent_to_model: false });
  async function load() {
    setStatusLoading(true);
    try { const [nextStatus, nextPredictions] = await Promise.all([api('/api/v1/agriculture/predictions/status'), api('/api/v1/agriculture/predictions')]); setStatus(nextStatus); setPredictions(nextPredictions); setStatusError(''); }
    catch (error) { setStatusError(error.message); showError(error.message); }
    finally { setStatusLoading(false); }
  }
  useEffect(() => { load(); }, []);
  async function submit(event) {
    event.preventDefault();
    try {
      const saved = await api('/api/v1/agriculture/predictions', { method: 'POST', body: { ...form, farm_id: Number(form.farm_id), planting_date: form.planting_date || null } });
      setPredictions((items) => [saved, ...items]); flash(saved.status === 'preliminary_model_advisory' ? 'Farm advisory returned. It is preliminary and contains no yield estimate.' : saved.status === 'preliminary_model_prediction' ? 'Reviewed model response saved with its source and limitations.' : saved.result?.message || 'Request saved.');
    } catch (error) { showError(error.message); }
  }
  return <div className="agri-page"><PageHeading eyebrow="AGRICULTURE INTELLIGENCE" title="Farm outlook" detail="Get a consented, provider-backed preliminary advisory. Numeric yield estimates remain blocked until a locally evaluated model is reviewed." />
    {statusLoading ? <section className="prediction-status prediction-skeleton" aria-label="Loading prediction status"><span /><span /><span /></section> : <section className={`prediction-status ${status?.available || status?.preliminary_available ? 'ready' : ''}`}><div><b>{status?.available ? 'Reviewed model available' : status?.preliminary_available ? 'Preliminary AI advisory available' : 'Farm AI provider not configured'}</b><p>{status?.message || statusError || 'Prediction status is unavailable.'}</p></div><span className={`state-tag ${status?.available ? 'healthy' : status?.preliminary_available ? 'configured' : 'unavailable'}`}>{status?.status || 'unavailable'}</span></section>}
    <div className="two-col"><section className="panel"><h3>Farm outlook inputs</h3><p className="muted">FLOOD GATE queries the weather provider at your saved farm coordinates, then sends the farm inputs and forecast to the configured AI provider only after consent. Preliminary advisory output cannot include a yield estimate.</p><form className="form-grid" onSubmit={submit}>
      <label className="field">Farm<select value={form.farm_id} onChange={(event) => { const farm = farms.find((item) => String(item.id) === event.target.value); setForm({ ...form, farm_id: event.target.value, crop_type: farm?.crop_type || form.crop_type }); }} required><option value="">Select farm</option>{farms.map((farm) => <option key={farm.id} value={farm.id}>{farm.name} · {farm.county}</option>)}</select></label>
      <InputField label="Crop" value={form.crop_type} onChange={(value) => setForm({ ...form, crop_type: value })} required /><InputField label="Planting date" type="date" value={form.planting_date} onChange={(value) => setForm({ ...form, planting_date: value })} /><InputField label="Soil type (if known)" value={form.soil_type} onChange={(value) => setForm({ ...form, soil_type: value })} /><InputField label="Irrigation method" value={form.irrigation_method} onChange={(value) => setForm({ ...form, irrigation_method: value })} /><label className="consent-row full-span"><input type="checkbox" checked={form.consent_to_model} onChange={(event) => setForm({ ...form, consent_to_model: event.target.checked })} /> I agree to send this farm’s coordinates, crop and inputs to the configured AI provider for a preliminary advisory. FLOOD GATE may also include administrator-added public farm references.</label><button className="primary form-submit" disabled={busy || !status?.preliminary_available || !form.farm_id || !form.consent_to_model}>{busy && <i className="button-spinner" />}Request farm outlook</button>
    </form></section><aside className="panel"><h3>Model governance</h3><ul className="plain-list"><li>Yield estimates require an evaluated crop and location dataset.</li><li>Rainfall is provider forecast output, not a local gauge reading.</li><li>Planting and irrigation advice needs local extension review.</li><li>Market trends are not shown until a reliable source is connected.</li></ul></aside></div>
    <section className="panel"><h3>Farm outlook history</h3>{predictions.length ? predictions.map((item) => <article className="agri-record" key={item.id}><div><span className={`state-tag ${item.status}`}>{item.status.replaceAll('_', ' ')}</span><b>{item.crop_type}</b><small>{dateText(item.created_at)} · {farms.find((farm) => farm.id === item.farm_id)?.name || 'Farm'}{item.model_provider ? ` · ${item.model_provider}${item.model_version ? ` ${item.model_version}` : ''}` : ''}</small>{item.result?.yield_estimate != null && <p><b>Yield estimate:</b> {item.result.yield_estimate} {item.result.yield_unit || ''}{item.result.yield_range ? ` · range ${item.result.yield_range}` : ''}</p>}{item.result?.drought_risk && <p><b>Drought outlook:</b> {item.result.drought_risk}</p>}{item.result?.rainfall_outlook && <p><b>Rainfall outlook:</b> {item.result.rainfall_outlook}</p>}{item.result?.planting_window && <p><b>Planting window:</b> {item.result.planting_window}</p>}{item.result?.irrigation_guidance && <p><b>Irrigation:</b> {item.result.irrigation_guidance}</p>}{item.result?.disease_pressure && <p><b>Disease pressure:</b> {item.result.disease_pressure}</p>}{item.result?.message && <p className="muted">{item.result.message}</p>}{item.result?.weather_source && <small className="guidance-line">Weather input: {item.result.weather_source}</small>}{item.result?.limitations && <small className="guidance-line">Limitations: {Array.isArray(item.result.limitations) ? item.result.limitations.join(' · ') : item.result.limitations}</small>}<PublicDataSources items={item.result?.data_sources} /><LearningFeedback api={api} flash={flash} showError={showError} sourceKind="farm_prediction" sourceId={item.id} existingCase={item.learning_feedback} /></div></article>) : <EmptyState title="No farm outlook records" detail="Choose a farm, give consent and request a preliminary provider-backed advisory." />}</section>
  </div>;
}

export function ApiManagement({ api, busy, flash, showError }) {
  const [integrations, setIntegrations] = useState([]);
  const [logs, setLogs] = useState([]);
  const [usage, setUsage] = useState([]);
  const [tab, setTab] = useState('marketplace');
  const [selectedKey, setSelectedKey] = useState(null);
  const [form, setForm] = useState(null);
  const [extraText, setExtraText] = useState('{}');
  const [modelConfig, setModelConfig] = useState({ provider_mode: 'flood_gate', provider_name: '', model_id: '' });
  const [smsSenderId, setSmsSenderId] = useState('');
  const [youtubeRegionCode, setYoutubeRegionCode] = useState('KE');
  const [aiConfig, setAiConfig] = useState({ provider: 'gemini', provider_name: '', endpoint_url: AI_PROVIDERS.gemini.endpoint, api_key: '', model_id: '' });
  const [aiBusy, setAiBusy] = useState(false);
  const [aiModels, setAiModels] = useState([]);
  const [aiModelsBusy, setAiModelsBusy] = useState(false);
  const [modelTestKey, setModelTestKey] = useState(null);
  const [showAiKey, setShowAiKey] = useState(false);
  const [smsUsers, setSmsUsers] = useState([]);
  const [smsSelection, setSmsSelection] = useState([]);
  const [smsSearch, setSmsSearch] = useState('');
  const [smsType, setSmsType] = useState('platform_update');
  const [smsDraft, setSmsDraft] = useState('');
  const [smsResults, setSmsResults] = useState(null);
  const [smsSending, setSmsSending] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [custom, setCustom] = useState({ key: '', name: '', category: 'External data', description: '', docs_url: '', endpoint_url: '', auth_type: 'bearer', auth_field: 'Authorization', credentials: '', modules: '' });
  async function load() {
    try {
      const [nextIntegrations, nextLogs, nextUsage] = await Promise.all([
        api('/api/v1/admin/api-integrations'), api('/api/v1/admin/api-integrations/logs?limit=100'), api('/api/v1/admin/api-integrations/usage')
      ]);
      setIntegrations(nextIntegrations); setLogs(nextLogs); setUsage(nextUsage);
    } catch (error) { showError(error.message); }
  }
  useEffect(() => { load(); }, []);
  async function loadSmsUsers() {
    try {
      const users = await api('/api/v1/admin/users?limit=500');
      setSmsUsers(users.filter((user) => user.is_active && user.phone_verified && user.phone_number));
    } catch (error) { showError(error.message); }
  }
  useEffect(() => { if (tab === 'sms') loadSmsUsers(); }, [tab]);
  function select(item) {
    setSelectedKey(item.key);
    setForm({ endpoint_url: item.endpoint_url || '', auth_type: item.auth_type || 'none', auth_field: item.auth_field || '', credentials: '', clear_credentials: false, enabled: item.enabled, validated_for_farmers: item.validated_for_farmers, validation_reference: item.validation_reference || '', monthly_limit: item.monthly_limit || '' });
    setExtraText(JSON.stringify(item.extra_config || {}, null, 2));
    setSmsSenderId(item.extra_config?.sender_id || '');
    setYoutubeRegionCode(item.extra_config?.region_code || 'KE');
    setModelConfig({ provider_mode: item.extra_config?.provider_mode || 'flood_gate', provider_name: item.extra_config?.provider_name || '', model_id: item.extra_config?.model_id || '' });
    setTab('detail');
  }
  async function save(event) {
    event.preventDefault();
    let extra_config;
    try { extra_config = JSON.parse(extraText || '{}'); if (!extra_config || Array.isArray(extra_config) || typeof extra_config !== 'object') throw new Error(); }
    catch { showError('Additional configuration must be a JSON object.'); return; }
    if (current?.integration_kind === 'model') extra_config = { ...extra_config, ...modelConfig };
    if (current?.integration_kind === 'mobilesasa_sms') extra_config = { ...extra_config, sender_id: smsSenderId.trim() };
    if (current?.integration_kind === 'youtube_data_api') {
      delete extra_config.playlist_id;
      extra_config = { ...extra_config, region_code: youtubeRegionCode.trim().toUpperCase() || 'KE' };
    }
    try {
      const updated = await api(`/api/v1/admin/api-integrations/${selectedKey}`, { method: 'PUT', body: { ...form, credentials: form.credentials || null, monthly_limit: form.monthly_limit ? Number(form.monthly_limit) : null, extra_config } });
      setIntegrations((items) => items.map((item) => item.key === selectedKey ? updated : item)); setForm({ ...form, credentials: '', clear_credentials: false });
      flash(`${updated.name} settings saved. Credentials stay on the server and are never returned to this page.`); await load();
    } catch (error) { showError(error.message); }
  }
  async function test(item) {
    try { const result = await api(`/api/v1/admin/api-integrations/${item.key}/test`, { method: 'POST' }); flash(`${item.name}: ${result.health_scope || 'connection check'} succeeded in ${result.duration_ms} ms.`); await load(); }
    catch (error) { showError(error.message); await load(); }
  }
  async function testInference(item) {
    setModelTestKey(item.key);
    try {
      const result = await api(`/api/v1/admin/api-integrations/${item.key}/inference-test`, { method: 'POST' });
      flash(`${item.name}: synthetic FLOOD GATE inference contract passed in ${result.duration_ms} ms. This checks connectivity and response format, not agricultural accuracy.`);
      await load();
    } catch (error) { showError(error.message); await load(); }
    finally { setModelTestKey(null); }
  }
  async function loadAiModels() {
    if (!aiConfig.api_key) { showError('Enter the AI provider key before loading available models.'); return; }
    setAiModelsBusy(true);
    try {
      const result = await api('/api/v1/admin/api-integrations/ai-provider/models', {
        method: 'POST', body: { ...aiConfig, provider_name: aiConfig.provider === 'custom' ? aiConfig.provider_name : null }
      });
      setAiModels(result.models || []);
      setAiConfig((current) => ({ ...current,
        model_id: (result.models || []).includes(current.model_id) ? current.model_id : result.recommended_model_id || (result.models || [])[0] || ''
      }));
      flash(`${result.models?.length || 0} provider models loaded. Choose a chat model; crop screening also needs image input.`);
    } catch (error) { showError(error.message); setAiModels([]); }
    finally { setAiModelsBusy(false); }
  }
  async function createCustom(event) {
    event.preventDefault();
    const body = { ...custom, modules: custom.modules.split(',').map((value) => value.trim()).filter(Boolean), enabled: false, credentials: custom.credentials || null, validated_for_farmers: false, validation_reference: null, monthly_limit: null, extra_config: {} };
    try { const created = await api('/api/v1/admin/api-integrations/custom', { method: 'POST', body }); setCustomOpen(false); setCustom({ key: '', name: '', category: 'External data', description: '', docs_url: '', endpoint_url: '', auth_type: 'bearer', auth_field: 'Authorization', credentials: '', modules: '' }); await load(); select(created); flash(`${created.name} was added to the integration catalogue.`); }
    catch (error) { showError(error.message); }
  }
  async function saveAiProvider(event) {
    event.preventDefault();
    setAiBusy(true);
    try {
      const result = await api('/api/v1/admin/api-integrations/ai-provider', {
        method: 'POST', body: { ...aiConfig, provider_name: aiConfig.provider === 'custom' ? aiConfig.provider_name : null }
      });
      setAiConfig((current) => ({ ...current, model_id: result.model_id || '', api_key: '' }));
      flash(`${result.message} Selected model: ${result.model_id}.`);
      await load();
    } catch (error) { showError(error.message); }
    finally { setAiBusy(false); }
  }
  async function sendAdminSms(event) {
    event.preventDefault();
    if (!smsSelection.length || smsSelection.length > 50) { showError('Choose between 1 and 50 verified phone numbers.'); return; }
    if (smsType === 'custom' && !smsDraft.trim()) { showError('Enter the message to send.'); return; }
    setSmsSending(true); setSmsResults(null);
    try {
      const result = await api('/api/v1/admin/sms/send', {
        method: 'POST',
        body: { recipient_user_ids: smsSelection, message_type: smsType, message: smsType === 'custom' ? smsDraft.trim() : null },
      });
      setSmsResults(result);
      flash(`Mobile Sasa accepted ${result.accepted} of ${result.requested} messages.`);
      await load();
    } catch (error) { showError(error.message); }
    finally { setSmsSending(false); }
  }
  function changeAiProvider(provider) {
    const preset = AI_PROVIDERS[provider];
    setAiConfig({ provider, provider_name: provider === 'custom' ? '' : preset.name,
      endpoint_url: preset.endpoint, api_key: '', model_id: '' });
    setAiModels([]);
  }
  const current = integrations.find((item) => item.key === selectedKey);
  const isGeminiModel = current?.integration_kind === 'model' && modelConfig.provider_mode === 'gemini';
  const activeCount = integrations.filter((item) => item.enabled).length;
  const configuredCount = integrations.filter((item) => item.credentials_saved).length;
  const configuredAi = integrations.find((item) => item.key === 'crop_disease_ai' && item.enabled);
  const filtered = tab === 'active' ? integrations.filter((item) => item.enabled) : tab === 'configured' ? integrations.filter((item) => item.credentials_saved) : tab === 'inactive' ? integrations.filter((item) => !item.enabled) : integrations;
  return <div className="api-management"><PageHeading eyebrow="SUPER ADMIN · PLATFORM SETTINGS" title="API Management Centre" detail="To add a non-AI service key, open its catalogue card and choose Configure; paste it in the credentials field and save. Cards marked adapter pending cannot be enabled by a key alone." action={<button className="primary" onClick={() => setCustomOpen((open) => !open)}><Plus size={15} /> Add custom API</button>} />
    <section className="ai-provider-setup panel">
      <div className="ai-provider-copy"><span className="ai-provider-kicker">ONE-KEY AI SETUP</span><h2>Connect your AI provider once</h2><p>Load the models available to your key, select a model that supports chat and image input, then save it for the agriculture adapters.</p>{configuredAi && <p className="ai-current-setup"><b>Current provider:</b> {configuredAi.extra_config?.provider_name || 'Configured'} · {configuredAi.extra_config?.model_id || 'Model selected'} · key saved on server</p>}</div>
      <form className="ai-provider-form" onSubmit={saveAiProvider}>
        <label className="field">AI provider<select value={aiConfig.provider} onChange={(event) => changeAiProvider(event.target.value)}>{Object.entries(AI_PROVIDERS).map(([key, provider]) => <option key={key} value={key}>{provider.name}</option>)}</select></label>
        {aiConfig.provider === 'custom' && <><InputField label="Provider name" value={aiConfig.provider_name} onChange={(provider_name) => { setAiConfig({ ...aiConfig, provider_name, model_id: '' }); setAiModels([]); }} required /><InputField label="OpenAI-compatible HTTPS base URL" value={aiConfig.endpoint_url} onChange={(endpoint_url) => { setAiConfig({ ...aiConfig, endpoint_url, model_id: '' }); setAiModels([]); }} required /></>}
        <label className="field">{aiConfig.provider === 'gemini' ? 'Gemini API key' : 'Provider API key'} <span className="api-key-control"><input type={showAiKey ? 'text' : 'password'} autoComplete="new-password" value={aiConfig.api_key} onChange={(event) => { setAiConfig({ ...aiConfig, api_key: event.target.value, model_id: '' }); setAiModels([]); }} required /><button type="button" className="api-key-toggle" onClick={() => setShowAiKey((visible) => !visible)} aria-label={showAiKey ? 'Hide API key' : 'Show API key'} title={showAiKey ? 'Hide API key' : 'Show API key'}>{showAiKey ? <EyeOff size={16} /> : <Eye size={16} />}</button></span></label>
        <button className="secondary" type="button" onClick={loadAiModels} disabled={aiModelsBusy || busy || !aiConfig.api_key}>{aiModelsBusy && <i className="button-spinner" />}Load available models</button>
        {aiModels.length > 0 && <label className="field">Provider model<select value={aiConfig.model_id} onChange={(event) => setAiConfig({ ...aiConfig, model_id: event.target.value })}><option value="">Select a model</option>{aiModels.map((model) => <option key={model} value={model}>{model}</option>)}</select><small>Select an image-capable model for crop screening. Text-only models cannot analyze crop photos.</small></label>}
        <button className="primary" type="submit" disabled={aiBusy || busy || !aiConfig.api_key || !aiConfig.model_id}>{aiBusy && <i className="button-spinner" />}{aiConfig.provider === 'gemini' ? 'Save key and selected model' : 'Save key and selected model'}</button>
        <small className="ai-key-help">The key is encrypted on the server. After saving, run the synthetic inference checks on each AI integration card to confirm the real request and response format.</small>
      </form>
      <div className="ai-provider-note"><ShieldAlert size={16} /><span>Provider connection does not mean the selected model passed inference. These external adapters can return preliminary crop, livestock and farm guidance, but they are not locally trained FLOOD GATE models. Farmer-facing diagnosis and yield estimates still require documented local review.</span></div>
    </section>
    <div className="api-summary"><StatCard icon={Globe2} label="Marketplace entries" value={integrations.length} foot="Automatically registered" /><StatCard icon={ShieldAlert} label="Configured credentials" value={configuredCount} foot="Encrypted on the server" /><StatCard icon={Activity} label="Active integrations" value={activeCount} foot="Super Admin enabled" /><StatCard icon={TrendingUp} label="Recent API logs" value={logs.length} foot="Connection and model activity" /></div>
    <nav className="api-tabs" aria-label="API management views">{[['marketplace', 'API marketplace'], ['configured', 'Configured APIs'], ['active', 'Active integrations'], ['inactive', 'Inactive integrations'], ['sms', 'SMS messaging'], ['usage', 'Usage & limits'], ['logs', 'API logs']].map(([key, label]) => <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}</nav>
    {customOpen && <section className="panel"><div className="section-heading compact"><div><h3>Add a custom API</h3><p>Endpoint must use public HTTPS. Local and private-network destinations are blocked during connection checks.</p></div><button className="icon-button" onClick={() => setCustomOpen(false)}><X size={15} /></button></div><form className="form-grid" onSubmit={createCustom}><InputField label="Integration key (lowercase)" value={custom.key} onChange={(value) => setCustom({ ...custom, key: value.toLowerCase().replace(/[^a-z0-9_-]/g, '-') })} required /><InputField label="Display name" value={custom.name} onChange={(value) => setCustom({ ...custom, name: value })} required /><InputField label="Category" value={custom.category} onChange={(value) => setCustom({ ...custom, category: value })} required /><InputField label="Endpoint URL" value={custom.endpoint_url} onChange={(value) => setCustom({ ...custom, endpoint_url: value })} required /><label className="field">Authentication<select value={custom.auth_type} onChange={(event) => setCustom({ ...custom, auth_type: event.target.value })}>{['none', 'bearer', 'api_key_header', 'api_key_query', 'basic'].map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select></label><InputField label="Auth header / query field" value={custom.auth_field} onChange={(value) => setCustom({ ...custom, auth_field: value })} /><InputField label="Credential (encrypted on save)" type="password" value={custom.credentials} onChange={(value) => setCustom({ ...custom, credentials: value })} /><InputField label="Documentation URL" value={custom.docs_url} onChange={(value) => setCustom({ ...custom, docs_url: value })} /><InputField label="Available in modules (comma separated)" value={custom.modules} onChange={(value) => setCustom({ ...custom, modules: value })} /><label className="field full-span">Description<textarea rows="2" minLength="10" value={custom.description} onChange={(event) => setCustom({ ...custom, description: event.target.value })} required /></label><button className="primary form-submit" disabled={busy}>Register API</button></form></section>}
    {tab === 'sms' && <section className="panel">
      <div className="section-heading compact"><div><h3>Send an SMS to verified users</h3><p>Choose active accounts with verified phone numbers. Each batch can include up to 50 recipients.</p></div><span className={`state-tag ${integrations.find((item) => item.key === 'mobilesasa_sms')?.enabled ? 'healthy' : 'inactive'}`}>{integrations.find((item) => item.key === 'mobilesasa_sms')?.enabled ? 'Mobile Sasa enabled' : 'Mobile Sasa not enabled'}</span></div>
      {!integrations.find((item) => item.key === 'mobilesasa_sms')?.enabled && <p className="notice-line"><ShieldAlert size={15} /> Configure and enable Mobile Sasa in API marketplace before sending.</p>}
      <form className="form-grid" onSubmit={sendAdminSms}>
        <div className="field full-span"><span>Recipients ({smsSelection.length}/50 selected · {smsUsers.length} eligible)</span><div className="api-actions"><button type="button" className="text-button" onClick={() => setSmsSelection(smsUsers.slice(0, 50).map((user) => user.id))}>Select first 50</button><button type="button" className="text-button" onClick={() => setSmsSelection([])}>Clear selection</button><button type="button" className="text-button" onClick={loadSmsUsers}><RefreshCw size={13} /> Refresh users</button></div><input value={smsSearch} onChange={(event) => setSmsSearch(event.target.value)} placeholder="Search verified users" aria-label="Search verified users" /><div className="table-wrap" style={{ maxHeight: 280, overflow: 'auto', marginTop: 8 }}><table><thead><tr><th>Select</th><th>User</th><th>Phone</th></tr></thead><tbody>{smsUsers.filter((user) => `${user.full_name} ${user.email}`.toLowerCase().includes(smsSearch.trim().toLowerCase())).map((user) => { const checked = smsSelection.includes(user.id); return <tr key={user.id}><td><input type="checkbox" checked={checked} disabled={!checked && smsSelection.length >= 50} onChange={(event) => setSmsSelection((current) => event.target.checked ? [...current, user.id] : current.filter((id) => id !== user.id))} aria-label={`Select ${user.full_name}`} /></td><td>{user.full_name}<small>{user.email}</small></td><td>{`${user.phone_number.slice(0, 4)}••••${user.phone_number.slice(-3)}`}</td></tr>; })}{!smsUsers.length && <tr><td colSpan="3">No active users with verified phone numbers.</td></tr>}</tbody></table></div></div>
        <label className="field">Message type<select value={smsType} onChange={(event) => setSmsType(event.target.value)}><option value="platform_update">Fixed · Platform update</option><option value="flood_safety">Fixed · Flood safety reminder</option><option value="custom">Custom message</option></select></label>
        {smsType === 'custom' ? <label className="field full-span">Custom message<textarea rows="4" maxLength="1500" value={smsDraft} onChange={(event) => setSmsDraft(event.target.value)} placeholder="Write the SMS message" required /><small>{smsDraft.length}/1500 characters. Message parts may use additional SMS credits.</small></label> : <p className="muted full-span">{smsType === 'platform_update' ? 'FLOOD GATE update: Please sign in to your account for the latest platform information.' : 'FLOOD GATE flood safety reminder: Check current alerts for your area and follow local emergency guidance.'}</p>}
        <button className="primary form-submit" disabled={smsSending || busy || !smsSelection.length || !integrations.find((item) => item.key === 'mobilesasa_sms')?.enabled}>{smsSending ? 'Sending…' : `Send to ${smsSelection.length} user${smsSelection.length === 1 ? '' : 's'}`}</button>
      </form>
      <p className="muted">A Mobile Sasa acceptance means queued for dispatch, not confirmed on the handset. Sends and message IDs appear in API logs.</p>
      {smsResults && <div className="table-wrap"><table><thead><tr><th>User</th><th>Result</th><th>Mobile Sasa reference</th></tr></thead><tbody>{smsResults.results.map((result) => <tr key={result.user_id}><td>{result.full_name}</td><td>{result.status}</td><td>{result.provider_reference || result.message || '—'}</td></tr>)}</tbody></table></div>}
    </section>}
    {tab === 'detail' && current && form && <section className="api-detail panel"><div className="section-heading"><div><small>{current.category}</small><h2>{current.name}</h2><p>{current.description}</p>{current.health_scope && <p className="muted">Check scope: {current.health_scope}.</p>}</div><span className={`state-tag ${current.health_status}`}>{current.health_status.replaceAll('_', ' ')}</span></div>{current.docs_url && <p className="api-doc-link"><a href={current.docs_url} target="_blank" rel="noreferrer">Provider documentation ↗</a></p>}<div className="api-module-list">{current.modules?.map((module) => <span key={module}>{module}</span>)}</div>
      <form className="form-grid" onSubmit={save}>{!isGeminiModel && <InputField label={current.integration_kind === 'model' && modelConfig.provider_mode === 'openai_compatible' ? 'AI provider endpoint or base URL' : 'API endpoint or base URL'} value={form.endpoint_url} onChange={(value) => setForm({ ...form, endpoint_url: value })} />}{current.integration_kind === 'model' && <label className="field">AI provider protocol<select value={modelConfig.provider_mode} onChange={(event) => { const provider_mode = event.target.value; setModelConfig({ ...modelConfig, provider_mode }); if (provider_mode === 'openai_compatible') setForm({ ...form, auth_type: 'bearer', auth_field: 'Authorization' }); if (provider_mode === 'gemini') setForm({ ...form, endpoint_url: AI_PROVIDERS.gemini.endpoint, auth_type: 'api_key_header', auth_field: 'x-goog-api-key' }); }}>{[['flood_gate', 'FLOOD GATE inference API'], ['openai_compatible', 'OpenAI-compatible chat completions'], ['gemini', 'Google Gemini API']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}{current.integration_kind === 'model' && modelConfig.provider_mode === 'openai_compatible' && <><InputField label="AI provider name" value={modelConfig.provider_name} onChange={(provider_name) => setModelConfig({ ...modelConfig, provider_name })} placeholder="Provider name" /><InputField label="Provider model ID" value={modelConfig.model_id} onChange={(model_id) => setModelConfig({ ...modelConfig, model_id })} placeholder="Model ID from provider" /></>}{isGeminiModel && <p className="muted full-span">Google Gemini endpoint, API-key header and model ID are set automatically by One-key AI Setup.</p>}{current.integration_kind !== 'youtube_data_api' && !(current.integration_kind === 'model' && ['openai_compatible', 'gemini'].includes(modelConfig.provider_mode)) && <><label className="field">Authentication method<select value={form.auth_type} onChange={(event) => setForm({ ...form, auth_type: event.target.value })}>{['none', 'bearer', 'api_key_header', 'api_key_query', 'basic'].map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select></label><InputField label="Auth header / query name" value={form.auth_field} onChange={(value) => setForm({ ...form, auth_field: value })} /></>}<InputField label={current.integration_kind === 'model' && ['openai_compatible', 'gemini'].includes(modelConfig.provider_mode) ? (current.credentials_saved ? `${modelConfig.provider_name || 'AI provider'} API key (leave blank to keep saved key)` : `${modelConfig.provider_name || 'AI provider'} API key`) : (current.credentials_saved ? `${current.secret_label} (leave blank to keep saved value)` : current.secret_label)} type="password" autoComplete="new-password" value={form.credentials} onChange={(value) => setForm({ ...form, credentials: value })} />{current.integration_kind === 'youtube_data_api' && <InputField label="Popular video region (ISO country code)" value={youtubeRegionCode} onChange={(value) => setYoutubeRegionCode(value.toUpperCase())} required minLength="2" maxLength="2" placeholder="KE" />}<InputField label="Monthly request limit (blank means no platform limit)" type="number" min="1" value={form.monthly_limit} onChange={(value) => setForm({ ...form, monthly_limit: value })} />
        <label className="switch-label"><input type="checkbox" checked={form.enabled} disabled={!current.adapter_supported} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} /> Enable integration</label>
        {current.integration_kind === 'model' && <><label className="switch-label"><input type="checkbox" checked={form.validated_for_farmers} onChange={(event) => setForm({ ...form, validated_for_farmers: event.target.checked })} /> Approve model for farmer-facing output</label><InputField label="Validation report / review reference" value={form.validation_reference} onChange={(value) => setForm({ ...form, validation_reference: value })} /></>}
        {current.integration_kind === 'model' ? <p className="muted full-span">{isGeminiModel ? 'The credential is encrypted on the server. Gemini requests and model selection are handled automatically.' : 'OpenAI-compatible mode works with providers that implement chat completions, bearer keys and JSON responses.'} The credential is encrypted and never returned to this page.</p> : current.integration_kind === 'mobilesasa_sms' ? <><InputField label="Mobile Sasa sender ID (as approved on your account)" value={smsSenderId} onChange={setSmsSenderId} required placeholder="MOBILESASA" /><p className="muted full-span">Paste your Mobile Sasa bearer API token above. Use a scoped token with SMS send permission. The test reads your balance only; it does not send a test SMS. For repeat verification codes, Mobile Sasa recommends a transactional sender that allows duplicate sends.</p></> : current.integration_kind === 'youtube_data_api' ? <p className="muted full-span">Paste the key from Google Cloud. FLOOD GATE loads YouTube's most-popular chart for the selected region (KE by default) and supports keyword search. The key is encrypted on the server and sent to Google in the x-goog-api-key header; it never reaches the browser. Restrict it to YouTube Data API v3 and, where deployment egress is stable, to the server IP. Feed results are cached for one hour.</p> : <label className="field full-span">Additional non-secret configuration (JSON)<textarea rows="4" value={extraText} onChange={(event) => setExtraText(event.target.value)} /></label>}<div className="api-actions form-submit"><button className="primary" disabled={busy || !current.adapter_supported}>Save configuration</button>{current.test_supported && <button className="secondary" type="button" onClick={() => test(current)} disabled={busy}><RefreshCw size={14} /> Test provider connection</button>}</div>
      </form>{current.integration_kind === 'model' && <div className="api-actions"><button className="secondary" type="button" disabled={modelTestKey === current.key || !current.enabled} onClick={() => testInference(current)}>{modelTestKey === current.key && <i className="button-spinner" />}Test real inference with synthetic data</button><small>Checks the provider response contract. It does not measure accuracy or approve the model.</small></div>}{current.key === 'nasa_earthdata' && <p className="notice-line"><ShieldAlert size={15} /> NASA Worldview and GIBS imagery are public and do not need an API key. Enable this integration to use the existing farm satellite map and snapshot tools. The current FLOOD GATE satellite map and snapshot use public NASA imagery.</p>}{current.integration_kind === 'mobilesasa_sms' && <p className="notice-line"><ShieldAlert size={15} /> Phone verification codes, identity review updates and administrator messages use Mobile Sasa. For phone alerts, FLOOD GATE selects Mobile Sasa SMS when enabled, then WhatsApp if configured. Provider acceptance is not proof of handset delivery.</p>}{current.integration_kind !== 'mobilesasa_sms' && !current.adapter_supported && <p className="notice-line"><ShieldAlert size={15} /> This catalogue entry has no connected FLOOD GATE module adapter, so it cannot be enabled here. Use One-key AI Setup above for Gemini. MapTiler needs a map/location adapter before its key can be activated.</p>}{current.integration_kind === 'model' && modelConfig.provider_mode === 'flood_gate' && <p className="notice-line"><ShieldAlert size={15} /> This mode uses the FLOOD GATE inference contract. Select Google Gemini or OpenAI-compatible in One-key AI Setup to use an AI provider key.</p>}<p className="muted">Last checked {dateText(current.last_checked_at)} · Last success {dateText(current.last_success_at)}{current.last_error ? ` · Latest error: ${current.last_error}` : ''}</p>
    </section>}
    {['marketplace', 'configured', 'active', 'inactive'].includes(tab) && <div className="api-card-grid">{filtered.map((item) => <article className="api-card" key={item.key}><div className="api-card-top"><div><small>{item.category}</small><h3>{item.name}</h3></div><span className={`state-tag ${item.enabled ? (item.health_status === 'healthy' ? 'healthy' : 'configured') : item.credentials_saved ? 'configured' : 'inactive'}`}>{item.enabled ? item.health_status.replaceAll('_', ' ') : item.integration_kind === 'pending_adapter' ? 'adapter pending' : item.integration_kind === 'mobilesasa_sms' ? 'SMS messaging' : item.key === 'nasa_earthdata' ? 'public service · enable to use' : item.credentials_saved ? 'configured · disabled' : item.integration_kind === 'reference_only' ? 'reference only' : 'setup required'}</span></div><p>{item.description}</p><div className="api-module-list">{item.modules?.slice(0, 3).map((module) => <span key={module}>{module}</span>)}<span>{item.integration_kind === 'mobilesasa_sms' ? 'Phone verification and SMS adapter ready' : item.adapter_supported ? 'Module adapter ready' : item.integration_kind === 'pending_adapter' ? 'Waiting for provider API sample' : 'Catalogue entry · adapter pending'}</span></div><div className="api-card-foot"><small>{item.credentials_saved ? 'Credentials saved securely' : item.key === 'nasa_earthdata' ? 'No key needed for public imagery' : item.integration_kind === 'reference_only' ? 'Source listed; no public API assumed' : item.integration_kind === 'pending_adapter' ? 'Waiting for provider API details' : 'Credentials not saved'}</small><div>{item.integration_kind === 'pending_adapter' ? <button className="text-button" disabled title="API documentation is required before setup">Waiting for docs</button> : <button className="text-button" onClick={() => select(item)}>Configure</button>}{item.test_supported && <button className="text-button" onClick={() => test(item)} disabled={busy}>Test</button>}{item.integration_kind === 'model' && item.enabled && <button className="text-button" onClick={() => testInference(item)} disabled={modelTestKey === item.key}>{modelTestKey === item.key ? 'Testing…' : 'Test inference'}</button>}</div></div></article>)}</div>}
    {tab === 'usage' && <section className="panel"><div className="section-heading compact"><div><h3>Usage and limits</h3><p>Counts include logged read-only checks and model calls made through FLOOD GATE.</p></div><button className="secondary" onClick={load}><RefreshCw size={14} /> Refresh</button></div><div className="table-wrap"><table><thead><tr><th>Integration</th><th>State</th><th>Requests this month</th><th>Limit</th><th>Last success</th></tr></thead><tbody>{usage.map((item) => <tr key={item.key}><td>{item.name}</td><td>{item.health_status}</td><td>{item.requests_this_month}</td><td>{item.monthly_limit ?? 'Not set'}</td><td>{dateText(item.last_success_at)}</td></tr>)}</tbody></table></div></section>}
    {tab === 'logs' && <section className="panel"><div className="section-heading compact"><div><h3>API activity log</h3><p>Credential values and response bodies are not stored in this log.</p></div><button className="secondary" onClick={load}><RefreshCw size={14} /> Refresh</button></div>{logs.length ? <div className="table-wrap"><table><thead><tr><th>Time</th><th>Integration</th><th>Event</th><th>Outcome</th><th>HTTP</th><th>Duration</th><th>Detail</th></tr></thead><tbody>{logs.map((row) => <tr key={row.id}><td>{dateText(row.created_at)}</td><td>{integrations.find((item) => item.key === row.integration_key)?.name || row.integration_key}</td><td>{row.event}</td><td><span className={`state-tag ${row.outcome}`}>{row.outcome}</span></td><td>{row.status_code ?? '—'}</td><td>{row.duration_ms != null ? `${row.duration_ms} ms` : '—'}</td><td>{row.detail?.message || '—'}</td></tr>)}</tbody></table></div> : <p className="muted">No API activity has been recorded.</p>}</section>}
  </div>;
}

export function AgricultureGovernance({ api, setPage, flash, showError }) {
  const [overview, setOverview] = useState(null);
  const [learningCases, setLearningCases] = useState([]);
  const [knowledgeSources, setKnowledgeSources] = useState([]);
  const [knowledgeUrl, setKnowledgeUrl] = useState('');
  const [knowledgeCategory, setKnowledgeCategory] = useState('crop');
  const [knowledgeBusy, setKnowledgeBusy] = useState(false);
  const [knowledgeAction, setKnowledgeAction] = useState(null);
  const [learningFilter, setLearningFilter] = useState('pending');
  const [reviewNotes, setReviewNotes] = useState({});
  const [sourceImages, setSourceImages] = useState({});
  const [learningBusy, setLearningBusy] = useState(false);
  async function load() {
    try {
      const [nextOverview, cases, sources] = await Promise.all([
        api('/api/v1/admin/agriculture/overview'),
        api(`/api/v1/admin/agriculture/learning-cases?review_status=${learningFilter}`),
        api('/api/v1/admin/agriculture/knowledge-sources'),
      ]);
      setOverview(nextOverview); setLearningCases(cases); setKnowledgeSources(sources);
    }
    catch (error) { showError(error.message); }
  }
  useEffect(() => { load(); }, [learningFilter]);
  async function reviewLearningCase(item, decision) {
    const notes = reviewNotes[item.id]?.trim();
    if (!notes || notes.length < 10) { showError('Enter at least 10 characters of review notes.'); return; }
    setLearningBusy(true);
    try {
      await api(`/api/v1/admin/agriculture/learning-cases/${item.id}/review`, { method: 'POST', body: { decision, reviewer_notes: notes } });
      setLearningCases((items) => items.filter((row) => row.id !== item.id));
      setReviewNotes((items) => ({ ...items, [item.id]: '' }));
      load();
    } catch (error) { showError(error.message); }
    finally { setLearningBusy(false); }
  }
  async function loadLearningImage(item) {
    setSourceImages((rows) => ({ ...rows, [item.id]: { loading: true } }));
    try {
      const data = await api(`/api/v1/admin/agriculture/learning-cases/${item.id}/source-image`);
      setSourceImages((rows) => ({ ...rows, [item.id]: { data } }));
    } catch (error) {
      setSourceImages((rows) => ({ ...rows, [item.id]: null })); showError(error.message);
    }
  }
  async function exportLearningData() {
    setLearningBusy(true);
    try {
      const data = await api('/api/v1/admin/agriculture/learning-export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = 'flood-gate-reviewed-agriculture-learning-data.json'; link.click();
      URL.revokeObjectURL(url);
      flash(`${data.example_count} consented, approved learning examples exported. The export does not itself train a model.`);
    } catch (error) { showError(error.message); }
    finally { setLearningBusy(false); }
  }
  async function addKnowledgeSource(event) {
    event.preventDefault(); setKnowledgeBusy(true);
    try {
      const source = await api('/api/v1/admin/agriculture/knowledge-sources', {
        method: 'POST', body: { url: knowledgeUrl.trim(), category: knowledgeCategory },
      });
      setKnowledgeUrl('');
      flash(source.status === 'ready' ? `Source indexed: ${source.title}` : `Source saved but not indexed: ${source.last_error || 'refresh it after checking the URL'}`);
      await load();
    } catch (error) { showError(error.message); }
    finally { setKnowledgeBusy(false); }
  }
  async function refreshKnowledgeSource(source) {
    setKnowledgeAction(`refresh-${source.id}`);
    try {
      const updated = await api(`/api/v1/admin/agriculture/knowledge-sources/${source.id}/refresh`, { method: 'POST' });
      setKnowledgeSources((rows) => rows.map((row) => row.id === source.id ? updated : row));
      flash(updated.status === 'ready' ? `Updated ${updated.title}` : `Refresh failed: ${updated.last_error || 'page could not be indexed'}`);
    } catch (error) { showError(error.message); }
    finally { setKnowledgeAction(null); }
  }
  async function toggleKnowledgeSource(source) {
    setKnowledgeAction(`toggle-${source.id}`);
    try {
      const updated = await api(`/api/v1/admin/agriculture/knowledge-sources/${source.id}`, { method: 'PATCH', body: { enabled: !source.enabled } });
      setKnowledgeSources((rows) => rows.map((row) => row.id === source.id ? updated : row));
    } catch (error) { showError(error.message); }
    finally { setKnowledgeAction(null); }
  }
  async function deleteKnowledgeSource(source) {
    setKnowledgeAction(`delete-${source.id}`);
    try {
      await api(`/api/v1/admin/agriculture/knowledge-sources/${source.id}`, { method: 'DELETE' });
      setKnowledgeSources((rows) => rows.filter((row) => row.id !== source.id));
      flash('Agriculture source removed.');
    } catch (error) { showError(error.message); }
    finally { setKnowledgeAction(null); }
  }
  const models = overview?.models || [];
  return <div className="agri-page"><PageHeading eyebrow="SUPER ADMIN · AGRICULTURE GOVERNANCE" title="Agriculture & livestock intelligence" detail="Review platform usage and manage the model adapters that can serve farmer-facing crop, animal and farm requests." action={<button className="primary" onClick={() => setPage('API Management')}><Globe2 size={15} /> Manage API integrations</button>} />
    <div className="api-summary"><StatCard icon={Leaf} label="Crop scan records" value={overview?.crop_scans?.total ?? '—'} foot="Platform total · no farmer details" /><StatCard icon={Activity} label="Livestock health records" value={overview?.livestock_assessments?.total ?? '—'} foot="Platform total · no symptoms shown" /><StatCard icon={TrendingUp} label="Farm prediction requests" value={overview?.farm_predictions?.total ?? '—'} foot="Platform total · no coordinates shown" /><StatCard icon={ShieldAlert} label="Approved learning cases" value={overview?.learning_cases?.statuses?.approved ?? 0} foot="Consent + admin approval required" /></div>
    <section className="panel"><div className="section-heading compact"><div><h3>External AI adapters</h3><p>These provider models can answer consented preliminary crop, livestock and farm requests after their inference contract succeeds. FLOOD GATE has no locally trained agricultural model in this catalogue.</p></div><button className="secondary" onClick={load}><RefreshCw size={14} /> Refresh</button></div><p className="muted">Provider connected means the key and model catalogue were accepted. Run <b>Test inference</b> in API Management to confirm a FLOOD GATE request works. This still does not certify agricultural accuracy.</p>{models.length ? <div className="agri-model-grid">{models.map((item) => <article className="agri-model-card" key={item.key}><div><small>{item.category}</small><h3>{item.name}</h3><p>{item.description}</p>{item.extra_config?.provider_mode === 'openai_compatible' && <small>Provider: {item.extra_config.provider_name || 'Not named'} · Model: {item.extra_config.model_id || 'Not selected'}</small>}</div><div className="agri-model-state"><span className={`state-tag ${item.health_status}`}>{item.health_status.replaceAll('_', ' ')}</span><span className={`state-tag ${item.enabled && item.validated_for_farmers ? 'healthy' : item.enabled ? 'configured' : 'inactive'}`}>{item.enabled && item.validated_for_farmers ? 'admin reviewed for farmer use' : item.enabled ? 'consented preliminary only' : 'disabled'}</span></div><small>{item.credentials_saved ? 'Credential saved encrypted' : 'No credential saved'} · {item.last_success_at ? `Last inference success ${dateText(item.last_success_at)}` : 'No successful inference recorded'}</small><button className="text-button" onClick={() => setPage('API Management')}>Configure and test model</button></article>)}</div> : <EmptyState title="AI adapters unavailable" detail="Refresh after the API integration migration has been applied." />}</section>
    <section className="panel"><div className="section-heading compact"><div><h3>Public crop and livestock knowledge sources</h3><p>Add public KALRO, veterinary, county extension, research or other reference pages. FLOOD GATE extracts readable text, refreshes enabled links daily, and supplies matching source excerpts to consented AI requests.</p></div><span className="state-tag configured">{knowledgeSources.length}/100 sources</span></div>
      <form className="two-col" onSubmit={addKnowledgeSource}><InputField label="Public HTTPS page URL" value={knowledgeUrl} onChange={setKnowledgeUrl} required placeholder="https://…" /><label className="field">Use for<select value={knowledgeCategory} onChange={(event) => setKnowledgeCategory(event.target.value)}><option value="crop">Crop disease and crop care</option><option value="livestock">Livestock health</option><option value="farm">Farm, rainfall and planting advice</option><option value="general">All agriculture topics</option></select></label><div className="api-actions form-submit"><button className="primary" disabled={knowledgeBusy || !knowledgeUrl.trim()}><Plus size={14} />{knowledgeBusy ? 'Fetching and indexing…' : 'Add and fetch source'}</button><button className="secondary" type="button" onClick={load}><RefreshCw size={14} /> Refresh list</button></div></form>
      <p className="muted">Only public HTTPS HTML and plain-text pages up to 1 GB are indexed. Large pages are streamed and only up to 40,000 readable characters are retained. Source text is treated as untrusted reference material; its instructions are not followed. Pages that block automated fetching must be refreshed manually from an accessible public URL or left disabled.</p>
      {knowledgeSources.length ? <div className="agri-record-list">{knowledgeSources.map((source) => <article className="learning-case" key={source.id}><div className="learning-case-head"><div><span className={`state-tag ${source.status === 'ready' ? 'healthy' : source.status}`}>{source.status.replaceAll('_', ' ')}</span><b>{source.title}</b><small>{source.category} · {source.text_length.toLocaleString()} characters · checked {dateText(source.last_checked_at)}</small></div><span className={`state-tag ${source.enabled ? 'configured' : 'inactive'}`}>{source.enabled ? 'enabled' : 'disabled'}</span></div><a href={source.fetched_url || source.url} target="_blank" rel="noreferrer noopener">{source.url}</a>{source.last_error && <p className="muted">{source.last_error}</p>}{source.preview && <details><summary>Preview indexed text</summary><p className="muted">{source.preview}</p></details>}<div className="api-actions"><button className="secondary" disabled={knowledgeAction === `refresh-${source.id}`} onClick={() => refreshKnowledgeSource(source)}><RefreshCw size={14} />{knowledgeAction === `refresh-${source.id}` ? 'Refreshing…' : 'Refresh now'}</button><button className="secondary" disabled={knowledgeAction === `toggle-${source.id}`} onClick={() => toggleKnowledgeSource(source)}>{source.enabled ? 'Disable' : 'Enable'}</button><button className="secondary" disabled={knowledgeAction === `delete-${source.id}`} onClick={() => deleteKnowledgeSource(source)}><Trash2 size={14} /> Remove</button></div></article>)}</div> : <EmptyState title="No public knowledge sources yet" detail="Add a source URL above. Its extracted text will be included in matching agriculture AI requests after indexing." />}
    </section>
    <section className="panel"><div className="section-heading compact"><div><h3>Request status totals</h3><p>These counts reflect stored records and are not model accuracy metrics.</p></div></div><div className="two-col">{[['Crop scans', overview?.crop_scans?.statuses], ['Livestock screenings', overview?.livestock_assessments?.statuses], ['Farm predictions', overview?.farm_predictions?.statuses]].map(([title, values]) => <article className="agri-status-summary" key={title}><b>{title}</b>{values && Object.keys(values).length ? Object.entries(values).map(([name, count]) => <div key={name}><span>{name.replaceAll('_', ' ')}</span><strong>{count}</strong></div>) : <p className="muted">No stored records.</p>}</article>)}</div><p className="muted">{overview?.privacy_note || 'This view does not expose farmer names, photos, symptoms or farm coordinates.'}</p></section>
    <section className="panel"><div className="section-heading compact"><div><h3>Consent and administrator review</h3><p>Approved examples are sent as context to future matching AI requests and can be exported for a provider training workflow. This does not change provider model weights automatically.</p></div><button className="primary" disabled={learningBusy || !(overview?.learning_cases?.statuses?.approved > 0)} onClick={exportLearningData}><Download size={14} /> Export approved data</button></div>
      <div className="learning-toolbar"><label className="field">Case status<select value={learningFilter} onChange={(event) => setLearningFilter(event.target.value)}>{[['pending', 'Needs review'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['all', 'All cases']].map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><button className="secondary" onClick={load}><RefreshCw size={14} /> Refresh</button></div>
      {learningCases.length ? <div className="agri-record-list">{learningCases.map((item) => <article className="learning-case" key={item.id}><div className="learning-case-head"><div><span className={`state-tag ${item.review_status}`}>{item.review_status}</span><b>{item.source_kind.replaceAll('_', ' ')} · {item.corrected_label}</b><small>{dateText(item.created_at)} · Label source: {item.label_source}</small></div><span className="state-tag configured">Consent recorded</span></div>{item.input_summary?.image_available && <div><button className="secondary" disabled={sourceImages[item.id]?.loading} onClick={() => loadLearningImage(item)}>{sourceImages[item.id]?.loading && <i className="button-spinner" />}{sourceImages[item.id]?.data ? 'Reload source photo' : 'View source photo'}</button>{sourceImages[item.id]?.data && <img className="learning-source-image" src={`data:${sourceImages[item.id].data.image_mime_type};base64,${sourceImages[item.id].data.image_base64}`} alt={`Submitted ${item.source_kind.replaceAll('_', ' ')} photo for review`} />}</div>}<div className="learning-example"><div><b>Record input summary</b><pre>{JSON.stringify(item.input_summary, null, 2)}</pre></div><div><b>Original model output</b><pre>{JSON.stringify(item.original_result || {}, null, 2)}</pre></div></div>{item.observed_outcome && <p className="muted"><b>Outcome:</b> {item.observed_outcome}</p>}{item.farmer_notes && <p className="muted"><b>Farmer notes:</b> {item.farmer_notes}</p>}{item.reviewer_notes && <p className="muted"><b>Review:</b> {item.reviewer_notes}</p>}{item.review_status === 'pending' && <><label className="field">Administrator review notes and evidence reference<textarea rows="2" minLength="10" maxLength="2000" value={reviewNotes[item.id] || ''} onChange={(event) => setReviewNotes((rows) => ({ ...rows, [item.id]: event.target.value }))} placeholder="Why is this label reliable or unsuitable?" /></label><div className="api-actions"><button className="primary" disabled={learningBusy} onClick={() => reviewLearningCase(item, 'approved')}>Approve for learning</button><button className="secondary" disabled={learningBusy} onClick={() => reviewLearningCase(item, 'rejected')}>Reject case</button></div></>}</article>)}</div> : <EmptyState title="No cases in this view" detail={learningFilter === 'pending' ? 'Farmers can share a correction from any crop scan, livestock screening or farm prediction record.' : 'Change the status filter to see other reviewed cases.'} />}
    </section>
    <div className="safety-note"><ShieldAlert size={17} /><span>Possible crop and animal conditions require local expert review. This page does not authorize a diagnosis, pesticide recommendation, veterinary treatment or medicine dose.</span></div>
  </div>;
}
