import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installApiTokenFetch } from './apiToken';
import './index.css';

installApiTokenFetch();

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root elementi bulunamadı (index.html).');

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>
);
