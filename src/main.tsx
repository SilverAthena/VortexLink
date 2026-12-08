import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { PreferencesProvider } from './context/PreferencesContext.tsx';
import { initVortexExtensionBridge } from './utils/extensionBridge.ts';
import './index.css';

async function bootstrap(): Promise<void> {
  try {
    await initVortexExtensionBridge();
  } catch {
    // Non-fatal: continue mounting app
  }
  createRoot(document.getElementById('root')!).render(
    <PreferencesProvider>
      <App />
    </PreferencesProvider>,
  );
}

void bootstrap();
