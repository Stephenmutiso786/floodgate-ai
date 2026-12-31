import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, WMSTileLayer, CircleMarker, Popup, useMap, useMapEvents } from 'react-leaflet';
import {
  Activity, Bell, CloudRain, Compass, Download, Droplets, FileText, Gauge, Globe2, Leaf,
  LocateFixed, LogOut, MapPin, Menu, Moon, Plus, RefreshCw, ShieldAlert, Sun,
  LockKeyhole, PanelLeftClose, PanelLeftOpen, Search, UserRound, MoreHorizontal,
  Trash2, Users, Waves, X, Eye, EyeOff, Layers3
} from 'lucide-react';
import {
  CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis
} from 'recharts';
import 'leaflet/dist/leaflet.css';
import { AgricultureGovernance, ApiManagement, CropScanner, FarmPredictions, FarmWorkspace, LivestockHealth } from './modules.jsx';
import GuestExperience from './GuestExperience.jsx';
import AccountSetup from './AccountSetup.jsx';
import SocialHome, { AccountRestriction, CommunitySafety, UsernameSetup } from './SocialHome.jsx';
import CommunityReportReview from './CommunityReportReview.jsx';
import CountyAssignmentEditor from './CountyAssignmentEditor.jsx';
import KenyaCountyLayer from './KenyaCountyLayer.jsx';
import { countyForCoordinates, loadKenyaCounties } from './kenyaCounties.js';
import ExpandableMapFrame from './ExpandableMapFrame.jsx';

// Use the current origin by default. Vite proxies /api during development; a
// hosted split frontend/API deployment can set VITE_API_BASE_URL at build time.
const API = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN'];
const MONITOR_ROLES = [...ADMIN_ROLES, 'MONITORING_OFFICER'];
const PORTAL_NAV = {
  public: [
    { page: 'Home', label: 'Home', icon: Users },
    { page: 'Dashboard', label: 'Dashboard', icon: Activity },
    { page: 'Locations', label: 'My locations', icon: MapPin },
    { page: 'Weather', label: 'Weather', icon: CloudRain },
    { page: 'Crop Scanner', label: 'Crop disease scanner', icon: Leaf },
    { page: 'Livestock Health', label: 'Livestock health', icon: Activity },
    { page: 'Farm Predictions', label: 'Farm predictions', icon: Gauge },
    { page: 'Community reports', label: 'Report flooding', icon: Waves },
    { page: 'My farms', label: 'Farm map & records', icon: Leaf },
    { page: 'Alerts', label: 'Alerts & preferences', icon: Bell },
    { page: 'My profile', label: 'My profile', icon: UserRound },
  ],
  operations: [
    { page: 'Home', label: 'Home', icon: Users },
    { page: 'Dashboard', label: 'Command centre', icon: Activity },
    { page: 'Community reports', label: 'Incident reports', icon: Waves },
    { page: 'Weather', label: 'Environmental data', icon: CloudRain },
    { page: 'Operations report', label: 'PDF operations report', icon: FileText },
    { page: 'Administration', label: 'Operations console', icon: ShieldAlert },
    { page: 'My profile', label: 'My profile', icon: UserRound },
  ],
  administration: [
    { page: 'Home', label: 'Home', icon: Users },
    { page: 'Dashboard', label: 'System overview', icon: Activity },
    { page: 'Community reports', label: 'Community reports', icon: Waves },
    { page: 'Research', label: 'AI & model governance', icon: Gauge },
    { page: 'Operations report', label: 'PDF operations report', icon: FileText },
    { page: 'Administration', label: 'Users & system', icon: ShieldAlert },
    { page: 'My profile', label: 'My profile', icon: UserRound },
  ],
};
const PORTAL_META = {
  public: { title: 'Public Portal', subtitle: 'Monitor. Stay informed. Be safe.', section: 'YOUR FLOOD WATCH' },
  operations: { title: 'Operations Portal', subtitle: 'Monitor. Respond. Coordinate.', section: 'FIELD OPERATIONS' },
  administration: { title: 'System Administration', subtitle: 'Govern. Configure. Protect.', section: 'PLATFORM CONTROL' },
};

async function decode(response) {
  const contentType = response.headers.get('content-type') || '';
  let payload = null;
  if (contentType.includes('application/json')) payload = await response.json();
  else if (contentType.includes('text/')) payload = await response.text();
  if (!response.ok) {
    const detail = typeof payload?.detail === 'string' ? payload.detail :
      typeof payload?.detail?.message === 'string' ? payload.detail.message :
      Array.isArray(payload?.detail) ? payload.detail.map((x) => x.msg).join(', ') :
      (typeof payload === 'string' ? payload : `Request failed (${response.status}).`);
    const error = new Error(detail || `Request failed (${response.status}).`);
    error.status = response.status;
    error.suggestions = payload?.detail?.suggestions || [];
    throw error;
  }
  return payload;
}

function MapPick({ onPick }) {
  useMapEvents({ click(event) { onPick(event.latlng.lat, event.latlng.lng); } });
  return null;
}

function MapSizeWatcher() {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    const resize = () => window.requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(container);
    window.addEventListener('orientationchange', resize);
    const timer = window.setTimeout(resize, 120);
    return () => { observer?.disconnect(); window.removeEventListener('orientationchange', resize); window.clearTimeout(timer); };
  }, [map]);
  return null;
}

function MapFocus({ locations, center }) {
  const map = useMap();
  useEffect(() => {
    if (center) {
      map.setView(center, 9);
      return;
    }
    if (!locations.length) return;
    if (locations.length === 1) {
      map.setView([locations[0].latitude, locations[0].longitude], 9);
      return;
    }
    map.fitBounds(locations.map((location) => [location.latitude, location.longitude]), { padding: [32, 32], maxZoom: 9 });
  }, [map, center?.[0], center?.[1], locations]);
  return null;
}

function MapView({ api, locations, selected, onSelect, onPick, center, markerKind = 'location', alerts = [] }) {
  const apiRef = useRef(api);
  apiRef.current = api;
  const [baseMap, setBaseMap] = useState('satellite');
  const [climateMode, setClimateMode] = useState('rain');
  const [countyReadings, setCountyReadings] = useState([]);
  const [countyUpdatedAt, setCountyUpdatedAt] = useState(null);
  const [countyStatus, setCountyStatus] = useState('loading');
  const [countyMapUnavailable, setCountyMapUnavailable] = useState(false);
  const [selectedCounty, setSelectedCounty] = useState('');
  const markerColor = markerKind === 'report' ? '#e79a4e' : '#248ebd';
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const result = await apiRef.current('/api/v1/weather/counties');
        if (alive) { setCountyReadings(result.counties || []); setCountyUpdatedAt(result.retrieved_at || null); setCountyStatus(result.status || 'unavailable'); setCountyMapUnavailable(false); }
      } catch { if (alive) setCountyMapUnavailable(true); }
    };
    refresh();
    const timer = window.setInterval(refresh, 15 * 60 * 1000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);
  return <ExpandableMapFrame className="map-shell" label="Kenya environmental map"><MapContainer center={center || [-0.5, 37.8]} zoom={center ? 9 : 6} scrollWheelZoom className="map">
    <MapSizeWatcher />
    {baseMap === 'satellite' ? <TileLayer attribution="Tiles &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community" url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" /> : baseMap === 'nasa' ? <WMSTileLayer url="https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi" layers="VIIRS_SNPP_CorrectedReflectance_TrueColor" format="image/jpeg" transparent={false} version="1.1.1" attribution="NASA GIBS · latest available imagery (not live video)" /> : <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />}
    <MapFocus locations={locations} center={center} />
    {onPick && <MapPick onPick={onPick} />}
    <KenyaCountyLayer alerts={alerts} readings={countyReadings} climateMode={climateMode} selectedCounty={selectedCounty} onSelectCounty={(name) => setSelectedCounty(name)} />
    <div className="leaflet-top leaflet-right map-style-control map-layer-control" onClick={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()}>
      <label><span>Climate layer</span><select aria-label="Map climate layer" value={climateMode} onChange={(event) => setClimateMode(event.target.value)}><option value="rain">Rainfall</option><option value="temperature">Temperature</option><option value="">Off</option></select></label>
      <button type="button" onClick={() => setBaseMap((value) => value === 'satellite' ? 'streets' : value === 'streets' ? 'nasa' : 'satellite')}><Layers3 size={14} /> {baseMap === 'satellite' ? 'Satellite' : baseMap === 'nasa' ? 'NASA latest' : 'Street map'}</button>
      <small>County model readings · {countyUpdatedAt ? `${countyStatus} · ${formatDate(countyUpdatedAt)}` : countyMapUnavailable ? 'Unavailable' : <i className="map-loading-skeleton" aria-label="Loading map readings" />}</small>
    </div>
    {locations.map((location) => <CircleMarker
      key={location.id}
      center={[location.latitude, location.longitude]}
      radius={selected === location.id ? 10 : 7}
      pathOptions={{ color: selected === location.id ? '#c4f07d' : markerColor, fillOpacity: 0.82 }}
      eventHandlers={{ click: () => onSelect?.(location.id) }}
    ><Popup><b>{location.name || location.location_name}</b><br />{location.locality || location.county || (markerKind === 'report' ? 'Community report' : 'Saved monitoring location')}{markerKind === 'report' && <><br />Human review: {location.review_status || 'pending'}<br />Not a gauge measurement or forecast</>}<br />{location.latitude.toFixed(4)}, {location.longitude.toFixed(4)}</Popup></CircleMarker>)}
  </MapContainer></ExpandableMapFrame>;
}

function VerifiedName({ name, identityStatus, className = '' }) {
  const verified = String(identityStatus || '').toLowerCase() === 'verified';
  return <span className={`verified-name ${className}`}>{name}{verified && <img className="identity-verified-badge" src="/brand/identity-verified.svg" alt="Identity verified" title="Identity verified" />}</span>;
}

function AuthScreen({ onAuthenticated, notice, resetToken, modal = false, onClose, initialMode = 'login', theme = 'light', setTheme = () => {} }) {
  const [mode, setMode] = useState(resetToken ? 'reset' : initialMode);
  const [form, setForm] = useState({ email: '', full_name: '', username: '', password: '' });
  const [usernameSuggestions, setUsernameSuggestions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  useEffect(() => {
    const username = form.username.trim().toLowerCase();
    if (mode !== 'register' || username.length < 3 || !/^[a-z0-9_]+$/.test(username)) {
      setUsernameSuggestions([]);
      return undefined;
    }
    let active = true;
    const timer = window.setTimeout(() => fetch(`${API}/api/v1/auth/usernames/suggestions?username=${encodeURIComponent(username)}`)
      .then(decode).then((result) => { if (active) setUsernameSuggestions(result.suggestions || []); })
      .catch(() => { if (active) setUsernameSuggestions([]); }), 450);
    return () => { active = false; window.clearTimeout(timer); };
  }, [mode, form.username]);
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const endpoint = mode === 'login' ? 'login' : mode === 'register' ? 'register' : mode === 'forgot' ? 'password-reset/request' : 'password-reset/complete';
      const body = mode === 'login' ? { email: form.email, password: form.password } :
        mode === 'register' ? form : mode === 'forgot' ? { email: form.email } : { token: resetToken, new_password: form.password };
      const response = await fetch(`${API}/api/v1/auth/${endpoint}`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-FG-Request': 'web' },
        body: JSON.stringify(body)
      });
      const data = await decode(response);
      if (mode === 'forgot') { setError('If an account matches that address, a password reset link has been sent.'); return; }
      if (mode === 'reset') { setMode('login'); setForm({ email: '', full_name: '', password: '' }); window.history.replaceState({}, '', '/'); setError('Password updated. Sign in with your new password.'); return; }
      if (data.verification_required) { setError('Account created. Check your email for a verification link before signing in.'); return; }
      onAuthenticated(data);
    } catch (err) { setError(err.message); if (err.suggestions?.length) setUsernameSuggestions(err.suggestions); }
    finally { setBusy(false); }
  }
  return <div className={`auth-shell ${modal ? 'auth-dialog-overlay' : ''}`} role={modal ? 'presentation' : undefined} onMouseDown={modal ? onClose : undefined}>
    <div className={modal ? 'auth-dialog-content' : undefined} role={modal ? 'dialog' : undefined} aria-modal={modal ? 'true' : undefined} aria-labelledby={modal ? 'auth-dialog-title' : undefined} onMouseDown={modal ? (event) => event.stopPropagation() : undefined}>
    {modal && <button className="auth-dialog-close" onClick={onClose} aria-label="Close sign in"><X size={18} /></button>}
    <header className="public-nav"><Brand /><span className="public-portal-pill">PUBLIC PORTAL</span><a href="#public-alerts">Active warnings</a><a href="#safety">Flood safety</a><a href="#about">How it works</a><button className="theme-button" aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => setTheme((value) => value === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button></header>
    <main className="auth-main">
      <section className="hero-copy"><div className="eyebrow"><span className="pulse" /> ENVIRONMENTAL MONITORING</div>
        <h1>Know what’s happening<br /><em>where it matters.</em></h1>
        <p>Monitor locations, inspect provider weather forecasts, submit field observations, and receive approved community warnings.</p>
        <div className="hero-points"><span><Globe2 size={18} /> Location based</span><span><Activity size={18} /> Source identified</span><span><ShieldAlert size={18} /> Human approved warnings</span></div>
        <div className="public-alerts" id="public-alerts"><h3><Bell size={17} /> Current public warnings</h3><PublicAlertList /></div>
      </section>
      <section className="auth-card"><div className="auth-tabs"><button className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setError(''); }}>Sign in</button><button className={mode === 'register' ? 'active' : ''} onClick={() => { setMode('register'); setError(''); }}>Create account</button></div>
        <h2 id={modal ? 'auth-dialog-title' : undefined}>{mode === 'login' ? 'Welcome back' : mode === 'register' ? 'Create your account' : mode === 'forgot' ? 'Reset your password' : 'Choose a new password'}</h2><p className="subtext">{mode === 'login' ? 'Sign in to your FLOOD GATE workspace.' : mode === 'register' ? 'Your personal monitoring locations stay private to your account.' : mode === 'forgot' ? 'We will send a reset link if the account exists.' : 'Use a new password with at least 12 characters.'}</p>
        <form className="stack-form" onSubmit={submit}>
          {mode === 'register' && <><Field label="Full name" value={form.full_name} onChange={(value) => setForm({ ...form, full_name: value })} required /><label className="field">Username<input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value.toLowerCase() })} autoComplete="username" minLength="3" maxLength="24" pattern="[A-Za-z0-9_]+" required /><small>3–24 letters, numbers, or underscores. Usernames are public.</small></label>{usernameSuggestions.length > 0 && <div className="username-suggestions"><b>That name is taken. Try:</b>{usernameSuggestions.map((item) => <button type="button" key={item} onClick={() => { setForm({ ...form, username: item }); setUsernameSuggestions([]); }}>@{item}</button>)}</div>}</>}
          {mode !== 'reset' && <Field label="Email address" type="email" value={form.email} onChange={(value) => setForm({ ...form, email: value })} required />}
          {!['forgot'].includes(mode) && <label className="field password-field">{mode === 'reset' ? 'New password' : 'Password'}<span className="password-input-wrap"><input type={passwordVisible ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} required minLength={mode === 'register' || mode === 'reset' ? 12 : 1} /><button type="button" className="password-toggle" onClick={() => setPasswordVisible((value) => !value)} aria-label={passwordVisible ? 'Hide password' : 'Show password'} aria-pressed={passwordVisible}>{passwordVisible ? <EyeOff size={17} /> : <Eye size={17} />}</button></span></label>}
          {error && <p className="form-error">{error}</p>}{notice && <p className="form-note">{notice}</p>}
          <button className="primary full" disabled={busy}>{busy && <i className="button-spinner" />}{mode === 'login' ? 'Sign in' : mode === 'register' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Update password'}</button>
        </form>
        {mode === 'login' && <button className="text-button auth-forgot" onClick={() => { setMode('forgot'); setError(''); }}>Forgot password?</button>}
        {(mode === 'forgot' || mode === 'reset') && <button className="text-button auth-forgot" onClick={() => { setMode('login'); setError(''); }}>Back to sign in</button>}
        <small className="auth-foot">Access is protected by role-based permissions. Community reports are shown as user-submitted information.</small>
      </section>
    </main>
    <PublicInfo />
    </div>
  </div>;
}

