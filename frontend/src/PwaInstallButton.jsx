import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';

let deferredInstallPrompt = null;
const INSTALL_AVAILABLE_EVENT = 'flood-gate-install-available';

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    window.dispatchEvent(new Event(INSTALL_AVAILABLE_EVENT));
  });
}

function supportsWebInstall() {
  return typeof navigator !== 'undefined' && typeof navigator.install === 'function';
}

function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

export default function PwaInstallButton({ compact = false }) {
  const [installAvailable, setInstallAvailable] = useState(() => supportsWebInstall() || Boolean(deferredInstallPrompt));
  const [installed, setInstalled] = useState(() => typeof window !== 'undefined' && isStandalone());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const available = () => setInstallAvailable(supportsWebInstall() || Boolean(deferredInstallPrompt));
    const installedNow = () => {
      deferredInstallPrompt = null;
      setInstalled(true);
      setInstallAvailable(false);
      setMessage('FLOOD GATE was installed.');
    };
    window.addEventListener(INSTALL_AVAILABLE_EVENT, available);
    window.addEventListener('appinstalled', installedNow);
    return () => {
      window.removeEventListener(INSTALL_AVAILABLE_EVENT, available);
      window.removeEventListener('appinstalled', installedNow);
    };
  }, []);

  async function install() {
    if (installed || busy) return;
    setBusy(true);
    setMessage('');
    try {
      if (supportsWebInstall()) {
        // Call from this click handler so the browser receives the user gesture.
        await navigator.install();
        setInstalled(true);
        setInstallAvailable(false);
        setMessage('FLOOD GATE was installed or opened.');
        return;
      }
      const prompt = deferredInstallPrompt;
      if (!prompt) {
        setInstallAvailable(false);
        return;
      }
      deferredInstallPrompt = null;
      setInstallAvailable(false);
      await prompt.prompt();
      const result = await prompt.userChoice;
      if (result?.outcome === 'accepted') {
        setInstalled(true);
        setMessage('FLOOD GATE was installed.');
      } else {
        setMessage('Installation was canceled. You can try again later.');
      }
    } catch (error) {
      setMessage(error?.name === 'AbortError' ? 'Installation was canceled or is unavailable right now.' : 'The browser could not start installation.');
      if (error?.name !== 'AbortError') console.error('FLOOD GATE PWA installation failed.', error);
    } finally {
      setBusy(false);
    }
  }

  // Browsers control whether installation is available. Do not show a fake
  // install button that can only open a page of manual instructions.
  if (!installAvailable && !installed) return null;

  return <>
    <button type="button" className={`fg-pwa-install${compact ? ' compact' : ''}`} onClick={install} disabled={installed || busy}
      aria-label={installed ? 'FLOOD GATE is installed' : 'Install FLOOD GATE as an app'}
      title={installed ? 'FLOOD GATE is installed' : 'Install FLOOD GATE as an app'}>
      <Download size={compact ? 18 : 15} />{!compact && <span>{installed ? 'App installed' : busy ? 'Opening…' : 'Install app'}</span>}
    </button>
    {message && <span className="fg-pwa-install-status" role="status">{message}</span>}
  </>;
}
