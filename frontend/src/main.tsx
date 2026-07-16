import React from 'react';
import ReactDOM from 'react-dom/client';
import { HeroUIProvider } from '@heroui/system';
import { BrowserRouter } from 'react-router-dom';
import { ThemeProvider } from './store/theme';
import { I18nProvider } from './store/i18n';
import App from './App';
import './styles/globals.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <I18nProvider>
        <HeroUIProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </HeroUIProvider>
      </I18nProvider>
    </ThemeProvider>
  </React.StrictMode>
);
