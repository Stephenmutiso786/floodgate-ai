import React, { useEffect, useState } from 'react';
import { Check, MapPin } from 'lucide-react';
import './county-assignment-editor.css';

export default function CountyAssignmentEditor({ userId, counties = [], availableCounties = [], onSave }) {
  const [selected, setSelected] = useState(counties);
  const [busy, setBusy] = useState(false);

  useEffect(() => setSelected(counties), [counties]);

  async function save() {
    setBusy(true);
    try { await onSave(selected); }
    finally { setBusy(false); }
  }

  return <details className="county-assignment-editor">
    <summary><MapPin size={13} /> {counties.length ? `${counties.length} assigned` : 'Assign counties'}</summary>
    <div className="county-assignment-popover">
      <p>Operations report access and draft warnings are limited to these counties.</p>
      <div className="county-assignment-tools"><button type="button" onClick={() => setSelected(availableCounties)}>Select all</button><button type="button" onClick={() => setSelected([])}>Clear</button></div>
      <div className="county-assignment-options">{availableCounties.map((county) => <label key={`${userId}-${county}`}><input type="checkbox" checked={selected.includes(county)} onChange={(event) => setSelected((items) => event.target.checked ? [...items, county] : items.filter((item) => item !== county))} />{county}</label>)}</div>
      <button type="button" className="primary" onClick={save} disabled={busy || !availableCounties.length}><Check size={13} />{busy ? 'Saving…' : 'Save county scope'}</button>
    </div>
  </details>;
}
