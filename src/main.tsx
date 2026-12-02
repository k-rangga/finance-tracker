import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import s from './styles/ui.module.css';
import App from './App';
import { SettingsProvider } from './lib/settings';
import { DataProvider } from './lib/data';
import { backend } from './lib/backend';
import { Logo } from './components/Logo';
import { LoadingScreen } from './components/LoadingScreen';
import { applyTheme, getTheme } from './lib/theme';
import { onVercel } from './lib/supabase';
import { AuthGate } from './components/SignIn';
import { preloadCycleStory } from './screens/story3d/preload';

// Before the first paint, so the page never flashes the other theme.
applyTheme(getTheme());

const BOOT_AT = Date.now();
const MIN_LOAD_MS = 2800;

function Centered({ children }: { children: ReactNode }) {
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, textAlign: 'center', maxWidth: 360 }}>
        <Logo size={56} followCursor />
        {children}
      </div>
    </div>
  );
}

// Apps Script: Google signs you in before it serves the page. Vercel: sign in by email link first.
const app = (
  <DataProvider
    backend={backend}
    minLoadMs={MIN_LOAD_MS}
    bootAt={BOOT_AT}
    preload={preloadCycleStory}
    loading={({ ready, preloadDone, bootSync, beginEnter, enterNow, skipSync }) => (
      <LoadingScreen
        bootAt={BOOT_AT}
        ready={ready}
        preloadDone={preloadDone}
        bootSync={bootSync}
        onEntering={beginEnter}
        onEnter={enterNow}
        onSkipSync={skipSync}
      />
    )}
    failed={(msg, retry) => (
      <Centered>
        <h1 style={{ fontSize: 22 }}>Couldn&apos;t load your data</h1>
        <span style={{ fontSize: 14, color: 'var(--text-muted)' }}>{msg}</span>
        <button type="button" className={s.btnPrimary} onClick={retry}>
          Try again
        </button>
      </Centered>
    )}
  >
    <SettingsProvider>
      <App />
    </SettingsProvider>
  </DataProvider>
);
createRoot(document.getElementById('root')!).render(
  <StrictMode>{onVercel ? <AuthGate loading={<LoadingScreen bootAt={BOOT_AT} />}>{app}</AuthGate> : app}</StrictMode>,
);
