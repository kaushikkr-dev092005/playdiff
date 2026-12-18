import { Component, type ReactNode } from "react";
import { clearSession } from "./store.ts";

/** Last line of defense: a render error shows a way out instead of a blank page. */
export class ErrorBoundary extends Component<{ appId: string; children: ReactNode }, { error: string | null }> {
  override state: { error: string | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  reset = () => {
    clearSession(this.props.appId);
    this.setState({ error: null });
  };

  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <main className="main" id="main">
        <div className="unresolved" role="alert">
          <h2>Something went wrong in the workbench.</h2>
          <p className="mono small">{this.state.error}</p>
          <p className="muted small">Resetting clears the unfinished work for this app. Your locked decisions are kept.</p>
          <button type="button" className="btn primary" onClick={this.reset}>
            Reset and reload the workbench
          </button>
        </div>
      </main>
    );
  }
}
