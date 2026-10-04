import { useNavigate } from 'react-router-dom';

export function PageErrorFallback({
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
        className="px-panel py-row text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
      >
        {backLabel}
      </button>
    </div>
  );
}
