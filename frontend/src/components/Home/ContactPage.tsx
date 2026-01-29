import React from 'react';
import { CannyPageLayout } from './CannyPageLayout';
import { CannyFeedbackSection } from './CannyFeedbackSection';
import { useCannyPage } from './useCannyPage';

export const ContactPage: React.FC = () => {
  const canny = useCannyPage('/contact');

  return (
    <CannyPageLayout footerLabel="Contact • Owlpost">
      <div className="mb-8">
        <h1 className="text-3xl md:text-5xl font-bold mb-3">Contact & Feedback</h1>
        <p className="text-base md:text-lg text-muted mb-6">
          Share your feedback, report bugs, or request new features. Your input
          helps us make OwlPost better.
        </p>
      </div>

      <CannyFeedbackSection {...canny} widgetWrapperClassName="bg-canny-embed-bg" />
    </CannyPageLayout>
  );
};
