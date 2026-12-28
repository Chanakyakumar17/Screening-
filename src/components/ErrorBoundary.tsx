import { Component, type ErrorInfo, type ReactNode } from 'react';
import { BrandLogo } from './BrandLogo';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    let message = 'An unexpected error interrupted this screening view.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string };
      if (parsed && typeof parsed.error === 'string') {
        message = parsed.error;
      }
    } catch {
      if (error.message && error.message.length < 240) {
        message = error.message;
      }
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Craft Screening UI boundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#080808] text-white flex flex-col items-center justify-center px-6 py-16 text-center">
          <BrandLogo />
          <h1 className="font-display text-3xl sm:text-4xl font-semibold mt-8 mb-3">
            Projection Interrupted
          </h1>
          <p className="text-[#A0A0A0] max-w-md text-sm leading-relaxed mb-8">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, message: '' });
              window.history.pushState({}, '', '/');
              window.dispatchEvent(new PopStateEvent('popstate'));
            }}
            className="px-6 py-2.5 text-sm font-medium bg-[#E50914] hover:bg-[#f40612] text-white rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            Return to Home
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
