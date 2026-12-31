import React, { useEffect, useRef, useState } from 'react';
import { MapContainer, TileLayer, CircleMarker, Popup, useMap, useMapEvents } from 'react-leaflet';
import { Activity, ArrowRight, Bell, BookOpen, CloudRain, Compass, Droplets, Gauge, Globe2, Leaf, LocateFixed, LockKeyhole, MapPin, Menu, Moon, MoreHorizontal, Search, ShieldAlert, Sun, Users, Waves, Layers3 } from 'lucide-react';
import KenyaCountyLayer, { KenyaCountySelect } from './KenyaCountyLayer.jsx';
import { countyForCoordinates, loadKenyaCounties } from './kenyaCounties.js';
import ExpandableMapFrame from './ExpandableMapFrame.jsx';
import { PublicSocialHome } from './SocialHome.jsx';

// Same-origin by default; Vite proxies /api in development and deployments can
// set VITE_API_BASE_URL when the API lives on a separate host.
const API = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const MODULES = [
  ['home', 'Community Home', Users],
  ['overview', 'Situation overview', Activity], ['map', 'Live map', Globe2],
  ['alerts', 'Public alerts', Bell], ['weather', 'Weather', CloudRain],
  ['predictions', 'Forecasting', Gauge], ['agriculture', 'Agriculture & livestock', Leaf],
  ['education', 'Preparedness', BookOpen],
];

async function read(response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || `Request failed (${response.status}).`);
  return body;
}

function PickPoint({ onPick }) {
  useMapEvents({ click(event) { onPick(event.latlng.lat, event.latlng.lng); } });
  return null;
}

function FollowLocation({ coords, overview = false }) {
  const map = useMap();
  useEffect(() => { map.setView(coords, overview ? 5 : Math.max(map.getZoom(), 7), { animate: false }); }, [map, coords, overview]);
  return null;
}

function MapSizeWatcher() {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    let frame = 0;
    const invalidate = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    };
    const observer = new ResizeObserver(invalidate);
    observer.observe(container);
    window.addEventListener('orientationchange', invalidate);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('orientationchange', invalidate);
    };
  }, [map]);
  return null;
}

function MapBasemapToggle({ baseMap, onChange }) {
  return <div className="leaflet-top leaflet-right map-style-control"><button type="button" onClick={() => onChange(baseMap === 'satellite' ? 'streets' : 'satellite')}><Layers3 size={14} /> {baseMap === 'satellite' ? 'Satellite' : 'Street map'}</button></div>;
}

function fmt(value) {
  if (!value) return 'Time unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : date.toLocaleString();
}

