import { Component, ReactNode, ErrorInfo } from 'react';
import { reportClientEvent } from '../services/telemetry';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

/**
 * ErrorBoundary Component
 * Catches JavaScript errors anywhere in the child component tree
 * and displays a fallback UI without depending on MUI or Emotion.
 */
export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('ErrorBoundary caught an error:', error, errorInfo);
    reportClientEvent('app_error', { errorCode: error.name || 'react_error' });

    this.setState({
      error,
      errorInfo,
    });
  }

  handleReset = (): void => {
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null,
    });

    window.location.reload();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '100vh',
            backgroundColor: '#f5f5f5',
            padding: 24,
            fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
          }}
        >
          <div
            style={{
              maxWidth: 600,
              padding: 32,
              textAlign: 'center',
              backgroundColor: '#ffffff',
              color: '#1a1b1b',
              borderRadius: 8,
              boxShadow: '0 3px 12px rgba(0, 0, 0, 0.14)',
            }}
          >
            <div style={{ marginBottom: 24 }}>
              <svg width="64" height="64" viewBox="0 0 24 24" fill="#f44336" aria-hidden="true">
                <path d="M1 21h22L12 2zm12-3h-2v-2h2zm0-4h-2v-4h2z" />
              </svg>
            </div>

            <h1 style={{ margin: '0 0 8px', fontSize: '1.5rem', fontWeight: 600 }}>
              Oops! Something went wrong
            </h1>

            <p style={{ margin: '0 0 24px', color: '#5f6060', fontSize: '1rem', lineHeight: 1.5 }}>
              We're sorry for the inconvenience. The application encountered an unexpected error.
            </p>

            {import.meta.env.DEV && this.state.error && (
              <div
                style={{
                  marginBottom: 24,
                  padding: 16,
                  backgroundColor: '#fff3e0',
                  borderRadius: 6,
                  textAlign: 'left',
                  overflow: 'auto',
                  maxHeight: 200,
                }}
              >
                <pre
                  style={{
                    fontFamily: 'monospace',
                    fontSize: '0.75rem',
                    margin: 0,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {this.state.error.toString()}
                  {this.state.errorInfo?.componentStack}
                </pre>
              </div>
            )}

            <div style={{ display: 'flex', gap: 16, justifyContent: 'center' }}>
              <button
                type="button"
                onClick={this.handleReset}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 16px',
                  border: 0,
                  borderRadius: 8,
                  backgroundColor: '#0f6cbd',
                  color: '#ffffff',
                  font: 'inherit',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Reload Application
              </button>

              <button
                type="button"
                onClick={() => window.history.back()}
                style={{
                  padding: '8px 16px',
                  border: '1px solid #d5d8dc',
                  borderRadius: 8,
                  backgroundColor: '#ffffff',
                  color: '#1a1b1b',
                  font: 'inherit',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Go Back
              </button>
            </div>

            <p style={{ display: 'block', margin: '24px 0 0', fontSize: '0.75rem', color: '#5f6060' }}>
              If this problem persists, please contact support at{' '}
              <a href="mailto:admin@windowsforum.com">admin@windowsforum.com</a>
            </p>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
