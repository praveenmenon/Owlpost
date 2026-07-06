import React from 'react';
import { SEO } from '../SEO';
import { CannyPageLayout } from './CannyPageLayout';
import { CannyFeedbackSection } from './CannyFeedbackSection';
import { useCannyPage } from './useCannyPage';

export const ContactPage: React.FC = () => {
  const canny = useCannyPage('/contact');

  return (
    <CannyPageLayout>
      <SEO
        title="Contact & Feedback - Owlpost"
        description="Share feedback, report bugs, or request features for Owlpost, the desktop Protobuf/gRPC API client."
        path="/contact"
      />
      <div className="mb-8">
        <h1 className="text-3xl md:text-5xl font-bold mb-3">Contact & Feedback</h1>
        <p className="text-base md:text-lg text-muted mb-6">
          Share your feedback, report bugs, or request new features. Your input
          helps us make Owlpost better.
        </p>
      </div>

      <CannyFeedbackSection {...canny} widgetWrapperClassName="bg-canny-embed-bg" />
    </CannyPageLayout>
  );
};
