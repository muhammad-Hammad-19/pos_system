import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/lib/i18n';
import '@/styles/globals.css';
import { App } from '@/app/App';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

// Sanitize accidental markdown-backtick URLs such as `/%60#/reports/party-ledger`
if (
  typeof window !== 'undefined' &&
  (window.location.pathname.includes('%60') || window.location.pathname.includes('`'))
) {
  window.history.replaceState(null, '', `/${window.location.hash || '#/'}`);
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
