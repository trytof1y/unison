import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installAndroidBridgeShim, installTauriBridgeShim, isAndroidRuntime } from './lib/desktopBridge';
import App from './App';
import './index.css';

if (isAndroidRuntime()) {
  installAndroidBridgeShim();
} else {
  installTauriBridgeShim();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
