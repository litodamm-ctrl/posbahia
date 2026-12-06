import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);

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
