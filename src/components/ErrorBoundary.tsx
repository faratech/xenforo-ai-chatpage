import { Component, type ReactNode, type ErrorInfo } from 'react';
import { reportClientEvent } from '../services/telemetry';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  failed: boolean;
  details?: string;
}

/** The themed shell can fail to load, so the fallback supplies its own scope. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (import.meta.env.DEV) console.error('ErrorBoundary caught an error:', error, info);
    reportClientEvent('app_error', { errorCode: error.name || 'react_error' });
    if (import.meta.env.DEV) this.setState({ details: String(error) + (info.componentStack ?? '') });
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback ?? (
      <div id="react-chat-container">
        <main className="wf-app-center">
          <div className="wf-card wf-stack" role="alert">
            <h1 className="wf-section-title">Oops! Something went wrong</h1>
            Chat could not load. Try reloading the page.
            {this.state.details && <pre className="wf-pre-box">{this.state.details}</pre>}
            <div className="wf-row">
              <button type="button" className="wf-btn wf-btn-contained" onClick={() => window.location.reload()}>
                Reload Application
              </button>
              <button type="button" className="wf-btn" onClick={() => window.history.back()}>Go Back</button>
            </div>
            <a href="mailto:admin@windowsforum.com">Contact support</a>
          </div>
        </main>
      </div>
    );
  }
}
