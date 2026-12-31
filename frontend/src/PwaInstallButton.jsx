import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

let deferredInstallPrompt = null;

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    window.dispatchEvent(new Event('flood-gate-install-available'));
  });
}

function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

export default function PwaInstallButton({ compact = false }) {
  const [installAvailable, setInstallAvailable] = useState(Boolean(deferredInstallPrompt));
  const [installed, setInstalled] = useState(() => typeof window !== 'undefined' && isStandalone());
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    const available = () => setInstallAvailable(Boolean(deferredInstallPrompt));
    const installedNow = () => { setInstalled(true); setShowHelp(false); };
    window.addEventListener('flood-gate-install-available', available);
    window.addEventListener('appinstalled', installedNow);
    return () => {
      window.removeEventListener('flood-gate-install-available', available);
      window.removeEventListener('appinstalled', installedNow);
    };
  }, []);

  async function install() {
    if (installed) return;
    if (!deferredInstallPrompt) {
      setShowHelp(true);
      return;
    }
    const prompt = deferredInstallPrompt;
    deferredInstallPrompt = null;
    setInstallAvailable(false);
    await prompt.prompt();
    const result = await prompt.userChoice;
    if (result?.outcome === 'accepted') setInstalled(true);
  }

  return <>
    <button type="button" className={`fg-pwa-install${compact ? ' compact' : ''}`} onClick={install} disabled={installed} aria-label={installed ? 'FLOOD GATE is installed' : 'Install FLOOD GATE as an app'} title={installed ? 'FLOOD GATE is installed' : 'Install FLOOD GATE as an app'}>
      <Download size={compact ? 18 : 15} />{!compact && <span>{installed ? 'App installed' : 'Install app'}</span>}
    </button>
    {showHelp && <div className="fg-pwa-dialog-scrim" role="presentation" onMouseDown={() => setShowHelp(false)}>
      <section className="fg-pwa-dialog" role="dialog" aria-modal="true" aria-labelledby="fg-pwa-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><span>FLOOD GATE</span><h2 id="fg-pwa-title">Install the app</h2></div><button type="button" onClick={() => setShowHelp(false)} aria-label="Close install instructions"><X size={18} /></button></header>
        <p>{installAvailable ? 'Your browser can install FLOOD GATE as an app.' : 'Use your browser menu to add FLOOD GATE to your home screen.'}</p>
        <ol><li>Open the browser menu or Share menu.</li><li>Choose <b>Install app</b> or <b>Add to Home Screen</b>.</li><li>Confirm. FLOOD GATE will open in its own app window.</li></ol>
        <button className="fg-pwa-dialog-done" type="button" onClick={() => setShowHelp(false)}>Done</button>
      </section>
    </div>}
  </>;
}
