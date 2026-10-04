import React from 'react';
import { CheckCircle2, Loader2, AlertCircle } from 'lucide-react';

type StepStatus = 'ready' | 'inprogress' | 'done' | 'error' | 'skipped';

interface FirstRunChecklistProps {
  protosDone: boolean;
  collectionsDone: boolean;
  environmentDone: boolean;
  envSkipped: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;

  // Actions
  onOpenRegisterProtos: () => void;
  onOpenCreateCollection: () => void;
  onOpenCreateEnvironment: () => void;
  onSkipEnvironment: () => void;

  // Visual in-progress/error flags (optional)
  protosStatus?: StepStatus;
  collectionStatus?: StepStatus;
  environmentStatus?: StepStatus;
  onDismiss?: () => void;
}

export const FirstRunChecklist: React.FC<FirstRunChecklistProps> = ({
  protosDone,
  collectionsDone,
  environmentDone,
  envSkipped,
  collapsed,
  onToggleCollapsed,
  onOpenRegisterProtos,
  onOpenCreateCollection,
  onOpenCreateEnvironment,
  onSkipEnvironment,
  onDismiss,
  protosStatus = 'ready',
  collectionStatus = 'ready',
  environmentStatus = 'ready',
}) => {
  const requiredComplete = protosDone && collectionsDone;

  const renderStatusChip = (status: StepStatus) => {
    if (status === 'done') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs bg-success/15 text-success-fg border border-success/30">
          <CheckCircle2 className="h-3 w-3" /> Done
        </span>
      );
    }
    if (status === 'inprogress') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs bg-card text-muted border border-border">
          <Loader2 className="h-3 w-3 animate-spin" /> In progress
        </span>
      );
    }
    if (status === 'error') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs bg-danger/15 text-danger-fg border border-danger/30">
          <AlertCircle className="h-3 w-3" /> Error
        </span>
      );
    }
    if (status === 'skipped') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs bg-card text-muted border border-border">
          Skipped
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs bg-card text-muted border border-border">
        Ready
      </span>
    );
  };

  const effectiveProtosStatus: StepStatus = protosDone ? 'done' : protosStatus;
  const effectiveCollectionsStatus: StepStatus = collectionsDone ? 'done' : collectionStatus;
  const effectiveEnvStatus: StepStatus = environmentDone ? 'done' : envSkipped ? 'skipped' : environmentStatus;

  // Collapsed text content
  const collapsedText = envSkipped || environmentDone
    ? 'Setup complete'
    : 'Setup complete (you can add environments anytime)';

  return (
    <section
      aria-labelledby="first-run-title"
      aria-live="polite"
      className="mx-4 my-3"
    >
      <div className="rounded-2xl bg-card border border-border shadow-xs">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-border">
          <div>
            <h3 id="first-run-title" className="text-base font-semibold text-fg">Get set up (2 steps + optional)</h3>
            <p className="text-xs text-muted">
              We’ll guide you once, then get out of the way.
              <span className="ml-2 text-muted">{`${(protosDone ? 1 : 0) + (collectionsDone ? 1 : 0)}/2 complete`}</span>
            </p>
          </div>
          {collapsed ? (
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-expanded={!collapsed}
              aria-controls="first-run-content"
              className="text-sm text-muted hover:text-fg"
            >
              Show
            </button>
          ) : (
            <button
              type="button"
              onClick={onDismiss || onToggleCollapsed}
              className="text-sm text-muted hover:text-fg"
              aria-label="Close onboarding"
            >
              Close
            </button>
          )}
        </div>

        {/* Collapsed summary */}
        {collapsed ? (
          <div className="p-4 text-sm text-muted">
            {requiredComplete ? collapsedText : 'Setup not complete'}
          </div>
        ) : (
          <div id="first-run-content" className="p-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-stretch">
              {/* Step 1: Create collection */}
              <div className="rounded-xl border border-border bg-bg p-3 flex flex-col">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-fg">Create collection</div>
                    <p className="text-xs text-muted">Organize requests and reuse your protos.</p>
                  </div>
                  {effectiveCollectionsStatus !== 'ready' && (
                    <div className={`transition-opacity transition-transform duration-200 ${effectiveCollectionsStatus === 'done' ? 'opacity-100 scale-100' : ''}`}>
                      {renderStatusChip(effectiveCollectionsStatus)}
                    </div>
                  )}
                </div>
                <div className="mt-auto pt-3">
                  <button
                    type="button"
                    onClick={onOpenCreateCollection}
                    className="px-3 py-1.5 rounded-md text-sm bg-accent text-accent-contrast hover:bg-accent/90 focus:outline-hidden focus:ring-2 focus:ring-accent/50"
                  >
                    {collectionsDone ? 'Open collection' : 'New collection'}
                  </button>
                </div>
              </div>

              {/* Step 2: Register protos */}
              <div className="rounded-xl border border-border bg-bg p-3 flex flex-col">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-fg">Register protos</div>
                    <p className="text-xs text-muted">Drop your .proto files; imports resolve automatically.</p>
                  </div>
                  {effectiveProtosStatus !== 'ready' && (
                    <div className={`transition-opacity transition-transform duration-200 ${effectiveProtosStatus === 'done' ? 'opacity-100 scale-100' : ''}`}>
                      {renderStatusChip(effectiveProtosStatus)}
                    </div>
                  )}
                </div>
                <div className="mt-auto pt-3">
                  <button
                    type="button"
                    onClick={onOpenRegisterProtos}
                    className="px-3 py-1.5 rounded-md text-sm bg-accent text-accent-contrast hover:bg-accent/90 focus:outline-hidden focus:ring-2 focus:ring-accent/50"
                  >
                    {protosDone ? 'Open registry' : 'Register protos'}
                  </button>
                </div>
              </div>

              {/* Step 3: Create environment (optional) */}
              <div className="rounded-xl border border-border bg-bg p-3 flex flex-col">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-fg">Create environment</div>
                    <p className="text-xs text-muted">Manage variables for local / staging / prod (optional).</p>
                  </div>
                  {effectiveEnvStatus !== 'ready' ? (
                    <div className={`transition-opacity transition-transform duration-200 ${effectiveEnvStatus === 'done' ? 'opacity-100 scale-100' : ''}`}>
                      {renderStatusChip(effectiveEnvStatus)}
                    </div>
                  ) : (
                    <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs bg-card text-muted border border-border">Optional</span>
                  )}
                </div>
                <div className="mt-auto pt-3 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={onOpenCreateEnvironment}
                    className="px-3 py-1.5 rounded-md text-sm bg-accent text-accent-contrast hover:bg-accent/90 focus:outline-hidden focus:ring-2 focus:ring-accent/50"
                  >
                    {environmentDone ? 'Manage environments' : 'New environment'}
                  </button>
                  {!environmentDone && !envSkipped && (
                    <button
                      type="button"
                      onClick={onSkipEnvironment}
                      className="text-xs text-muted hover:text-fg underline"
                    >
                      Skip for now
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};


