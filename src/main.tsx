import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installTauriBridgeShim } from './lib/desktopBridge';
import App from './App';
import './index.css';

installTauriBridgeShim();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
