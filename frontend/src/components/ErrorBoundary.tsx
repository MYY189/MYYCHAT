import { Component, type ReactNode } from 'react';
import { NoticeIcon } from '../contexts/ToastContext';

/** Last line of defence: a crash in one screen shows a card with a reload button instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(err: Error) { console.error('UI crashed', err); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="crash-wrap">
        <div className="notice-card notice-error crash-card" role="alert">
          <span className="notice-ico"><NoticeIcon kind="error" /></span>
          <div>
            <strong>Something went wrong</strong>
            <p>This screen hit an unexpected problem. Your messages are safe. Reload to continue.</p>
            <div className="notice-actions">
              <button className="btn btn-primary btn-sm" onClick={() => window.location.reload()}>Reload</button>
              <button className="btn btn-sm" onClick={() => this.setState({ err: null })}>Try again</button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
