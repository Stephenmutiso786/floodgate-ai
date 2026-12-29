import React, { useEffect, useState } from 'react';
import { Activity, Download, Globe2, Leaf, Plus, RefreshCw, ShieldAlert, Trash2, TrendingUp, Waves, X } from 'lucide-react';

const dateText = (value) => {
  if (!value) return 'Unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString();
};

const AI_PROVIDERS = {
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
function InputField({ label, value, onChange, type = 'text', required = false, min, max, step, placeholder }) {
  return <label className="field">{label}<input type={type} value={value ?? ''} onChange={(event) => onChange(event.target.value)} required={required} min={min} max={max} step={step} placeholder={placeholder} /></label>;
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
  const [cropType, setCropType] = useState('');
  const [farmId, setFarmId] = useState('');
  const [notes, setNotes] = useState('');
  const [photo, setPhoto] = useState(null);
  const [consent, setConsent] = useState(false);
  async function load() { try { setScans(await api('/api/v1/agriculture/crop-scans')); } catch (error) { showError(error.message); } }
  useEffect(() => { load(); }, []);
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
      flash(saved.status === 'preliminary_model_screen' ? 'Screening completed. Review it with an agricultural extension officer.' : 'Photo saved. No disease result was invented; this scan is waiting for a reviewed model.');
    } catch (error) { showError(error.message); }
  }
  return <div className="agri-page">
    <PageHeading eyebrow="AGRICULTURE INTELLIGENCE" title="Crop disease scanner" detail="Upload a clear crop photo and keep a private record. Disease screening starts only after a validated model is approved in the Super Admin API centre." />
    <div className="two-col"><section className="panel"><h3>Submit a crop photo</h3><p className="muted">JPEG, PNG or WebP, up to 5 MB. Photograph an affected leaf, stem or fruit in good light.</p>
      <form className="form-grid" onSubmit={submit}>
        <label className="field">Crop<select value={cropType} onChange={(event) => setCropType(event.target.value)} required><option value="">Select crop</option>{['Maize', 'Beans', 'Tomato', 'Potato', 'Wheat', 'Rice', 'Cassava', 'Sorghum', 'Coffee', 'Tea', 'Other'].map((crop) => <option key={crop}>{crop}</option>)}</select></label>
        <label className="field">Farm<select value={farmId} onChange={(event) => setFarmId(event.target.value)}><option value="">No farm selected</option>{farms.map((farm) => <option key={farm.id} value={farm.id}>{farm.name} · {farm.county}</option>)}</select></label>
        <label className="field full-span">Crop photo<input type="file" accept="image/jpeg,image/png,image/webp" required onChange={(event) => setPhoto(event.target.files?.[0] || null)} /></label>
        <label className="field full-span">What have you observed?<textarea rows="3" maxLength="2000" placeholder="Describe visible symptoms, affected plant parts and when they started." value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
        <label className="consent-row full-span"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> If an approved model is active, I agree to send this photo and description to that configured model service.</label>
        <button className="primary form-submit" disabled={busy || !cropType}>{busy ? 'Submitting…' : 'Save crop scan'}</button>
      </form>
    </section><aside className="panel agri-guidance"><h3>What you’ll receive</h3><ul className="plain-list"><li>Possible conditions and model confidence when an approved service is connected.</li><li>A clear status when a model is unavailable or uncertain.</li><li>Referral guidance for severe or spreading crop symptoms.</li></ul><div className="safety-note"><ShieldAlert size={17} /><span>AI screening is not a confirmed diagnosis. Do not apply a pesticide or dose from an unreviewed result.</span></div></aside></div>
    <section className="panel"><div className="section-heading compact"><div><h3>Your scan history</h3><p>Photos and results are private to your account. Delete records you no longer need.</p></div><button className="secondary" onClick={load}><RefreshCw size={14} /> Refresh</button></div>
      {scans.length ? <div className="agri-record-list">{scans.map((scan) => <article className="agri-record" key={scan.id}><div><span className={`state-tag ${scan.status}`}>{scan.status.replaceAll('_', ' ')}</span><b>{scan.crop_type}</b><small>{dateText(scan.created_at)}{scan.model_provider ? ` · ${scan.model_provider}${scan.model_version ? ` ${scan.model_version}` : ''}` : ''}</small>{scan.notes && <p>{scan.notes}</p>}
        {scan.result?.possible_conditions?.length ? <div className="condition-list">{scan.result.possible_conditions.map((item, index) => <div key={`${scan.id}-${index}`}><b>{item.name}</b><span>{item.confidence == null ? 'Confidence unavailable' : `${(item.confidence * 100).toFixed(0)}% model confidence`} · {item.severity} severity</span>{item.evidence && <small>{item.evidence}</small>}</div>)}</div> : <p className="muted">{scan.result?.message || 'No disease result yet. This record is waiting for a validated model.'}</p>}
        {scan.result?.guidance?.map((item) => <small className="guidance-line" key={item}>{item}</small>)}<LearningFeedback api={api} flash={flash} showError={showError} sourceKind="crop_scan" sourceId={scan.id} existingCase={scan.learning_feedback} /></div><button className="icon-button danger" title="Delete saved photo and scan" onClick={async () => { try { await api(`/api/v1/agriculture/crop-scans/${scan.id}`, { method: 'DELETE' }); setScans((rows) => rows.filter((row) => row.id !== scan.id)); flash('Crop photo and scan record deleted.'); } catch (error) { showError(error.message); } }}><Trash2 size={15} /></button></article>)}</div> : <EmptyState title="No crop scans yet" detail="Your uploaded photos and their review status will appear here." />}
    </section>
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
      <label className="consent-row full-span"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> If an approved model is active, I agree to send these symptoms and photo to that configured model service.</label>
      <button className="primary form-submit" disabled={busy}>{busy ? 'Saving…' : 'Save health concern'}</button>
    </form><div className="safety-note"><ShieldAlert size={17} /><span>FLOOD GATE is not a veterinarian. It does not prescribe medicines or doses. A qualified vet must make treatment decisions and advise milk or meat withdrawal periods.</span></div></section></div>
    {selectedAnimal && <section className="panel"><h3>Vaccination and care history</h3><form className="form-grid" onSubmit={addCareRecord}>
      <label className="field">Record type<select value={careForm.record_type} onChange={(event) => setCareForm({ ...careForm, record_type: event.target.value })}>{['vaccination', 'treatment', 'checkup', 'other'].map((type) => <option key={type}>{type}</option>)}</select></label><InputField label="Date" type="date" value={careForm.event_date} onChange={(value) => setCareForm({ ...careForm, event_date: value })} required /><InputField label="Summary" value={careForm.summary} onChange={(value) => setCareForm({ ...careForm, summary: value })} required /><InputField label="Medicine label (record only)" value={careForm.medicine_label} onChange={(value) => setCareForm({ ...careForm, medicine_label: value })} /><InputField label="Veterinary professional" value={careForm.practitioner} onChange={(value) => setCareForm({ ...careForm, practitioner: value })} /><InputField label="Next due date" type="date" value={careForm.next_due_date} onChange={(value) => setCareForm({ ...careForm, next_due_date: value })} /><button className="primary form-submit" disabled={busy}>Save care record</button>
    </form>{careRecords.map((record) => <article className="animal-row" key={record.id}><div><b>{record.record_type}: {record.summary}</b><small>{record.event_date}{record.practitioner ? ` · ${record.practitioner}` : ''}{record.medicine_label ? ` · ${record.medicine_label}` : ''}{record.next_due_date ? ` · Next due ${record.next_due_date}` : ''}</small></div></article>)}</section>}
    <section className="panel"><div className="section-heading compact"><div><h3>Recent health screenings</h3><p>Possible model conditions are not confirmed diagnoses. Review urgent or worsening cases with a vet.</p></div><button className="secondary" onClick={load}><RefreshCw size={14} /> Refresh</button></div>{assessments.length ? assessments.map((item) => <article className="agri-record" key={item.id}><div><span className={`state-tag ${item.urgency === 'urgent' ? 'urgent' : item.status}`}>{item.urgency === 'urgent' ? 'urgent veterinary review' : item.status.replaceAll('_', ' ')}</span><b>{item.species} health concern</b><small>{dateText(item.created_at)} · {item.duration || 'Duration not recorded'}</small><p>{item.symptoms}</p>{item.result?.possible_conditions?.map((condition, index) => <p key={`${item.id}-${index}`}><b>Possible condition:</b> {condition.name}{condition.confidence != null ? ` · ${(condition.confidence * 100).toFixed(0)}% model confidence` : ''}</p>)}{item.result?.guidance?.map((step) => <small className="guidance-line" key={step}>{step}</small>)}<LearningFeedback api={api} flash={flash} showError={showError} sourceKind="livestock_assessment" sourceId={item.id} existingCase={item.learning_feedback} /></div></article>) : <EmptyState title="No health concerns recorded" detail="Saved symptom reports and conservative triage will appear here." />}</section>
  </div>;
}

