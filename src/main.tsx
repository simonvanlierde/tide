import "./styles/global.css";
import { registerSW } from "virtual:pwa-register";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { ErrorBoundary, storedLanguage } from "./app/ErrorBoundary";
import { checkForUpdatesOnResume, setUpdateAction } from "./app/updateNotice";
import { loadRawAppState } from "./data/storage";
import { loadCatalog } from "./i18n";
import { AppStateProvider } from "./state/provider";

const container = document.getElementById("root");

if (!container) {
  throw new Error("Root container not found");
}

// Wait for the saved language's catalog, so the first frame is already translated.
// A failed load still renders: the provider waits for the catalog itself.
// No top-level await: with one, the bundler splits the state and provider modules out of
// the entry into more chunks. (The `schema` chunk comes from the React group in vite.config.ts.)
loadCatalog(storedLanguage(loadRawAppState()))
  .catch(() => undefined)
  .then(() =>
    createRoot(container).render(
      <StrictMode>
        <ErrorBoundary>
          <AppStateProvider>
            <App />
          </AppStateProvider>
        </ErrorBoundary>
      </StrictMode>,
    ),
  );

// Trusted Types: registerSW hands workbox-window "/sw.js" as a plain string, which the CSP
// blocks unless a `default` policy lets it through. Every other script URL stays blocked.
window.trustedTypes?.createPolicy("default", { createScriptURL: (url) => (url === "/sw.js" ? url : null) });

// A new worker waits (registerType "prompt"); the notice offers the reload, never automatic.
const updateServiceWorker = registerSW({
  onNeedRefresh: () => setUpdateAction(() => void updateServiceWorker(true)),
  onRegisteredSW: (_url, registration) => registration && checkForUpdatesOnResume(registration),
});
