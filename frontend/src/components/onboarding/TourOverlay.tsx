import React from 'react';
import { ONBOARDING_STEPS, OnboardingStep } from './onboardingSteps';

type OverlayRect = { top: number; left: number; width: number; height: number; right: number; bottom: number };

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

const getRect = (el: Element): OverlayRect => {
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
};

const computeTooltipPosition = (
  step: OnboardingStep,
  target: OverlayRect,
  viewport: { w: number; h: number }
): { top: number; left: number } => {
  const pad = 12;
  const maxW = 340;
  const approxH = 210;

  let top = Math.round(viewport.h / 2 - approxH / 2);
  let left = Math.round(viewport.w / 2 - maxW / 2);

  if (step.tooltipPosition === 'center-right') {
    // Place tooltip on the right edge, vertically centered (ignores target)
    top = Math.round(viewport.h / 2 - approxH / 2);
    left = Math.round(viewport.w - maxW - pad - 16);
  } else if (step.tooltipPosition === 'right') {
    top = Math.round(target.top);
    left = Math.round(target.right + 16);
  } else if (step.tooltipPosition === 'left') {
    top = Math.round(target.top);
    left = Math.round(target.left - maxW - 16);
  } else if (step.tooltipPosition === 'bottom') {
    top = Math.round(target.bottom + 12);
    left = Math.round(target.left + target.width / 2 - maxW / 2);
  } else if (step.tooltipPosition === 'top') {
    top = Math.round(target.top - approxH - 12);
    left = Math.round(target.left + target.width / 2 - maxW / 2);
  }

  return {
    top: clamp(top, pad, viewport.h - approxH - pad),
    left: clamp(left, pad, viewport.w - maxW - pad),
  };
};

interface TourOverlayProps {
  isActive: boolean;
  stepIndex: number;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  canGoBack: boolean;
  nextDisabled?: boolean;
  headingPrefix?: string;
}