export function FarmPredictions({ api, farms, busy, flash, showError }) {
  const [status, setStatus] = useState(null);
  const [predictions, setPredictions] = useState([]);
  const [form, setForm] = useState({ farm_id: '', crop_type: '', planting_date: '', soil_type: '', irrigation_method: '' });
  async function load() {
    try { const [nextStatus, nextPredictions] = await Promise.all([api('/api/v1/agriculture/predictions/status'), api('/api/v1/agriculture/predictions')]); setStatus(nextStatus); setPredictions(nextPredictions); }
    catch (error) { showError(error.message); }
  }
  useEffect(() => { load(); }, []);
  async function submit(event) {
    event.preventDefault();
    try {
      const saved = await api('/api/v1/agriculture/predictions', { method: 'POST', body: { ...form, farm_id: Number(form.farm_id), planting_date: form.planting_date || null } });
      setPredictions((items) => [saved, ...items]); flash(saved.status === 'preliminary_model_prediction' ? 'Prediction returned by the configured model. Review its sources and limitations.' : 'No estimate was produced because the model is unavailable.');
    } catch (error) { showError(error.message); }
  }
  return <div className="agri-page"><PageHeading eyebrow="AGRICULTURE INTELLIGENCE" title="Farm predictions" detail="Yield, drought and crop pressure estimates appear only when a locally reviewed model and its required data are available." />
    <section className={`prediction-status ${status?.available ? 'ready' : ''}`}><div><b>{status?.available ? 'Reviewed model available' : 'No validated prediction model configured'}</b><p>{status?.message || 'Checking model status…'}</p></div><span className={`state-tag ${status?.available ? 'healthy' : 'unavailable'}`}>{status?.status || 'checking'}</span></section>
    <div className="two-col"><section className="panel"><h3>Prediction inputs</h3><p className="muted">FLOOD GATE can pass farm location, crop details and nearby stored provider forecasts to an approved model. Missing inputs are marked as unavailable.</p><form className="form-grid" onSubmit={submit}>
      <label className="field">Farm<select value={form.farm_id} onChange={(event) => { const farm = farms.find((item) => String(item.id) === event.target.value); setForm({ ...form, farm_id: event.target.value, crop_type: farm?.crop_type || form.crop_type }); }} required><option value="">Select farm</option>{farms.map((farm) => <option key={farm.id} value={farm.id}>{farm.name} · {farm.county}</option>)}</select></label>
      <InputField label="Crop" value={form.crop_type} onChange={(value) => setForm({ ...form, crop_type: value })} required /><InputField label="Planting date" type="date" value={form.planting_date} onChange={(value) => setForm({ ...form, planting_date: value })} /><InputField label="Soil type (if known)" value={form.soil_type} onChange={(value) => setForm({ ...form, soil_type: value })} /><InputField label="Irrigation method" value={form.irrigation_method} onChange={(value) => setForm({ ...form, irrigation_method: value })} /><button className="primary form-submit" disabled={busy || !status?.available || !form.farm_id}>{busy ? 'Requesting…' : 'Request farm prediction'}</button>
    </form></section><aside className="panel"><h3>Model governance</h3><ul className="plain-list"><li>Yield estimates require an evaluated crop and location dataset.</li><li>Rainfall is provider forecast output, not a local gauge reading.</li><li>Planting and irrigation advice needs local extension review.</li><li>Market trends are not shown until a reliable source is connected.</li></ul></aside></div>
    <section className="panel"><h3>Prediction history</h3>{predictions.length ? predictions.map((item) => <article className="agri-record" key={item.id}><div><span className={`state-tag ${item.status}`}>{item.status.replaceAll('_', ' ')}</span><b>{item.crop_type}</b><small>{dateText(item.created_at)} · {farms.find((farm) => farm.id === item.farm_id)?.name || 'Farm'}{item.model_provider ? ` · ${item.model_provider}${item.model_version ? ` ${item.model_version}` : ''}` : ''}</small>{item.result?.yield_estimate != null && <p><b>Yield estimate:</b> {item.result.yield_estimate} {item.result.yield_unit || ''}{item.result.yield_range ? ` · range ${item.result.yield_range}` : ''}</p>}{item.result?.drought_risk && <p><b>Drought risk:</b> {item.result.drought_risk}</p>}{item.result?.rainfall_outlook && <p><b>Rainfall outlook:</b> {item.result.rainfall_outlook}</p>}{item.result?.planting_window && <p><b>Planting window:</b> {item.result.planting_window}</p>}{item.result?.irrigation_guidance && <p><b>Irrigation:</b> {item.result.irrigation_guidance}</p>}{item.result?.disease_pressure && <p><b>Disease pressure:</b> {item.result.disease_pressure}</p>}{item.result?.message && <p className="muted">{item.result.message}</p>}{item.result?.limitations && <small className="guidance-line">Limitations: {Array.isArray(item.result.limitations) ? item.result.limitations.join(' · ') : item.result.limitations}</small>}<LearningFeedback api={api} flash={flash} showError={showError} sourceKind="farm_prediction" sourceId={item.id} existingCase={item.learning_feedback} /></div></article>) : <EmptyState title="No farm prediction records" detail="A reviewed model must be configured before the platform produces an estimate." />}</section>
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
  const [aiConfig, setAiConfig] = useState({ provider: 'openai', provider_name: '', endpoint_url: AI_PROVIDERS.openai.endpoint, api_key: '', model_id: '' });
  const [aiModels, setAiModels] = useState([]);
  const [aiBusy, setAiBusy] = useState(false);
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
  function select(item) {
    setSelectedKey(item.key);
    setForm({ endpoint_url: item.endpoint_url || '', auth_type: item.auth_type || 'none', auth_field: item.auth_field || '', credentials: '', clear_credentials: false, enabled: item.enabled, validated_for_farmers: item.validated_for_farmers, validation_reference: item.validation_reference || '', monthly_limit: item.monthly_limit || '' });
    setExtraText(JSON.stringify(item.extra_config || {}, null, 2));
    setModelConfig({ provider_mode: item.extra_config?.provider_mode || 'flood_gate', provider_name: item.extra_config?.provider_name || '', model_id: item.extra_config?.model_id || '' });
    setTab('detail');
  }
  async function save(event) {
    event.preventDefault();
    let extra_config;
    try { extra_config = JSON.parse(extraText || '{}'); if (!extra_config || Array.isArray(extra_config) || typeof extra_config !== 'object') throw new Error(); }
    catch { showError('Additional configuration must be a JSON object.'); return; }
    if (current?.integration_kind === 'model') extra_config = { ...extra_config, ...modelConfig };
    try {
      const updated = await api(`/api/v1/admin/api-integrations/${selectedKey}`, { method: 'PUT', body: { ...form, credentials: form.credentials || null, monthly_limit: form.monthly_limit ? Number(form.monthly_limit) : null, extra_config } });
      setIntegrations((items) => items.map((item) => item.key === selectedKey ? updated : item)); setForm({ ...form, credentials: '', clear_credentials: false });
      flash(`${updated.name} settings saved. Credentials stay on the server and are never returned to this page.`); await load();
    } catch (error) { showError(error.message); }
  }
  async function test(item) {
    try { const result = await api(`/api/v1/admin/api-integrations/${item.key}/test`, { method: 'POST' }); flash(`${item.name}: connection succeeded in ${result.duration_ms} ms.`); await load(); }
    catch (error) { showError(error.message); await load(); }
  }
  async function createCustom(event) {
    event.preventDefault();
    const body = { ...custom, modules: custom.modules.split(',').map((value) => value.trim()).filter(Boolean), enabled: false, credentials: custom.credentials || null, validated_for_farmers: false, validation_reference: null, monthly_limit: null, extra_config: {} };
    try { const created = await api('/api/v1/admin/api-integrations/custom', { method: 'POST', body }); setCustomOpen(false); setCustom({ key: '', name: '', category: 'External data', description: '', docs_url: '', endpoint_url: '', auth_type: 'bearer', auth_field: 'Authorization', credentials: '', modules: '' }); await load(); select(created); flash(`${created.name} was added to the integration catalogue.`); }
    catch (error) { showError(error.message); }
  }
  async function discoverAiModels(event) {
    event.preventDefault();
    setAiBusy(true);
    try {
      const result = await api('/api/v1/admin/api-integrations/ai-provider/models', {
        method: 'POST', body: { ...aiConfig, provider_name: aiConfig.provider === 'custom' ? aiConfig.provider_name : null }
      });
      setAiModels(result.models || []);
      setAiConfig((current) => ({ ...current, endpoint_url: result.endpoint_url, model_id: result.models?.[0] || '' }));
      flash(`${result.provider}: ${result.models?.length || 0} models loaded. Choose a model before connecting.`);
    } catch (error) { showError(error.message); }
    finally { setAiBusy(false); }
  }
  async function saveAiProvider(event) {
    event.preventDefault();
    if (!aiConfig.model_id) { showError('Load and choose a model before connecting the AI provider.'); return; }
    setAiBusy(true);
    try {
      const result = await api('/api/v1/admin/api-integrations/ai-provider', {
        method: 'POST', body: { ...aiConfig, provider_name: aiConfig.provider === 'custom' ? aiConfig.provider_name : null }
      });
      setAiConfig((current) => ({ ...current, api_key: '' }));
      setAiModels([]);
      flash(result.message);
      await load();
    } catch (error) { showError(error.message); }
    finally { setAiBusy(false); }
  }
  function changeAiProvider(provider) {
    const preset = AI_PROVIDERS[provider];
    setAiConfig({ provider, provider_name: provider === 'custom' ? '' : preset.name,
      endpoint_url: preset.endpoint, api_key: '', model_id: '' });
    setAiModels([]);
  }
  const current = integrations.find((item) => item.key === selectedKey);
  const activeCount = integrations.filter((item) => item.enabled).length;
  const configuredCount = integrations.filter((item) => item.credentials_saved).length;
  const configuredAi = integrations.find((item) => item.key === 'crop_disease_ai' && item.enabled);
  const filtered = tab === 'active' ? integrations.filter((item) => item.enabled) : tab === 'configured' ? integrations.filter((item) => item.credentials_saved) : tab === 'inactive' ? integrations.filter((item) => !item.enabled) : integrations;
  return <div className="api-management"><PageHeading eyebrow="SUPER ADMIN · PLATFORM SETTINGS" title="API Management Centre" detail="Manage provider configuration and health in one place. Catalogue entries do not prove a live connection or service permission." action={<button className="primary" onClick={() => setCustomOpen((open) => !open)}><Plus size={15} /> Add custom API</button>} />
    <section className="ai-provider-setup panel"><div className="ai-provider-copy"><span className="ai-provider-kicker">ONE-KEY AI SETUP</span><h2>Connect your AI provider once</h2><p>FLOOD GATE fills the provider endpoint, checks the key, loads its models and saves the same encrypted setup to crop scanning, livestock triage and farm predictions.</p>{configuredAi && <p className="ai-current-setup"><b>Current provider:</b> {configuredAi.extra_config?.provider_name || 'Configured'} · {configuredAi.extra_config?.model_id || 'Model selected'} · key saved on server</p>}</div><form className="ai-provider-form" onSubmit={discoverAiModels}><label className="field">AI provider<select value={aiConfig.provider} onChange={(event) => changeAiProvider(event.target.value)}>{Object.entries(AI_PROVIDERS).map(([key, provider]) => <option key={key} value={key}>{provider.name}</option>)}</select></label>{aiConfig.provider === 'custom' && <><InputField label="Provider name" value={aiConfig.provider_name} onChange={(provider_name) => setAiConfig({ ...aiConfig, provider_name })} required /><InputField label="OpenAI-compatible HTTPS base URL" value={aiConfig.endpoint_url} onChange={(endpoint_url) => setAiConfig({ ...aiConfig, endpoint_url })} required /></>}<InputField label="Provider API key · encrypted on save" type="password" value={aiConfig.api_key} onChange={(api_key) => setAiConfig({ ...aiConfig, api_key })} required /><button className="secondary" type="submit" disabled={aiBusy || !aiConfig.api_key}>{aiBusy ? 'Checking provider…' : 'Check key and load models'}</button>{aiModels.length > 0 && <><label className="field">Model<select value={aiConfig.model_id} onChange={(event) => setAiConfig({ ...aiConfig, model_id: event.target.value })}>{aiModels.map((model) => <option key={model} value={model}>{model}</option>)}</select></label><button className="primary" type="button" onClick={saveAiProvider} disabled={aiBusy || busy || !aiConfig.model_id}>{aiBusy ? 'Saving…' : 'Save and connect all AI modules'}</button></>}</form><div className="ai-provider-note"><ShieldAlert size={16} /><span>Connection does not approve disease or veterinary results. Crop and livestock screening stay blocked until a qualified review is recorded for each model. Choose an image-capable model for photo scanning.</span></div></section>
    <div className="api-summary"><StatCard icon={Globe2} label="Marketplace entries" value={integrations.length} foot="Automatically registered" /><StatCard icon={ShieldAlert} label="Configured credentials" value={configuredCount} foot="Encrypted on the server" /><StatCard icon={Activity} label="Active integrations" value={activeCount} foot="Super Admin enabled" /><StatCard icon={TrendingUp} label="Recent API logs" value={logs.length} foot="Connection and model activity" /></div>
    <nav className="api-tabs" aria-label="API management views">{[['marketplace', 'API marketplace'], ['configured', 'Configured APIs'], ['active', 'Active integrations'], ['inactive', 'Inactive integrations'], ['usage', 'Usage & limits'], ['logs', 'API logs']].map(([key, label]) => <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}</nav>
    {customOpen && <section className="panel"><div className="section-heading compact"><div><h3>Add a custom API</h3><p>Endpoint must use public HTTPS. Local and private-network destinations are blocked during connection checks.</p></div><button className="icon-button" onClick={() => setCustomOpen(false)}><X size={15} /></button></div><form className="form-grid" onSubmit={createCustom}><InputField label="Integration key (lowercase)" value={custom.key} onChange={(value) => setCustom({ ...custom, key: value.toLowerCase().replace(/[^a-z0-9_-]/g, '-') })} required /><InputField label="Display name" value={custom.name} onChange={(value) => setCustom({ ...custom, name: value })} required /><InputField label="Category" value={custom.category} onChange={(value) => setCustom({ ...custom, category: value })} required /><InputField label="Endpoint URL" value={custom.endpoint_url} onChange={(value) => setCustom({ ...custom, endpoint_url: value })} required /><label className="field">Authentication<select value={custom.auth_type} onChange={(event) => setCustom({ ...custom, auth_type: event.target.value })}>{['none', 'bearer', 'api_key_header', 'api_key_query', 'basic'].map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select></label><InputField label="Auth header / query field" value={custom.auth_field} onChange={(value) => setCustom({ ...custom, auth_field: value })} /><InputField label="Credential (encrypted on save)" type="password" value={custom.credentials} onChange={(value) => setCustom({ ...custom, credentials: value })} /><InputField label="Documentation URL" value={custom.docs_url} onChange={(value) => setCustom({ ...custom, docs_url: value })} /><InputField label="Available in modules (comma separated)" value={custom.modules} onChange={(value) => setCustom({ ...custom, modules: value })} /><label className="field full-span">Description<textarea rows="2" minLength="10" value={custom.description} onChange={(event) => setCustom({ ...custom, description: event.target.value })} required /></label><button className="primary form-submit" disabled={busy}>Register API</button></form></section>}
    {tab === 'detail' && current && form && <section className="api-detail panel"><div className="section-heading"><div><small>{current.category}</small><h2>{current.name}</h2><p>{current.description}</p></div><span className={`state-tag ${current.health_status}`}>{current.health_status.replaceAll('_', ' ')}</span></div>{current.docs_url && <p className="api-doc-link"><a href={current.docs_url} target="_blank" rel="noreferrer">Provider documentation ↗</a></p>}<div className="api-module-list">{current.modules?.map((module) => <span key={module}>{module}</span>)}</div>
      <form className="form-grid" onSubmit={save}><InputField label={current.integration_kind === 'model' && modelConfig.provider_mode === 'openai_compatible' ? 'AI provider endpoint or base URL' : 'API endpoint or base URL'} value={form.endpoint_url} onChange={(value) => setForm({ ...form, endpoint_url: value })} />{current.integration_kind === 'model' && <label className="field">AI provider protocol<select value={modelConfig.provider_mode} onChange={(event) => { const provider_mode = event.target.value; setModelConfig({ ...modelConfig, provider_mode }); if (provider_mode === 'openai_compatible') setForm({ ...form, auth_type: 'bearer', auth_field: 'Authorization' }); }}>{[['flood_gate', 'FLOOD GATE inference API'], ['openai_compatible', 'OpenAI-compatible chat completions']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}{current.integration_kind === 'model' && modelConfig.provider_mode === 'openai_compatible' && <><InputField label="AI provider name" value={modelConfig.provider_name} onChange={(provider_name) => setModelConfig({ ...modelConfig, provider_name })} placeholder="Provider name" /><InputField label="Provider model ID" value={modelConfig.model_id} onChange={(model_id) => setModelConfig({ ...modelConfig, model_id })} placeholder="Model ID from provider" /></>}{!(current.integration_kind === 'model' && modelConfig.provider_mode === 'openai_compatible') && <><label className="field">Authentication method<select value={form.auth_type} onChange={(event) => setForm({ ...form, auth_type: event.target.value })}>{['none', 'bearer', 'api_key_header', 'api_key_query', 'basic'].map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select></label><InputField label="Auth header / query name" value={form.auth_field} onChange={(value) => setForm({ ...form, auth_field: value })} /></>}<InputField label={current.integration_kind === 'model' && modelConfig.provider_mode === 'openai_compatible' ? (current.credentials_saved ? 'AI provider API key (leave blank to keep saved key)' : 'AI provider API key') : (current.credentials_saved ? `${current.secret_label} (leave blank to keep saved value)` : current.secret_label)} type="password" value={form.credentials} onChange={(value) => setForm({ ...form, credentials: value })} /><InputField label="Monthly request limit (blank means no platform limit)" type="number" min="1" value={form.monthly_limit} onChange={(value) => setForm({ ...form, monthly_limit: value })} />
        <label className="switch-label"><input type="checkbox" checked={form.enabled} disabled={!current.adapter_supported} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} /> Enable integration</label>
        {current.integration_kind === 'model' && <><label className="switch-label"><input type="checkbox" checked={form.validated_for_farmers} onChange={(event) => setForm({ ...form, validated_for_farmers: event.target.checked })} /> Approve model for farmer-facing output</label><InputField label="Validation report / review reference" value={form.validation_reference} onChange={(value) => setForm({ ...form, validation_reference: value })} /></>}
        {current.integration_kind === 'model' ? <p className="muted full-span">OpenAI-compatible mode works with providers that implement the chat completions API, bearer keys and JSON object responses. Other native provider APIs need a dedicated adapter. The credential is encrypted and never returned to this page.</p> : <label className="field full-span">Additional non-secret configuration (JSON)<textarea rows="4" value={extraText} onChange={(event) => setExtraText(event.target.value)} /></label>}<div className="api-actions form-submit"><button className="primary" disabled={busy}>Save configuration</button>{current.test_supported && <button className="secondary" type="button" onClick={() => test(current)} disabled={busy}><RefreshCw size={14} /> Test provider connection</button>}</div>
      </form>{!current.adapter_supported && <p className="notice-line"><ShieldAlert size={15} /> This provider is registered for discovery and configuration. Its platform module adapter is not connected yet, so FLOOD GATE will not enable it as an active service.</p>}{current.integration_kind === 'model' && modelConfig.provider_mode === 'flood_gate' && <p className="notice-line"><ShieldAlert size={15} /> This mode sends the documented FLOOD GATE task/input JSON contract. A normal chat API key and endpoint will work only when you select OpenAI-compatible chat completions.</p>}<p className="muted">Last checked {dateText(current.last_checked_at)} · Last success {dateText(current.last_success_at)}{current.last_error ? ` · Latest error: ${current.last_error}` : ''}</p>
    </section>}
    {['marketplace', 'configured', 'active', 'inactive'].includes(tab) && <div className="api-card-grid">{filtered.map((item) => <article className="api-card" key={item.key}><div className="api-card-top"><div><small>{item.category}</small><h3>{item.name}</h3></div><span className={`state-tag ${item.enabled ? 'healthy' : item.credentials_saved ? 'configured' : 'inactive'}`}>{item.enabled ? item.health_status.replaceAll('_', ' ') : item.integration_kind === 'pending_adapter' ? 'adapter pending' : item.credentials_saved ? 'configured · disabled' : item.integration_kind === 'reference_only' ? 'reference only' : 'setup required'}</span></div><p>{item.description}</p><div className="api-module-list">{item.modules?.slice(0, 3).map((module) => <span key={module}>{module}</span>)}<span>{item.adapter_supported ? 'Module adapter ready' : item.integration_kind === 'pending_adapter' ? 'Waiting for provider API sample' : 'Catalogue entry · adapter pending'}</span></div><div className="api-card-foot"><small>{item.credentials_saved ? 'Credentials saved securely' : item.integration_kind === 'reference_only' ? 'Source listed; no public API assumed' : item.integration_kind === 'pending_adapter' ? 'Waiting for Olympus API documentation' : 'Credentials not saved'}</small><div>{item.integration_kind === 'pending_adapter' ? <button className="text-button" disabled title="API documentation is required before setup">Waiting for docs</button> : <button className="text-button" onClick={() => select(item)}>Configure</button>}{item.test_supported && <button className="text-button" onClick={() => test(item)} disabled={busy}>Test</button>}</div></div></article>)}</div>}
    {tab === 'usage' && <section className="panel"><div className="section-heading compact"><div><h3>Usage and limits</h3><p>Counts include logged read-only checks and model calls made through FLOOD GATE.</p></div><button className="secondary" onClick={load}><RefreshCw size={14} /> Refresh</button></div><div className="table-wrap"><table><thead><tr><th>Integration</th><th>State</th><th>Requests this month</th><th>Limit</th><th>Last success</th></tr></thead><tbody>{usage.map((item) => <tr key={item.key}><td>{item.name}</td><td>{item.health_status}</td><td>{item.requests_this_month}</td><td>{item.monthly_limit ?? 'Not set'}</td><td>{dateText(item.last_success_at)}</td></tr>)}</tbody></table></div></section>}
    {tab === 'logs' && <section className="panel"><div className="section-heading compact"><div><h3>API activity log</h3><p>Credential values and response bodies are not stored in this log.</p></div><button className="secondary" onClick={load}><RefreshCw size={14} /> Refresh</button></div>{logs.length ? <div className="table-wrap"><table><thead><tr><th>Time</th><th>Integration</th><th>Event</th><th>Outcome</th><th>HTTP</th><th>Duration</th><th>Detail</th></tr></thead><tbody>{logs.map((row) => <tr key={row.id}><td>{dateText(row.created_at)}</td><td>{integrations.find((item) => item.key === row.integration_key)?.name || row.integration_key}</td><td>{row.event}</td><td><span className={`state-tag ${row.outcome}`}>{row.outcome}</span></td><td>{row.status_code ?? '—'}</td><td>{row.duration_ms != null ? `${row.duration_ms} ms` : '—'}</td><td>{row.detail?.message || '—'}</td></tr>)}</tbody></table></div> : <p className="muted">No API activity has been recorded.</p>}</section>}
  </div>;
}

export function AgricultureGovernance({ api, setPage, flash, showError }) {
  const [overview, setOverview] = useState(null);
  const [learningCases, setLearningCases] = useState([]);
  const [learningFilter, setLearningFilter] = useState('pending');
  const [reviewNotes, setReviewNotes] = useState({});
  const [sourceImages, setSourceImages] = useState({});
  const [learningBusy, setLearningBusy] = useState(false);
  async function load() {
    try {
      const [nextOverview, cases] = await Promise.all([
        api('/api/v1/admin/agriculture/overview'),
        api(`/api/v1/admin/agriculture/learning-cases?review_status=${learningFilter}`),
      ]);
      setOverview(nextOverview); setLearningCases(cases);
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
  const models = overview?.models || [];
  return <div className="agri-page"><PageHeading eyebrow="SUPER ADMIN · AGRICULTURE GOVERNANCE" title="Agriculture & livestock intelligence" detail="Review platform usage and manage the model adapters that can serve farmer-facing crop, animal and farm requests." action={<button className="primary" onClick={() => setPage('API Management')}><Globe2 size={15} /> Manage API integrations</button>} />
    <div className="api-summary"><StatCard icon={Leaf} label="Crop scan records" value={overview?.crop_scans?.total ?? '—'} foot="Platform total · no farmer details" /><StatCard icon={Activity} label="Livestock health records" value={overview?.livestock_assessments?.total ?? '—'} foot="Platform total · no symptoms shown" /><StatCard icon={TrendingUp} label="Farm prediction requests" value={overview?.farm_predictions?.total ?? '—'} foot="Platform total · no coordinates shown" /><StatCard icon={ShieldAlert} label="Approved learning cases" value={overview?.learning_cases?.statuses?.approved ?? 0} foot="Consent + admin approval required" /></div>
    <section className="panel"><div className="section-heading compact"><div><h3>Model controls</h3><p>Configure credentials, endpoint, farmer-facing approval and limits in API Management.</p></div><button className="secondary" onClick={load}><RefreshCw size={14} /> Refresh</button></div>{models.length ? <div className="agri-model-grid">{models.map((item) => <article className="agri-model-card" key={item.key}><div><small>{item.category}</small><h3>{item.name}</h3><p>{item.description}</p>{item.extra_config?.provider_mode === 'openai_compatible' && <small>Provider: {item.extra_config.provider_name || 'Not named'} · Model: {item.extra_config.model_id || 'Not selected'}</small>}</div><div className="agri-model-state"><span className={`state-tag ${item.health_status}`}>{item.health_status.replaceAll('_', ' ')}</span><span className={`state-tag ${item.enabled && item.validated_for_farmers ? 'healthy' : 'inactive'}`}>{item.enabled && item.validated_for_farmers ? 'approved for farmer use' : 'farmer output disabled'}</span></div><small>{item.credentials_saved ? 'Credential saved encrypted' : 'No credential saved'} · {item.last_success_at ? `Last success ${dateText(item.last_success_at)}` : 'No successful request recorded'}</small><button className="text-button" onClick={() => setPage('API Management')}>Configure model</button></article>)}</div> : <EmptyState title="Model catalogue unavailable" detail="Refresh after the API integration migration has been applied." />}</section>
    <section className="panel"><div className="section-heading compact"><div><h3>Request status totals</h3><p>These counts reflect stored records and are not model accuracy metrics.</p></div></div><div className="two-col">{[['Crop scans', overview?.crop_scans?.statuses], ['Livestock screenings', overview?.livestock_assessments?.statuses], ['Farm predictions', overview?.farm_predictions?.statuses]].map(([title, values]) => <article className="agri-status-summary" key={title}><b>{title}</b>{values && Object.keys(values).length ? Object.entries(values).map(([name, count]) => <div key={name}><span>{name.replaceAll('_', ' ')}</span><strong>{count}</strong></div>) : <p className="muted">No stored records.</p>}</article>)}</div><p className="muted">{overview?.privacy_note || 'This view does not expose farmer names, photos, symptoms or farm coordinates.'}</p></section>
    <section className="panel"><div className="section-heading compact"><div><h3>Consent and administrator review</h3><p>Approved examples are sent as context to future matching AI requests and can be exported for a provider training workflow. This does not change provider model weights automatically.</p></div><button className="primary" disabled={learningBusy || !(overview?.learning_cases?.statuses?.approved > 0)} onClick={exportLearningData}><Download size={14} /> Export approved data</button></div>
      <div className="learning-toolbar"><label className="field">Case status<select value={learningFilter} onChange={(event) => setLearningFilter(event.target.value)}>{[['pending', 'Needs review'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['all', 'All cases']].map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><button className="secondary" onClick={load}><RefreshCw size={14} /> Refresh</button></div>
      {learningCases.length ? <div className="agri-record-list">{learningCases.map((item) => <article className="learning-case" key={item.id}><div className="learning-case-head"><div><span className={`state-tag ${item.review_status}`}>{item.review_status}</span><b>{item.source_kind.replaceAll('_', ' ')} · {item.corrected_label}</b><small>{dateText(item.created_at)} · Label source: {item.label_source}</small></div><span className="state-tag configured">Consent recorded</span></div>{item.input_summary?.image_available && <div><button className="secondary" disabled={sourceImages[item.id]?.loading} onClick={() => loadLearningImage(item)}>{sourceImages[item.id]?.loading ? 'Loading source photo…' : sourceImages[item.id]?.data ? 'Reload source photo' : 'View source photo'}</button>{sourceImages[item.id]?.data && <img className="learning-source-image" src={`data:${sourceImages[item.id].data.image_mime_type};base64,${sourceImages[item.id].data.image_base64}`} alt={`Submitted ${item.source_kind.replaceAll('_', ' ')} photo for review`} />}</div>}<div className="learning-example"><div><b>Record input summary</b><pre>{JSON.stringify(item.input_summary, null, 2)}</pre></div><div><b>Original model output</b><pre>{JSON.stringify(item.original_result || {}, null, 2)}</pre></div></div>{item.observed_outcome && <p className="muted"><b>Outcome:</b> {item.observed_outcome}</p>}{item.farmer_notes && <p className="muted"><b>Farmer notes:</b> {item.farmer_notes}</p>}{item.reviewer_notes && <p className="muted"><b>Review:</b> {item.reviewer_notes}</p>}{item.review_status === 'pending' && <><label className="field">Administrator review notes and evidence reference<textarea rows="2" minLength="10" maxLength="2000" value={reviewNotes[item.id] || ''} onChange={(event) => setReviewNotes((rows) => ({ ...rows, [item.id]: event.target.value }))} placeholder="Why is this label reliable or unsuitable?" /></label><div className="api-actions"><button className="primary" disabled={learningBusy} onClick={() => reviewLearningCase(item, 'approved')}>Approve for learning</button><button className="secondary" disabled={learningBusy} onClick={() => reviewLearningCase(item, 'rejected')}>Reject case</button></div></>}</article>)}</div> : <EmptyState title="No cases in this view" detail={learningFilter === 'pending' ? 'Farmers can share a correction from any crop scan, livestock screening or farm prediction record.' : 'Change the status filter to see other reviewed cases.'} />}
    </section>
    <div className="safety-note"><ShieldAlert size={17} /><span>Possible crop and animal conditions require local expert review. This page does not authorize a diagnosis, pesticide recommendation, veterinary treatment or medicine dose.</span></div>
  </div>;
}
