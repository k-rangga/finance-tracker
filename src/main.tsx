import { StrictMode, useCallback, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import s from './styles/ui.module.css';
import App from './App';
import { SettingsProvider } from './lib/settings';
import { DataProvider, type DataBootState } from './lib/data';
import { backend } from './lib/backend';
import { Logo } from './components/Logo';
import { LoadingScreen } from './components/LoadingScreen';
import { applyTheme, getTheme } from './lib/theme';
import { onVercel } from './lib/supabase';
import { AuthGate, type AuthGateStatus } from './components/SignIn';
import { preloadCycleStoryLazy } from './screens/story3d/lazyPreload';

// Before the first paint, so the page never flashes the other theme.
applyTheme(getTheme());

const BOOT_AT = Date.now();
const MIN_LOAD_MS = 1200;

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

/** Keeps one persistent LoadingScreen mounted seamlessly across auth check, data load, sync, and enter. */
function BootShell() {
  const [authStatus, setAuthStatus] = useState<AuthGateStatus>(onVercel ? 'checking' : 'signed-in');
  const [dataBoot, setDataBoot] = useState<DataBootState | null>(null);

  const handleAuthStatus = useCallback((status: AuthGateStatus) => {
    setAuthStatus(status);
    if (status !== 'signed-in') setDataBoot(null);
  }, []);

  const providerNode = (
    <DataProvider
      backend={backend}
      minLoadMs={MIN_LOAD_MS}
      bootAt={BOOT_AT}
      preload={preloadCycleStoryLazy}
      maxPreloadMs={1600}
      maxSyncMs={3500}
      onBootState={setDataBoot}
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

  const showOverlay = authStatus === 'checking' || (authStatus === 'signed-in' && (dataBoot?.visible ?? true));

  return (
    <>
      {onVercel ? <AuthGate onStatus={handleAuthStatus}>{providerNode}</AuthGate> : providerNode}
      {showOverlay && (
        <LoadingScreen
          bootAt={BOOT_AT}
          ready={dataBoot?.ready ?? false}
          preloadDone={dataBoot?.preloadDone ?? false}
          bootSync={dataBoot?.bootSync ?? { phase: 'idle' }}
          onEntering={dataBoot?.beginEnter}
          onEnter={dataBoot?.enterNow}
          onSkipSync={dataBoot?.skipSync}
        />
      )}
    </>
  );
}

// Apps Script: Google signs you in before it serves the page. Vercel: sign in by email link first.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BootShell />
  </StrictMode>,
);