function PublicAlertList() {
  const [alerts, setAlerts] = useState([]);
  if (!alerts.length) return <p className="subtext">No active approved warnings are currently listed.</p>;
  return <div className="public-alert-items">{alerts.slice(0, 3).map((alert) => <article key={alert.id}><span className="severity">{alert.severity}</span><div><b>{alert.title}</b><small>{alert.area_label} · {new Date(alert.starts_at || alert.created_at).toLocaleString()}</small></div></article>)}</div>;
}

function PublicInfo() {
  return <section className="public-info" id="about"><div><span className="eyebrow">HOW IT WORKS</span><h2>Traceable information for local decisions.</h2><p>Weather forecasts are labeled as model output. Community observations carry a human review status but remain community submissions, not gauge measurements. Only approved warnings appear publicly. FLOOD GATE does not claim a validated flood prediction model until a sourced event dataset has been evaluated.</p></div><div className="safety-box" id="safety"><h3>In an emergency</h3><p>Follow official instructions from county and national emergency authorities. Never cross moving floodwater or use an app forecast as an all-clear.</p></div></section>;
}

function Brand() { return <div className="brand"><img className="logo" src="/brand/flood-gate-mark.svg" alt="" /><div><b>FLOOD GATE</b><small>ENVIRONMENTAL INTELLIGENCE</small></div></div>; }
function Field({ label, value, onChange, type = 'text', required = false, min, max, step, minLength, inputMode }) {
  return <label className="field">{label}<input type={type} inputMode={inputMode} value={value ?? ''} onChange={(e) => onChange(e.target.value)} required={required} min={min} max={max} step={step} minLength={minLength} /></label>;
}
function Empty({ title, body, action }) { return <div className="empty-state"><div className="empty-icon"><Compass size={23} /></div><b>{title}</b><p>{body}</p>{action}</div>; }
function Stat({ icon: Icon, label, value, foot }) { return <article className="stat-card"><div className="stat-icon"><Icon size={18} /></div><small>{label}</small><b>{value}</b><span>{foot}</span></article>; }
function SectionHeading({ eyebrow, title, detail, right }) { return <div className="section-heading"><div><small>{eyebrow}</small><h2>{title}</h2>{detail && <p>{detail}</p>}</div>{right}</div>; }
function WeatherChart({ rows }) {
  const data = rows.map((row) => ({ ...row, label: new Date(row.valid_at).toLocaleString([], { weekday: 'short', hour: '2-digit' }) }));
  return <div className="chart-wrap"><ResponsiveContainer width="100%" height={260}><LineChart data={data} margin={{ top: 8, right: 18, left: -20, bottom: 0 }}>
    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" /><XAxis dataKey="label" minTickGap={28} tick={{ fill: 'var(--chart-label)', fontSize: 10 }} /><YAxis tick={{ fill: 'var(--chart-label)', fontSize: 10 }} /><Tooltip contentStyle={{ background: 'var(--chart-tooltip)', border: '1px solid var(--border)', borderRadius: 9, color: 'var(--text)' }} />
    <Line type="monotone" dataKey="precipitation_mm" name="Precipitation (mm)" stroke="#168b4e" strokeWidth={2.5} dot={false} connectNulls={false} /><Line type="monotone" dataKey="precipitation_probability" name="Precipitation probability (%)" stroke="#80bf68" strokeWidth={2} dot={false} connectNulls={false} />
  </LineChart></ResponsiveContainer></div>;
}
function RiverDischargeChart({ rows }) {
  const data = rows.map((row) => ({ ...row, label: row.valid_date }));
  return <div className="chart-wrap"><ResponsiveContainer width="100%" height={240}><LineChart data={data} margin={{ top: 8, right: 18, left: -20, bottom: 0 }}>
    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" /><XAxis dataKey="label" minTickGap={26} tick={{ fill: 'var(--chart-label)', fontSize: 10 }} /><YAxis tick={{ fill: 'var(--chart-label)', fontSize: 10 }} /><Tooltip contentStyle={{ background: 'var(--chart-tooltip)', border: '1px solid var(--border)', borderRadius: 9, color: 'var(--text)' }} />
    <Line type="monotone" dataKey="discharge_m3s" name="Modelled discharge (m³/s)" stroke="#278d5c" strokeWidth={2.5} dot={false} connectNulls={false} />
  </LineChart></ResponsiveContainer></div>;
}

