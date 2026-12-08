import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);

// Al publicar una versión nueva, una pestaña que seguía abierta con la anterior pide pantallas que ya no existen
// («Failed to fetch dynamically imported module»): con internet, se recarga sola una vez para tomar la versión nueva.
window.addEventListener('vite:preloadError', (e) => {
  if (!navigator.onLine) return;
  let ultima = 0;
  try { ultima = Number(sessionStorage.getItem('bpos-recarga-version') || 0); } catch { /* sin almacenamiento */ }
  if (Date.now() - ultima < 60000) return; // ya se intentó: que se vea el error
  try { sessionStorage.setItem('bpos-recarga-version', String(Date.now())); } catch { /* sin almacenamiento */ }
  e.preventDefault();
  window.location.reload();
});

// La app queda guardada en el equipo para abrir sin internet (solo en la versión publicada).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then(async () => {
      const sw = await navigator.serviceWorker.ready;
      // Cada archivo de la app que se cargue (también los que se piden al vuelo) queda guardado.
      const enviar = (lista) => {
        const urls = lista.map((r) => r.name).filter((u) => u.startsWith(location.origin) && u.includes('/assets/'));
        if (urls.length) sw.active?.postMessage({ tipo: 'guardar', urls });
      };
      enviar(performance.getEntriesByType('resource'));
      try { new PerformanceObserver((l) => enviar(l.getEntries())).observe({ type: 'resource', buffered: false }); } catch { /* navegador viejo */ }
    }).catch(() => {});
  });
}
