import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

function formatFriendlyErrorMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string };
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim();
    }
  } catch {
    // Non-JSON runtime error string
  }
  return raw || 'An unexpected error occurred while rendering this view.';
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: formatFriendlyErrorMessage(error?.message || ''),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn('UI ErrorBoundary caught error:', error?.message, info?.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-[100dvh] w-full bg-[#09090b] text-zinc-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-[#141519] border border-zinc-800 p-6 space-y-4 shadow-2xl">
          <div className="w-11 h-11 rounded-xl bg-[#f47521]/15 border border-[#f47521]/40 flex items-center justify-center text-[#f47521]">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-lg font-bold text-white">
              Something interrupted playback
            </h1>
            <p className="text-xs text-zinc-400 leading-relaxed break-words">
              {this.state.message}
            </p>
          </div>
          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-[0.98]"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Try Again</span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-sm font-semibold transition-colors cursor-pointer active:scale-[0.98]"
            >
              Reload App
            </button>
          </div>
        </div>
      </div>
    );
  }
}
