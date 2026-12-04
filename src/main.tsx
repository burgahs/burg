import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({immediate: true});
}

// Disable pinch-to-zoom and multi-touch zoom gestures across mobile browsers
document.addEventListener('gesturestart', (e) => e.preventDefault(), {passive: false});
document.addEventListener('gesturechange', (e) => e.preventDefault(), {passive: false});
document.addEventListener(
  'touchmove',
  (e) => {
    if (e.touches.length > 1) {
      e.preventDefault();
    }
  },
  {passive: false}
);

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
