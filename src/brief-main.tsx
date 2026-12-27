import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import './styles/global.css';
import './styles/brief.css';
import {BriefPage} from './pages/BriefPage.tsx';

createRoot(document.getElementById('root')!).render(<StrictMode><BriefPage/></StrictMode>);
