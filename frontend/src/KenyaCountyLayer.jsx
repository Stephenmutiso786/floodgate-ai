import React, { useEffect, useMemo, useState } from 'react';
import { GeoJSON, useMap } from 'react-leaflet';
import L from 'leaflet';
import { countyCenter, loadKenyaCounties } from './kenyaCounties.js';

const severities = [
  { label: 'critical', color: '#db3935' },
  { label: 'high', color: '#ed7b26' },
  { label: 'moderate', color: '#e4ba35' },
  { label: 'low', color: '#39a66d' },
];

function matchingSeverity(county, alerts) {
  const name = county.toLowerCase();
  const matches = (alerts || []).filter((alert) => String(alert.area_label || '').toLowerCase().includes(name));
  for (const severity of severities) {
    if (matches.some((alert) => String(alert.severity || '').toLowerCase().includes(severity.label))) return severity.color;
  }
  return null;
}

function CountyFeatures({ data, alerts, selectedCounty, onSelectCounty }) {
  const map = useMap();
  useEffect(() => {
    if (!selectedCounty) return;
    const feature = data.features.find((item) => item.properties?.shapeName === selectedCounty);
    if (feature) {
      const layer = L.geoJSON(feature);
      map.fitBounds(layer.getBounds(), { padding: [28, 28], maxZoom: 9, animate: true });
    }
  }, [data, map, selectedCounty]);

  const style = (feature) => {
    const name = feature?.properties?.shapeName || '';
    const risk = matchingSeverity(name, alerts);
    const selected = name === selectedCounty;
    return {
      color: selected ? '#b9f2ce' : risk || '#52bd7d',
      weight: selected ? 2.7 : risk ? 2.3 : 1.35,
      opacity: 0.95,
      fillColor: risk || (selected ? '#289c62' : '#2c8954'),
      fillOpacity: risk ? 0.24 : selected ? 0.18 : 0.035,
    };
  };

  const onEachFeature = (feature, layer) => {
    const name = feature.properties?.shapeName || 'County';
    const risk = matchingSeverity(name, alerts);
    layer.bindTooltip(name, {
      permanent: true,
      direction: 'center',
      className: 'kenya-county-label',
      opacity: 0.94,
    });
    layer.bindPopup(`<strong>${name} County</strong>${risk ? `<br/><span>Approved warning: ${risk === '#db3935' ? 'Critical' : risk === '#ed7b26' ? 'High' : risk === '#e4ba35' ? 'Moderate' : 'Low'}</span>` : '<br/><span>No matching public warning listed</span>'}`);
    layer.on({ click: () => onSelectCounty?.(name, countyCenter(feature)) });
  };

  const alertRevision = alerts.map((alert) => `${alert.id}-${alert.severity}-${alert.area_label}`).join('|');
  return <GeoJSON key={`${selectedCounty}:${alertRevision}`} data={data} style={style} onEachFeature={onEachFeature} />;
}

export default function KenyaCountyLayer({ alerts = [], selectedCounty = '', onSelectCounty }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    loadKenyaCounties().then((value) => { if (active) setData(value); })
      .catch((reason) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, []);
  const features = useMemo(() => data?.features || [], [data]);
  if (error || !data) return null;
  return <>
    <CountyFeatures data={data} alerts={alerts} selectedCounty={selectedCounty} onSelectCounty={onSelectCounty} />
    <div className="leaflet-top leaflet-left county-map-count" aria-live="polite">
      <span>{features.length} counties</span>
      <small>County boundaries · geoBoundaries / RCMRD · 2020</small>
    </div>
  </>;
}

export function KenyaCountySelect({ value = '', onChange, className = '' }) {
  const [features, setFeatures] = useState([]);
  useEffect(() => {
    let active = true;
    loadKenyaCounties().then((data) => { if (active) setFeatures(data.features); }).catch(() => {});
    return () => { active = false; };
  }, []);
  return <label className={`county-select ${className}`}>
    <span>County</span>
    <select value={value} onChange={(event) => {
      const feature = features.find((item) => item.properties?.shapeName === event.target.value);
      if (feature) onChange?.(event.target.value, countyCenter(feature));
    }}>
      <option value="">All 47 counties</option>
      {features.map((feature) => {
        const name = feature.properties?.shapeName;
        return <option key={name} value={name}>{name}</option>;
      })}
    </select>
  </label>;
}
