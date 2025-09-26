// Google Analytics 4 (GA4) integration for DataHopper
// This module provides GA4 tracking functionality for the React SPA

/// <reference types="vite/client" />

declare global {
  interface Window {
    gtag: (...args: any[]) => void;
    dataLayer: any[];
  }
}

// GA4 Measurement ID from Makefile (injected via HTML script)
const GA4_MEASUREMENT_ID = (window as any).GA4_MEASUREMENT_ID;

// Check if GA4 is enabled (has measurement ID)
export const isGA4Enabled = (): boolean => {
  return Boolean(GA4_MEASUREMENT_ID && GA4_MEASUREMENT_ID !== 'G-XXXXXXXXXX');
};

// Initialize GA4
export const initializeGA4 = (): void => {
  if (!isGA4Enabled()) {
    console.log('GA4: Not enabled (no measurement ID provided)');
    return;
  }

  // Initialize dataLayer if it doesn't exist
  window.dataLayer = window.dataLayer || [];
  
  // Define gtag function
  window.gtag = function() {
    window.dataLayer.push(arguments);
  };

  // Set initial timestamp
  window.gtag('js', new Date());

  // Configure GA4
  window.gtag('config', GA4_MEASUREMENT_ID, {
    page_title: document.title,
    page_location: window.location.href,
    send_page_view: false, // We'll handle page views manually for SPA
  });

  console.log(`GA4: Initialized with measurement ID ${GA4_MEASUREMENT_ID}`);
};

// Track page view
export const trackPageView = (pagePath: string, pageTitle?: string): void => {
  if (!isGA4Enabled() || !window.gtag) {
    return;
  }

  window.gtag('config', GA4_MEASUREMENT_ID, {
    page_path: pagePath,
    page_title: pageTitle || document.title,
    page_location: window.location.origin + pagePath,
  });

  console.log(`GA4: Page view tracked - ${pagePath}`);
};

// Track custom events
export const trackEvent = (eventName: string, parameters?: Record<string, any>): void => {
  if (!isGA4Enabled() || !window.gtag) {
    return;
  }

  window.gtag('event', eventName, {
    ...parameters,
    event_category: 'DataHopper',
  });

  console.log(`GA4: Event tracked - ${eventName}`, parameters);
};

// Track API request events
export const trackAPIRequest = (method: string, endpoint: string, status?: number, duration?: number): void => {
  trackEvent('api_request', {
    method,
    endpoint,
    status,
    duration,
  });
};

// Track user actions
export const trackUserAction = (action: string, category?: string, label?: string, value?: number): void => {
  trackEvent('user_action', {
    action,
    category: category || 'interaction',
    label,
    value,
  });
};

// Track errors
export const trackError = (error: string, fatal: boolean = false): void => {
  trackEvent('exception', {
    description: error,
    fatal,
  });
};
