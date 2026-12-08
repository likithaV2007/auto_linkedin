import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';

class WebviewErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <main className="min-h-screen bg-surface text-fg flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-lg border border-red-500/40 bg-panel p-5 space-y-2">
            <h1 className="text-sm font-semibold text-red-400">Dev2LinkedIn UI Error</h1>
            <p className="text-xs text-muted">{this.state.error.message}</p>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <WebviewErrorBoundary>
        <App />
      </WebviewErrorBoundary>
    </React.StrictMode>,
  );
}
