import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import './styles/global.css';
import {RotationPage} from './pages/RotationPage.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode><RotationPage /></StrictMode>
);
