import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import './styles/global.css';
import './styles/sentiment.css';
import {SentimentPage} from './pages/SentimentPage.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode><SentimentPage /></StrictMode>
);
