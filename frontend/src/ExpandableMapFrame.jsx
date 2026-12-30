import React, { useEffect, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';

export default function ExpandableMapFrame({ children, className = '', label = 'map' }) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!expanded) return undefined;
    const previousOverflow = document.body.style.overflow;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [expanded]);

  return <div className={`map-expandable ${className}${expanded ? ' is-expanded' : ''}`}>
    <button
      type="button"
      className="map-expand-button"
      aria-label={`${expanded ? 'Exit full-screen' : 'Expand'} ${label}`}
      aria-expanded={expanded}
      title={`${expanded ? 'Exit full-screen' : 'Expand'} ${label}`}
      onClick={(event) => { event.stopPropagation(); setExpanded((value) => !value); }}
    >
      {expanded ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
      <span>{expanded ? 'Exit full-screen' : 'Expand map'}</span>
    </button>
    {children}
  </div>;
}
