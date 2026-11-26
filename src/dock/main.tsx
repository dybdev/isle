import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import '../index.css';
import { isTauri } from '../lib/native';
import { Dock } from './Dock';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* In a plain browser, paint a stand-in desktop so the transparent overlay is visible. */}
    {!isTauri && <div className="fixed inset-0 -z-10 bg-[radial-gradient(120%_90%_at_80%_100%,#3a4a7a_0%,#1b2140_45%,#0d0f1c_100%)]" />}
    <Dock />
  </StrictMode>,
);
