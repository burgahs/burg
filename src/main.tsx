import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({immediate: true});
}

// Disable Safari multi-touch gesture zoom without blocking compositor touch scrolling
document.addEventListener('gesturestart', (e) => e.preventDefault(), {passive: false});
document.addEventListener('gesturechange', (e) => e.preventDefault(), {passive: false});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
