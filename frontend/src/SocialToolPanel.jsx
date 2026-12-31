import React, { useEffect, useRef, useState } from 'react';
import { MapContainer, TileLayer, CircleMarker, Popup, useMapEvents } from 'react-leaflet';
import { ArrowLeft, CloudRain, Leaf, LocateFixed, RefreshCw, ShieldAlert, Waves } from 'lucide-react';
import KenyaCountyLayer from './KenyaCountyLayer.jsx';
import { countyCenter, loadKenyaCounties } from './kenyaCounties.js';
import './social-tools.css';

const START = [-1.2864, 36.8172];

function MapPoint({ onSelect }) {
  useMapEvents({ click(event) { onSelect(event.latlng.lat, event.latlng.lng); } });
  return null;
}

function displayTime(value) {
  if (!value) return 'Time unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : date.toLocaleString();
}

export default function SocialToolPanel({ section, request, onBack, onAuth }) {
  const [coords, setCoords] = useState(START);
  const [county, setCounty] = useState('');
  const [weather, setWeather] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [prediction, setPrediction] = useState(null);
  const [countyFeatures, setCountyFeatures] = useState([]);
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [error, setError] = useState('');
  const requestRef = useRef(request);
  requestRef.current = request;

  useEffect(() => {
    let alive = true;
    loadKenyaCounties().then((data) => { if (alive) setCountyFeatures(data.features || []); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!['overview', 'map', 'weather', 'alerts', 'predictions'].includes(section)) return undefined;
    let alive = true;
    setLoading(true);
    setError('');
    const tasks = [];
    if (['overview', 'map', 'alerts'].includes(section)) {
      tasks.push(requestRef.current('/api/v1/alerts/public').then((data) => {
        if (alive) setAlerts(data.alerts || []);
      }));
    }
    if (['overview', 'map', 'weather'].includes(section)) {
      const [latitude, longitude] = coords;
      tasks.push(requestRef.current(`/api/v1/public/weather?latitude=${latitude}&longitude=${longitude}`).then((data) => {
        if (alive) setWeather(data);
      }));
    }
    if (['overview', 'predictions'].includes(section)) {
      tasks.push(requestRef.current('/api/v1/public/predictions/status').then((data) => {
        if (alive) setPrediction(data);
      }));
    }
    Promise.allSettled(tasks).then((results) => {
      if (!alive) return;
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) setError(failure.reason?.message || 'FLOOD GATE could not load this public module.');
      setLoading(false);
    });
    return () => { alive = false; };
  }, [section, coords[0], coords[1], refreshKey]);

  function selectCounty(name, center) {
    if (!center) {
      const feature = countyFeatures.find((item) => item.properties?.shapeName === name);
      if (feature) center = countyCenter(feature);
    }
    if (!center) return;
    setCounty(name);
    setCoords(center);
  }

  const current = weather?.current || {};
  const title = ({ overview: 'Flood watch', map: 'Kenya monitoring map', weather: 'Weather outlook', alerts: 'Approved public warnings', predictions: 'Flood model status', agriculture: 'Agriculture and livestock', education: 'Preparedness resources' })[section] || 'FLOOD GATE tools';

  return <section className="fg-social-tool-panel">
    <header className="fg-social-tool-heading">
      <button type="button" onClick={onBack} aria-label="Back to FLOOD GATE tools"><ArrowLeft size={18} /><span>Tools</span></button>
      <div><small>FLOOD GATE PUBLIC TOOLS</small><h2>{title}</h2></div>
      {['overview', 'map', 'weather', 'alerts', 'predictions'].includes(section) && <button type="button" onClick={() => setRefreshKey((value) => value + 1)} aria-label="Refresh public information" disabled={loading}><RefreshCw size={17} /></button>}
    </header>
    {error && <div className="fg-tool-alert" role="status"><b>Public data could not load</b><span>{error}</span><small>Check the API service and guest-module access in Administration.</small></div>}
    {loading && <p className="fg-tool-loading">Loading current FLOOD GATE information…</p>}

    {(section === 'overview' || section === 'map') && <div className="fg-tool-map-layout">
      <div className="fg-tool-map-card">
        <div className="fg-tool-map-controls"><label>Forecast location<select value={county} onChange={(event) => selectCounty(event.target.value)}><option value="">Choose a county or tap map</option>{countyFeatures.map((feature) => { const name = feature.properties?.shapeName; return name ? <option key={name} value={name}>{name}</option> : null; })}</select></label><span><LocateFixed size={14} /> {county || 'Tap a point on the map'}</span></div>
        <div className="fg-tool-map-frame"><MapContainer center={coords} zoom={county ? 7 : 5} scrollWheelZoom aria-label="FLOOD GATE Kenya public map"><TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" /><KenyaCountyLayer alerts={alerts} selectedCounty={county} onSelectCounty={selectCounty} /><MapPoint onSelect={(latitude, longitude) => { setCounty(''); setCoords([latitude, longitude]); }} /><CircleMarker center={coords} radius={8} pathOptions={{ color: '#f6ffff', weight: 2, fillColor: '#20d6d2', fillOpacity: 0.9 }}><Popup>{county || 'Selected forecast point'} · {coords[0].toFixed(4)}, {coords[1].toFixed(4)}</Popup></CircleMarker></MapContainer></div>
        <p>County boundaries are public reference data. Tap the map or choose a county to request a forecast. Forecasts are not river gauge measurements.</p>
      </div>
      <aside className="fg-tool-weather-card"><span><CloudRain size={17} /> OPEN-METEO FORECAST</span><h3>{county || 'Selected point'}</h3>{weather ? <><strong>{current.temperature_2m == null ? '—' : `${Math.round(current.temperature_2m)}°C`}</strong><dl><div><dt>Rain</dt><dd>{current.precipitation == null ? '—' : `${current.precipitation} mm`}</dd></div><div><dt>Humidity</dt><dd>{current.relative_humidity_2m == null ? '—' : `${current.relative_humidity_2m}%`}</dd></div><div><dt>Wind</dt><dd>{current.wind_speed_10m == null ? '—' : `${current.wind_speed_10m} km/h`}</dd></div></dl><small>{weather.provider} · Retrieved {displayTime(weather.retrieved_at)}</small><p>{weather.warning}</p></> : <p>Forecast values will appear here after the provider responds.</p>}</aside>
    </div>}

    {(section === 'overview' || section === 'alerts') && <div className="fg-tool-section-block"><div className="fg-tool-section-title"><ShieldAlert size={17} /><div><h3>Approved warnings</h3><small>Only currently active alerts approved by an authorized administrator are shown.</small></div><b>{alerts.length}</b></div>{alerts.length ? <div className="fg-tool-alert-list">{alerts.map((alert) => <article key={alert.id}><span className={`fg-tool-severity ${alert.severity?.toLowerCase().replaceAll(' ', '-')}`}>{alert.severity}</span><div><h4>{alert.title}</h4><small>{alert.area_label} · {displayTime(alert.starts_at || alert.created_at)}</small><p>{alert.message}</p><p><b>Recommended action:</b> {alert.safety_action}</p><small>Source: {alert.information_source}</small></div></article>)}</div> : !loading && !error && <p className="fg-tool-empty">No active approved warnings are listed. That is not an all-clear.</p>}</div>}

    {(section === 'overview' || section === 'predictions') && <div className="fg-tool-model-card"><Waves size={18} /><div><small>MODEL GOVERNANCE</small><h3>{prediction?.available ? 'Public model available' : 'No validated flood model deployed'}</h3><p>{prediction?.message || 'Checking the public model status…'}</p><p>FLOOD GATE will not display a flood probability without sourced labels and independent validation.</p></div></div>}

    {section === 'weather' && weather && <div className="fg-tool-section-block"><h3>Next forecast periods</h3><div className="fg-tool-forecast-table"><table><thead><tr><th>Valid time</th><th>Rain</th><th>Rain chance</th><th>Temperature</th><th>Humidity</th></tr></thead><tbody>{(weather.hourly || []).slice(0, 12).map((row, index) => <tr key={`${row.valid_at}-${index}`}><td>{displayTime(row.valid_at)}</td><td>{row.precipitation_mm ?? '—'} mm</td><td>{row.precipitation_probability ?? '—'}%</td><td>{row.temperature_c ?? '—'}°C</td><td>{row.relative_humidity_pct ?? '—'}%</td></tr>)}</tbody></table></div><p>{weather.attribution}</p><small>Forecast model output, not a local gauge measurement or official flood warning.</small></div>}

    {section === 'agriculture' && <div className="fg-tool-guidance-grid"><article><Leaf size={18} /><h3>Crop health</h3><p>Inspect affected plants, note when symptoms began, and compare more than one plant before taking action.</p><button onClick={() => onAuth?.('Sign in to save a crop photo and access your private crop records.')}>Open crop scanner</button></article><article><Leaf size={18} /><h3>Livestock health</h3><p>Separate animals with possible contagious symptoms and ask a qualified veterinary professional to assess them.</p><button onClick={() => onAuth?.('Sign in to keep private livestock health records.')}>Open livestock health</button></article><article><CloudRain size={18} /><h3>Farm records</h3><p>Record farm location and seasonal information. No locally validated yield-prediction model is currently deployed.</p><button onClick={() => onAuth?.('Sign in to manage your farm records and request available farm guidance.')}>Open farm tools</button></article></div>}

    {section === 'education' && <div className="fg-tool-guidance-grid"><article><ShieldAlert size={18} /><h3>Before heavy rain</h3><p>Plan routes to higher ground and keep essential documents and medicines accessible.</p></article><article><Waves size={18} /><h3>During flooding</h3><p>Follow official county and national instructions. Never walk or drive through moving floodwater.</p></article><article><CloudRain size={18} /><h3>Read the source</h3><p>Forecast output is a model estimate. Community reports are unverified unless a named reviewer confirms their status.</p></article></div>}
  </section>;
}
