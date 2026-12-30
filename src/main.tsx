import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installAndroidBridgeShim, installTauriBridgeShim, isAndroidRuntime } from './lib/desktopBridge';
import App from './App';
import './index.css';

if (isAndroidRuntime()) {
  installAndroidBridgeShim();
} else {
  installTauriBridgeShim();
  try {
    if (new URLSearchParams(window.location.search).get('tv') === '1') {
      document.documentElement.setAttribute('data-platform', 'android-tv');
      if (localStorage.getItem('unison-theme') !== 'light') {
        document.documentElement.setAttribute('data-theme', 'dark');
      }
    }
  } catch {
    // ignore
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
