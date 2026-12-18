import { useEffect, useState } from "react";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { Workbench } from "./Workbench.tsx";
import { APPS } from "./apps/registry.ts";
import { fetchStatus, type LiveStatus } from "./live.ts";

export type Mode = "local" | "live" | "recorded";

function readParam(name: string): string | null {
  if (typeof location === "undefined") return null;
  return new URLSearchParams(location.search).get(name);
}

export function App() {
  const [appId, setAppId] = useState(() => readParam("app") ?? localStorage.getItem("playdiff.app") ?? APPS[0]!.id);
  const [mode, setMode] = useState<Mode>(() => (readParam("mode") as Mode | null) ?? "local");
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">(() => (localStorage.getItem("playdiff.theme") as "light" | "dark" | null) ?? "light");
  const app = APPS.find((a) => a.id === appId) ?? APPS[0]!;

  useEffect(() => {
    void fetchStatus().then(setStatus);
  }, []);
  useEffect(() => {
    localStorage.setItem("playdiff.app", app.id);
  }, [app.id]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("playdiff.theme", theme);
  }, [theme]);

  const serverState =
    status === null
      ? "server offline (static build)"
      : status.live.configured
        ? `Nexus key configured · ${status.live.remaining}/${status.live.max} calls left`
        : "no Nexus key on server";

  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to workbench
      </a>
      <header className="topbar">
        <div className="wordmark" aria-label="PlayDiff">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <rect x="2" y="5" width="9" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <rect x="13" y="5" width="9" height="14" rx="2" fill="var(--amber)" stroke="currentColor" strokeWidth="1.8" />
          </svg>
          <span>PlayDiff</span>
        </div>
        <label className="top-field">
          <span className="sr-only">Application</span>
          <select value={app.id} onChange={(e) => setAppId(e.target.value)} aria-label="Application">
            {APPS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.summary}
              </option>
            ))}
          </select>
        </label>
        <label className="top-field">
          <span className="sr-only">Mode</span>
          <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} aria-label="Mode">
            <option value="local">Local example (keyless)</option>
            <option value="live" disabled={!status?.live.configured}>
              Live Nexus{status?.live.configured ? "" : " (unavailable)"}
            </option>
          </select>
        </label>
        <span className={"mode-pill " + mode}>{mode === "local" ? "LOCAL" : mode === "live" ? "LIVE" : "RECORDED"}</span>
        <span className="top-status small">{serverState}</span>
        <button
          type="button"
          className="btn small ghost"
          onClick={() => setTheme(theme === "light" ? "dark" : "light")}
          aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
        >
          {theme === "light" ? "Dark" : "Light"}
        </button>
      </header>
      <ErrorBoundary key={app.id + mode} appId={app.id}>
        <Workbench app={app} mode={mode} liveStatus={status} onMode={setMode} />
      </ErrorBoundary>
    </div>
  );
}