export default function App() {
  const tokenRef = useRef(null);
  const pageRef = useRef('Home');
  const refreshPromiseRef = useRef(null);
  const locationResolveRef = useRef(0);
  const postSetupPageRef = useRef('My profile');
  const autoWeatherRefreshesRef = useRef(new Map());
  const autoRiverRefreshesRef = useRef(new Map());
  const countyReadingsRequestRef = useRef(false);
  const initialWorkspaceLoadedRef = useRef(false);
  const [token, setToken] = useState(null);
  const [user, setUser] = useState(null);
  const [profileDraft, setProfileDraft] = useState({ full_name: '', phone_number: '' });
  const [profileSaving, setProfileSaving] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [resetToken, setResetToken] = useState(null);
  const [guestAuthOpen, setGuestAuthOpen] = useState(false);
  const [guestAuthMode, setGuestAuthMode] = useState('login');
  const [guestAuthReason, setGuestAuthReason] = useState('');
  const [page, setPageState] = useState('Home');
  const [menuOpen, setMenuOpen] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [commandSearchOpen, setCommandSearchOpen] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem('fg-reference-ui-v1') === '1' && localStorage.getItem('fg-theme') === 'dark' ? 'dark' : 'light');
  const [pictureUrl, setPictureUrl] = useState('');
  const [identityReview, setIdentityReview] = useState(null);
  const [identityNotes, setIdentityNotes] = useState('');
  const [identityBusy, setIdentityBusy] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [locations, setLocations] = useState([]);
  const [farms, setFarms] = useState([]);
  const [observations, setObservations] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [weather, setWeather] = useState(null);
  const [riverDischarge, setRiverDischarge] = useState(null);
  const [countyReadings, setCountyReadings] = useState(null);
  const [countyReadingsBusy, setCountyReadingsBusy] = useState(false);
  const [countyReadingsError, setCountyReadingsError] = useState('');
  const [selectedCountyName, setSelectedCountyName] = useState('');
  const [locationForm, setLocationForm] = useState({ name: '', country_code: 'KE', county: '', sub_county: '', locality: '', latitude: '', longitude: '' });
  const [searchText, setSearchText] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [farmForm, setFarmForm] = useState({ name: '', county: '', crop_type: '', latitude: '', longitude: '', area_hectares: '' });
  const [reportForm, setReportForm] = useState({ location_name: '', county: '', latitude: '', longitude: '', rainfall_mm: '', river_level_m: '', notes: '' });
  const [admin, setAdmin] = useState({ overview: null, users: [], alerts: [], audit: [], countyNames: [], countyAssignments: {} });
  const [guestSettings, setGuestSettings] = useState({ enabled: true, public_modules: ['dashboard', 'map', 'alerts', 'weather', 'predictions', 'agriculture', 'education'], requests_per_minute: 60, session_minutes: 240 });
  const [draft, setDraft] = useState({ area_label: '', severity: 'MODERATE', title: '', message: '', safety_action: '', information_source: '' });
  const [emailAlerts, setEmailAlerts] = useState(false);
  const [notificationPreferences, setNotificationPreferences] = useState({
    email_alerts_enabled: false, phone_alerts_enabled: false, phone_delivery_channel: null,
    phone_verified: false, phone_number: null, channels_available: { email: false, sms: false, whatsapp: false }
  });
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneCode, setPhoneCode] = useState('');
  const [phoneChallengeSent, setPhoneChallengeSent] = useState(false);
  const [phoneEditing, setPhoneEditing] = useState(false);
  const [datasets, setDatasets] = useState([]);
  const [trainingJobs, setTrainingJobs] = useState([]);
  const [models, setModels] = useState([]);
  const [datasetFile, setDatasetFile] = useState(null);
  const [provenance, setProvenance] = useState({ source_name: '', source_url: '', license: '', geography: '', period: '', label_definition: '', sampling_method: '', known_limitations: '' });
  const isAdmin = ADMIN_ROLES.includes(user?.role);
  const isMonitor = MONITOR_ROLES.includes(user?.role);
  const portalKey = user?.role === 'MONITORING_OFFICER' ? 'operations' : isAdmin ? 'administration' : 'public';
  const portalMeta = PORTAL_META[portalKey];
  const portalTitle = user?.role === 'SUPER_ADMIN' ? 'Super Admin Portal' : user?.role === 'ADMIN' ? 'Administration Portal' : portalMeta.title;

  useEffect(() => {
    if (user) setProfileDraft({ full_name: user.full_name || '', phone_number: user.phone_number || '' });
  }, [user?.id, user?.full_name, user?.phone_number]);
  const portalNav = portalKey === 'public'
    ? [...PORTAL_NAV.public, ...(user?.role === 'RESEARCHER' ? [{ page: 'Research', label: 'Research', icon: Gauge }] : [])]
    : portalKey === 'administration' && user?.role === 'SUPER_ADMIN'
      ? [...PORTAL_NAV.administration, { page: 'Agriculture & livestock', label: 'Agriculture & livestock', icon: Leaf }, { page: 'API Management', label: 'API management', icon: Globe2 }]
      : PORTAL_NAV[portalKey];
  const administrationNav = [
    ...(user?.role === 'SUPER_ADMIN' ? [...portalNav,
      { page: 'Community safety', label: 'Community safety', icon: ShieldAlert },
      { page: 'Access Management', label: 'Access management', icon: LockKeyhole }] : portalNav),
    ...(user?.role !== 'SUPER_ADMIN' && user?.identity_status !== 'verified' ? [{ page: 'Identity verification', label: 'Identity verification', icon: LockKeyhole }] : []),
  ];
  const mobileNavItems = user?.role === 'SUPER_ADMIN'
    ? ['Home', 'Administration', 'Community safety', 'API Management'].map((target) => administrationNav.find((item) => item.page === target)).filter(Boolean)
    : administrationNav.slice(0, 4);
  const activeNavItem = administrationNav.find((item) => item.page === page);
  const commandMatches = administrationNav.filter((item) => !commandQuery.trim() || `${item.label} ${item.page}`.toLowerCase().includes(commandQuery.trim().toLowerCase())).slice(0, 6);
  const selectedLocation = useMemo(() => locations.find((item) => item.id === selectedId) || locations[0] || null, [locations, selectedId]);

  function setPage(nextPage) {
    const target = typeof nextPage === 'function' ? nextPage(pageRef.current) : nextPage;
    if (!target || target === pageRef.current) return;
    pageRef.current = target;
    if (user?.id) {
      const state = { ...(window.history.state || {}), fgApp: 'floodgate', fgPage: target };
      if (window.history.state?.fgApp === 'floodgate') window.history.pushState(state, '', window.location.href);
      else window.history.replaceState(state, '', window.location.href);
    }
    setPageState(target);
  }

  function setSession(data) {
    tokenRef.current = data.access_token;
    setToken(data.access_token);
    setUser(data.user);
    setNotice('');
  }

  function refreshSession() {
    if (!refreshPromiseRef.current) {
      refreshPromiseRef.current = fetch(`${API}/api/v1/auth/refresh`, { method: 'POST', credentials: 'include', headers: { 'X-FG-Request': 'web' } })
        .then(decode).then((renewed) => {
          setSession(renewed);
          return renewed;
        }).finally(() => { refreshPromiseRef.current = null; });
    }
    return refreshPromiseRef.current;
  }

  function requestGuestAuth(destination = 'Home', reason = '', mode = 'login') {
    if (destination) sessionStorage.setItem('fg-return-to', destination);
    setGuestAuthReason(reason);
    setGuestAuthMode(mode);
    setGuestAuthOpen(true);
  }

  function finishGuestAuth(data) {
    const destination = sessionStorage.getItem('fg-return-to');
    sessionStorage.removeItem('fg-return-to');
    setSession(data);
    const known = [...PORTAL_NAV.public, ...PORTAL_NAV.operations, ...PORTAL_NAV.administration,
      { page: 'Agriculture & livestock' }, { page: 'API Management' }, { page: 'Access Management' },
      { page: 'Community safety' }].map((item) => item.page);
    const nextPage = destination && known.includes(destination) ? destination : 'Home';
    postSetupPageRef.current = data.user?.profile_complete ? 'My profile' : nextPage;
    setPage(nextPage);
    setGuestAuthOpen(false);
  }

  async function api(path, options = {}) {
    const { responseType, noRefresh = false, ...requestOptions } = options;
    const isFormData = typeof FormData !== 'undefined' && requestOptions.body instanceof FormData;
    const makeRequest = async (bearer) => {
      try {
        return await fetch(`${API}${path}`, {
          ...requestOptions,
          credentials: 'include',
          headers: { ...(requestOptions.body && typeof requestOptions.body !== 'string' && !isFormData ? { 'Content-Type': 'application/json' } : {}), 'X-FG-Request': 'web', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...requestOptions.headers },
          body: requestOptions.body && typeof requestOptions.body !== 'string' && !isFormData ? JSON.stringify(requestOptions.body) : requestOptions.body
        });
      } catch (cause) {
        const error = new Error(`FLOOD GATE could not reach the API at ${API || window.location.origin}. Check the backend service and the frontend /api proxy.`);
        error.cause = cause;
        throw error;
      }
    };
    let response = await makeRequest(tokenRef.current);
    if (response.status === 401 && !noRefresh && tokenRef.current) {
      try {
        const renewed = await refreshSession();
        response = await makeRequest(renewed.access_token);
      } catch (refreshError) {
        if (refreshError.status === 401) {
          tokenRef.current = null; setToken(null); setUser(null);
        } else {
          const retryError = new Error('The server could not refresh your session right now. Your sign-in is being kept; check the connection and retry.');
          retryError.cause = refreshError;
          throw retryError;
        }
      }
    }
    if (responseType === 'blob') {
      if (!response.ok) await decode(response);
      return response.blob();
    }
    return decode(response);
  }

  async function loadWorkspace() {
    if (!tokenRef.current || !user?.profile_complete || !user?.username || user?.account_status !== 'active') return;
    const initialLoad = !initialWorkspaceLoadedRef.current;
    if (initialLoad) setWorkspaceLoading(true);
    try {
      const [nextLocations, nextFarms, nextObservations, publicAlerts, nextNotifications, preferences] = await Promise.all([
        api('/api/v1/locations'), api('/api/v1/farms'), api('/api/v1/observations?limit=100'),
        api('/api/v1/alerts/public'), api('/api/v1/notifications?limit=100'), api('/api/v1/auth/notification-preferences')
      ]);
      setLocations(nextLocations); setFarms(nextFarms); setObservations(nextObservations);
      setAlerts(publicAlerts.alerts || []); setNotifications(nextNotifications); setEmailAlerts(preferences.email_alerts_enabled);
      setNotificationPreferences(preferences);
      if (preferences.phone_number) setPhoneInput(preferences.phone_number);
      if (!selectedId && nextLocations.length) setSelectedId(nextLocations[0].id);
    } catch (err) { setError(err.message); }
    finally { if (initialLoad) { initialWorkspaceLoadedRef.current = true; setWorkspaceLoading(false); } }
  }

  useEffect(() => {
    let alive = true;
    const url = new URL(window.location.href);
    const actionToken = url.searchParams.get('token');
    if (url.pathname.endsWith('/reset-password') && actionToken) setResetToken(actionToken);
    if (url.pathname.endsWith('/verify-email') && actionToken) {
      fetch(`${API}/api/v1/auth/verify-email`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-FG-Request': 'web' }, body: JSON.stringify({ token: actionToken }) })
        .then(decode).then(() => { if (alive) setNotice('Email verified. You can sign in now.'); })
        .catch((err) => { if (alive) setNotice(err.message); })
        .finally(() => { window.history.replaceState({}, '', '/'); });
    }
    const recoverSession = () => {
      if (!alive || tokenRef.current || !navigator.onLine) return;
      refreshSession().catch(() => {});
    };
    refreshSession().catch(() => {}).finally(() => { if (alive) setAuthChecking(false); });
    window.addEventListener('online', recoverSession);
    document.addEventListener('visibilitychange', recoverSession);
    return () => {
      alive = false;
      window.removeEventListener('online', recoverSession);
      document.removeEventListener('visibilitychange', recoverSession);
    };
  }, []);

  useEffect(() => {
    if (!user?.id || !token) return;
    if (window.history.state?.fgApp !== 'floodgate') {
      window.history.replaceState({ ...(window.history.state || {}), fgApp: 'floodgate', fgPage: pageRef.current }, '', window.location.href);
    }
    const restorePage = (event) => {
      const target = event.state?.fgApp === 'floodgate' ? event.state.fgPage : 'Home';
      pageRef.current = target || 'Home';
      setPageState(pageRef.current);
      setMenuOpen(false);
    };
    window.addEventListener('popstate', restorePage);
    return () => window.removeEventListener('popstate', restorePage);
  }, [user?.id, Boolean(token)]);

  useEffect(() => {
    if (page !== 'My profile' || !user?.id) return;
    api('/api/v1/auth/me').then(setUser).catch(() => {});
  }, [page, user?.id]);

  useEffect(() => { if (token && user?.profile_complete && user?.username && user?.account_status === 'active') loadWorkspace(); }, [token, user?.profile_complete, user?.username, user?.account_status]);
  useEffect(() => {
    let active = true;
    let objectUrl = '';
    if (!token || !user?.has_profile_picture) { setPictureUrl(''); return undefined; }
    fetch(`${API}/api/v1/auth/profile-picture`, { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => response.ok ? response.blob() : null)
      .then((blob) => {
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setPictureUrl(objectUrl);
      }).catch(() => {});
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [token, user?.has_profile_picture, user?.updated_at]);
  useEffect(() => {
    if (!selectedLocation || !tokenRef.current) { setWeather(null); setRiverDischarge(null); return undefined; }
    let active = true;
    let readingRequest = false;
    const locationId = selectedLocation.id;
    const loadStoredReadings = async () => {
      if (readingRequest || document.visibilityState === 'hidden') return;
      readingRequest = true;
      try {
        let weatherData = await api(`/api/v1/locations/${locationId}/weather`);
        const lastWeatherAttempt = autoWeatherRefreshesRef.current.get(locationId) || 0;
        if ((!weatherData?.current || weatherData.status === 'stale') && Date.now() - lastWeatherAttempt >= 15 * 60 * 1000) {
          autoWeatherRefreshesRef.current.set(locationId, Date.now());
          try {
            const fresh = await api(`/api/v1/locations/${locationId}/weather/refresh`, { method: 'POST' });
            weatherData = { ...fresh, status: 'fresh', warning: 'Forecast model values are not local gauge observations and do not constitute flood warnings.' };
          } catch { autoWeatherRefreshesRef.current.set(locationId, Date.now() - 14 * 60 * 1000); }
        }
        if (active) setWeather(weatherData);
      } catch { if (active) setWeather(null); }
      try {
        let riverData = await api(`/api/v1/locations/${locationId}/river-discharge`);
        const lastRiverAttempt = autoRiverRefreshesRef.current.get(locationId) || 0;
        if ((!riverData?.series?.length || riverData.status === 'stale') && Date.now() - lastRiverAttempt >= 15 * 60 * 1000) {
          autoRiverRefreshesRef.current.set(locationId, Date.now());
          try { riverData = await api(`/api/v1/locations/${locationId}/river-discharge/refresh`, { method: 'POST' }); }
          catch { autoRiverRefreshesRef.current.set(locationId, Date.now() - 14 * 60 * 1000); }
        }
        if (active) setRiverDischarge(riverData);
      } catch { if (active) setRiverDischarge(null); }
      finally { readingRequest = false; }
    };
    loadStoredReadings();
    const timer = window.setInterval(loadStoredReadings, 5 * 60 * 1000);
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') loadStoredReadings(); };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [selectedLocation?.id, token]);
  useEffect(() => {
    if (!token || page !== 'Weather') return undefined;
    let active = true;
    const loadCountyReadings = async () => {
      if (countyReadingsRequestRef.current || document.visibilityState === 'hidden') return;
      countyReadingsRequestRef.current = true;
      setCountyReadingsBusy(true);
      try {
        const result = await api('/api/v1/weather/counties');
        if (active) {
          setCountyReadings(result);
          setCountyReadingsError('');
          setSelectedCountyName((current) => current || selectedLocation?.county || result.counties?.[0]?.county || '');
        }
      } catch (reason) {
        if (active) setCountyReadingsError(reason.message || 'County readings could not be refreshed.');
      } finally {
        countyReadingsRequestRef.current = false;
        if (active) setCountyReadingsBusy(false);
      }
    };
    loadCountyReadings();
    const timer = window.setInterval(loadCountyReadings, 15 * 60 * 1000);
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') loadCountyReadings(); };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [page, token, selectedLocation?.county]);
  useEffect(() => { localStorage.setItem('fg-reference-ui-v1', '1'); document.documentElement.dataset.theme = theme; localStorage.setItem('fg-theme', theme); }, [theme]);

  async function signOut() {
    try { await api('/api/v1/auth/logout', { method: 'POST' }); } catch { /* local sign-out still clears the session */ }
    autoWeatherRefreshesRef.current.clear(); autoRiverRefreshesRef.current.clear();
    tokenRef.current = null; setToken(null); setUser(null); setLocations([]); setWeather(null); setPage('Home');
  }
  async function deactivateAccount() {
    if (!window.confirm('Deactivate your FLOOD GATE account? Your profile and posts will be hidden until you sign in and reactivate.')) return;
    try {
      await api('/api/v1/auth/deactivate', { method: 'POST' });
      await signOut();
    } catch (reason) {
      showError(reason.message);
    }
  }
  function flash(message) { setNotice(message); setError(''); window.setTimeout(() => setNotice(''), 5500); }
  function showError(message) { setError(message); setNotice(''); }
  async function fillLocationFromCoordinates(latitude, longitude, target, requestId) {
    const latitudeText = Number(latitude).toFixed(6);
    const longitudeText = Number(longitude).toFixed(6);
    let county = '';
    try { county = countyForCoordinates(await loadKenyaCounties(), Number(latitudeText), Number(longitudeText)) || ''; }
    catch { /* GPS and coordinates still fill if county boundaries are unavailable. */ }
    let details = {};
    try {
      details = await api(`/api/v1/locations/reverse?latitude=${encodeURIComponent(latitudeText)}&longitude=${encodeURIComponent(longitudeText)}`);
    } catch { /* Use the offline county boundary as the safe fallback. */ }
    if (requestId !== locationResolveRef.current) return;
    const resolvedCounty = details.county || county;
    const locality = details.locality || '';
    const subCounty = details.sub_county || '';
    const readableName = locality || subCounty || resolvedCounty || `Location ${Number(latitude).toFixed(3)}, ${Number(longitude).toFixed(3)}`;
    const locationFields = {
      latitude: latitudeText,
      longitude: longitudeText,
      country_code: details.country_code || 'KE',
      county: resolvedCounty,
      sub_county: subCounty,
      locality,
      name: readableName,
    };
    if (target === 'farm') {
      setFarmForm((value) => ({ ...value, latitude: latitudeText, longitude: longitudeText,
        county: resolvedCounty, name: `Farm · ${readableName}` }));
    } else {
      setLocationForm((value) => ({ ...value, ...locationFields }));
      setReportForm((value) => ({ ...value, latitude: latitudeText, longitude: longitudeText,
        county: resolvedCounty, location_name: readableName }));
    }
    if (details.locality || details.sub_county) {
      flash(`Location filled: ${[locality, subCounty, resolvedCounty].filter(Boolean).join(', ')}.`);
    } else if (resolvedCounty) {
      flash(`${resolvedCounty} County and coordinates filled. The location provider did not return a town or sub-county for this point.`);
    } else {
      flash('GPS coordinates filled. The location name provider could not resolve this point.');
    }
  }
  function useGps(target = 'location') {
    if (!navigator.geolocation) { showError('Browser location is unavailable. Enter coordinates or select a point on the map.'); return; }
    const requestId = ++locationResolveRef.current;
    flash('Reading your device location and filling the location form…');
    navigator.geolocation.getCurrentPosition((position) => {
      if (requestId !== locationResolveRef.current) return;
      fillLocationFromCoordinates(position.coords.latitude, position.coords.longitude, target, requestId);
    }, () => {
      if (requestId === locationResolveRef.current) showError('Location permission was not granted. Enter coordinates or select a point on the map.');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 });
  }
  async function pickCoordinates(latitude, longitude, target = 'location') {
    const requestId = ++locationResolveRef.current;
    await fillLocationFromCoordinates(latitude, longitude, target, requestId);
  }
  async function searchLocations(event) {
    event.preventDefault(); if (searchText.trim().length < 3) return;
    setBusy(true); setSearchResults([]); setError('');
    try { const result = await api(`/api/v1/locations/search?q=${encodeURIComponent(searchText.trim())}`); setSearchResults(result.results || []); if (!result.results?.length) flash('No matching location was returned. You can enter coordinates or select a point on the map.'); }
    catch (err) { showError(err.message); }
    finally { setBusy(false); }
  }
  async function saveLocation(event) {
    event.preventDefault(); setBusy(true);
    try {
      const created = await api('/api/v1/locations', { method: 'POST', body: { ...locationForm, latitude: Number(locationForm.latitude), longitude: Number(locationForm.longitude) } });
      setLocations((items) => [created, ...items]); setSelectedId(created.id); setLocationForm({ name: '', country_code: 'KE', county: '', sub_county: '', locality: '', latitude: '', longitude: '' }); setSearchResults([]); flash('Monitoring location saved. Weather refresh is available for this location.');
    } catch (err) { showError(err.message); }
    finally { setBusy(false); }
  }
  async function removeLocation(location) {
    if (!window.confirm(`Remove ${location.name} and its saved forecasts?`)) return;
    try { await api(`/api/v1/locations/${location.id}`, { method: 'DELETE' }); setLocations((items) => items.filter((item) => item.id !== location.id)); if (selectedId === location.id) setSelectedId(null); flash('Location removed.'); }
    catch (err) { showError(err.message); }
  }
  async function refreshWeather() {
    if (!selectedLocation) return;
    setBusy(true);
    try { const data = await api(`/api/v1/locations/${selectedLocation.id}/weather/refresh`, { method: 'POST' }); setWeather({ ...data, status: 'fresh', warning: 'Forecast model values are not local gauge observations and do not constitute flood warnings.' }); flash('Provider forecast saved with source and retrieval time.'); }
    catch (err) { showError(err.message); try { setWeather(await api(`/api/v1/locations/${selectedLocation.id}/weather`)); } catch { /* show unavailable below */ } }
    finally { setBusy(false); }
  }
  async function refreshRiverDischarge() {
    if (!selectedLocation) return;
    setBusy(true);
    try {
      const data = await api(`/api/v1/locations/${selectedLocation.id}/river-discharge/refresh`, { method: 'POST' });
      setRiverDischarge(data);
      flash('Modelled GloFAS discharge series saved with its provider and retrieval time.');
    } catch (err) {
      showError(err.message);
      try { setRiverDischarge(await api(`/api/v1/locations/${selectedLocation.id}/river-discharge`)); } catch { /* show unavailable below */ }
    } finally { setBusy(false); }
  }
  async function refreshCountyReadings() {
    if (countyReadingsRequestRef.current) return;
    countyReadingsRequestRef.current = true;
    setCountyReadingsBusy(true);
    setCountyReadingsError('');
    try {
      const result = await api('/api/v1/weather/counties');
      setCountyReadings(result);
      setSelectedCountyName((current) => current || selectedLocation?.county || result.counties?.[0]?.county || '');
    } catch (reason) {
      setCountyReadingsError(reason.message || 'County readings could not be refreshed.');
    } finally {
      countyReadingsRequestRef.current = false;
      setCountyReadingsBusy(false);
    }
  }
  async function saveFarm(event) {
    event.preventDefault(); setBusy(true);
    try { const farm = await api('/api/v1/farms', { method: 'POST', body: { ...farmForm, latitude: Number(farmForm.latitude), longitude: Number(farmForm.longitude), area_hectares: farmForm.area_hectares ? Number(farmForm.area_hectares) : null } }); setFarms((items) => [farm, ...items]); setFarmForm({ name: '', county: '', crop_type: '', latitude: '', longitude: '', area_hectares: '' }); flash('Farm location saved.'); }
    catch (err) { showError(err.message); }
    finally { setBusy(false); }
  }
  async function monitorFarmWeather(farm) {
    const existing = locations.find((item) => Math.abs(Number(item.latitude) - farm.latitude) < 0.00001 && Math.abs(Number(item.longitude) - farm.longitude) < 0.00001);
    if (existing) {
      setSelectedId(existing.id);
      setPage('Weather');
      flash(`Showing provider forecast at ${farm.name}.`);
      return;
    }
    setBusy(true);
    try {
      const created = await api('/api/v1/locations', { method: 'POST', body: {
        name: `${farm.name} weather`, country_code: 'KE', county: farm.county,
        latitude: farm.latitude, longitude: farm.longitude,
      } });
      setLocations((items) => [created, ...items]);
      setSelectedId(created.id);
      setPage('Weather');
      flash(`Farm weather point saved at ${farm.name}. Its forecast will refresh automatically when stale.`);
    } catch (reason) { showError(reason.message); }
    finally { setBusy(false); }
  }
  async function deleteFarm(farm) {
    try { await api(`/api/v1/farms/${farm.id}`, { method: 'DELETE' }); setFarms((items) => items.filter((item) => item.id !== farm.id)); flash('Farm profile removed.'); }
    catch (err) { showError(err.message); }
  }
  async function saveObservation(event) {
    event.preventDefault(); setBusy(true);
    const body = { ...reportForm, latitude: Number(reportForm.latitude), longitude: Number(reportForm.longitude), rainfall_mm: reportForm.rainfall_mm === '' ? null : Number(reportForm.rainfall_mm), river_level_m: reportForm.river_level_m === '' ? null : Number(reportForm.river_level_m) };
    try { const result = await api('/api/v1/observations', { method: 'POST', body }); setObservations((items) => [result.observation, ...items]); setReportForm({ location_name: '', county: '', latitude: '', longitude: '', rainfall_mm: '', river_level_m: '', notes: '' }); flash('Community observation saved as an unverified report. No risk score was assigned.'); }
    catch (err) { showError(err.message); }
    finally { setBusy(false); }
  }
  async function markRead(notification) {
    try { await api(`/api/v1/notifications/${notification.id}/read`, { method: 'POST' }); setNotifications((items) => items.map((item) => item.id === notification.id ? { ...item, read_at: new Date().toISOString() } : item)); }
    catch (err) { showError(err.message); }
  }
  async function updateEmailAlerts(value) {
    try { const result = await api('/api/v1/auth/notification-preferences', { method: 'PATCH', body: { email_alerts_enabled: value } }); setEmailAlerts(result.email_alerts_enabled); setNotificationPreferences(result); flash('Email warning preference updated.'); }
    catch (err) { showError(err.message); }
  }
  async function updatePhoneAlerts(value) {
    try {
      const result = await api('/api/v1/auth/notification-preferences', { method: 'PATCH', body: { phone_alerts_enabled: value } });
      setNotificationPreferences(result); flash('Phone warning preference updated. FLOOD GATE selects the available delivery service.');
    } catch (err) { showError(err.message); }
  }
  async function requestPhoneCode(event) {
    event?.preventDefault?.();
    try {
      await api('/api/v1/auth/phone-verification/request', { method: 'POST', body: { phone_number: phoneInput.trim() } });
      setPhoneChallengeSent(true); setPhoneCode(''); flash('Code accepted by the SMS provider. Delivery may take a short time.');
    } catch (err) { showError(err.message); }
  }
  async function confirmPhoneCode(event) {
    event.preventDefault();
    try {
      const result = await api('/api/v1/auth/phone-verification/confirm', { method: 'POST', body: { code: phoneCode.trim() } });
      setNotificationPreferences(result); setPhoneInput(result.phone_number || phoneInput); setPhoneChallengeSent(false); setPhoneEditing(false); setPhoneCode('');
      flash('Phone number verified. Choose the alert channels you want to enable.');
    } catch (err) { showError(err.message); }
  }
  async function loadAdmin() {
    if (!isMonitor) return;
    try {
      const [overview, adminAlerts, adminModels] = await Promise.all([api('/api/v1/admin/overview'), api('/api/v1/admin/alerts'), api('/api/v1/admin/models')]);
      setAdmin((value) => ({ ...value, overview, alerts: adminAlerts, models: adminModels }));
      if (isAdmin) {
        const [users, audit, deliveries, jobs, counties, countyAssignments] = await Promise.all([api('/api/v1/admin/users'), api('/api/v1/admin/audit-logs'), api('/api/v1/admin/notification-deliveries'), api('/api/v1/admin/training-jobs'), api('/api/v1/admin/kenya-counties'), api('/api/v1/admin/county-assignments')]);
        setAdmin((value) => ({ ...value, users, audit, deliveries, trainingJobs: jobs, countyNames: counties.counties || [], countyAssignments }));
      }
    } catch (err) { showError(err.message); }
  }

  async function loadGuestSettings() {
    try { setGuestSettings(await api('/api/v1/admin/access-settings')); }
    catch (err) { showError(err.message); }
  }

  async function saveGuestSettings(event) {
    event.preventDefault(); setBusy(true);
    try {
      const saved = await api('/api/v1/admin/access-settings', { method: 'PUT', body: guestSettings });
      setGuestSettings(saved);
      flash('Guest Explore access policy saved and recorded in the audit log.');
    } catch (err) { showError(err.message); }
    finally { setBusy(false); }
  }
  async function saveDraft(event) {
    event.preventDefault(); setBusy(true);
    try { const alert = await api('/api/v1/admin/alerts', { method: 'POST', body: draft }); setAdmin((value) => ({ ...value, alerts: [alert, ...value.alerts] })); setDraft({ area_label: '', severity: 'MODERATE', title: '', message: '', safety_action: '', information_source: '' }); flash('Warning saved as a draft. An administrator must approve it before publication.'); }
    catch (err) { showError(err.message); }
    finally { setBusy(false); }
  }
  async function approveAlert(alert) {
    try { const result = await api(`/api/v1/admin/alerts/${alert.id}/approve`, { method: 'POST' }); setAdmin((value) => ({ ...value, alerts: value.alerts.map((item) => item.id === alert.id ? result.alert : item) })); setAlerts((items) => [result.alert, ...items]); flash(`Warning approved. In-app notifications recorded for ${result.in_app_recipient_count} account(s).`); }
    catch (err) { showError(err.message); }
  }
  async function updateUserRole(target, role, is_active = target.is_active) {
    try { const updated = await api(`/api/v1/admin/users/${target.id}`, { method: 'PATCH', body: { role, is_active } }); setAdmin((value) => ({ ...value, users: value.users.map((item) => item.id === target.id ? updated : item), countyAssignments: role !== 'MONITORING_OFFICER' ? Object.fromEntries(Object.entries(value.countyAssignments || {}).filter(([id]) => id !== String(target.id))) : value.countyAssignments })); flash(`Account ${updated.email} updated.`); }
    catch (err) { showError(err.message); }
  }
  async function saveCountyAssignments(target, counties) {
    try {
      const result = await api(`/api/v1/admin/users/${target.id}/county-assignments`, { method: 'PUT', body: { counties } });
      setAdmin((value) => ({ ...value, countyAssignments: { ...value.countyAssignments, [String(target.id)]: result.counties } }));
      flash(`County access saved for ${target.full_name}.`);
    } catch (err) { showError(err.message); }
  }
  async function downloadCsv() {
    try {
      const response = await fetch(`${API}/api/v1/research/observations.csv`, { credentials: 'include', headers: { Authorization: `Bearer ${tokenRef.current}`, 'X-FG-Request': 'web' } });
      if (response.status === 401) throw new Error('Your session expired. Sign in again to export research data.');
      if (!response.ok) throw new Error('CSV export is limited to administrators and researchers.');
      const blob = await response.blob(); const href = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = href; link.download = 'flood-gate-observations.csv'; link.click(); URL.revokeObjectURL(href);
    } catch (err) { showError(err.message); }
  }

  async function downloadOperationsReport() {
    setReportBusy(true);
    try {
      const blob = await api('/api/v1/admin/reports/operations.pdf', { responseType: 'blob' });
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = `flood-gate-operations-${new Date().toISOString().slice(0, 10)}.pdf`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
      flash('PDF generated from current stored operations, provider, warning and model-governance records.');
    } catch (err) { showError(err.message); }
    finally { setReportBusy(false); }
  }

  async function loadResearch() {
    if (!['SUPER_ADMIN', 'ADMIN', 'RESEARCHER'].includes(user?.role)) return;
    try {
      const rows = await api('/api/v1/research/datasets'); setDatasets(rows);
      if (isAdmin) {
        const [jobs, versions] = await Promise.all([api('/api/v1/admin/training-jobs'), api('/api/v1/admin/models')]);
        setTrainingJobs(jobs); setModels(versions);
      }
    } catch (err) { showError(err.message); }
  }
  async function uploadDataset(event) {
    event.preventDefault();
    if (!datasetFile) { showError('Choose a CSV file first.'); return; }
    if (datasetFile.size > 20 * 1024 * 1024) { showError('The CSV upload limit is 20 MB.'); return; }
    setBusy(true);
    try {
      const body = new FormData(); body.append('file', datasetFile); body.append('provenance', JSON.stringify(provenance));
      const saved = await api('/api/v1/research/datasets', { method: 'POST', body });
      setDatasets((items) => [saved, ...items]); setDatasetFile(null); event.target.reset();
      flash(`Research dataset registered. SHA-256 ${saved.sha256.slice(0, 16)}…`);
    } catch (err) { showError(err.message); }
    finally { setBusy(false); }
  }
  async function queueTraining(dataset) {
    setBusy(true);
    try {
      const job = await api('/api/v1/admin/training-jobs', { method: 'POST', body: { dataset_id: dataset.id } });
      setTrainingJobs((items) => [job, ...items]); setDatasets((items) => items.map((item) => item.id === dataset.id ? { ...item, status: 'training' } : item));
      flash('Training job queued. The worker will return a research candidate with evaluation metrics.');
    } catch (err) { showError(err.message); }
    finally { setBusy(false); }
  }
  async function reviewModel(model, decision) {
    const notes = window.prompt('Write a review note with the evidence or reason for this decision (at least 15 characters).');
    if (!notes) return;
    try {
      const result = await api(`/api/v1/admin/models/${model.id}/review`, { method: 'POST', body: { decision, notes } });
      setModels((items) => items.map((item) => item.id === model.id ? { ...item, validation_status: result.validation_status } : item));
      flash(result.message);
    } catch (err) { showError(err.message); }
  }

  useEffect(() => { if (page === 'Administration') loadAdmin(); }, [page, user?.role]);
  useEffect(() => { if (page === 'Access Management' && user?.role === 'SUPER_ADMIN') loadGuestSettings(); }, [page, user?.role]);
  useEffect(() => { if (page === 'Research') loadResearch(); }, [page, user?.role]);
  useEffect(() => { if (token && isMonitor) loadAdmin(); }, [token, user?.role]);
  useEffect(() => {
    if (user && !administrationNav.some((item) => item.page === page)) {
      setPage('Home');
      setMenuOpen(false);
    }
  }, [user?.role, page]);

  async function uploadProfilePicture(file) {
    if (!file) return;
    const body = new FormData(); body.append('picture', file);
    try {
      await api('/api/v1/auth/profile-picture', { method: 'PUT', body });
      setUser(await api('/api/v1/auth/me'));
      flash('Profile picture updated.');
    } catch (err) { showError(err.message); }
  }

  async function saveProfile(event) {
    event.preventDefault();
    setProfileSaving(true);
    try {
      const updated = await api('/api/v1/auth/profile', {
        method: 'PATCH',
        body: {
          full_name: profileDraft.full_name.trim(),
          phone_number: profileDraft.phone_number.trim() || null,
        },
      });
      setUser(updated);
      flash(updated.phone_verified ? 'Profile updated.' : 'Profile updated. Verify the phone number before using SMS or WhatsApp alerts.');
    } catch (err) { showError(err.message); }
    finally { setProfileSaving(false); }
  }

  async function openIdentityReview(target) {
    setIdentityNotes(''); setIdentityBusy(true);
    try {
      const documents = await api(`/api/v1/admin/users/${target.id}/identity-documents`);
      setIdentityReview({ user: target, documents });
    } catch (err) { showError(err.message); }
    finally { setIdentityBusy(false); }
  }

  async function submitIdentityReview(status) {
    if (!identityReview) return;
    const selfieHasConsent = Boolean(identityReview.documents.selfie_image && identityReview.documents.selfie_consent_at);
    if (status === 'verified' && !selfieHasConsent) {
      showError('This submission has no consented selfie. Ask the account holder to submit updated identity evidence first.');
      return;
    }
    setIdentityBusy(true);
    try {
      const updated = await api(`/api/v1/admin/users/${identityReview.user.id}/identity-review`, {
        method: 'PATCH', body: { status, reviewer_notes: identityNotes }
      });
      setAdmin((value) => ({ ...value, users: value.users.map((item) => item.id === updated.id ? updated : item) }));
      setIdentityReview(null); setIdentityNotes('');
      flash(`Identity submission marked ${status}.`);
    } catch (err) { showError(err.message); }
    finally { setIdentityBusy(false); }
  }

  const highCount = alerts.filter((alert) => ['HIGH', 'VERY HIGH', 'EXTREME'].includes(alert.severity)).length;
  const unreadCount = notifications.filter((item) => !item.read_at).length;
  if (authChecking) return <div className="loading-screen" aria-label="Loading FLOOD GATE workspace"><img className="logo loading-logo" src="/brand/flood-gate-mark.svg" alt="FLOOD GATE" /><div className="loading-skeleton-shell"><span /><span /><span /></div><div className="loading-skeleton-grid"><span /><span /><span /></div></div>;
  if (!user || !token) {
    if (resetToken) return <AuthScreen notice={notice} resetToken={resetToken} onAuthenticated={setSession} theme={theme} setTheme={setTheme} />;
    return <><GuestExperience onRequestAuth={requestGuestAuth} theme={theme} setTheme={setTheme} />{guestAuthOpen && <AuthScreen modal initialMode={guestAuthMode} notice={guestAuthReason} onClose={() => setGuestAuthOpen(false)} onAuthenticated={finishGuestAuth} theme={theme} setTheme={setTheme} />}</>;
  }

  if (user.account_status && user.account_status !== 'active') return <AccountRestriction api={api} user={user} onUpdated={setUser} onSignOut={signOut} />;
  if (!user.profile_complete || page === 'Identity verification') return <AccountSetup user={user} api={api} theme={theme} setTheme={setTheme} isResubmission={user.profile_complete} onCancel={user.profile_complete ? () => setPage('My profile') : undefined} onComplete={(updated) => { setUser(updated); setPage(postSetupPageRef.current); postSetupPageRef.current = 'My profile'; flash(updated.role === 'SUPER_ADMIN' ? 'Profile complete. Your Super Admin role is verified; ID upload was not required.' : 'Identity evidence submitted. Administrator review is pending.'); }} />;
  if (!user.username) return <UsernameSetup api={api} user={user} onComplete={(updated) => { setUser(updated); setPage('Home'); flash(`You are now @${updated.username}.`); }} />;
  if (workspaceLoading) return <div className={`loading-screen theme-${theme}`} aria-label="Loading FLOOD GATE records"><img className="logo loading-logo" src="/brand/flood-gate-mark.svg" alt="FLOOD GATE" /><div className="loading-skeleton-shell"><span /><span /><span /></div><div className="loading-skeleton-grid"><span /><span /><span /></div></div>;

  let content;
  if (page === 'Home') content = <SocialHome api={api} user={user} flash={flash} showError={showError} onRequestAuth={requestGuestAuth} onUserUpdated={setUser} onDeactivate={deactivateAccount} onOpenWorkspace={(target = 'Dashboard') => setPage(target)} toolItems={administrationNav.filter((item) => !['Home', 'My profile'].includes(item.page))} />;
  else if (page === 'Community safety') content = user.role === 'SUPER_ADMIN'
    ? <CommunitySafety api={api} user={user} flash={flash} showError={showError} />
    : <section className="panel"><Empty title="Access denied" body="Community moderation is restricted to Super Admins." /></section>;
  else if (page === 'My profile') {
    const roleVerified = user.role === 'SUPER_ADMIN';
    content = <div className="profile-workspace"><div className="command-heading"><div><span className="command-eyebrow"><i /> ACCOUNT AND VERIFICATION</span><h1>My profile</h1><p>Update your contact details and account information.</p></div></div><section className="panel profile-id-card"><div className="profile-photo">{pictureUrl ? <img src={pictureUrl} alt={`${user.full_name} profile`} /> : <span>{user.full_name.slice(0, 1).toUpperCase()}</span>}</div><div className="profile-id-details"><span className="profile-card-kicker">FLOOD GATE ACCOUNT</span><h2 className="profile-name"><VerifiedName name={user.full_name} identityStatus={user.identity_status} /></h2><p>{user.email}</p><div className="profile-card-fields"><div><small>PHONE ALERT TARGET</small><b>{user.phone_number || 'Not added'}</b><span>{user.phone_verified ? 'Verified number' : 'Phone verification required before phone alerts'}</span>{!user.phone_verified && <button className="text-button" onClick={() => setPage('Alerts')}>Verify phone and manage warning preferences</button>}</div><div><small>IDENTITY STATUS</small><b className={`identity-status ${user.identity_status}`}>{roleVerified ? 'Verified by Super Admin role' : (user.identity_status || 'not submitted').replaceAll('_', ' ')}</b><span>{roleVerified ? 'Privileged platform role; document upload is waived.' : 'Identity documents are reviewed by an authorized administrator.'}</span></div></div></div><label className="profile-picture-change">{pictureUrl ? 'Change picture' : 'Add profile picture'}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => uploadProfilePicture(event.target.files?.[0])} /></label></section><section className="panel profile-edit-panel"><div className="section-heading compact"><div><h3>Edit profile</h3><p>Changes save to your account immediately. Changing your phone number turns off phone warning consent until you verify it again.</p></div></div><form className="form-grid profile-edit-form" onSubmit={saveProfile}><label className="field">Full name<input type="text" minLength="2" maxLength="160" autoComplete="name" required value={profileDraft.full_name} onChange={(event) => setProfileDraft((draft) => ({ ...draft, full_name: event.target.value }))} /></label><label className="field">Phone number<input type="tel" inputMode="tel" autoComplete="tel" placeholder="+254712345678" pattern="\+[1-9][0-9]{7,14}" value={profileDraft.phone_number} onChange={(event) => setProfileDraft((draft) => ({ ...draft, phone_number: event.target.value }))} /><small>Use international format. Leave blank to remove the saved number.</small></label><p className="muted full-span">Email address: {user.email}. Email changes require a separate address verification flow.</p><button className="primary form-submit" disabled={profileSaving || profileDraft.full_name.trim().length < 2}>{profileSaving ? 'Saving…' : 'Save profile changes'}</button></form></section>{!roleVerified && <section className="panel profile-deactivation"><div><h3>Deactivate account</h3><p>Your profile and posts will be hidden. You can sign in later and reactivate the same account.</p></div><button className="danger-button" onClick={deactivateAccount}>Deactivate my account</button></section>}{!roleVerified && <section className="panel profile-security-note"><LockKeyhole size={17} /><p>Your national ID number and document images are kept in a separate encrypted record and are not included in this profile view. Contact an administrator if you need to replace submitted identity documents.</p></section>}</div>;
  } else if (page === 'Dashboard' && portalKey === 'public') {
    const latestDischarge = riverDischarge?.series?.at(-1)?.discharge_m3s;
    const current = weather?.current || {};
    content = <div className="command-dashboard">
      <div className="command-heading">
        <div><span className="command-eyebrow"><i /> PUBLIC FLOOD WATCH</span><h1>Your flood watch</h1><p>Follow locations, check sourced weather, and keep approved warnings close.</p></div>
        <div className="command-actions"><button className="secondary" onClick={loadWorkspace}><RefreshCw size={15} /> Refresh records</button><button className="primary" onClick={() => setPage('Locations')}><Plus size={16} /> Add location</button></div>
      </div>
      <div className="command-metrics">
        <Stat icon={MapPin} label="Monitored locations" value={locations.length} foot="Private saved locations" />
        <Stat icon={CloudRain} label="Current rainfall" value={current.precipitation != null ? `${display(current.precipitation)} mm` : 'Unavailable'} foot={weather?.provider || 'No provider forecast'} />
        <Stat icon={Waves} label="Modelled river discharge" value={latestDischarge != null ? `${display(latestDischarge)} m³/s` : 'Unavailable'} foot={riverDischarge?.model || 'No stored GloFAS series'} />
        <Stat icon={ShieldAlert} label="Approved warnings" value={alerts.length} foot={`${highCount} high severity`} />
      </div>
      <div className="command-grid">
        <section className="panel command-map-panel">
          <div className="command-panel-head"><div><small>GEOGRAPHICAL MONITORING</small><h2>Kenya climate map</h2><p>County rain and temperature are provider model readings; markers show your saved locations.</p></div><span className="site-count"><span /> {locations.length} {locations.length === 1 ? 'site' : 'sites'}</span></div>
          <MapView api={api} locations={locations} selected={selectedLocation?.id} onSelect={setSelectedId} alerts={alerts} />
          <div className="map-caption"><span><i className="legend-location" /> Saved monitoring location</span><span><i className="legend-warning" /> Approved warning areas are listed separately</span><small>Flood-risk polygons and station measurements are unavailable until sourced datasets are connected.</small></div>
        </section>
        <aside className="command-rail">
          <section className="panel current-conditions">
            <div className="command-panel-head compact"><div><small>SELECTED MONITORING SITE</small><h2>{selectedLocation?.name || 'No site selected'}</h2></div>{selectedLocation && <button className="icon-button" title="Refresh forecast" onClick={refreshWeather} disabled={busy}><RefreshCw size={16} /></button>}</div>
            {selectedLocation ? <>
              <div className="site-location">{[selectedLocation.locality, selectedLocation.sub_county, selectedLocation.county].filter(Boolean).join(', ') || 'Saved coordinates'}<span>{selectedLocation.latitude.toFixed(4)}, {selectedLocation.longitude.toFixed(4)}</span></div>
              <select className="command-site-select" aria-label="Selected monitoring location" value={selectedLocation.id} onChange={(event) => setSelectedId(Number(event.target.value))}>{locations.map((location) => <option value={location.id} key={location.id}>{location.name}</option>)}</select>
              <div className="condition-grid"><div><small>Precipitation</small><b>{current.precipitation != null ? `${display(current.precipitation)} mm` : '—'}</b></div><div><small>Temperature</small><b>{current.temperature_2m != null ? `${display(current.temperature_2m)} °C` : '—'}</b></div><div><small>Humidity</small><b>{current.relative_humidity_2m != null ? `${display(current.relative_humidity_2m)}%` : '—'}</b></div></div>
              <div className="provider-state"><span className={`freshness ${weather?.status || 'unavailable'}`}>{weather?.status || 'unavailable'}</span><span>{weather?.provider || 'Weather provider'}</span><small>Retrieved {formatDate(weather?.retrieved_at)}</small></div>
              {!weather?.current && <button className="secondary full" onClick={refreshWeather} disabled={busy}><RefreshCw size={15} /> Request provider forecast</button>}
            </> : <Empty title="Choose a monitoring site" body="Save a location first to retrieve current conditions." action={<button className="primary" onClick={() => setPage('Locations')}>Add location</button>} />}
          </section>
          <section className="panel command-alerts"><div className="command-panel-head compact"><div><small>PUBLIC INFORMATION</small><h2>Approved warnings</h2></div><button className="text-button" onClick={() => setPage('Alerts')}>View all</button></div>{alerts.length ? alerts.slice(0, 3).map((alert) => <AlertRow key={alert.id} alert={alert} />) : <p className="muted">No active approved warnings are listed.</p>}</section>
        </aside>
      </div>
      <div className="command-charts">
        <section className="panel"><div className="command-panel-head compact"><div><small>HOURLY FORECAST</small><h2>{selectedLocation?.name || 'Rainfall forecast'}</h2><p>Provider model output · precipitation and probability</p></div><button className="text-button" onClick={() => setPage('Weather')}>Details</button></div>{weather?.hourly?.length ? <><div className="source-line"><span className={`freshness ${weather.status}`}>{weather.status}</span><span>{weather.provider || 'Provider'}</span></div><WeatherChart rows={weather.hourly.slice(0, 48)} /></> : <Empty title="Forecast unavailable" body={selectedLocation ? 'Refresh this location to request hourly provider data.' : 'Add a monitoring location to request a forecast.'} />}</section>
        <section className="panel"><div className="command-panel-head compact"><div><small>RIVER OUTLOOK</small><h2>Modelled discharge</h2><p>GloFAS forecast grid · not a river gauge measurement</p></div><button className="text-button" onClick={() => setPage('Weather')}>Details</button></div>{riverDischarge?.series?.length ? <><div className="source-line"><span className={`freshness ${riverDischarge.status}`}>{riverDischarge.status}</span><span>{riverDischarge.model || riverDischarge.provider}</span><span>Retrieved {formatDate(riverDischarge.retrieved_at)}</span></div><RiverDischargeChart rows={riverDischarge.series.slice(-30)} /><p className="command-data-note">Grid cell {riverDischarge.model_coordinates?.latitude?.toFixed?.(3)}, {riverDischarge.model_coordinates?.longitude?.toFixed?.(3)} · discharge in m³/s</p></> : <Empty title="No river forecast stored" body={selectedLocation ? riverDischarge?.message || 'No modelled discharge series is available for this location.' : 'Add a monitoring location first.'} />}</section>
      </div>
      <section className="agri-dashboard-links"><div><small>FARMER TOOLS</small><h2>Agriculture & livestock</h2><p>Keep farm records and request reviewed crop, animal or farming support.</p></div><div className="agri-dashboard-cards"><button className="agri-dashboard-card" onClick={() => setPage('My farms')}><span className="agri-shortcut-icon"><MapPin size={18} /></span><span><b>Farm map & records</b><small>Map boundaries, upload photos and save farm details</small></span><Plus size={15} /></button><button className="agri-dashboard-card" onClick={() => setPage('Crop Scanner')}><span className="agri-shortcut-icon"><Leaf size={18} /></span><span><b>Crop disease scanner</b><small>Capture a crop photo for preliminary screening</small></span><Plus size={15} /></button><button className="agri-dashboard-card" onClick={() => setPage('Livestock Health')}><span className="agri-shortcut-icon animal"><Activity size={18} /></span><span><b>Livestock health</b><small>Record symptoms, animals and care history</small></span><Plus size={15} /></button><button className="agri-dashboard-card" onClick={() => setPage('Farm Predictions')}><span className="agri-shortcut-icon prediction"><Gauge size={18} /></span><span><b>Farm predictions</b><small>Request estimates when a reviewed model is available</small></span><Plus size={15} /></button></div></section>
      <div className="command-footnote"><ShieldAlert size={15} /><span>No validated operational flood-risk model is deployed. The dashboard reports sourced weather, modelled discharge, and approved warnings without deriving a flood-risk score.</span></div>
    </div>;
  } else if (page === 'Dashboard' && portalKey === 'operations') {
    const providerStates = admin.overview?.provider_states || [];
    const activeWarnings = admin.alerts.filter((item) => item.state === 'active');
    content = <div className="portal-dashboard operations-dashboard">
      <div className="command-heading"><div><span className="command-eyebrow"><i /> OPERATIONS PORTAL</span><h1>Command centre</h1><p>Review incoming field reports, provider health and approved warnings.</p></div><button className="secondary" onClick={loadAdmin}><RefreshCw size={15} /> Refresh operations</button></div>
      <div className="command-metrics">
        <Stat icon={MapPin} label="Monitored locations" value={admin.overview?.monitored_locations ?? '—'} foot="Active account subscriptions" />
        <Stat icon={Waves} label="Recent reports" value={observations.length} foot="County scoped · human review tracked" />
        <Stat icon={ShieldAlert} label="Approved warnings" value={admin.overview?.active_warnings ?? '—'} foot="Currently active" />
        <Stat icon={Gauge} label="Flood-event model" value="Not trained" foot={admin.overview?.prediction_engine || 'No validated flood-event model deployed'} />
      </div>
      <div className="command-grid">
        <section className="panel command-map-panel"><div className="command-panel-head"><div><small>GEOGRAPHIC REPORTS</small><h2>Recent community reports</h2><p>Markers show user submissions and are not verified incidents.</p></div><button className="text-button" onClick={() => setPage('Community reports')}>Review feed</button></div>
          <MapView api={api} locations={observations} markerKind="report" alerts={alerts} />
          <div className="map-caption"><span><i className="legend-report" /> Community submissions</span><small>Human review status is tracked separately. These are not gauge measurements or a flood-risk classification.</small></div>
        </section>
        <aside className="command-rail">
          <section className="panel"><div className="command-panel-head compact"><div><small>DATA PIPELINES</small><h2>Provider health</h2></div><span className="site-count">{providerStates.length} tracked</span></div>
            {providerStates.length ? providerStates.map((provider) => <article className="provider-row" key={provider.name}><span className={`health-dot ${provider.state === 'healthy' ? 'healthy' : provider.state === 'degraded' ? 'degraded' : 'unavailable'}`} /><div><b>{provider.name}</b><small>{provider.state} · last success {formatDate(provider.last_success_at)}</small>{provider.last_error && <small className="provider-error">{provider.last_error}</small>}</div></article>) : <p className="muted">No provider health records have been reported.</p>}
          </section>
          <section className="panel command-alerts"><div className="command-panel-head compact"><div><small>PUBLIC SAFETY</small><h2>Active warnings</h2></div><button className="text-button" onClick={() => setPage('Administration')}>Open console</button></div>{activeWarnings.length ? activeWarnings.slice(0, 4).map((alert) => <AlertRow key={alert.id} alert={alert} />) : <p className="muted">No active approved warnings.</p>}</section>
        </aside>
      </div>
      <div className="command-footnote"><ShieldAlert size={15} /><span>Community reports have a recorded human review status, but remain community submissions rather than gauge readings or flood predictions. No validated operational prediction model is deployed.</span></div>
    </div>;
  } else if (page === 'Dashboard' && portalKey === 'administration') {
    const overview = admin.overview;
    const providerStates = overview?.provider_states || [];
    const modelRows = overview?.models || [];
    content = <div className="portal-dashboard admin-dashboard">
      <div className="command-heading"><div><span className="command-eyebrow"><i /> {user.role === 'SUPER_ADMIN' ? 'SUPER ADMIN PORTAL' : 'ADMINISTRATION PORTAL'}</span><h1>{user.role === 'SUPER_ADMIN' ? 'National system command centre' : 'System administration'}</h1><p>Account, provider, warning and model-governance status from the shared FLOOD GATE backend.</p></div><button className="secondary" onClick={loadAdmin}><RefreshCw size={15} /> Refresh system status</button></div>
      <div className="command-metrics">
        <Stat icon={Users} label="Registered users" value={overview?.users ?? '—'} foot={`${overview?.active_users ?? '—'} active accounts`} />
        <Stat icon={MapPin} label="Monitored locations" value={overview?.monitored_locations ?? '—'} foot="Active user subscriptions" />
        <Stat icon={ShieldAlert} label="Active warnings" value={overview?.active_warnings ?? '—'} foot="Approved and currently active" />
        <Stat icon={Gauge} label="Queued training jobs" value={overview?.queued_training_jobs ?? '—'} foot="Research jobs awaiting workers" />
      </div>
      <section className="panel command-map-panel admin-national-map"><div className="command-panel-head"><div><small>NATIONAL GEOGRAPHIC MONITORING</small><h2>Kenya climate and satellite map</h2><p>Latest county forecasts and NASA published imagery are available to administration.</p></div></div><MapView api={api} locations={[]} alerts={alerts} /></section>
      <div className="admin-overview-grid">
        <section className="panel"><div className="command-panel-head compact"><div><small>INTEGRATION STATUS</small><h2>System health</h2></div><span className="site-count">{providerStates.length} providers</span></div>
          {providerStates.length ? providerStates.map((provider) => <article className="provider-row" key={provider.name}><span className={`health-dot ${provider.state === 'healthy' ? 'healthy' : provider.state === 'degraded' ? 'degraded' : 'unavailable'}`} /><div><b>{provider.name}</b><small>{provider.state} · last success {formatDate(provider.last_success_at)}</small>{provider.last_error && <small className="provider-error">{provider.last_error}</small>}</div></article>) : <p className="muted">No provider health records have been reported.</p>}
          <div className="model-status-callout"><b>Flood-event model</b><span>{overview?.prediction_engine || 'No validated flood-event model deployed'}</span><small>Research candidates are not used to issue operational warnings.</small></div>
        </section>
        <section className="panel"><div className="command-panel-head compact"><div><small>MODEL GOVERNANCE</small><h2>Recent model versions</h2></div><button className="text-button" onClick={() => setPage('Research')}>Open AI workspace</button></div>
          {modelRows.length ? modelRows.slice(0, 5).map((model) => <article className="model-status-row" key={model.id}><div><b>{model.version}</b><small>{model.algorithm.replaceAll('_', ' ')} · {formatDate(model.created_at)}</small></div><span className={`state-tag ${model.validation_status}`}>{model.validation_status.replaceAll('_', ' ')}</span></article>) : <p className="muted">No model versions have been registered.</p>}
        </section>
      </div>
      <section className="panel"><div className="command-panel-head compact"><div><small>WARNING GOVERNANCE</small><h2>Latest warning records</h2></div><button className="text-button" onClick={() => setPage('Administration')}>Manage warnings</button></div>
        {admin.alerts.length ? admin.alerts.slice(0, 6).map((alert) => <article className="admin-alert" key={alert.id}><div><span className={`state-tag ${alert.state}`}>{alert.state}</span><b>{alert.title}</b><small>{alert.area_label} · {alert.severity} · {formatDate(alert.created_at)}</small></div></article>) : <p className="muted">No warning records.</p>}
      </section>
      {isAdmin && <section className="panel"><div className="command-panel-head compact"><div><small>SECURITY AUDIT</small><h2>Recent administrative activity</h2></div><button className="text-button" onClick={() => setPage('Administration')}>Open audit log</button></div>{admin.audit.length ? admin.audit.slice(0, 6).map((row) => <div className="audit-row" key={row.id}><b>{row.action}</b><span>{row.resource_type} {row.resource_id || ''}</span><small>{formatDate(row.created_at)}</small></div>) : <p className="muted">No audit activity is available.</p>}</section>}
    </div>;
  } else if (page === 'Locations') content = <>
    <SectionHeading eyebrow="LOCATION SUBSCRIPTIONS" title="Monitor places that matter" detail="Saved locations are private to your account and can be refreshed independently." />
    <div className="two-col locations-layout"><section className="panel"><h3>Add a monitoring location</h3><p className="muted">Tap Detect and fill from GPS or select a point on the map. FLOOD GATE fills the coordinates, Kenya county and available town or sub-county details for you. Your browser asks permission when you tap Detect.</p>
      <form className="search-row" onSubmit={searchLocations}><input value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Search a town or locality" minLength="3" /><button className="secondary" disabled={busy}>Search</button></form>
      {searchResults.map((result, index) => <button className="search-result" key={`${result.latitude}-${index}`} onClick={() => setLocationForm((old) => ({ ...old, name: result.locality || result.display_name.split(',')[0], county: result.county || '', sub_county: result.sub_county || '', locality: result.locality || '', country_code: result.country_code || 'KE', latitude: result.latitude, longitude: result.longitude }))}><MapPin size={16} /><span>{result.display_name}<small>{result.latitude.toFixed(5)}, {result.longitude.toFixed(5)} · {result.attribution}</small></span></button>)}
      <div className="map-picker"><MapView api={api} locations={locations} selected={selectedId} onSelect={setSelectedId} onPick={(lat, lon) => pickCoordinates(lat, lon)} center={locationForm.latitude ? [Number(locationForm.latitude), Number(locationForm.longitude)] : undefined} alerts={alerts} /><span className="map-hint">Click the map to set coordinates · county climate and NASA imagery available</span></div>
      <div className="button-row"><button className="secondary" type="button" onClick={() => useGps('location')}><LocateFixed size={15} /> Detect and fill from GPS</button><span className="muted">Browser permission is requested when you tap this button.</span></div>
      <p className="muted location-provider-note">FLOOD GATE sends the selected coordinates to its location provider to fill available locality details. Lookup requests are cached and rate-limited.</p>
      <form className="form-grid" onSubmit={saveLocation}>
        <Field label="Location name" value={locationForm.name} onChange={(value) => setLocationForm({ ...locationForm, name: value })} required />
        <Field label="Country code" value={locationForm.country_code} onChange={(value) => setLocationForm({ ...locationForm, country_code: value.toUpperCase() })} required />
        <Field label="County / region" value={locationForm.county} onChange={(value) => setLocationForm({ ...locationForm, county: value })} />
        <Field label="Sub-county" value={locationForm.sub_county} onChange={(value) => setLocationForm({ ...locationForm, sub_county: value })} />
        <Field label="Town / locality" value={locationForm.locality} onChange={(value) => setLocationForm({ ...locationForm, locality: value })} />
        <Field label="Latitude" type="number" step="any" min="-90" max="90" value={locationForm.latitude} onChange={(value) => setLocationForm({ ...locationForm, latitude: value })} required />
        <Field label="Longitude" type="number" step="any" min="-180" max="180" value={locationForm.longitude} onChange={(value) => setLocationForm({ ...locationForm, longitude: value })} required />
        <button className="primary form-submit" disabled={busy}>Save location</button>
      </form>
    </section><section className="panel"><h3>Your locations</h3>{locations.length ? locations.map((location) => <article className={`location-card ${selectedLocation?.id === location.id ? 'selected' : ''}`} key={location.id}>
      <button className="location-main" onClick={() => { setSelectedId(location.id); setPage('Weather'); }}><div className="location-pin"><MapPin size={18} /></div><div><b>{location.name}</b><small>{[location.locality, location.sub_county, location.county].filter(Boolean).join(', ') || 'No locality details'}<br />{location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}</small></div></button>
      <button className="icon-button danger" title={`Remove ${location.name}`} onClick={() => removeLocation(location)}><Trash2 size={15} /></button>
    </article>) : <p className="muted">No locations saved.</p>}</section></div>
  </>;
  else if (page === 'Weather') content = <>
    <SectionHeading eyebrow="ENVIRONMENTAL DATA" title="Weather provider forecasts" detail="Forecast model readings are refreshed automatically; they are not rain-gauge or river-station measurements." right={locations.length > 0 && <select className="select" value={selectedLocation?.id || ''} onChange={(event) => setSelectedId(Number(event.target.value))}>{locations.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select>} />
    {selectedLocation ? <><div className="stats-grid weather-stats"><Stat icon={CloudRain} label="Current precipitation" value={weather?.current?.precipitation != null ? `${weather.current.precipitation} mm` : 'Unavailable'} foot="Provider model output" /><Stat icon={Droplets} label="Relative humidity" value={weather?.current?.relative_humidity_2m != null ? `${weather.current.relative_humidity_2m}%` : 'Unavailable'} foot="Current model value" /><Stat icon={Activity} label="Temperature" value={weather?.current?.temperature_2m != null ? `${weather.current.temperature_2m} °C` : 'Unavailable'} foot="Current model value" /><Stat icon={Gauge} label="Wind speed" value={weather?.current?.wind_speed_10m != null ? `${weather.current.wind_speed_10m} km/h` : 'Unavailable'} foot="Current model value" /></div>
      <section className="panel"><SectionHeading eyebrow={weather?.provider || 'WEATHER'} title={`${selectedLocation.name} forecast`} detail={weather?.attribution || 'No stored provider forecast is available.'} right={<button className="primary" onClick={refreshWeather} disabled={busy}><RefreshCw size={15} /> Refresh provider data</button>} />
        {weather?.hourly?.length ? <><div className="source-line"><span className={`freshness ${weather.status}`}>{weather.status || 'fresh'}</span><span>Retrieved {formatDate(weather.retrieved_at)}</span><span>Forecast valid from {formatDate(weather.valid_at)}</span></div><WeatherChart rows={weather.hourly.slice(0, 72)} /><div className="table-wrap"><table><thead><tr><th>Valid at</th><th>Precipitation (mm)</th><th>Probability (%)</th><th>Temperature (°C)</th><th>Humidity (%)</th></tr></thead><tbody>{weather.hourly.slice(0, 24).map((row, index) => <tr key={`${row.valid_at}-${index}`}><td>{formatDate(row.valid_at)}</td><td>{display(row.precipitation_mm)}</td><td>{display(row.precipitation_probability)}</td><td>{display(row.temperature_c)}</td><td>{display(row.relative_humidity_pct)}</td></tr>)}</tbody></table></div><p className="notice-line"><ShieldAlert size={16} /> {weather.warning || 'Forecast model values are not local gauge observations and do not constitute flood warnings.'}</p></> : <Empty title="Provider data unavailable" body={weather?.message || 'The page will request and refresh stored provider data automatically.'} action={<button className="secondary" onClick={refreshWeather} disabled={busy}><RefreshCw size={15} /> Try provider refresh</button>} />}
      </section><section className="panel"><SectionHeading eyebrow="RIVER DISCHARGE MODEL" title="Daily GloFAS series" detail="Modelled discharge context; it does not report river stage or a local gauge reading." right={<button className="secondary" onClick={refreshRiverDischarge} disabled={busy}><RefreshCw size={15} /> Refresh river model</button>} />
        {riverDischarge?.series?.length ? <><div className="source-line"><span className={`freshness ${riverDischarge.status}`}>{riverDischarge.status || 'fresh'}</span><span>{riverDischarge.model || riverDischarge.provider}</span><span>Retrieved {formatDate(riverDischarge.retrieved_at)}</span>{riverDischarge.model_coordinates?.latitude != null && <span>Model cell {riverDischarge.model_coordinates.latitude.toFixed(3)}, {riverDischarge.model_coordinates.longitude.toFixed(3)}</span>}</div><RiverDischargeChart rows={riverDischarge.series} /><div className="table-wrap"><table><thead><tr><th>Valid date (GMT)</th><th>Modelled discharge (m³/s)</th></tr></thead><tbody>{riverDischarge.series.slice(0, 14).map((row) => <tr key={row.valid_date}><td>{row.valid_date}</td><td>{display(row.discharge_m3s)}</td></tr>)}</tbody></table></div><p className="notice-line"><ShieldAlert size={16} /> {riverDischarge.warning}</p></> : <Empty title="No stored river-discharge model" body={riverDischarge?.message || 'The scheduled refresh will update this reading when a worker is online.'} action={<button className="secondary" onClick={refreshRiverDischarge} disabled={busy}><RefreshCw size={15} /> Fetch river model series</button>} />}
      </section></> : <section className="panel"><Empty title="No monitoring location selected" body="You can still browse current forecast readings for all 47 counties below." action={<button className="secondary" onClick={() => setPage('Locations')}>Add a personal monitoring location</button>} /></section>}
    <section className="panel county-readings-panel"><SectionHeading eyebrow="KENYA COUNTY OUTLOOK" title="Current readings across counties" detail="Choose a county to inspect its representative forecast point. Readings auto-refresh every 15 minutes while this page is open." right={<button className="secondary" onClick={refreshCountyReadings} disabled={countyReadingsBusy}><RefreshCw size={15} /> Refresh all counties</button>} />
      {countyReadingsError && <p className="county-readings-error">{countyReadingsError}</p>}
      {countyReadings?.counties?.length ? <>
        <div className="county-readings-toolbar"><label className="field"><span>Selected county</span><select className="select" value={selectedCountyName} onChange={(event) => setSelectedCountyName(event.target.value)}>{countyReadings.counties.map((item) => <option value={item.county} key={item.county}>{item.county} County</option>)}</select></label><div className="county-readings-meta"><span>{countyReadings.provider}</span><span>Updated {formatDate(countyReadings.retrieved_at)}</span></div></div>
        {(() => { const selectedCounty = countyReadings.counties.find((item) => item.county === selectedCountyName); return selectedCounty ? <div className="county-reading-focus"><div><small>SELECTED COUNTY</small><b>{selectedCounty.county} County</b><span>Forecast point {selectedCounty.latitude.toFixed(3)}, {selectedCounty.longitude.toFixed(3)}</span></div><div><small>NOW · RAIN</small><b>{display(selectedCounty.current.precipitation_mm)} mm</b></div><div><small>NEXT 24 HOURS</small><b>{display(selectedCounty.next_24h_precipitation_mm)} mm</b></div><button className="text-button" onClick={async () => {
          const existing = locations.find((item) => String(item.county || '').toLowerCase() === selectedCounty.county.toLowerCase());
          if (existing) { setSelectedId(existing.id); flash(`${selectedCounty.county} monitoring location selected.`); return; }
          setBusy(true);
          try {
            const created = await api('/api/v1/locations', { method: 'POST', body: { name: `${selectedCounty.county} County forecast point`, country_code: 'KE', county: selectedCounty.county, latitude: selectedCounty.latitude, longitude: selectedCounty.longitude } });
            setLocations((items) => [created, ...items]); setSelectedId(created.id); flash(`${selectedCounty.county} forecast point added to your monitoring locations.`);
          } catch (reason) { showError(reason.message); }
          finally { setBusy(false); }
        }} disabled={busy}><MapPin size={14} /> Use this county as my monitoring point</button></div> : null; })()}
        <div className="table-wrap"><table><thead><tr><th>County</th><th>Current rain (mm)</th><th>Temp (°C)</th><th>Humidity (%)</th><th>Next 24h rain (mm)</th><th>Rain chance max</th></tr></thead><tbody>{countyReadings.counties.map((item) => <tr className={item.county === selectedCountyName ? 'county-reading-selected' : ''} key={item.county}><td><button className="county-row-select" aria-pressed={item.county === selectedCountyName} onClick={() => setSelectedCountyName(item.county)}>{item.county}</button></td><td>{display(item.current.precipitation_mm)}</td><td>{display(item.current.temperature_c)}</td><td>{display(item.current.relative_humidity_pct)}</td><td>{display(item.next_24h_precipitation_mm)}</td><td>{display(item.max_precipitation_probability_pct)}%</td></tr>)}</tbody></table></div>
        <p className="notice-line"><ShieldAlert size={16} /> {countyReadings.warning}</p>
      </> : countyReadingsBusy ? <div className="county-loading-skeleton" aria-label="Loading county forecast readings"><span /><span /><span /><span /><span /><span /></div> : <Empty title="County readings not loaded" body={countyReadingsError || 'Refresh to request provider readings for all 47 counties.'} action={<button className="secondary" onClick={refreshCountyReadings}><RefreshCw size={15} /> Load county readings</button>} />}
    </section>
  </>;
  else if (page === 'Community reports') content = <>
    <SectionHeading eyebrow="FIELD INFORMATION" title="Community observations" detail="Reports are stored as user-submitted information and are not treated as verified station measurements or predictions." />
    <div className="two-col"><section className="panel"><h3>Submit a report</h3><div className="button-row"><button className="secondary" onClick={() => useGps()}><LocateFixed size={15} /> Fill from GPS</button></div>
      <form className="form-grid" onSubmit={saveObservation}><Field label="Location name" value={reportForm.location_name} onChange={(value) => setReportForm({ ...reportForm, location_name: value })} required /><Field label="County / region" value={reportForm.county} onChange={(value) => setReportForm({ ...reportForm, county: value })} required /><Field label="Latitude" type="number" step="any" value={reportForm.latitude} onChange={(value) => setReportForm({ ...reportForm, latitude: value })} required /><Field label="Longitude" type="number" step="any" value={reportForm.longitude} onChange={(value) => setReportForm({ ...reportForm, longitude: value })} required /><Field label="Reported rainfall (mm)" type="number" min="0" step="any" value={reportForm.rainfall_mm} onChange={(value) => setReportForm({ ...reportForm, rainfall_mm: value })} /><Field label="Reported river level (m)" type="number" min="0" step="any" value={reportForm.river_level_m} onChange={(value) => setReportForm({ ...reportForm, river_level_m: value })} /><label className="field full-span">Notes<textarea rows="3" maxLength="3000" value={reportForm.notes} onChange={(event) => setReportForm({ ...reportForm, notes: event.target.value })} /></label><button className="primary form-submit" disabled={busy}>Submit observation</button></form>
    </section><section className="panel"><h3>Recent reports</h3>{observations.length ? observations.map((item) => <article className="report-card" key={item.id}><div className="report-icon"><Waves size={17} /></div><div><b>{item.location_name}, {item.county}</b><small>{formatDate(item.observed_at)} · User submitted · {item.source} · Review: {item.review_status || 'pending'}</small><p>{item.rainfall_mm != null ? `${item.rainfall_mm} mm reported rainfall` : 'No rainfall value'}{item.river_level_m != null ? ` · ${item.river_level_m} m reported river level` : ''}</p>{item.notes && <p>{item.notes}</p>}</div></article>) : <p className="muted">No reports saved to this account.</p>}</section></div>
    {(user.role === 'ADMIN' || user.role === 'SUPER_ADMIN') && <CommunityReportReview api={api} flash={flash} showError={showError} />}
  </>;
  else if (page === 'My farms') content = <FarmWorkspace
    api={api}
    farms={farms}
    onMonitorFarm={monitorFarmWeather}
    onFarmCreated={(farm) => setFarms((items) => [farm, ...items])}
    onFarmUpdated={(updated) => setFarms((items) => items.map((farm) => farm.id === updated.id ? updated : farm))}
    onFarmDeleted={(deleted) => setFarms((items) => items.filter((farm) => farm.id !== deleted.id))}
    busy={busy}
    flash={flash}
    showError={showError}
  />;
  else if (page === 'Alerts') content = <>
    <SectionHeading eyebrow="WARNING CENTRE" title="Approved warnings and notifications" detail="Warnings are public only after authorized administrator approval. Email is sent only to verified accounts that opt in." />
    <section className="panel"><div className="section-heading compact"><div><h3>Alert preferences</h3><p>In-app approved warnings are recorded for active monitoring subscriptions.</p></div></div>
      <div className="button-row"><label className="switch-label"><input type="checkbox" checked={emailAlerts} disabled={!user.is_verified || !notificationPreferences.channels_available.email} onChange={(event) => updateEmailAlerts(event.target.checked)} /> Email warnings</label>
        <label className="switch-label"><input type="checkbox" checked={notificationPreferences.phone_alerts_enabled} disabled={!notificationPreferences.phone_alerts_enabled && (!notificationPreferences.phone_verified || (!notificationPreferences.channels_available.sms && !notificationPreferences.channels_available.whatsapp))} onChange={(event) => updatePhoneAlerts(event.target.checked)} /> Phone warnings</label></div>
      <p className="muted">Phone route selected by FLOOD GATE: {notificationPreferences.phone_delivery_channel === 'sms' ? 'Mobile Sasa SMS' : notificationPreferences.phone_delivery_channel === 'whatsapp' ? 'WhatsApp' : 'No phone provider is currently enabled'}. SMS availability: {notificationPreferences.channels_available.sms ? 'Mobile Sasa configured' : 'Mobile Sasa not enabled'} · WhatsApp: {notificationPreferences.channels_available.whatsapp ? 'configured' : 'unavailable'}. Provider acceptance is not proof that a message reached a device or inbox.</p>
      {notificationPreferences.phone_verified && !phoneEditing ? <div className="button-row"><p className="muted">Verified phone: {notificationPreferences.phone_number}</p><button className="text-button" type="button" onClick={() => { setPhoneEditing(true); setPhoneChallengeSent(false); }}>Change number</button></div> : <form className="form-grid" onSubmit={phoneChallengeSent ? confirmPhoneCode : requestPhoneCode}>
        {!phoneChallengeSent ? <><Field label="Phone number in international format (for example +254...)" type="tel" value={phoneInput} onChange={setPhoneInput} required /><button className="secondary form-submit" disabled={!notificationPreferences.channels_available.sms}>Send SMS verification code</button>{!notificationPreferences.channels_available.sms && <p className="muted full-span">Phone verification needs an administrator to enable Mobile Sasa in API Management.</p>}</> : <><Field label="Six digit verification code" inputMode="numeric" value={phoneCode} onChange={setPhoneCode} required /><button className="secondary form-submit" disabled={phoneCode.length !== 6}>Verify phone number</button><button className="text-button" type="button" onClick={requestPhoneCode}>Send a new code</button></>}
        {phoneEditing && <button className="text-button" type="button" onClick={() => { setPhoneEditing(false); setPhoneChallengeSent(false); setPhoneInput(notificationPreferences.phone_number || ''); }}>Cancel phone change</button>}
      </form>}
    </section>
    <div className="two-col"><section className="panel"><h3>Active public warnings</h3>{alerts.length ? alerts.map((alert) => <AlertRow key={alert.id} alert={alert} expanded />) : <p className="muted">No active approved warnings are listed.</p>}</section><section className="panel"><h3>Your in-app notifications <span className="count-badge">{unreadCount} unread</span></h3>{notifications.length ? notifications.map((item) => <article className={`notification ${item.read_at ? 'read' : ''}`} key={item.id}><div><b>{item.title}</b><small>{formatDate(item.created_at)}</small><p>{item.message}</p></div>{!item.read_at && <button className="text-button" onClick={() => markRead(item)}>Mark read</button>}</article>) : <p className="muted">No notifications.</p>}</section></div>
  </>;
  else if (page === 'Crop Scanner') content = <CropScanner api={api} farms={farms} busy={busy} flash={flash} showError={showError} />;
  else if (page === 'Livestock Health') content = <LivestockHealth api={api} farms={farms} busy={busy} flash={flash} showError={showError} />;
  else if (page === 'Farm Predictions') content = <FarmPredictions api={api} farms={farms} busy={busy} flash={flash} showError={showError} />;
  else if (page === 'Agriculture & livestock') content = user.role === 'SUPER_ADMIN'
    ? <AgricultureGovernance api={api} setPage={setPage} flash={flash} showError={showError} />
    : <section className="panel"><Empty title="Super Admin access required" body="Agriculture model controls and platform-wide usage totals are restricted to the Super Admin." /></section>;
  else if (page === 'API Management') content = user.role === 'SUPER_ADMIN'
    ? <ApiManagement api={api} busy={busy} flash={flash} showError={showError} />
    : <section className="panel"><Empty title="Super Admin access required" body="API credentials and integration controls are restricted to the Super Admin." /></section>;
  else if (page === 'Access Management') content = user.role === 'SUPER_ADMIN' ? <>
    <SectionHeading eyebrow="PUBLIC ACCESS POLICY" title="Guest Explore access" detail="Control which read-only public modules anonymous visitors can browse. Administrative and private APIs remain protected regardless of these settings." />
    <section className="panel access-policy-panel"><form className="form-grid" onSubmit={saveGuestSettings}>
      <label className="access-policy-toggle full-span"><input type="checkbox" checked={guestSettings.enabled} onChange={(event) => setGuestSettings({ ...guestSettings, enabled: event.target.checked })} /><span><b>Allow guest browsing</b><small>Visitors can explore approved public information without creating an account.</small></span></label>
      <div className="access-module-grid full-span"><b>Public modules</b><p className="muted">Every public endpoint checks this policy on the backend.</p>{[['dashboard', 'Public dashboard'], ['map', 'Interactive public map'], ['alerts', 'Approved public alerts'], ['weather', 'Provider weather'], ['predictions', 'Prediction status'], ['agriculture', 'Agricultural guidance'], ['education', 'Preparedness resources']].map(([key, label]) => <label key={key}><input type="checkbox" checked={guestSettings.public_modules.includes(key)} onChange={(event) => setGuestSettings({ ...guestSettings, public_modules: event.target.checked ? [...guestSettings.public_modules, key] : guestSettings.public_modules.filter((item) => item !== key) })} /><span>{label}</span></label>)}</div>
      <Field label="Anonymous request limit per IP per minute" type="number" min="5" max="300" value={guestSettings.requests_per_minute} onChange={(value) => setGuestSettings({ ...guestSettings, requests_per_minute: Number(value) })} required />
      <Field label="Guest Explore session expiry (minutes)" type="number" min="15" max="1440" value={guestSettings.session_minutes} onChange={(value) => setGuestSettings({ ...guestSettings, session_minutes: Number(value) })} required />
      <div className="full-span access-admin-note"><LockKeyhole size={17} /><span>Super Admin, administrator, research and personal APIs remain authenticated and role protected. Turning off guest browsing does not change signed-in permissions.</span></div>
      <button className="primary form-submit" disabled={busy}>{busy && <i className="button-spinner" />}Save access policy</button>
    </form></section>
  </> : <section className="panel"><Empty title="Access denied" body="Only the Super Admin can configure public guest access." /></section>;
  else if (page === 'Operations report') content = isMonitor ? <>
    <SectionHeading eyebrow="SYSTEM REPORTING" title="Operations report" detail="Generate a private PDF from current records in this deployment. It shows source health, warnings, saved data counts, and the actual model governance status." />
    <section className="panel report-download-panel"><div><span className="profile-card-kicker">CURRENT DATABASE SNAPSHOT</span><h3>Download the operations PDF</h3><p>The report records provider retrieval state, active locations, forecasts, GloFAS series, submitted community observations, warnings, research datasets and registered model candidates. It states clearly that no validated flood-event model is deployed.</p><p className="muted">The PDF contains no account names, phone numbers, ID documents or exact user locations. Each download is recorded in the administrative audit log.</p></div><button className="primary" disabled={reportBusy} onClick={downloadOperationsReport}>{reportBusy ? <i className="button-spinner" /> : <Download size={15} />}{reportBusy ? 'Preparing PDF…' : 'Download PDF report'}</button></section>
    <section className="panel model-availability-note"><h3>Model status in this report</h3><p className="muted">A report can include live provider data and a true registry status. It cannot turn forecast products, community reports, or an unreviewed research candidate into labeled flood-event evidence.</p><button className="secondary" onClick={() => setPage('Research')}>Open model governance</button></section>
  </> : <section className="panel"><Empty title="Access denied" body="The operations report is limited to monitoring officers and administrators." /></section>;
  else if (page === 'Research') content = <>
    <section className="panel research-source-guide"><div><span className="profile-card-kicker">REAL DATA SOURCES · NOT TRAINING LABELS BY THEMSELVES</span><h3>Source material to evaluate and register</h3><p>These official sources can improve research inputs. FLOOD GATE has not downloaded or registered them as training datasets.</p></div><div className="research-source-grid"><article><b>Sen1Floods11</b><p>Hand-labelled satellite flood extent examples. Useful for a separate inundation mapping study; not a ready-made 24-hour Kenya event forecast table.</p><a href="https://github.com/cloudtostreet/Sen1Floods11" target="_blank" rel="noreferrer">Open source dataset</a></article><article><b>CHIRPS rainfall</b><p>Historical rainfall estimates can supply rainfall features. Rainfall does not prove that flooding occurred.</p><a href="https://www.chc.ucsb.edu/data/chirps" target="_blank" rel="noreferrer">Open Climate Hazards Center</a></article><article><b>Copernicus GloFAS</b><p>River forecast and monitoring products provide modeled discharge context. They are not local gauge observations or independent event labels.</p><a href="https://global-flood.emergency.copernicus.eu/general-information/data-and-services/" target="_blank" rel="noreferrer">Open GloFAS data access</a></article></div></section>
    <SectionHeading eyebrow="RESEARCH WORKSPACE" title="Data and model evaluation" detail="The repository includes a provenance-gated research training pipeline. A connected AI provider key does not train the flood model; no sourced flood-event dataset or validated production model is currently configured." right={['SUPER_ADMIN', 'ADMIN', 'RESEARCHER'].includes(user.role) && <button className="secondary" onClick={loadResearch}><RefreshCw size={15} /> Refresh research</button>} />
    <div className="stats-grid"><Stat icon={Gauge} label="Flood-event model" value="Not trained" foot="No sourced, labeled flood dataset registered" /><Stat icon={CloudRain} label="Stored forecast locations" value={locations.length} foot="User-owned subscriptions" /><Stat icon={Waves} label="Available community reports" value={observations.length} foot="Unverified reports, not flood labels" /><Stat icon={ShieldAlert} label="Operational prediction" value="Disabled" foot="Warnings require human approval" /></div>
    <section className="panel model-availability-note"><div><h3>Flood classifier and AI services have different status</h3><p className="muted">A connected Gemini or compatible AI key powers the crop, livestock and farm advisory services. The flood-event classifier shown here needs its own sourced, labeled flood dataset and a trained candidate. A provider key alone cannot create that model or make warnings available.</p></div>{user.role === 'SUPER_ADMIN' && <div className="button-row"><button className="secondary" onClick={() => setPage('Agriculture & livestock')}>View AI service status</button><button className="secondary" onClick={() => setPage('API Management')}>Manage provider key</button></div>}</section>
    <div className="two-col"><section className="panel"><h3>Download sourced observations</h3><p className="muted">Researchers and administrators can export observation records to CSV. Exported community reports must retain their unverified source labels.</p><button className="secondary" onClick={downloadCsv}><Download size={15} /> Download observations CSV</button></section><section className="panel"><h3>Research training requirements</h3><ul className="plain-list"><li>Documented source, license, geographic and time coverage</li><li>Defined flood-event labels and sampling method</li><li>Chronological and event-group isolated evaluation</li><li>Geographic holdout and false-negative review</li><li>Independent review before any warning integration</li></ul></section></div>
    {['SUPER_ADMIN', 'ADMIN', 'RESEARCHER'].includes(user.role) && <section className="panel"><h3>Register a research dataset</h3><p className="muted">Upload CSVs with real labels and provenance. Files are capped at 20 MB and stored in PostgreSQL for the API and worker to share. Registering data does not independently verify it.</p><form className="form-grid" onSubmit={uploadDataset}>
      <label className="field full-span">CSV file<input type="file" accept=".csv,text/csv" onChange={(event) => setDatasetFile(event.target.files?.[0] || null)} required /></label>
      {Object.entries({ source_name: 'Source name', source_url: 'Source URL or citation', license: 'License', geography: 'Geographic coverage', period: 'Time period', label_definition: 'Flood label definition', sampling_method: 'Sampling method', known_limitations: 'Known limitations' }).map(([key, label]) => <Field key={key} label={label} value={provenance[key]} onChange={(value) => setProvenance({ ...provenance, [key]: value })} required />)}
      <button className="primary form-submit" disabled={busy}>Register dataset</button>
    </form></section>}
    {['SUPER_ADMIN', 'ADMIN', 'RESEARCHER'].includes(user.role) && <section className="panel"><h3>Registered datasets</h3>{datasets.length ? <div className="table-wrap"><table><thead><tr><th>Dataset</th><th>Status</th><th>Size</th><th>Fingerprint</th><th>Provenance</th>{isAdmin && <th>Training</th>}</tr></thead><tbody>{datasets.map((dataset) => <tr key={dataset.id}><td>{dataset.filename}<small>{formatDate(dataset.created_at)}</small></td><td><span className={`state-tag ${dataset.status}`}>{dataset.status}</span></td><td>{(dataset.byte_size / 1024).toFixed(1)} KB</td><td title={dataset.sha256}>{dataset.sha256.slice(0, 14)}…</td><td>{dataset.provenance.source_name}<small>{dataset.provenance.license} · {dataset.provenance.geography}</small></td>{isAdmin && <td>{dataset.status === 'trained' ? 'Candidate exists' : <button className="text-button" disabled={busy || dataset.status === 'training'} onClick={() => queueTraining(dataset)}>Queue training</button>}</td>}</tr>)}</tbody></table></div> : <p className="muted">No research datasets have been registered.</p>}</section>}
    {isAdmin && <section className="panel"><h3>Training jobs</h3>{trainingJobs.length ? <div className="table-wrap"><table><thead><tr><th>Job</th><th>Dataset</th><th>Status</th><th>Created</th><th>Result</th></tr></thead><tbody>{trainingJobs.map((job) => <tr key={job.id}><td>#{job.id}</td><td>{job.dataset_id ?? '—'}</td><td><span className={`state-tag ${job.status}`}>{job.status}</span></td><td>{formatDate(job.created_at)}</td><td>{job.result?.model_version || job.error || '—'}</td></tr>)}</tbody></table></div> : <p className="muted">No model training jobs.</p>}</section>}
    {isAdmin && <section className="panel"><h3>Research model registry</h3>{models.length ? models.map((model) => <article className="model-card" key={model.id}><div className="model-top"><div><b>{model.version}</b><small>{model.algorithm.replaceAll('_', ' ')} · {formatDate(model.created_at)} · dataset {model.dataset_fingerprint.slice(0, 12)}…</small></div><span className="state-tag">{model.validation_status}</span></div><div className="model-metrics">{Object.entries(model.metrics || {}).map(([name, values]) => <div key={name}><b>{name.replaceAll('_', ' ')}</b><small>F1 {formatMetric(values.chronological_holdout?.f1)} · Recall {formatMetric(values.chronological_holdout?.recall)} · False negative {formatMetric(values.chronological_holdout?.false_negative_rate)}</small><small>Geographic holdout: {values.geographic_holdout?.status || 'evaluated'}{values.geographic_holdout?.f1 != null ? ` · F1 ${formatMetric(values.geographic_holdout.f1)}` : ''}</small></div>)}</div>{user.role === 'SUPER_ADMIN' && model.validation_status === 'research_candidate' && <div className="button-row"><button className="secondary" onClick={() => reviewModel(model, 'accept_for_external_review')}>Accept for external review</button><button className="text-button" onClick={() => reviewModel(model, 'reject')}>Reject candidate</button></div>}<p className="muted">This candidate is not connected to flood warning generation.</p></article>) : <p className="muted">No model candidates have been trained.</p>}</section>}
  </>;
  else if (page === 'Administration') content = isMonitor ? <>
    <SectionHeading eyebrow="ROLE PROTECTED" title="Administration and monitoring" detail={`Actions are checked again by the API. Your role is ${user.role}.`} right={<button className="secondary" onClick={loadAdmin}><RefreshCw size={15} /> Refresh status</button>} />
    {admin.overview && <><div className="stats-grid"><Stat icon={Activity} label="Registered users" value={admin.overview.users} foot={`${admin.overview.active_users} active`} /><Stat icon={MapPin} label="Monitored locations" value={admin.overview.monitored_locations} foot="Saved subscriptions" /><Stat icon={ShieldAlert} label="Active warnings" value={admin.overview.active_warnings} foot="Approved warning records" /><Stat icon={Gauge} label="Flood-event model" value="Not trained" foot={admin.overview.prediction_engine} /></div>
    <div className="two-col"><section className="panel"><h3>Provider status</h3>{admin.overview.provider_states?.length ? admin.overview.provider_states.map((provider) => <article className="provider-row" key={provider.name}><span className={`health-dot ${provider.state}`} /><div><b>{provider.name}</b><small>{provider.state} · Last success {provider.last_success_at ? formatDate(provider.last_success_at) : 'not recorded'}</small></div></article>) : <p className="muted">No provider jobs have reported status yet.</p>}<p className="notice-line"><ShieldAlert size={16} /> A connected weather provider does not mean flood predictions are available.</p></section>
    <section className="panel"><h3>Draft an official warning</h3><p className="muted">A draft is not public. An administrator must approve it. Use a sourced observation or official information reference.</p><form className="form-grid" onSubmit={saveDraft}><Field label="Affected area" value={draft.area_label} onChange={(value) => setDraft({ ...draft, area_label: value })} required /><label className="field">Severity<select value={draft.severity} onChange={(event) => setDraft({ ...draft, severity: event.target.value })}>{['LOW', 'MODERATE', 'HIGH', 'VERY HIGH', 'EXTREME'].map((item) => <option key={item}>{item}</option>)}</select></label><Field label="Title" value={draft.title} onChange={(value) => setDraft({ ...draft, title: value })} required /><Field label="Information source" value={draft.information_source} onChange={(value) => setDraft({ ...draft, information_source: value })} required /><label className="field full-span">Warning message<textarea rows="3" value={draft.message} onChange={(event) => setDraft({ ...draft, message: event.target.value })} required minLength="10" /></label><label className="field full-span">Recommended safety action<textarea rows="3" value={draft.safety_action} onChange={(event) => setDraft({ ...draft, safety_action: event.target.value })} required minLength="10" /></label><button className="primary form-submit" disabled={busy}>Save draft</button></form></section></div>
    <section className="panel"><h3>Warning review queue</h3>{admin.alerts.length ? admin.alerts.map((alert) => <article className="admin-alert" key={alert.id}><div><span className={`state-tag ${alert.state}`}>{alert.state}</span><b>{alert.title}</b><small>{alert.area_label} · {alert.severity} · {formatDate(alert.created_at)}</small><p>{alert.information_source}</p></div>{isAdmin && alert.state === 'draft' && <button className="primary small-button" onClick={() => approveAlert(alert)}>Approve and notify</button>}</article>) : <p className="muted">No warning records.</p>}</section>
    {isAdmin && <><section className="panel"><h3>Account access and identity review</h3><div className="table-wrap"><table><thead><tr><th>User</th><th>Role</th><th>Email verified</th><th>Identity</th><th>Phone</th><th>County access</th><th>State</th><th>Access</th></tr></thead><tbody>{admin.users.map((target) => <tr key={target.id}><td><VerifiedName name={target.full_name} identityStatus={target.identity_status} /><small>{target.email}</small></td><td><select className="table-select" value={target.role} disabled={target.id === user.id} onChange={(event) => updateUserRole(target, event.target.value)}>{['RESIDENT', 'RESEARCHER', 'MONITORING_OFFICER', 'ADMIN', ...(user.role === 'SUPER_ADMIN' ? ['SUPER_ADMIN'] : [])].map((role) => <option key={role}>{role}</option>)}</select></td><td>{target.is_verified ? 'Yes' : 'No'}</td><td><span className={`state-tag ${target.identity_status || 'not_submitted'}`}>{target.role === 'SUPER_ADMIN' ? 'verified by role' : (target.identity_status || 'not submitted').replaceAll('_', ' ')}</span>{target.role !== 'SUPER_ADMIN' && target.identity_status && target.identity_status !== 'not_submitted' && <button className="text-button identity-review-link" disabled={identityBusy} onClick={() => openIdentityReview(target)}>Review documents</button>}</td><td>{target.phone_number ? `${target.phone_verified ? 'Verified' : 'Unverified'} · ${target.phone_number}` : 'Not added'}</td><td>{target.role === 'MONITORING_OFFICER' ? <CountyAssignmentEditor userId={target.id} counties={admin.countyAssignments?.[String(target.id)] || []} availableCounties={admin.countyNames} onSave={(counties) => saveCountyAssignments(target, counties)} /> : '—'}</td><td>{target.is_active ? 'Active' : 'Suspended'}</td><td><button className="text-button" disabled={target.id === user.id || target.role === 'SUPER_ADMIN' && user.role !== 'SUPER_ADMIN'} onClick={() => updateUserRole(target, target.role, !target.is_active)}>{target.is_active ? 'Suspend' : 'Reactivate'}</button></td></tr>)}</tbody></table></div></section><section className="panel"><h3>Notification delivery records</h3>{admin.deliveries?.length ? <div className="table-wrap"><table><thead><tr><th>Alert</th><th>User ID</th><th>Channel</th><th>Status</th><th>Attempts</th><th>Last error</th></tr></thead><tbody>{admin.deliveries.slice(0, 100).map((item) => <tr key={item.id}><td>#{item.alert_id}</td><td>{item.user_id}</td><td>{item.channel}</td><td>{item.status}</td><td>{item.attempts}</td><td>{item.last_error || '—'}</td></tr>)}</tbody></table></div> : <p className="muted">No notification delivery records.</p>}</section><section className="panel"><h3>Recent audit activity</h3>{admin.audit.slice(0, 30).map((row) => <div className="audit-row" key={row.id}><b>{row.action}</b><span>{row.resource_type} {row.resource_id || ''}</span><small>{formatDate(row.created_at)}</small></div>)}</section></>}
    </>}</> : <section className="panel"><Empty title="Access denied" body="The administration workspace requires a monitoring officer or administrator role." /></section>;

  return <div className={`workspace theme-${theme} portal-${portalKey} ${navCollapsed ? 'nav-collapsed' : ''} ${page === 'Home' ? 'social-mode' : ''}`}>
    {menuOpen && <button className="sidebar-scrim" aria-label="Close portal navigation" onClick={() => setMenuOpen(false)} />}
    <aside className={`sidebar ${menuOpen ? 'mobile-open' : ''}`}>
      <Brand />
      <button className="sidebar-collapse" onClick={() => setNavCollapsed((value) => !value)} aria-label={navCollapsed ? 'Expand navigation' : 'Collapse navigation'} title={navCollapsed ? 'Expand navigation' : 'Collapse navigation'}>{navCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}</button>
      <div className="portal-sidebar-head"><small>SECURE WORKSPACE</small><b>{portalTitle}</b><span>{portalMeta.subtitle}</span></div>
      <small className="nav-label">{portalMeta.section}</small>
      <nav className="portal-nav" aria-label={`${portalTitle} navigation`}>
        {administrationNav.map(({ page: targetPage, label, icon: Icon }) => <button key={targetPage} className={`nav-item ${page === targetPage ? 'active' : ''}`} onClick={() => { setPage(targetPage); setMenuOpen(false); }}><Icon size={17} /><span>{label}</span>{targetPage === 'Alerts' && unreadCount > 0 && <span className="nav-count">{unreadCount}</span>}</button>)}
      </nav>
      <div className="sidebar-bottom"><button className="user-mini profile-shortcut" onClick={() => { setPage('My profile'); setMenuOpen(false); }} aria-label="Open my profile"><div className="avatar">{pictureUrl ? <img src={pictureUrl} alt="" /> : user.full_name.slice(0, 1).toUpperCase()}</div><div><b><VerifiedName name={user.full_name} identityStatus={user.identity_status} /></b><small>{user.role.replaceAll('_', ' ')}</small></div></button><button className="nav-item signout" onClick={signOut}><LogOut size={16} /><span>Sign out</span></button></div>
    </aside>
    <main className="main-content"><header className="topbar"><button className="nav-menu-button" title="Open portal navigation" aria-label="Open portal navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}><Menu size={19} /></button><div className="crumb"><small>FLOOD GATE</small><span>/</span><small>{activeNavItem?.label || page}</small></div><div className="workspace-command-search"><Search size={15} /><input aria-label="Search workspace features" placeholder="Search features…" value={commandQuery} onFocus={() => setCommandSearchOpen(true)} onBlur={() => window.setTimeout(() => setCommandSearchOpen(false), 150)} onChange={(event) => { setCommandQuery(event.target.value); setCommandSearchOpen(true); }} onKeyDown={(event) => { if (event.key === 'Escape') { setCommandSearchOpen(false); setCommandQuery(''); } else if (event.key === 'Enter' && commandMatches[0]) { setPage(commandMatches[0].page); setCommandSearchOpen(false); setCommandQuery(''); } }} />{commandSearchOpen && <div className="workspace-search-results" role="listbox">{commandMatches.map((item) => <button key={item.page} role="option" aria-selected="false" onMouseDown={(event) => event.preventDefault()} onClick={() => { setPage(item.page); setCommandSearchOpen(false); setCommandQuery(''); }}><item.icon size={15} /><span>{item.label}</span><small>Open</small></button>)}{!commandMatches.length && <p>No matching workspace feature.</p>}</div>}</div><div className="top-actions"><span className="role-pill">{portalTitle}</span><button className="theme-button" aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => setTheme((old) => old === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button>{portalKey === 'public' && <button className="profile-button" title="Open alerts and preferences" onClick={() => setPage('Alerts')}><Bell size={17} />{unreadCount > 0 && <i />}</button>}</div></header>
      <div className="page-container">{notice && <div className="toast success" role="status">{notice}<button onClick={() => setNotice('')}><X size={15} /></button></div>}{error && <div className="toast failure" role="alert">{error}<button onClick={() => setError('')}><X size={15} /></button></div>}{content}<footer className="app-footer">FLOOD GATE · Provider source and data freshness are shown with environmental information. Follow official emergency authority directions.</footer></div>
    </main>
    <nav className="mobile-module-nav" aria-label="Primary modules">{mobileNavItems.map(({ page: targetPage, label, icon: Icon }) => <button key={targetPage} className={page === targetPage ? 'active' : ''} onClick={() => { setPage(targetPage); setMenuOpen(false); }} aria-current={page === targetPage ? 'page' : undefined}><Icon size={18} /><span>{targetPage === 'API Management' ? 'APIs' : label}</span></button>)}<button onClick={() => setMenuOpen(true)} aria-label="Open all modules"><MoreHorizontal size={19} /><span>More</span></button></nav>
    {identityReview && <div className="identity-dialog-backdrop" role="presentation" onMouseDown={() => setIdentityReview(null)}><section className="identity-review-dialog" role="dialog" aria-modal="true" aria-labelledby="identity-dialog-title" onMouseDown={(event) => event.stopPropagation()}><header><div><span className="profile-card-kicker">PRIVATE IDENTITY REVIEW</span><h2 id="identity-dialog-title"><VerifiedName name={identityReview.user.full_name} identityStatus={identityReview.user.identity_status} /></h2><p>{identityReview.user.email} · ID {identityReview.documents.national_id_number}</p></div><button className="icon-button" aria-label="Close identity review" onClick={() => setIdentityReview(null)}><X size={17} /></button></header><div className="identity-review-images">{[['Front of national ID', identityReview.documents.front_image], ['Back of national ID', identityReview.documents.back_image], ...(identityReview.documents.selfie_image ? [['Captured identity selfie', identityReview.documents.selfie_image]] : [])].map(([label, image]) => <figure key={label}><img src={`data:${image.mime_type};base64,${image.data_base64}`} alt={label} /><figcaption>{label}{label === 'Captured identity selfie' && identityReview.documents.selfie_received_at ? ` · received ${formatDate(identityReview.documents.selfie_received_at)}` : ''}</figcaption></figure>)}</div>{!identityReview.documents.selfie_image && <p className="notice-line">This older identity submission has no selfie. It was received before live selfie capture was added.</p>}<p className="muted">Compare the selfie to the ID photo manually. The system does not perform automated face matching or liveness detection.</p><label className="field">Review note<textarea rows="2" maxLength="1000" value={identityNotes} onChange={(event) => setIdentityNotes(event.target.value)} placeholder="Required when rejecting; otherwise optional." /></label><footer><span>Document access and decision are recorded in the audit log.</span><div><button className="secondary" disabled={identityBusy || !identityNotes.trim()} onClick={() => submitIdentityReview('rejected')}>Reject</button><button className="primary" disabled={identityBusy} onClick={() => submitIdentityReview('verified')}>Mark verified</button></div></footer></section></div>}
  </div>;
}

function AlertRow({ alert, expanded = false }) {
  return <article className="alert-row"><div className={`alert-mark ${alert.severity?.toLowerCase().replace(' ', '-')}`}><ShieldAlert size={18} /></div><div><div className="alert-title"><b>{alert.title}</b><span className={`severity ${alert.severity?.toLowerCase().replace(' ', '-')}`}>{alert.severity}</span></div><small>{alert.area_label} · {formatDate(alert.starts_at || alert.created_at)}</small>{expanded && <><p>{alert.message}</p><p><b>Recommended action:</b> {alert.safety_action}</p><small>Source: {alert.information_source}</small></>}</div></article>;
}
function formatDate(value) { if (!value) return 'Unavailable'; const date = new Date(value); return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString(); }
function display(value) { return value == null ? '—' : Number(value).toFixed(1); }
function formatMetric(value) { return value == null || Number.isNaN(Number(value)) ? '—' : `${(Number(value) * 100).toFixed(1)}%`; }
