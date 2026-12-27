import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import './styles/global.css';
import './styles/market-style.css';
import {StylePage} from './pages/StylePage.tsx';

createRoot(document.getElementById('root')!).render(<StrictMode><StylePage/></StrictMode>);
