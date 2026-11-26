import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import '../index.css';
import { SettingsApp } from './SettingsApp';

// The settings window is a normal app window: opaque, selectable text in inputs.
document.body.style.background = '#121215';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SettingsApp />
  </StrictMode>,
);
