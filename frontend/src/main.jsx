import React from 'react'; import {createRoot} from 'react-dom/client'; import App from './App'; import './style.css'; import './enterprise.css'; import './design-system.css'; import './visual-upgrade.css'; import './reference-ui.css'; import './social-feed.css';
createRoot(document.getElementById('root')).render(<App/>);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js', { scope: '/' }).catch((error) => {
      console.warn('FLOOD GATE offline app shell could not be registered.', error);
    });
  });
}
