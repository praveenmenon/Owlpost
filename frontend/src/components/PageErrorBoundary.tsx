import React, { Component, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

interface Props {
  children: ReactNode;
  /** Fallback label for the back action (e.g. "Back to app", "Go home") */
  backLabel?: string;
  /** Path to navigate when user clicks back */
  backPath?: string;
}

interface State {
  hasError: boolean;
}

/**
 * Error boundary that catches render errors and shows a fallback instead of a blank screen.
 * Used around Support/Contact so navigation to those pages never leaves the user with a blank screen.
 */
export class PageErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('[PageErrorBoundary] Caught error:', error, errorInfo.componentStack);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <PageErrorFallback
          backLabel={this.props.backLabel}
          backPath={this.props.backPath}
        />
      );
    }
    return this.props.children;
  }
}

function PageErrorFallback({
  backLabel = 'Back to app',
  backPath = '/app',
}: {
  backLabel?: string;
  backPath?: string;
}) {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-bg text-fg flex flex-col items-center justify-center p-8">
      <p className="text-muted mb-6 text-center max-w-md">
        Something went wrong loading this page.
      </p>
      <button
        type="button"
        onClick={() => navigate(backPath)}
        className="px-4 py-2 text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
      >
        {backLabel}
      </button>
    </div>
  );
}
