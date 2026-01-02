export type OnboardingTooltipPosition = 'top' | 'bottom' | 'left' | 'right';

export type OnboardingStepId =
  | 'create-collection'
  | 'register-protos'
  | 'add-environment'
  | 'make-request';

export interface OnboardingStep {
  id: OnboardingStepId;
  title: string;
  description: string;
  targetSelector: string;
  tooltipPosition: OnboardingTooltipPosition;
  nextLabel: string;
  backLabel?: string;
  isFinal?: boolean;
}

export const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: 'create-collection',
    targetSelector: '[data-tour="new-collection-btn"]',
    tooltipPosition: 'right',
    title: 'Create Your First Collection',
    description:
      'Collections organize your API requests by project or service. Think of them like folders for your protobuf endpoints.',
    nextLabel: 'Got it, next →',
  },
  {
    id: 'register-protos',
    targetSelector: '[data-tour="register-protos-btn"]',
    tooltipPosition: 'bottom',
    title: 'Register Your Proto Files',
    description:
      'Upload your .proto files so DataHopper can understand your message types and services. You can drag & drop or browse to select files.',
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
    targetSelector: '[data-tour="send-btn"]',
    tooltipPosition: 'left',
    title: '🎉 Make Your First Request!',
    description:
      "You're all set! Select a service method from the sidebar, fill in your message payload, and hit Send. DataHopper handles the protobuf encoding automatically.",
    nextLabel: 'Finish Tour ✓',
    backLabel: '← Back',
    isFinal: true,
  },
];