export const TourOverlay: React.FC<TourOverlayProps> = ({
  isActive,
  stepIndex,
  onNext,
  onBack,
  onSkip,
  canGoBack,
  nextDisabled = false,
  headingPrefix = 'Step',
}) => {
  const step = ONBOARDING_STEPS[stepIndex];
  const [rect, setRect] = React.useState<OverlayRect | null>(null);
  const [hasTarget, setHasTarget] = React.useState<boolean>(false);
  const [paused, setPaused] = React.useState<boolean>(false);

  // Pause overlay when target action UI opens; resume only when that UI closes.
  // (Important: completion events like "protos updated" can happen while the modal is still open;
  // resuming on completion would show the tour on top of the modal.)
  React.useEffect(() => {
    if (!isActive) return;

    const pauseOverlay = () => {
      setPaused(true);
    };
    const resumeOverlay = () => {
      setPaused(false);
    };

    // Pause when modals or dropdowns open
    window.addEventListener('dh:open:create-collection', pauseOverlay);
    window.addEventListener('dh:open:register-protos', pauseOverlay);
    window.addEventListener('dh:open:create-environment', pauseOverlay);
    window.addEventListener('dh:env-dropdown:opened', pauseOverlay);

    // Resume when modal/dropdown closes without completing
    window.addEventListener('dh:modal:create-collection:closed', resumeOverlay);
    window.addEventListener('dh:modal:register-protos:closed', resumeOverlay);
    window.addEventListener('dh:modal:environment:closed', resumeOverlay);
    window.addEventListener('dh:env-dropdown:closed', resumeOverlay);

    return () => {
      window.removeEventListener('dh:open:create-collection', pauseOverlay);
      window.removeEventListener('dh:open:register-protos', pauseOverlay);
      window.removeEventListener('dh:open:create-environment', pauseOverlay);
      window.removeEventListener('dh:env-dropdown:opened', pauseOverlay);
      window.removeEventListener('dh:modal:create-collection:closed', resumeOverlay);
      window.removeEventListener('dh:modal:register-protos:closed', resumeOverlay);
      window.removeEventListener('dh:modal:environment:closed', resumeOverlay);
      window.removeEventListener('dh:env-dropdown:closed', resumeOverlay);
    };
  }, [isActive]);

  React.useEffect(() => {
    if (!isActive) return;

    const measure = () => {
      const el = document.querySelector(step.targetSelector);
      if (!el) {
        setHasTarget(false);
        setRect(null);
        return;
      }
      setHasTarget(true);
      const r = getRect(el);
      setRect(r);
    };

    measure();
    const onResize = () => measure();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    const id = window.setInterval(measure, 250);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
      window.clearInterval(id);
    };
  }, [isActive, step.targetSelector, stepIndex]);

  React.useEffect(() => {
    // IMPORTANT: hook must run on every render to avoid Rules-of-Hooks violations.
    if (!isActive) return;
    if (paused) return;
    if (step?.id !== 'make-request') return;

    const viewport = { w: window.innerWidth, h: window.innerHeight };
    const target = rect ?? { top: viewport.h / 2, left: viewport.w / 2, width: 0, height: 0, right: viewport.w / 2, bottom: viewport.h / 2 };
    const tipPos = computeTooltipPosition(step, target, viewport);
    const cutoutPad = 6;
    const cutTop = clamp(target.top - cutoutPad, 0, viewport.h);
    const cutLeft = clamp(target.left - cutoutPad, 0, viewport.w);
    const cutRight = clamp(target.right + cutoutPad, 0, viewport.w);
    const cutBottom = clamp(target.bottom + cutoutPad, 0, viewport.h);
  }, [isActive, paused, step?.id, stepIndex, hasTarget, nextDisabled, rect]);

  if (!isActive || paused) return null;

  const viewport = { w: window.innerWidth, h: window.innerHeight };
  const target = rect ?? { top: viewport.h / 2, left: viewport.w / 2, width: 0, height: 0, right: viewport.w / 2, bottom: viewport.h / 2 };
  const tipPos = computeTooltipPosition(step, target, viewport);

  const cutoutPad = 6;
  const cutTop = clamp(target.top - cutoutPad, 0, viewport.h);
  const cutLeft = clamp(target.left - cutoutPad, 0, viewport.w);
  const cutRight = clamp(target.right + cutoutPad, 0, viewport.w);
  const cutBottom = clamp(target.bottom + cutoutPad, 0, viewport.h);

  const effectiveNextDisabled = nextDisabled && !(step.isFinal && !hasTarget);

  return (
    <div className="fixed inset-0 z-[70] pointer-events-none">
      {/* Overlay panes (rectangular cutout) */}
      {!hasTarget || !rect ? (
        <div className="fixed inset-0 pointer-events-auto bg-bg/70 backdrop-blur-sm" />
      ) : (
        <>
          <div className="fixed left-0 right-0 top-0 pointer-events-auto bg-bg/70 backdrop-blur-sm" style={{ height: `${cutTop}px` }} />
          <div className="fixed left-0 pointer-events-auto bg-bg/70 backdrop-blur-sm" style={{ top: `${cutTop}px`, width: `${cutLeft}px`, height: `${Math.max(0, cutBottom - cutTop)}px` }} />
          <div className="fixed pointer-events-auto bg-bg/70 backdrop-blur-sm" style={{ top: `${cutTop}px`, left: `${cutRight}px`, width: `${Math.max(0, viewport.w - cutRight)}px`, height: `${Math.max(0, cutBottom - cutTop)}px` }} />
          <div className="fixed left-0 right-0 pointer-events-auto bg-bg/70 backdrop-blur-sm" style={{ top: `${cutBottom}px`, bottom: 0 }} />
        </>
      )}

      {/* Highlight ring */}
      {hasTarget && rect && (
        <div
          className="fixed z-[71] pointer-events-none rounded-md border-2 border-accent ring-4 ring-accent/20 animate-pulse"
          style={{
            top: `${rect.top - cutoutPad}px`,
            left: `${rect.left - cutoutPad}px`,
            width: `${rect.width + cutoutPad * 2}px`,
            height: `${rect.height + cutoutPad * 2}px`,
          }}
        />
      )}

      {/* Tooltip */}
      <div
        className="fixed z-[100] pointer-events-auto w-[340px] max-w-[90vw] rounded-xl border border-accent bg-card shadow-lg p-5"
        style={{ top: `${tipPos.top}px`, left: `${tipPos.left}px` }}
        role="dialog"
        aria-modal="true"
      >
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <div className="h-6 w-6 rounded-full bg-accent text-accent-contrast text-xs font-semibold flex items-center justify-center">
              {stepIndex + 1}
            </div>
            <div className="text-xs font-semibold uppercase tracking-wide text-accent">
              {headingPrefix} {stepIndex + 1} of {ONBOARDING_STEPS.length}
            </div>
          </div>
          <button type="button" onClick={onSkip} className="text-xs text-muted hover:text-fg underline">
            Skip tour
          </button>
        </div>

        <h4 className="text-sm font-semibold text-fg mb-2">{step.title}</h4>
        <p className="text-sm text-muted leading-relaxed mb-3">{step.description}</p>

        {step.id === 'add-environment' && (
          <div className="rounded-md border border-border bg-bg p-3 mb-3 font-mono text-xs">
            <div className="text-muted mb-1">Example variables:</div>
            <div className="text-accent">{'{{baseUrl}}'}</div>
            <div className="text-accent">{'{{authToken}}'}</div>
          </div>
        )}

        {!hasTarget && (
          <div className="rounded-md border border-border bg-bg p-3 mb-3 text-xs text-muted">
            This step isn&apos;t visible yet. Try opening the relevant UI, then continue.
          </div>
        )}

        <div className="flex items-center justify-between">
          <div className="flex gap-2">
            {canGoBack && (
              <button
                type="button"
                onClick={onBack}
                className="px-3 py-1.5 rounded-md border border-border bg-bg text-sm text-fg hover:bg-accent/10 focus:outline-none focus:ring-2 focus:ring-accent/50"
              >
                {step.backLabel || '← Back'}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onNext}
            disabled={effectiveNextDisabled}
            className="px-3 py-1.5 rounded-md bg-accent text-accent-contrast text-sm font-medium hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-accent/50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {step.nextLabel}
          </button>
        </div>

        <div className="mt-3 flex items-center justify-center gap-1.5">
          {ONBOARDING_STEPS.map((s, idx) => (
            <div
              key={s.id}
              className={idx === stepIndex ? 'h-1.5 w-6 rounded bg-accent' : 'h-1.5 w-1.5 rounded-full bg-border'}
            />
          ))}
        </div>
      </div>
    </div>
  );
};


