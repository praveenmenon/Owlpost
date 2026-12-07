import { describe, expect, it } from 'vitest';
import { ONBOARDING_STEPS } from './onboardingSteps';

describe('onboarding create-collection step', () => {
  it('prefers empty-state selector with + menu fallback', () => {
    const step = ONBOARDING_STEPS.find((s) => s.id === 'create-collection');
    expect(step?.targetSelector).toBe('[data-tour="new-collection-empty"]');
    expect(step?.fallbackSelector).toBe('[data-tour="collections-add-menu"]');
    expect(step?.fallbackDescription).toMatch(/Open the \+ menu/i);
  });
});
