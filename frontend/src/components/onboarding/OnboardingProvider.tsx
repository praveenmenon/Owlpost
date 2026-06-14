import React from 'react';
import { preferencesApi } from '../../lib/api';
import { ONBOARDING_STEPS } from './onboardingSteps';
import { TourOverlay } from './TourOverlay';
import { WelcomeModal } from './WelcomeModal';
import { trackOnboardingTour, trackOnboardingCompletion } from '../../analytics';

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
  environmentsCount: _environmentsCount,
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

  const [, setRequestSent] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);
  const [protoModalOpen, setProtoModalOpen] = React.useState(false);
  const protoModalCloseHandledRef = React.useRef(false);
  const envSavedHandledRef = React.useRef(false);
  const tourStartTimeRef = React.useRef<number | null>(null);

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
    if (hasCompletedOnboarding) {
      setWelcomeOpen(false);
      return;
    }
    setWelcomeOpen(collectionsCount === 0);
  }, [prefsLoaded, hasCompletedOnboarding, collectionsCount, userKey]);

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
    setProtoModalOpen(false);
    envSavedHandledRef.current = false;
    tourStartTimeRef.current = Date.now();
    trackOnboardingTour('start', 0, ONBOARDING_STEPS[0]?.id);
    persistTour({ isActive: true, stepIndex: 0 });
  }, [persistTour]);

  const skipTour = React.useCallback(async () => {
    const currentStep = ONBOARDING_STEPS[stepIndex];
    trackOnboardingTour('skip', stepIndex, currentStep?.id);
    
    const totalTime = tourStartTimeRef.current ? (Date.now() - tourStartTimeRef.current) / 1000 : undefined;
    trackOnboardingCompletion(stepIndex, ONBOARDING_STEPS.length - stepIndex, totalTime);
    
    setWelcomeOpen(false);
    setIsActive(false);
    setStepIndex(0);
    setRequestSent(false);
    setProtoModalOpen(false);
    envSavedHandledRef.current = false;
    tourStartTimeRef.current = null;
    persistTour({ isActive: false, stepIndex: 0 });
    await markCompleted();
  }, [markCompleted, persistTour, stepIndex]);

  const completeTour = React.useCallback(async () => {
    const currentStep = ONBOARDING_STEPS[stepIndex];
    trackOnboardingTour('complete', stepIndex, currentStep?.id);
    
    const totalTime = tourStartTimeRef.current ? (Date.now() - tourStartTimeRef.current) / 1000 : undefined;
    trackOnboardingCompletion(ONBOARDING_STEPS.length, 0, totalTime);
    
    setIsActive(false);
    setWelcomeOpen(false);
    tourStartTimeRef.current = null;
    persistTour({ isActive: false, stepIndex: 0 });
    await markCompleted();

    setToast("You're all set! Opening a new request…");
    window.setTimeout(() => setToast(null), 2200);
    window.setTimeout(() => {
      try {
        window.dispatchEvent(new CustomEvent('dh:open:create-request'));
      } catch {}
    }, 1200);
  }, [markCompleted, persistTour, stepIndex]);

  const canGoBack = stepIndex > 0;

  const nextDisabled = React.useMemo(() => {
    const step = ONBOARDING_STEPS[stepIndex];
    // Always allow finishing the tour on the final step (user can explore on their own)
    if (step?.isFinal) return false;
    return false;
  }, [stepIndex]);

  // Track proto modal open state
  React.useEffect(() => {
    if (!isActive) return;
    const onModalOpen = () => {
      setProtoModalOpen(true);
      protoModalCloseHandledRef.current = false;
    };
    const onModalClosed = () => {
      setProtoModalOpen(false);
      if (protoModalCloseHandledRef.current) return;
      protoModalCloseHandledRef.current = true;
      // Auto-advance to Step 3 if we're on Step 2, protos exist, and modal just closed
      if (ONBOARDING_STEPS[stepIndex]?.id === 'register-protos' && hasProtos) {
        // Advance immediately to avoid a brief render of Step 2 overlay before switching to Step 3.
        setStepIndex(2);
      }
    };

    window.addEventListener('dh:open:register-protos', onModalOpen as any);
    window.addEventListener('dh:modal:register-protos:closed', onModalClosed as any);
    return () => {
      window.removeEventListener('dh:open:register-protos', onModalOpen as any);
      window.removeEventListener('dh:modal:register-protos:closed', onModalClosed as any);
    };
  }, [isActive, stepIndex, hasProtos]);

  // Listen for completion events (fast path)
  React.useEffect(() => {
    if (!isActive) return;
    const onCollectionCreated = () => {
      if (ONBOARDING_STEPS[stepIndex]?.id === 'create-collection') {
        // Advance immediately to avoid a brief render of Step 1 overlay before switching to Step 2.
        setStepIndex(1);
      }
    };
    const onProtosUpdated = () => {
      // Only auto-advance if we're on Step 2 (register-protos) AND modal is NOT open
      // This prevents advancing when user is on Step 1 or when modal is still open
      if (ONBOARDING_STEPS[stepIndex]?.id === 'register-protos' && !protoModalOpen) {
        // Advance immediately to avoid flicker between steps.
        setStepIndex(2);
      }
    };
    const onEnvSaved = () => {
      const alreadyHandled = envSavedHandledRef.current;
      const currentStepId = ONBOARDING_STEPS[stepIndex]?.id;
      const willAdvance = currentStepId === 'add-environment';
      if (alreadyHandled) return;
      envSavedHandledRef.current = true;
      if (willAdvance) {
        // Advance immediately (no flicker) to Step 4.
        setStepIndex(3);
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
  }, [isActive, stepIndex, protoModalOpen]);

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
    const nextIndex = Math.min(ONBOARDING_STEPS.length - 1, stepIndex + 1);
    trackOnboardingTour('next', stepIndex, step.id);
    setStepIndex(nextIndex);
  }, [stepIndex, completeTour]);

  const handleBack = React.useCallback(() => {
    const step = ONBOARDING_STEPS[stepIndex];
    const prevIndex = Math.max(0, stepIndex - 1);
    trackOnboardingTour('back', stepIndex, step?.id);
    setStepIndex(prevIndex);
  }, [stepIndex]);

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
          <div className="pointer-events-auto rounded-md border border-border bg-card px-panel py-row shadow-sm text-sm text-fg">
            {toast}
          </div>
        </div>
      )}
    </>
  );
};


