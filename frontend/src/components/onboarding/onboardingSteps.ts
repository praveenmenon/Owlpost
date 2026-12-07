export type OnboardingTooltipPosition = 'top' | 'bottom' | 'left' | 'right' | 'center-right';

export type OnboardingStepId =
  | 'create-collection'
  | 'register-protos'
  | 'add-environment'
  | 'make-request';

export interface OnboardingStep {
  id: OnboardingStepId;
  title: string;
  description: string;
  /** Preferred target; tried before fallbackSelector. */
  targetSelector: string;
  /** Used when targetSelector is not in the DOM (e.g. empty-state gone). */
  fallbackSelector?: string;
  /** Description when highlighting the fallback target. */
  fallbackDescription?: string;
  tooltipPosition: OnboardingTooltipPosition;
  nextLabel: string;
  backLabel?: string;
  isFinal?: boolean;
}

export const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: 'create-collection',
    targetSelector: '[data-tour="new-collection-empty"]',
    fallbackSelector: '[data-tour="collections-add-menu"]',
    tooltipPosition: 'right',
    title: 'Create Your First Collection',
    description:
      'Collections organize your API requests by project or service. Think of them like folders for your protobuf endpoints.',
    fallbackDescription: 'Open the + menu and choose New collection.',
    nextLabel: 'Got it, next →',
  },
  {
    id: 'register-protos',
    targetSelector: '[data-tour="register-protos-btn"]',
    tooltipPosition: 'bottom',
    title: 'Register Your Proto Files',
    description:
      'Upload your .proto files so Owlpost can understand your message types and services. You can drag & drop or browse to select files.',
    nextLabel: 'Next →',
    backLabel: '← Back',
  },
  {
    id: 'add-environment',
    targetSelector: '[data-tour="environment-selector"]',
    tooltipPosition: 'bottom',
    title: 'Set Up Environments',
    description:
      'Create environments for your different servers (dev, staging, prod). Store base URLs, auth tokens, and variables that auto-switch when you change environments.',
    nextLabel: 'Next →',
    backLabel: '← Back',
  },
  {
    id: 'make-request',
    targetSelector: '[data-tour="request-section"]',
    tooltipPosition: 'center-right',
    title: '🎉 Make Your First Request!',
    description:
      "You're all set! Enter a URL, select the HTTP verb, choose your proto message types, and fill in any headers or body fields—then hit Send. You can finish the tour now and explore on your own, or send a request first.",
    nextLabel: 'Finish Tour ✓',
    backLabel: '← Back',
    isFinal: true,
  },
];