export default function GuestExperience({ onRequestAuth, theme, setTheme }) {
  const locationRequest = useRef(0);
  const [screen, setScreen] = useState(() => new URLSearchParams(window.location.search).has('social_post') ? 'explore' : 'landing');
  const [section, setSection] = useState(() => new URLSearchParams(window.location.search).has('social_post') ? 'home' : 'overview');
  const [policy, setPolicy] = useState(null);
  const [policyError, setPolicyError] = useState('');
  const [guestToken, setGuestToken] = useState(() => sessionStorage.getItem('fg-guest-session'));
  const guestTokenRef = useRef(guestToken);
  const guestExpiryRef = useRef(Number(sessionStorage.getItem('fg-guest-expires-at')) || null);
  const guestSessionPromise = useRef(null);
  const guestHistoryReady = useRef(false);
  const guestHistoryPop = useRef(false);
  const [alerts, setAlerts] = useState([]);
  const [alertState, setAlertState] = useState('loading');
  const [prediction, setPrediction] = useState(null);
  const [weather, setWeather] = useState(null);
  const [weatherState, setWeatherState] = useState('idle');
  const [coords, setCoords] = useState([-1.2864, 36.8172]);
  const [place, setPlace] = useState('Nairobi');
  const [county, setCounty] = useState('');
  const [locationKind, setLocationKind] = useState('default');
  const [baseMap, setBaseMap] = useState('satellite');
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState([]);
  const [message, setMessage] = useState('');
  const [locationMessage, setLocationMessage] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [guestExpiresAt, setGuestExpiresAt] = useState(() => Number(sessionStorage.getItem('fg-guest-expires-at')) || null);
  const [clockNow, setClockNow] = useState(Date.now());

  function storeGuestSession(session) {
    const expiry = new Date(session.expires_at).getTime();
    guestTokenRef.current = session.session_token;
    guestExpiryRef.current = expiry;
    sessionStorage.setItem('fg-guest-session', session.session_token);
    sessionStorage.setItem('fg-guest-expires-at', String(expiry));
    setGuestToken(session.session_token);
    setGuestExpiresAt(expiry);
    setClockNow(Date.now());
    return session.session_token;
  }

  async function ensureGuestSession(force = false) {
    const expiry = guestExpiryRef.current || Number(sessionStorage.getItem('fg-guest-expires-at'));
    const token = guestTokenRef.current || sessionStorage.getItem('fg-guest-session');
    if (!force && token && expiry > Date.now() + 5000) return token;
    if (guestSessionPromise.current) return guestSessionPromise.current;
    guestSessionPromise.current = fetch(`${API}/api/v1/public/session`, { method: 'POST' })
      .then(read)
      .then(storeGuestSession)
      .finally(() => { guestSessionPromise.current = null; });
    return guestSessionPromise.current;
  }

  async function publicRequest(path, init = {}) {
    let token = await ensureGuestSession();
    const request = (sessionToken) => fetch(`${API}${path}`, {
      ...init,
      headers: { ...(init.headers || {}), 'X-FG-Guest-Session': sessionToken },
    });
    let response = await request(token);
    if (response.status === 401) {
      token = await ensureGuestSession(true);
      response = await request(token);
    }
    return read(response);
  }

  useEffect(() => {
    const state = { ...(window.history.state || {}), fgGuest: 'floodgate', fgScreen: screen, fgSection: section };
    if (guestHistoryPop.current || !guestHistoryReady.current) {
      window.history.replaceState(state, '', window.location.href);
      guestHistoryPop.current = false;
      guestHistoryReady.current = true;
      return;
    }
    if (window.history.state?.fgGuest !== 'floodgate' || window.history.state?.fgScreen !== screen || window.history.state?.fgSection !== section) {
      window.history.pushState(state, '', window.location.href);
    }
  }, [screen, section]);

  useEffect(() => {
    const restoreGuestView = (event) => {
      guestHistoryPop.current = true;
      setScreen(event.state?.fgGuest === 'floodgate' ? event.state.fgScreen || 'landing' : 'landing');
      setSection(event.state?.fgGuest === 'floodgate' ? event.state.fgSection || 'overview' : 'overview');
      setSidebarOpen(false);
      setMoreOpen(false);
    };
    window.addEventListener('popstate', restoreGuestView);
    return () => window.removeEventListener('popstate', restoreGuestView);
  }, []);

  useEffect(() => {
    let active = true;
    loadKenyaCounties().then((data) => {
      if (!active) return;
      const detected = countyForCoordinates(data, coords[0], coords[1]);
      setCounty(detected || '');
      if (locationKind === 'gps') {
        setPlace(detected ? `${detected} County` : 'Your current location');
        setLocationMessage(detected
          ? `Location detected · ${detected} County. Coordinates stay in this browser session.`
          : 'Location detected outside the mapped Kenyan counties. Coordinates stay in this browser session.');
      } else if (locationKind === 'selection' && detected) {
        setPlace(`${detected} County`);
      }
    }).catch(() => { if (active) setCounty(''); });
    return () => { active = false; };
  }, [coords, locationKind]);

  useEffect(() => {
    let alive = true;
    let retryTimer;
    async function loadPublicAccess() {
      try {
        const data = await fetch(`${API}/api/v1/public/access`).then(read);
        if (!alive) return;
        setPolicyError('');
        setPolicy(data);
        if (!data.enabled) return;
        try {
          await ensureGuestSession();
          if (!alive) return;
        } catch (error) {
          if (alive) setMessage(error.message);
        }
      } catch (error) {
        if (!alive) return;
        const connectionMessage = error.message === 'Failed to fetch'
          ? 'FLOOD GATE cannot reach its service right now. Reconnecting automatically…'
          : error.message;
        setPolicyError(connectionMessage);
        setPolicy({ enabled: false, public_modules: [] });
        retryTimer = window.setTimeout(loadPublicAccess, 10000);
      }
    }
    const retryWhenOnline = () => {
      if (retryTimer) window.clearTimeout(retryTimer);
      loadPublicAccess();
    };
    loadPublicAccess();
    window.addEventListener('online', retryWhenOnline);
    return () => {
      alive = false;
      if (retryTimer) window.clearTimeout(retryTimer);
      window.removeEventListener('online', retryWhenOnline);
    };
  }, []);

  useEffect(() => {
    if (!policy?.enabled || !policy.public_modules?.includes('alerts')) { setAlertState('disabled'); return; }
    if (!guestToken) return;
    let alive = true;
    publicRequest('/api/v1/alerts/public').then((data) => {
      if (alive) { setAlerts(data.alerts || []); setAlertState('ready'); }
    }).catch((error) => { if (alive) { setMessage(error.message); setAlertState('error'); } });
    return () => { alive = false; };
  }, [guestToken, policy]);

  useEffect(() => {
    if (!policy?.enabled || !policy.public_modules?.includes('predictions') || !guestToken) return;
    let alive = true;
    publicRequest('/api/v1/public/predictions/status').then((data) => { if (alive) setPrediction(data); })
      .catch((error) => { if (alive) setPrediction({ available: false, message: error.message }); });
    return () => { alive = false; };
  }, [guestToken, policy]);

  useEffect(() => {
    if (screen !== 'explore' || !policy?.enabled || !policy.public_modules?.includes('weather') || !guestToken) return;
    let alive = true;
    setWeatherState('loading');
    const [latitude, longitude] = coords;
    publicRequest(`/api/v1/public/weather?latitude=${latitude}&longitude=${longitude}`).then((data) => {
      if (alive) { setWeather(data); setWeatherState('ready'); }
    }).catch((error) => { if (alive) { setWeather(null); setWeatherState('error'); setMessage(error.message); } });
    return () => { alive = false; };
  }, [coords, guestToken, policy, screen]);

  useEffect(() => {
    if (screen !== 'explore' || !guestExpiresAt) return undefined;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setClockNow(now);
      if (now >= guestExpiresAt) {
        window.clearInterval(timer);
        ensureGuestSession(true).catch((error) => {
          guestTokenRef.current = null;
          guestExpiryRef.current = null;
          sessionStorage.removeItem('fg-guest-expires-at');
          sessionStorage.removeItem('fg-guest-session');
          setGuestToken(null);
          setGuestExpiresAt(null);
          setMessage(`Your public session could not renew: ${error.message}`);
        });
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [guestExpiresAt, screen]);

  async function enterExplore(nextSection = 'overview', { locate = false } = {}) {
    if (!policy?.enabled) return;
    const policySection = nextSection === 'overview' ? 'dashboard' : nextSection;
    if (!policy.public_modules?.includes(policySection)) {
      setMessage(nextSection === 'map'
        ? 'The public map is currently disabled by the platform administrator.'
        : 'Public access to the situation overview is currently disabled.');
      return;
    }
    setSection(nextSection);
    if (locate) requestLocation();
    try {
      await ensureGuestSession();
      setScreen('explore');
    } catch (error) { setMessage(error.message); }
  }

  function browseCounty(name, center) {
    locationRequest.current += 1;
    setCounty(name);
    setLocationKind('selection');
    setPlace(`${name} County`);
    setCoords([Number(center[0].toFixed(4)), Number(center[1].toFixed(4))]);
    enterExplore('map');
  }

  async function search(event) {
    event.preventDefault();
    if (query.trim().length < 3) return;
    setMatches([]); setMessage('Searching public place names…');
    try {
      const data = await publicRequest(`/api/v1/locations/search?q=${encodeURIComponent(query.trim())}&limit=5`);
      setMatches(data.results || []);
      if (data.results?.length) setSection('map');
      setMessage(data.results?.length ? '' : 'No result returned. Select a point directly on the map.');
    } catch (error) { setMessage(error.message); }
  }

  function selectPlace(item) {
    locationRequest.current += 1;
    const latitude = Number(item.latitude);
    const longitude = Number(item.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    setLocationKind('selection');
    setPlace(item.display_name || item.name || query.trim());
    setCoords([latitude, longitude]);
    setMatches([]);
    setQuery(item.display_name || item.name || '');
    setSection('map');
    setScreen('explore');
  }

  function selectPoint(latitude, longitude) {
    locationRequest.current += 1;
    setLocationKind('selection');
    setCoords([Number(latitude.toFixed(4)), Number(longitude.toFixed(4))]);
    setPlace('Selected map point');
    setSection('map');
  }

  function selectCounty(name, center) {
    locationRequest.current += 1;
    setCounty(name);
    setLocationKind('selection');
    setPlace(`${name} County`);
    setCoords([Number(center[0].toFixed(4)), Number(center[1].toFixed(4))]);
    setSection('map');
  }

  function requestLocation() {
    const requestId = ++locationRequest.current;
    if (!navigator.geolocation) {
      setLocationMessage('Browser location is unavailable. Search for a place or choose a point on the map.');
      return;
    }
    setLocationMessage('Requesting browser location permission…');
    navigator.geolocation.getCurrentPosition((position) => {
      if (requestId !== locationRequest.current) return;
      const latitude = Number(position.coords.latitude.toFixed(5));
      const longitude = Number(position.coords.longitude.toFixed(5));
      setLocationKind('gps');
      setCoords([latitude, longitude]);
      setPlace('Locating your county…');
      setLocationMessage('Location detected. Matching your point to a Kenya county…');
    }, () => {
      if (requestId !== locationRequest.current) return;
      setLocationMessage('Location permission was declined or unavailable. FLOOD GATE is showing the default map point; you can search or select a point.');
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
  }

  function auth(destination, reason, mode = 'login') {
    onRequestAuth(destination, reason, mode);
  }

  if (screen === 'landing') return <main className="explore-landing">
    <header className="explore-topbar"><a href="#home" className="explore-brand"><img src="/brand/flood-gate-mark.svg" alt="" /><span><b>FLOOD GATE</b><small>ENVIRONMENTAL INTELLIGENCE</small></span></a><nav aria-label="Public portal"><a href="#public-access">Public access</a><a href="#field-network">Field network</a><a href="#principles">Data principles</a><button className="enterprise-text" onClick={() => enterExplore('home')}>Community Home</button><button className="enterprise-text" onClick={() => enterExplore('map')}>Map & counties</button><button className="theme-button" aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => setTheme((value) => value === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button><button className="enterprise-button" onClick={() => auth('Home', 'Sign in to your FLOOD GATE account.')}>Sign in</button></nav></header>
    <section className="explore-hero" id="home"><div className="explore-hero-copy"><p className="eyebrow"><i /> PUBLIC ENVIRONMENTAL INTELLIGENCE · KENYA</p><h1>Understand the conditions.<br /><em>Make safer decisions.</em></h1><p className="explore-lede">Explore published flood warnings, source-attributed weather and preparedness information for Kenya. Browse first; create an account only when you need personal tools.</p><div className="explore-actions"><button className="enterprise-primary" disabled={policy === null || !policy.enabled} onClick={() => enterExplore('overview', { locate: true })}>{policy === null ? 'Preparing public access…' : policyError ? 'Public service unavailable' : policy.enabled ? 'Explore near my location' : 'Public access is paused'} <ArrowRight size={17} /></button><button className="enterprise-quiet" onClick={() => enterExplore('map')}>Explore the map</button><button className="enterprise-quiet" onClick={() => auth('Home', 'Create an account for saved locations and personal alerts.', 'register')}>Create an account</button></div><p className="access-note" role="status">{locationMessage || message || (policy?.enabled ? 'No account required. FLOOD GATE asks to use your location when you choose Explore.' : policyError || 'Public access is currently disabled by the platform administrator.')}</p><div className="landing-county-picker"><span className="section-kicker">OR EXPLORE A COUNTY</span><KenyaCountySelect value={locationKind === 'default' ? '' : county} onChange={browseCounty} /></div></div>
      <div className="explore-hero-visual"><img src="/images/rainfall-catchment.webp" alt="Storm clouds over a river catchment" /><div className="hero-image-credit">Catchment reference image · not a live FLOOD GATE station · Getty Images</div><div className="explore-hero-brief"><div className="brief-top"><span>PUBLIC SITUATION BRIEF</span><span className="brief-live"><i /> PUBLISHED FEED</span></div><div className="brief-number">{alertState === 'ready' ? String(alerts.length).padStart(2, '0') : '—'}</div><p>active approved warnings</p><div className="brief-divider" /><div className="brief-row"><ShieldAlert size={17} /><span>Warnings require authorized review.</span></div><div className="brief-row"><CloudRain size={17} /><span>Weather values identify their provider.</span></div><div className="brief-row"><LockKeyhole size={17} /><span>Private records stay protected.</span></div></div></div>
    </section>
    <section className="explore-capabilities" id="public-access"><div className="section-kicker">OPEN PUBLIC ACCESS</div><h2>Explore the information that is safe to share.</h2><div className="capability-grid">{[
      [Globe2, 'Public map', 'Explore Kenya on a real interactive map and inspect weather at a location you choose.'],
      [Bell, 'Approved alerts', 'Read active warnings published by authorized FLOOD GATE reviewers.'],
      [CloudRain, 'Provider weather', 'Review a current forecast with provider attribution and model limitations.'],
      [Leaf, 'Agriculture and livestock', 'Read general preparedness guidance. Private farm records and AI scans require an account.'],
    ].map(([Icon, title, detail]) => <article className="capability" key={title}><Icon size={19} /><div><h3>{title}</h3><p>{detail}</p></div></article>)}</div></section>
    <section className="field-network-section" id="field-network"><div className="field-network-heading"><div><span className="section-kicker">FIELD CONTEXT</span><h2>Monitoring where water moves.</h2><p>Field imagery for environmental monitoring. These photographs illustrate equipment and watershed conditions; they are not live FLOOD GATE station feeds.</p></div><span className="field-network-tag"><i /> Monitoring infrastructure</span></div><div className="field-photo-grid"><figure><img src="/images/field-station-river.webp" alt="Water level monitoring station beside a river" loading="lazy" /><figcaption><b>River monitoring equipment</b><small>Source credited in supplied reference: Pender County / pendersheriff.com</small></figcaption></figure><figure><img src="/images/field-station-flood.webp" alt="Solar-powered monitoring equipment next to a river" loading="lazy" /><figcaption><b>Solar-powered river station</b><small>Source credited in supplied reference: Getty Images</small></figcaption></figure><figure><img src="/images/rainfall-catchment.webp" alt="Heavy rain clouds over a mountainous river catchment" loading="lazy" /><figcaption><b>Rainfall and catchment conditions</b><small>Source credited in supplied reference: Getty Images</small></figcaption></figure></div></section>
    <footer className="explore-footer" id="principles"><span>FLOOD GATE · National environmental intelligence</span><span>Public information is not an all-clear. Follow official emergency instructions.</span></footer>
  </main>;

  const enabled = (key) => Boolean(policy?.enabled && policy.public_modules?.includes(key));
  const activeWarnings = alerts.filter((alert) => ['HIGH', 'VERY HIGH', 'EXTREME'].includes(alert.severity)).length;
  const current = weather?.current || {};
  const pageTitle = MODULES.find(([key]) => key === section)?.[1] || 'Situation overview';
  const content = section === 'home' ? <PublicSocialHome onRequestAuth={(reason, mode) => auth('Home', reason, mode || 'login')} onOpenTools={() => setSection('overview')} /> : !enabled(section === 'overview' ? 'dashboard' : section) ? <section className="explore-panel"><div className="explore-empty"><LockKeyhole size={22} /><h2>This public module is unavailable</h2><p>The Super Admin has disabled guest access to this information.</p></div></section> : section === 'map' ? <div className="explore-map-layout"><section className="explore-panel explore-map-panel"><div className="explore-panel-head"><div><span className="section-kicker">GEOSPATIAL CONTEXT</span><h2>Kenya environmental map</h2><p>Satellite imagery and all 47 county boundaries. Approved warnings are highlighted only when their county appears in the published area label.</p></div><span className="source-chip"><i /> {locationKind === 'default' ? 'Kenya' : county || 'Selected point'}</span></div><form className="explore-search" onSubmit={search}><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search a town, county or place" aria-label="Search public location" /><button type="submit">Search</button></form><KenyaCountySelect value={locationKind === 'default' ? '' : county} onChange={selectCounty} />{matches.length > 0 && <div className="explore-search-results">{matches.map((item, index) => <button key={`${item.display_name}-${index}`} onClick={() => selectPlace(item)}>{item.display_name || item.name}<small>{Number(item.latitude).toFixed(4)}, {Number(item.longitude).toFixed(4)}</small></button>)}</div>}{message && <p className="explore-inline-status" role="status">{message}</p>}<ExpandableMapFrame className="explore-leaflet" label="Kenya satellite and county map"><MapContainer center={coords} zoom={6} scrollWheelZoom aria-label="Interactive public map of Kenya"><MapSizeWatcher /><FollowLocation coords={coords} overview={locationKind === 'default'} />{baseMap === 'satellite' ? <TileLayer attribution="Tiles &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community" url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" /> : <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />}<MapBasemapToggle baseMap={baseMap} onChange={setBaseMap} /><KenyaCountyLayer alerts={alerts} selectedCounty={locationKind === 'default' ? '' : county} onSelectCounty={selectCounty} /><PickPoint onPick={selectPoint} /><CircleMarker center={coords} radius={8} pathOptions={{ color: '#f4f5ef', weight: 2, fillColor: '#3aaf70', fillOpacity: 1 }}><Popup>{place}<br />Forecast query point</Popup></CircleMarker></MapContainer></ExpandableMapFrame><p className="map-data-note">County boundaries: geoBoundaries / RCMRD GeoPortal, 2020 (Public Domain). Satellite tiles: Esri imagery providers. Public warnings are not a continuous flood-risk surface.</p></section><aside className="explore-panel explore-weather"><span className="section-kicker">WEATHER AT SELECTED POINT</span><h2>{place}</h2>{weatherState === 'loading' && <div className="explore-empty">Retrieving provider forecast…</div>}{weatherState === 'error' && <div className="explore-empty">{message || 'Provider forecast unavailable.'}</div>}{weatherState === 'ready' && <><div className="weather-primary"><b>{current.temperature_2m == null ? '—' : `${Math.round(current.temperature_2m)}°`}</b><span>temperature</span></div><dl className="weather-details"><div><dt><Droplets size={15} /> Rainfall</dt><dd>{current.precipitation == null ? '—' : `${current.precipitation} mm`}</dd></div><div><dt>Humidity</dt><dd>{current.relative_humidity_2m == null ? '—' : `${current.relative_humidity_2m}%`}</dd></div><div><dt>Wind</dt><dd>{current.wind_speed_10m == null ? '—' : `${current.wind_speed_10m} km/h`}</dd></div></dl><p className="data-provenance">{weather.provider} · retrieved {fmt(weather.retrieved_at)}<br />{weather.attribution}</p><p className="data-warning">{weather.warning}</p></>}</aside></div> : section === 'alerts' ? <section className="explore-panel"><div className="explore-panel-head"><div><span className="section-kicker">OFFICIAL PUBLICATIONS</span><h2>Active public warnings</h2><p>Only alerts approved by an authorized administrator are listed.</p></div><span className="source-chip">{alerts.length} active</span></div>{alertState === 'loading' ? <p className="explore-inline-status">Loading public warnings…</p> : alertState === 'error' ? <p className="explore-inline-status" role="alert">{message}</p> : alerts.length ? <div className="guest-alert-list">{alerts.map((alert) => <article key={alert.id}><span className={`guest-severity ${alert.severity?.toLowerCase().replaceAll(' ', '-')}`}>{alert.severity}</span><div><h3>{alert.title}</h3><p>{alert.area_label} · {fmt(alert.starts_at || alert.created_at)}</p><p>{alert.message}</p><p><b>Recommended action:</b> {alert.safety_action}</p><small>Source: {alert.information_source}</small></div></article>)}</div> : <div className="explore-empty"><ShieldAlert size={22} /><h3>No active approved warnings</h3><p>This means no warning is currently published to this feed. It is not a flood all-clear.</p></div>}</section> : section === 'weather' ? <section className="explore-panel"><div className="explore-panel-head"><div><span className="section-kicker">PROVIDER CONDITIONS</span><h2>Weather outlook</h2><p>Use the live map to choose another location.</p></div><button className="enterprise-button" onClick={() => setSection('map')}>Open map</button></div>{weatherState !== 'ready' ? <div className="explore-empty">{weatherState === 'loading' ? 'Retrieving forecast…' : weatherState === 'error' ? message : 'Open the map to request provider weather.'}</div> : <div className="weather-table-wrap"><table><thead><tr><th>Valid time</th><th>Rainfall</th><th>Rain chance</th><th>Temperature</th><th>Humidity</th></tr></thead><tbody>{(weather.hourly || []).slice(0, 12).map((row, index) => <tr key={`${row.valid_at}-${index}`}><td>{fmt(row.valid_at)}</td><td>{row.precipitation_mm ?? '—'} mm</td><td>{row.precipitation_probability ?? '—'}%</td><td>{row.temperature_c ?? '—'}°C</td><td>{row.relative_humidity_pct ?? '—'}%</td></tr>)}</tbody></table></div>}<p className="data-provenance">{weather?.provider || 'Provider unavailable'} · {weather?.attribution || 'Source attribution appears with retrieved provider data.'}</p><p className="data-warning">Forecast model values are not local gauge measurements or official flood warnings.</p></section> : section === 'predictions' ? <section className="explore-panel"><span className="section-kicker">MODEL GOVERNANCE</span><h2>Flood forecasting intelligence</h2><div className="model-status"><span className="model-status-dot" /><div><b>{prediction?.available ? 'Public model available' : 'No validated public prediction model'}</b><p>{prediction?.message || 'Checking public model status…'}</p></div></div><p className="data-warning">Current provider weather is available through the map. An AI provider key does not create a flood model. FLOOD GATE does not convert weather into a flood probability without a sourced dataset, reviewed model and documented validation.</p></section> : section === 'agriculture' ? <section className="explore-panel"><span className="section-kicker">PUBLIC AGRICULTURAL INFORMATION</span><h2>Farm and livestock preparedness</h2><div className="public-guidance-grid"><article><Leaf size={19} /><h3>Crop health</h3><p>Inspect crops regularly, compare symptoms across plants and seek county extension advice before applying treatment.</p><button onClick={() => auth('Crop Scanner', 'Crop image scanning stores a private image and requires an account.')}>Open crop scanner <LockKeyhole size={14} /></button></article><article><Activity size={19} /><h3>Livestock health</h3><p>Separate animals with possible contagious symptoms and contact a qualified veterinary professional for assessment.</p><button onClick={() => auth('Livestock Health', 'Livestock assessments and animal records are private to your account.')}>Open health assistant <LockKeyhole size={14} /></button></article><article><Gauge size={19} /><h3>Farm outlook</h3><p>Farmer-facing yield estimates require a locally reviewed agricultural model and complete farm inputs.</p><button onClick={() => auth('Farm Predictions', 'Farm predictions use private farm records and require an account.')}>Open farm predictions <LockKeyhole size={14} /></button></article></div><p className="data-warning">General information only. This public page does not provide disease diagnosis, medicine or pesticide dosing.</p></section> : section === 'education' ? <section className="explore-panel"><span className="section-kicker">PREPAREDNESS</span><h2>Information for safer decisions</h2><div className="preparedness-list"><article><b>Before heavy rain</b><p>Identify safer routes and higher ground. Keep important documents and essential supplies accessible.</p></article><article><b>During flooding</b><p>Follow official county and national emergency instructions. Never walk or drive through moving floodwater.</p></article><article><b>Source awareness</b><p>Community reports may be unverified. Forecast output is not an official warning or an all-clear.</p></article></div></section> : <>
    <div className="explore-stat-grid"><article><span>APPROVED PUBLIC WARNINGS</span><b>{alertState === 'ready' ? alerts.length : '—'}</b><small>{activeWarnings} high severity · authorized feed</small></article><article><span>FORECAST LOCATION</span><b>{weatherState === 'ready' && current.temperature_2m != null ? `${Math.round(current.temperature_2m)}°C` : '—'}</b><small>{weatherState === 'ready' ? `${place} · ${weather.provider}` : weatherState === 'loading' ? 'Provider request in progress' : 'Open map for a forecast'}</small></article><article><span>FLOOD PREDICTION MODEL</span><b>{prediction?.available ? 'Available' : 'Not deployed'}</b><small>Validated public model status</small></article><article><span>PERSONAL TOOLS</span><b>Sign-in required</b><small>Saved sites, reports and scans</small></article></div>
    <div className="explore-dashboard-grid"><section className="explore-panel explore-map-panel"><div className="explore-panel-head"><div><span className="section-kicker">GEOGRAPHICAL CONTEXT</span><h2>Public monitoring map</h2><p>Choose a point to retrieve weather from the configured provider.</p></div><button className="enterprise-button" onClick={() => setSection('map')}>Open full map <ArrowRight size={15} /></button></div><ExpandableMapFrame className="explore-leaflet overview-map" label="Kenya public monitoring map"><MapContainer center={coords} zoom={5} scrollWheelZoom aria-label="Public environmental map of Kenya"><MapSizeWatcher /><FollowLocation coords={coords} overview={locationKind === 'default'} />{baseMap === 'satellite' ? <TileLayer attribution="Tiles &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community" url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" /> : <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />}<MapBasemapToggle baseMap={baseMap} onChange={setBaseMap} /><KenyaCountyLayer alerts={alerts} selectedCounty={locationKind === 'default' ? '' : county} onSelectCounty={selectCounty} /><PickPoint onPick={(lat, lon) => { selectPoint(lat, lon); }} /><CircleMarker center={coords} radius={7} pathOptions={{ color: '#f4f5ef', weight: 2, fillColor: '#3aaf70', fillOpacity: 1 }}><Popup>{place} · forecast query point</Popup></CircleMarker></MapContainer></ExpandableMapFrame><p className="map-data-note">County boundaries: geoBoundaries / RCMRD GeoPortal, 2020. No live station layer or validated flood-risk surface is configured for public display.</p></section><aside className="explore-rail"><section className="explore-panel"><div className="explore-panel-head"><div><span className="section-kicker">PUBLIC WARNING FEED</span><h2>Current alerts</h2></div><button className="enterprise-text" onClick={() => setSection('alerts')}>View all</button></div>{alertState === 'loading' ? <p className="explore-inline-status">Loading approved warnings…</p> : alerts.length ? alerts.slice(0, 4).map((alert) => <article className="brief-alert" key={alert.id}><span className={`alert-rail ${alert.severity?.toLowerCase().replaceAll(' ', '-')}`} /><div><b>{alert.title}</b><small>{alert.area_label} · {alert.severity} · {fmt(alert.starts_at || alert.created_at)}</small></div></article>) : <p className="explore-inline-status">No active approved warnings. This is not an all-clear.</p>}</section><section className="explore-panel"><span className="section-kicker">WEATHER PROVIDER</span><h2>{place}</h2>{weatherState === 'ready' ? <div className="weather-primary compact"><b>{current.temperature_2m == null ? '—' : `${Math.round(current.temperature_2m)}°C`}</b><span>{current.precipitation == null ? 'Rainfall unavailable' : `${current.precipitation} mm current precipitation`}</span><small>{weather.provider} · {fmt(weather.retrieved_at)}</small></div> : <p className="explore-inline-status">{weatherState === 'loading' ? 'Retrieving provider forecast…' : weatherState === 'error' ? message : 'Provider data not loaded.'}</p>}<button className="enterprise-button full" onClick={() => setSection('map')}>Select location</button></section><section className="explore-panel guest-protected"><div><LockKeyhole size={17} /><b>Personal monitoring</b></div><p>Save locations, subscribe to alerts, submit field reports and keep private farm records.</p><button className="enterprise-text" onClick={() => auth('Locations', 'Saved monitoring locations are private to your account.')}>Sign in for personal tools <ArrowRight size={14} /></button></section></aside></div>
    <div className="explore-bottom-grid"><button onClick={() => setSection('predictions')}><Gauge size={19} /><span><b>Forecasting</b><small>{prediction?.available ? 'Public model available' : 'No validated flood model deployed'}</small></span><ArrowRight size={16} /></button><button onClick={() => setSection('agriculture')}><Leaf size={19} /><span><b>Agriculture and livestock</b><small>Public guidance and protected assessment tools</small></span><ArrowRight size={16} /></button><button onClick={() => setSection('education')}><BookOpen size={19} /><span><b>Preparedness resources</b><small>Source-aware information for safer decisions</small></span><ArrowRight size={16} /></button></div>
    <section className="explore-field-photos"><div><span className="section-kicker">FIELD MONITORING CONTEXT</span><h2>Equipment and watershed conditions</h2><p>Illustrative imagery, not live FLOOD GATE station data. Image credits are shown with each photograph.</p></div><div className="field-photo-grid"><figure><img src="/images/field-station-river.webp" alt="Water level monitoring equipment beside a river" loading="lazy" /><figcaption><b>River monitoring equipment</b><small>Reference credit: Pender County / pendersheriff.com</small></figcaption></figure><figure><img src="/images/field-station-flood.webp" alt="Solar-powered river monitoring equipment" loading="lazy" /><figcaption><b>Solar-powered monitoring</b><small>Reference credit: Getty Images</small></figcaption></figure><figure><img src="/images/rainfall-catchment.webp" alt="Rain clouds over a river catchment" loading="lazy" /><figcaption><b>Rainfall catchment</b><small>Reference credit: Getty Images</small></figcaption></figure></div></section>
  </>;

  return <main className={`explore-workspace ${screen === 'explore' && section === 'home' ? 'community-fullscreen' : ''}`}>
    {sidebarOpen && <button className="explore-sidebar-scrim" aria-label="Close public navigation" onClick={() => setSidebarOpen(false)} />}<aside className={`explore-sidebar ${sidebarOpen ? 'mobile-open' : ''}`}><a href="#home" className="explore-brand"><img src="/brand/flood-gate-mark.svg" alt="" /><span><b>FLOOD GATE</b><small>PUBLIC EXPLORE</small></span></a><div className="explore-sidebar-label">PUBLIC INTELLIGENCE</div><nav aria-label="Explore public information">{MODULES.map(([key, label, Icon]) => <button key={key} className={section === key ? 'selected' : ''} onClick={() => { setSection(key); setSidebarOpen(false); }}><Icon size={17} /><span>{label}</span></button>)}</nav><div className="explore-sidebar-bottom"><div className="guest-indicator"><span /> Guest access</div><button onClick={() => auth('Home', 'Sign in to access your personal FLOOD GATE workspace.')}><Users size={16} /> Sign in or register</button></div></aside>
    <section className="explore-main"><header className="explore-console-header"><div className="explore-breadcrumb"><button className="explore-menu-button" aria-label="Open public modules" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen((value) => !value)}><Menu size={18} /></button><span>FLOOD GATE</span><i>/</i>{pageTitle}</div><div className="explore-header-actions"><label className="console-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') search(event); }} placeholder="Search public locations" aria-label="Search public locations" /><button onClick={search} aria-label="Search"><ArrowRight size={15} /></button></label><button className="enterprise-button locate-guest-button" onClick={requestLocation}><LocateFixed size={14} /> My location</button><span className="public-mode-tag"><i /> PUBLIC MODE</span><button className="theme-button" aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => setTheme((value) => value === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button><button className="enterprise-button" onClick={() => auth('Home', 'Sign in to access your account.')}>Sign in</button></div></header><div className="explore-content"><div className="explore-page-heading"><div><span className="section-kicker">PUBLIC ENVIRONMENTAL INTELLIGENCE</span><h1>{pageTitle}</h1><p>Public information and provider outputs are labeled with their source and limitations.</p></div><span className="guest-readonly"><LockKeyhole size={14} /> Read-only public access</span></div>{locationMessage && <p className="location-consent-status" role="status">{locationMessage}</p>}{content}<footer className="explore-console-footer">FLOOD GATE · Public data does not replace emergency authority directions. <span>Guest session · {Math.max(0, Math.ceil((guestExpiresAt - clockNow) / 60000))} minutes remaining</span></footer></div></section>
    <nav className="explore-mobile-nav" aria-label="Public modules">{MODULES.slice(0, 4).map(([key, label, Icon]) => <button key={key} className={section === key ? 'active' : ''} aria-current={section === key ? 'page' : undefined} onClick={() => setSection(key)}><Icon size={18} /><span>{label === 'Situation overview' ? 'Overview' : label}</span></button>)}<button onClick={() => setMoreOpen((value) => !value)} aria-expanded={moreOpen}><MoreHorizontal size={19} /><span>More</span></button></nav>{moreOpen && <div className="explore-more-menu">{MODULES.slice(4).map(([key, label, Icon]) => <button key={key} onClick={() => { setSection(key); setMoreOpen(false); }}><Icon size={17} />{label}</button>)}</div>}
  </main>;
}
