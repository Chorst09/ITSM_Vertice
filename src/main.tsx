import {lazy, Suspense} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Página pública do produto: carregada só nesse endereço, fora do app logado
const ProductLanding = lazy(() => import('./landing/ProductLanding'));
const isProductPage = /^\/produto\/?$/.test(window.location.pathname);

createRoot(document.getElementById('root')!).render(
  isProductPage ? (
    <Suspense fallback={null}>
      <ProductLanding />
    </Suspense>
  ) : (
    <App />
  )
);
