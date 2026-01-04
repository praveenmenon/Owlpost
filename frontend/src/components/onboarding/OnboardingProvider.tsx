import React from 'react';
import { preferencesApi } from '../../lib/api';
import { ONBOARDING_STEPS } from './onboardingSteps';
import { TourOverlay } from './TourOverlay';
import { WelcomeModal } from './WelcomeModal';

type OnboardingPersisted = { isActive: boolean; stepIndex: number };

const safeJsonParse = <T,>(raw: string | null): T | null => {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

interface OnboardingProviderProps {
  userKey: string;
  collectionsCount: number;
  hasProtos: boolean;
  environmentsCount: number;
  children: React.ReactNode;
}

export const OnboardingProvider: React.FC<OnboardingProviderProps> = ({
  userKey,
  collectionsCount,
  hasProtos,
  environmentsCount,
  children,
}) => {
  const storageCompletedKey = `dh:hasCompletedOnboarding:${userKey}`;
  const storageTourKey = `dh:onboardingTour:${userKey}`;

  const [prefsLoaded, setPrefsLoaded] = React.useState(false);
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = React.useState<boolean>(() => {
    try {
      return localStorage.getItem(storageCompletedKey) === 'true';
    } catch {
      return false;
    }
  });

  const [welcomeOpen, setWelcomeOpen] = React.useState(false);
  const [isActive, setIsActive] = React.useState(false);
  const [stepIndex, setStepIndex] = React.useState(0);

  const [requestSent, setRequestSent] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);

  // Load preferences (backend source of truth, with backwards-compat)
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const pref = await preferencesApi.get();
        if (cancelled) return;
        const completed =
          typeof pref.hasCompletedOnboarding === 'boolean'
            ? pref.hasCompletedOnboarding
            : pref.onboardingDismissed === true
              ? true
              : (() => {
                  try {
                    return localStorage.getItem(storageCompletedKey) === 'true';
                  } catch {
                    return false;
                  }
                })();

        setHasCompletedOnboarding(!!completed);
        try {
          localStorage.setItem(storageCompletedKey, completed ? 'true' : 'false');
        } catch {}
      } catch {
        // Local fallback already set via initializer
      } finally {
        if (!cancelled) setPrefsLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storageCompletedKey]);

  // Restore tour state (optional)
  React.useEffect(() => {
    if (!prefsLoaded) return;
    if (hasCompletedOnboarding) return;
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(storageTourKey);
    } catch {
      raw = null;
    }
    const persisted = safeJsonParse<OnboardingPersisted>(raw);
    if (persisted && persisted.isActive) {
      setIsActive(true);
      setWelcomeOpen(false);
      setStepIndex(Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, persisted.stepIndex || 0)));
    }
  }, [prefsLoaded, hasCompletedOnboarding, storageTourKey]);

  // Show welcome for truly new users only
  React.useEffect(() => {
    if (!prefsLoaded) return;
    if (hasCompletedOnboarding) return;
    setWelcomeOpen(collectionsCount === 0);
  }, [prefsLoaded, hasCompletedOnboarding, collectionsCount]);

  const persistTour = React.useCallback(
    (next: OnboardingPersisted) => {
      try {
        localStorage.setItem(storageTourKey, JSON.stringify(next));
      } catch {}
    },
    [storageTourKey]
  );

  const markCompleted = React.useCallback(async () => {
    setHasCompletedOnboarding(true);
    try {
      localStorage.setItem(storageCompletedKey, 'true');
      localStorage.removeItem(storageTourKey);
    } catch {}

    try {
      await preferencesApi.update({ hasCompletedOnboarding: true });
    } catch {
      // best-effort
    }
  }, [storageCompletedKey, storageTourKey]);

  const startTour = React.useCallback(() => {
    setWelcomeOpen(false);
    setIsActive(true);
    setStepIndex(0);
    setRequestSent(false);
    persistTour({ isActive: true, stepIndex: 0 });
  }, [persistTour]);

  const skipTour = React.useCallback(async () => {
    setWelcomeOpen(false);
    setIsActive(false);
    setStepIndex(0);
    setRequestSent(false);
    persistTour({ isActive: false, stepIndex: 0 });
    await markCompleted();
  }, [markCompleted, persistTour]);

  const completeTour = React.useCallback(async () => {
    setIsActive(false);
    setWelcomeOpen(false);
    persistTour({ isActive: false, stepIndex: 0 });
    await markCompleted();

    setToast("You're all set! Opening a new request…");
    window.setTimeout(() => setToast(null), 2200);
    window.setTimeout(() => {
      try {
        window.dispatchEvent(new CustomEvent('dh:open:create-request'));
      } catch {}
    }, 1200);
  }, [markCompleted, persistTour]);

  const canGoBack = stepIndex > 0;

  const stepComplete = React.useMemo(() => {
    const id = ONBOARDING_STEPS[stepIndex]?.id;
    if (id === 'create-collection') return collectionsCount > 0;
    if (id === 'register-protos') return hasProtos;
    if (id === 'add-environment') return environmentsCount > 0;
    if (id === 'make-request') return requestSent;
    return false;
  }, [stepIndex, collectionsCount, hasProtos, environmentsCount, requestSent]);

  const nextDisabled = React.useMemo(() => {
    const id = ONBOARDING_STEPS[stepIndex]?.id;
    if (id === 'make-request') return !stepComplete;
    return false;
  }, [stepIndex, stepComplete]);

  // Listen for completion events (fast path)
  React.useEffect(() => {
    if (!isActive) return;
    const onCollectionCreated = () => {
      if (ONBOARDING_STEPS[stepIndex]?.id === 'create-collection') {
        window.setTimeout(() => setStepIndex(1), 250);
      }
    };
    const onProtosUpdated = () => {
      if (ONBOARDING_STEPS[stepIndex]?.id === 'register-protos') {
        window.setTimeout(() => setStepIndex(2), 250);
      }
    };
    const onEnvSaved = () => {
      if (ONBOARDING_STEPS[stepIndex]?.id === 'add-environment') {
        window.setTimeout(() => setStepIndex(3), 250);
      }
    };
    const onRequestSent = () => {
      setRequestSent(true);
    };

    window.addEventListener('dh:firstRun:collection:created', onCollectionCreated as any);
    window.addEventListener('dh:firstRun:protos:updated', onProtosUpdated as any);
    window.addEventListener('dh:firstRun:environment:saved', onEnvSaved as any);
    window.addEventListener('dh:firstRun:request:sent', onRequestSent as any);
    return () => {
      window.removeEventListener('dh:firstRun:collection:created', onCollectionCreated as any);
      window.removeEventListener('dh:firstRun:protos:updated', onProtosUpdated as any);
      window.removeEventListener('dh:firstRun:environment:saved', onEnvSaved as any);
      window.removeEventListener('dh:firstRun:request:sent', onRequestSent as any);
    };
  }, [isActive, stepIndex]);

  // Persist current step while active
  React.useEffect(() => {
    if (!isActive) return;
    persistTour({ isActive: true, stepIndex });
  }, [isActive, stepIndex, persistTour]);

  const handleNext = React.useCallback(() => {
    const step = ONBOARDING_STEPS[stepIndex];
    if (!step) return;

    // Always advance to the next step (or complete if final)
    if (step.isFinal) {
      void completeTour();
      return;
    }
    setStepIndex((i) => Math.min(ONBOARDING_STEPS.length - 1, i + 1));
  }, [stepIndex, completeTour]);

  const handleBack = React.useCallback(() => {
    setStepIndex((i) => Math.max(0, i - 1));
  }, []);

  return (
    <>
      {children}

      <WelcomeModal isOpen={welcomeOpen && !isActive} onStart={startTour} onSkip={() => void skipTour()} />

      <TourOverlay
        isActive={isActive}
        stepIndex={stepIndex}
        onNext={handleNext}
        onBack={handleBack}
        onSkip={() => void skipTour()}
        canGoBack={canGoBack}
        nextDisabled={nextDisabled}
      />

      {toast && (
        <div className="pointer-events-none fixed top-16 left-1/2 -translate-x-1/2 z-[80]">
          <div className="pointer-events-auto rounded-md border border-border bg-card px-4 py-2 shadow-sm text-sm text-fg">
            {toast}
          </div>
        </div>
      )}
    </>
  );
};


