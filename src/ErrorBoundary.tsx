import { Component, type ErrorInfo, type ReactNode } from "react";

type ErrorBoundaryProps = { children: ReactNode };
type ErrorBoundaryState = { hasError: boolean };

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Nexorbit interface error", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="error-screen">
          <div className="error-card">
            <span className="eyebrow">NEXORBIT · LOCAL DEMO</span>
            <h1>The workspace could not load.</h1>
            <p>Reload the page to start a fresh local session.</p>
            <button
              className="button button-primary"
              onClick={() => window.location.reload()}
              type="button"
            >
              Reload workspace
            </button>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
