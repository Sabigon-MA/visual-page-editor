import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Root from './Root';
import { initDesktop } from './components/Shell/fileActions';
import './index.css';
import './theme.css';
import { loadEditorFonts } from './model/fonts';

initDesktop();
loadEditorFonts();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
