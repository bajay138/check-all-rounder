import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  title?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('UI ErrorBoundary caught:', error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
    this.props.onReset?.();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-[240px] w-full flex items-center justify-center p-6 bg-[#050507]">
        <div className="max-w-lg w-full rounded-2xl border border-amber-400/35 bg-[#120f08]/95 backdrop-blur-xl p-6 text-stone-200 flex flex-col gap-3">
          <div className="flex items-center gap-2.5 text-amber-300 font-semibold text-base">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span>{this.props.title || 'Unable to display this section'}</span>
          </div>
          <p className="text-xs font-mono text-amber-100/90 break-words bg-black/60 border border-amber-400/20 rounded-lg p-3">
            {this.state.errorMessage}
          </p>
          <p className="text-xs text-stone-400 leading-relaxed">
            Your application is safe. Reset this view or reload the page to continue.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="btn-metallic-gold px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset View
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3.5 py-2 rounded-lg border border-amber-300/20 bg-black/60 text-stone-300 hover:text-amber-200 text-xs font-medium cursor-pointer"
            >
              Reload App
            </button>
          </div>
        </div>
      </div>
    );
  }
}
