// Google Analytics 4 (GA4) integration for Owlpost
// This module provides GA4 tracking functionality for the React SPA

import { isMarketingPath } from './lib/marketingTheme';
import { getAppUrlBase } from './lib/config';

declare global {
  interface Window {
    gtag: (...args: any[]) => void;
    dataLayer: any[];
  }
}

// GA4 Measurement ID from Makefile (injected via HTML script)
const GA4_MEASUREMENT_ID = (window as any).GA4_MEASUREMENT_ID;

// Analytics consent key in localStorage
const ANALYTICS_OPT_OUT_KEY = 'dh:analytics_opt_out';

// Check if the user has opted out of analytics
export const isAnalyticsOptedOut = (): boolean => {
  try {
    return localStorage.getItem(ANALYTICS_OPT_OUT_KEY) === 'true';
  } catch {
    return false;
  }
};

// Set the analytics opt-out preference
export const setAnalyticsOptOut = (optOut: boolean): void => {
  try {
    if (optOut) {
      localStorage.setItem(ANALYTICS_OPT_OUT_KEY, 'true');
    } else {
      localStorage.removeItem(ANALYTICS_OPT_OUT_KEY);
    }
  } catch {}
};

// Check if GA4 is enabled (has measurement ID and user hasn't opted out)
export const isGA4Enabled = (): boolean => {
  return Boolean(GA4_MEASUREMENT_ID && GA4_MEASUREMENT_ID !== 'G-XXXXXXXXXX' && !isAnalyticsOptedOut());
};

// Detect platform for event context
export const getAnalyticsPlatform = (): 'desktop' | 'web' => {
  return (window as any).dh?.platform === 'desktop' ? 'desktop' : 'web';
};

/** Virtual HTTPS origin so GA4 accepts desktop hits (app:// is dropped) and Hostname splits website vs app. */
export const DESKTOP_ANALYTICS_ORIGIN = 'https://desktop.owlpostapp.com';

export type AnalyticsAuthState = 'guest' | 'signed_in' | 'web_anonymous';
export type AnalyticsClientSurface = 'website' | 'web_app' | 'desktop_app';

const GA_CLIENT_ID_KEY = 'dh:ga_client_id';

let analyticsInstallId: string | null = null;
let analyticsAuthState: AnalyticsAuthState | null = null;
let analyticsClientSurface: AnalyticsClientSurface | null = null;

export function getAnalyticsClientSurface(pathname?: string): AnalyticsClientSurface {
  if (getAnalyticsPlatform() === 'desktop') return 'desktop_app';
  const raw = pathname ?? (analyticsClientSurface ? null : (typeof window !== 'undefined' ? window.location.pathname : '/'));
  if (raw) {
    const p = raw.replace(/\/$/, '') || '/';
    if (p === '/app' || p === '/profile' || p === '/login') return 'web_app';
    return 'website';
  }
  if (analyticsClientSurface) return analyticsClientSurface;
  return 'website';
}

export const setAnalyticsClientSurface = (surface: AnalyticsClientSurface): void => {
  analyticsClientSurface = surface;
  if (isGA4Enabled() && window.gtag) {
    window.gtag('set', { client_surface: surface });
  }
};

function normalizeAnalyticsPath(pagePath?: string): string {
  if (pagePath && pagePath.length > 0) {
    return pagePath.startsWith('/') ? pagePath : `/${pagePath}`;
  }
  if (typeof window === 'undefined') return '/';
  let pathname = window.location.pathname || '/';
  if (pathname === '/index.html' || pathname.startsWith('/index.html/')) {
    pathname = pathname.replace(/^\/index\.html/, '') || '/';
  }
  return pathname + (window.location.search || '') + (window.location.hash || '');
}

/** Canonical page_location for GA4. Desktop never sends app://, which Measurement Protocol drops. */
export function getAnalyticsPageLocation(pagePath?: string): string {
  const path = normalizeAnalyticsPath(pagePath);
  if (getAnalyticsPlatform() === 'desktop') {
    return `${DESKTOP_ANALYTICS_ORIGIN}${path}`;
  }
  if (typeof window !== 'undefined' && window.location?.protocol !== 'http:' && window.location?.protocol !== 'https:') {
    try {
      return `${getAppUrlBase()}${path}`;
    } catch {
      return `https://www.owlpostapp.com${path}`;
    }
  }
  if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
    return `${window.location.origin}${path}`;
  }
  return path;
}

export function getOrCreateGaClientId(): string {
  try {
    const existing = localStorage.getItem(GA_CLIENT_ID_KEY);
    if (existing) return existing;
    const created = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `ga-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    localStorage.setItem(GA_CLIENT_ID_KEY, created);
    return created;
  } catch {
    return `ga-${Date.now()}`;
  }
}

/** Set stable desktop install ID for event context and user properties. */
export const setAnalyticsInstallId = (installId: string): void => {
  analyticsInstallId = installId;
};

/** Set auth segment for all subsequent events until changed. */
export const setAnalyticsAuthState = (state: AnalyticsAuthState): void => {
  analyticsAuthState = state;
  // Also propagate as a sticky default so GA4's auto-collected events
  // (session_start, first_visit, scroll, user_engagement) pick it up too,
  // not just events sent through trackEvent().
  if (isGA4Enabled() && window.gtag) {
    window.gtag('set', { auth_state: state });
  }
};

/** @internal Test helper */
export const resetAnalyticsContextForTests = (): void => {
  analyticsInstallId = null;
  analyticsAuthState = null;
  analyticsClientSurface = null;
};

const getAnalyticsEventContext = (): Record<string, string> => {
  const ctx: Record<string, string> = {
    client_surface: getAnalyticsClientSurface(),
  };
  if (analyticsAuthState) {
    ctx.auth_state = analyticsAuthState;
  }
  if (analyticsInstallId && getAnalyticsPlatform() === 'desktop') {
    ctx.install_id = analyticsInstallId;
  }
  return ctx;
};

// Initialize GA4
export const initializeGA4 = (): void => {
  if (!isGA4Enabled()) {
    // Intentionally silent in console; toggle with localStorage 'dh:ga4_debug' if needed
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
  const platform = getAnalyticsPlatform();
  const pageLocation = getAnalyticsPageLocation();
  const clientSurface = getAnalyticsClientSurface();
  const config: Record<string, unknown> = {
    page_title: document.title,
    page_location: pageLocation,
    send_page_view: false, // We'll handle page views manually for SPA
  };
  if (platform === 'desktop') {
    // app:// cannot store GA cookies; persist client_id ourselves so installs are stable.
    config.client_id = getOrCreateGaClientId();
    config.client_storage = 'none';
  }
  window.gtag('config', GA4_MEASUREMENT_ID, config);

  // Sticky defaults so GA4 auto-collected events carry segmentation after re-init.
  window.gtag('set', {
    platform,
    client_surface: clientSurface,
    page_location: pageLocation,
    ...(analyticsAuthState ? { auth_state: analyticsAuthState } : {}),
  });

  gaDebug(`GA4: Initialized with measurement ID ${GA4_MEASUREMENT_ID} (platform: ${platform}, surface: ${clientSurface})`);
};

// Track page view
export const trackPageView = (pagePath: string, pageTitle?: string): void => {
  const pathname = pagePath.split('?')[0] || '/';
  applyStickyPageContext(pagePath);
  const meta = getMarketingPageMeta(pathname);
  trackEvent('page_view', {
    page_path: pagePath,
    page_title: pageTitle || document.title,
    page_location: getAnalyticsPageLocation(pagePath),
    client_surface: getAnalyticsClientSurface(pathname),
    ...meta,
  });
};

/** Keep auto-collected GA4 events (scroll, user_engagement) on the current SPA route. */
function applyStickyPageContext(pagePath: string): void {
  const pathname = pagePath.split('?')[0] || '/';
  const pageLocation = getAnalyticsPageLocation(pagePath);
  const clientSurface = getAnalyticsClientSurface(pathname);
  analyticsClientSurface = clientSurface;
  if (isGA4Enabled() && window.gtag) {
    window.gtag('set', {
      page_location: pageLocation,
      client_surface: clientSurface,
    });
  }
}

/** GA4 content grouping for marketing vs app routes. */
export function getMarketingPageMeta(pathname: string): {
  page_type: 'marketing' | 'app';
  content_group?: string;
} {
  const p = pathname.replace(/\/$/, '') || '/';
  if (!isMarketingPath(p)) {
    if (p === '/home' || p === '/') {
      return { page_type: 'app', content_group: 'login' };
    }
    return { page_type: 'app' };
  }
  const byPath: Record<string, string> = {
    '/': 'home',
    '/home': 'home',
    '/features': 'features',
    '/demo': 'demo',
    '/docs': 'docs',
    '/support': 'support',
    '/contact': 'contact',
    '/privacy': 'privacy',
    '/terms': 'terms',
    '/roadmap': 'roadmap',
    '/download': 'download',
  };
  if (byPath[p]) {
    return { page_type: 'marketing', content_group: byPath[p] };
  }
  if (p.startsWith('/download/')) {
    return { page_type: 'marketing', content_group: 'download' };
  }
  return { page_type: 'marketing', content_group: 'other' };
}

// Track custom events
export const trackEvent = (eventName: string, parameters?: Record<string, any>): void => {
  if (!isGA4Enabled() || !window.gtag) {
    return;
  }

  const eventCategory =
    parameters && Object.prototype.hasOwnProperty.call(parameters, 'event_category')
      ? parameters.event_category
      : 'Owlpost';

  window.gtag('event', eventName, {
    ...getAnalyticsEventContext(),
    ...parameters,
    event_category: eventCategory,
    platform: getAnalyticsPlatform(),
  });

  gaDebug(`GA4: Event tracked - ${eventName}`, parameters);
};

// Debug logger for GA4 (off by default). Enable by setting localStorage 'dh:ga4_debug' to 'true'.
function gaDebug(...args: any[]) {
  try {
    if (localStorage.getItem('dh:ga4_debug') === 'true') {
      console.log(...args);
    }
  } catch {}
}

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

// ===== REQUEST EXECUTION TRACKING =====

// Track request execution with comprehensive metrics
export const trackRequestExecution = (
  method: string, 
  url: string, 
  success: boolean, 
  duration?: number, 
  responseSize?: number,
  statusCode?: number,
  errorType?: string
): void => {
  trackEvent('request_execution', {
    method,
    url: url.substring(0, 100), // Limit URL length for GA4
    success,
    duration,
    response_size: responseSize,
    status_code: statusCode,
    error_type: errorType,
    event_category: 'Requests',
  });
};

// Track API request execution (for internal API calls)
export const trackAPIRequestExecution = (
  method: string,
  endpoint: string,
  success: boolean,
  duration?: number,
  statusCode?: number,
  errorType?: string
): void => {
  trackEvent('api_request_execution', {
    method,
    endpoint,
    success,
    duration,
    status_code: statusCode,
    error_type: errorType,
    event_category: 'API',
  });
};

// Track request performance metrics
export const trackRequestPerformance = (
  method: string,
  url: string,
  duration: number,
  responseSize?: number,
  statusCode?: number
): void => {
  trackEvent('request_performance', {
    method,
    url: url.substring(0, 100),
    duration,
    response_size: responseSize,
    status_code: statusCode,
    event_category: 'Performance',
  });
};

// Track request errors with detailed information
export const trackRequestError = (
  method: string,
  url: string,
  errorType: string,
  errorMessage: string,
  duration?: number,
  statusCode?: number
): void => {
  trackEvent('request_error', {
    method,
    url: url.substring(0, 100),
    error_type: errorType,
    error_message: errorMessage.substring(0, 200), // Limit error message length
    duration,
    status_code: statusCode,
    event_category: 'Errors',
  });
};

// Track rate limit exceeded (429) for tuning limits and understanding which tier/endpoint is hit
export const trackRateLimitExceeded = (
  limitKind: string,
  endpoint: string,
  retryAfterSeconds?: number,
  method?: string
): void => {
  if (!isGA4Enabled() || !window.gtag) {
    return;
  }
  window.gtag('event', 'rate_limit_exceeded', {
    limit_kind: limitKind,
    endpoint: endpoint.substring(0, 100),
    retry_after_seconds: retryAfterSeconds,
    method: method || 'GET',
    event_category: 'RateLimit',
  });
  gaDebug(`GA4: Rate limit exceeded - ${limitKind}`, { endpoint, retryAfterSeconds, method });
};

// ===== COLLECTION USAGE TRACKING =====

// Track collection selection/opening
export const trackCollectionSelection = (
  collectionId: string,
  collectionName: string,
  requestCount: number,
  source: 'sidebar' | 'auto_select' | 'restore' | 'request_select' | 'first_run'
): void => {
  trackEvent('collection_selection', {
    collection_id: collectionId,
    collection_name: collectionName.substring(0, 100), // Limit name length
    request_count: requestCount,
    source,
    event_category: 'Collections',
  });
};

// Track collection creation
export const trackCollectionCreation = (
  collectionId: string,
  collectionName: string,
  source: 'modal' | 'first_run'
): void => {
  trackEvent('collection_creation', {
    collection_id: collectionId,
    collection_name: collectionName.substring(0, 100),
    source,
    event_category: 'Collections',
  });
};

// Track collection deletion
export const trackCollectionDeletion = (
  collectionId: string,
  collectionName: string,
  requestCount: number
): void => {
  trackEvent('collection_deletion', {
    collection_id: collectionId,
    collection_name: collectionName.substring(0, 100),
    request_count: requestCount,
    event_category: 'Collections',
  });
};

// Track collection editing
export const trackCollectionEdit = (
  collectionId: string,
  collectionName: string,
  changes: string[]
): void => {
  trackEvent('collection_edit', {
    collection_id: collectionId,
    collection_name: collectionName.substring(0, 100),
    changes: changes.join(','),
    event_category: 'Collections',
  });
};

// Track collection protobuf management
export const trackCollectionProtobufManagement = (
  collectionId: string,
  collectionName: string,
  action: 'open' | 'register' | 'delete' | 'check_dependencies'
): void => {
  trackEvent('collection_protobuf_management', {
    collection_id: collectionId,
    collection_name: collectionName.substring(0, 100),
    action,
    event_category: 'Collections',
  });
};

// Track collection usage patterns
export const trackCollectionUsage = (
  collectionId: string,
  collectionName: string,
  action: 'expand' | 'collapse' | 'create_request' | 'view_requests',
  metadata?: Record<string, any>
): void => {
  trackEvent('collection_usage', {
    collection_id: collectionId,
    collection_name: collectionName.substring(0, 100),
    action,
    ...metadata,
    event_category: 'Collections',
  });
};

// ===== ENVIRONMENT SWITCHING TRACKING =====

// Track environment selection/switching
export const trackEnvironmentSelection = (
  environmentName: string,
  source: 'dropdown' | 'restore' | 'auto_select' | 'first_run' | 'creation'
): void => {
  trackEvent('environment_selection', {
    environment_name: environmentName.substring(0, 100),
    source,
    event_category: 'Environments',
  });
};

// Track environment creation
export const trackEnvironmentCreation = (
  environmentName: string,
  variableCount: number,
  source: 'modal' | 'first_run' | 'variables_preview'
): void => {
  trackEvent('environment_creation', {
    environment_name: environmentName.substring(0, 100),
    variable_count: variableCount,
    source,
    event_category: 'Environments',
  });
};

// Track environment editing
export const trackEnvironmentEdit = (
  environmentName: string,
  changes: string[],
  variableCount: number
): void => {
  trackEvent('environment_edit', {
    environment_name: environmentName.substring(0, 100),
    changes: changes.join(','),
    variable_count: variableCount,
    event_category: 'Environments',
  });
};

// Track environment deletion
export const trackEnvironmentDeletion = (
  environmentName: string,
  variableCount: number
): void => {
  trackEvent('environment_deletion', {
    environment_name: environmentName.substring(0, 100),
    variable_count: variableCount,
    event_category: 'Environments',
  });
};

// Track environment variable usage
export const trackEnvironmentVariableUsage = (
  environmentName: string,
  variableName: string,
  context: 'url' | 'header' | 'body' | 'preview',
  isResolved: boolean
): void => {
  trackEvent('environment_variable_usage', {
    environment_name: environmentName.substring(0, 100),
    variable_name: variableName.substring(0, 50),
    context,
    is_resolved: isResolved,
    event_category: 'Environments',
  });
};

// Track environment variable resolution
export const trackEnvironmentVariableResolution = (
  environmentName: string,
  totalVariables: number,
  resolvedVariables: number,
  unresolvedVariables: number,
  context: 'request' | 'preview'
): void => {
  trackEvent('environment_variable_resolution', {
    environment_name: environmentName.substring(0, 100),
    total_variables: totalVariables,
    resolved_variables: resolvedVariables,
    unresolved_variables: unresolvedVariables,
    resolution_rate: totalVariables > 0 ? (resolvedVariables / totalVariables) * 100 : 0,
    context,
    event_category: 'Environments',
  });
};

// Track environment switching frequency
export const trackEnvironmentSwitching = (
  fromEnvironment: string | null,
  toEnvironment: string,
  timeSinceLastSwitch?: number
): void => {
  trackEvent('environment_switching', {
    from_environment: fromEnvironment ? fromEnvironment.substring(0, 100) : 'none',
    to_environment: toEnvironment.substring(0, 100),
    time_since_last_switch: timeSinceLastSwitch,
    event_category: 'Environments',
  });
};

// ===== PROTOBUF OPERATIONS TRACKING =====

// Track protobuf registration
export const trackProtobufRegistration = (
  scope: 'global' | 'collection',
  fileCount: number,
  successCount: number,
  source: 'files' | 'upload' | 'first_run',
  collectionId?: string
): void => {
  trackEvent('protobuf_registration', {
    scope,
    file_count: fileCount,
    success_count: successCount,
    failure_count: fileCount - successCount,
    success_rate: fileCount > 0 ? (successCount / fileCount) * 100 : 0,
    source,
    collection_id: collectionId,
    event_category: 'Protobufs',
  });
};

// Track protobuf validation
export const trackProtobufValidation = (
  fileCount: number,
  validCount: number,
  errorCount: number,
  warningCount: number,
  scope: 'global' | 'collection'
): void => {
  trackEvent('protobuf_validation', {
    file_count: fileCount,
    valid_count: validCount,
    error_count: errorCount,
    warning_count: warningCount,
    validation_rate: fileCount > 0 ? (validCount / fileCount) * 100 : 0,
    scope,
    event_category: 'Protobufs',
  });
};

// Track protobuf dependency check
export const trackProtobufDependencyCheck = (
  collectionId: string,
  isSuccessful: boolean,
  missingDependencies: string[],
  referencedGlobals: string[],
  issues: any[]
): void => {
  trackEvent('protobuf_dependency_check', {
    collection_id: collectionId,
    is_successful: isSuccessful,
    missing_dependencies: missingDependencies.length,
    referenced_globals: referencedGlobals.length,
    issues_count: issues.length,
    event_category: 'Protobufs',
  });
};

// Track protobuf deletion
export const trackProtobufDeletion = (
  protobufName: string,
  scope: 'global' | 'collection',
  collectionId?: string,
  version?: string
): void => {
  trackEvent('protobuf_deletion', {
    protobuf_name: protobufName.substring(0, 100),
    scope,
    collection_id: collectionId,
    version,
    event_category: 'Protobufs',
  });
};

// Track protobuf usage in requests
export const trackProtobufUsage = (
  protobufName: string,
  context: 'request_message' | 'response_message' | 'error_response',
  collectionId: string,
  requestId?: string
): void => {
  trackEvent('protobuf_usage', {
    protobuf_name: protobufName.substring(0, 100),
    context,
    collection_id: collectionId,
    request_id: requestId,
    event_category: 'Protobufs',
  });
};

// Track protobuf management operations
export const trackProtobufManagement = (
  action: 'open_workspace' | 'close_workspace' | 'list_global' | 'list_collection' | 'search',
  scope: 'global' | 'collection',
  collectionId?: string,
  metadata?: Record<string, any>
): void => {
  trackEvent('protobuf_management', {
    action,
    scope,
    collection_id: collectionId,
    ...metadata,
    event_category: 'Protobufs',
  });
};

// Track protobuf errors
export const trackProtobufError = (
  errorType: 'validation' | 'registration' | 'dependency' | 'deletion' | 'usage',
  errorMessage: string,
  scope: 'global' | 'collection',
  collectionId?: string,
  metadata?: Record<string, any>
): void => {
  trackEvent('protobuf_error', {
    error_type: errorType,
    error_message: errorMessage.substring(0, 200),
    scope,
    collection_id: collectionId,
    ...metadata,
    event_category: 'Protobufs',
  });
};

// Track global protobuf usage patterns
export const trackGlobalProtobufUsage = (
  protobufName: string,
  usageCount: number,
  collectionsUsing: string[]
): void => {
  trackEvent('global_protobuf_usage', {
    protobuf_name: protobufName.substring(0, 100),
    usage_count: usageCount,
    collections_using: collectionsUsing.length,
    event_category: 'Protobufs',
  });
};

// ===== REQUEST MANAGEMENT TRACKING =====

// Track request creation
export const trackRequestCreation = (
  collectionId: string,
  method: string,
  hasProtoMessage: boolean,
  hasResponseType: boolean,
  hasErrorResponseType: boolean,
  source?: 'sidebar_plus' | 'modal'
): void => {
  trackEvent('request_creation', {
    collection_id: collectionId,
    method,
    has_proto_message: hasProtoMessage,
    has_response_type: hasResponseType,
    has_error_response_type: hasErrorResponseType,
    ...(source ? { source } : {}),
    event_category: 'Requests',
  });
};

// Track request saving
export const trackRequestSave = (
  collectionId: string,
  requestId: string,
  method: string,
  isNewRequest: boolean,
  hasProtoMessage: boolean,
  hasResponseType: boolean,
  fieldCount: number,
  headerCount: number
): void => {
  trackEvent('request_save', {
    collection_id: collectionId,
    request_id: requestId,
    method,
    is_new_request: isNewRequest,
    has_proto_message: hasProtoMessage,
    has_response_type: hasResponseType,
    field_count: fieldCount,
    header_count: headerCount,
    event_category: 'Requests',
  });
};

// Track request editing
export const trackRequestEdit = (
  collectionId: string,
  requestId: string,
  changes: string[]
): void => {
  trackEvent('request_edit', {
    collection_id: collectionId,
    request_id: requestId,
    changes: changes.join(','),
    event_category: 'Requests',
  });
};

// Track request deletion
export const trackRequestDeletion = (
  collectionId: string,
  requestId: string,
  requestName: string
): void => {
  trackEvent('request_deletion', {
    collection_id: collectionId,
    request_id: requestId,
    request_name: requestName.substring(0, 100),
    event_category: 'Requests',
  });
};

// ===== ONBOARDING TRACKING =====

// Track onboarding welcome modal interactions
export const trackOnboardingWelcome = (
  action: 'open' | 'start_tour' | 'skip'
): void => {
  trackEvent('onboarding_welcome', {
    action,
    event_category: 'Onboarding',
  });
};

// Track onboarding tour interactions
export const trackOnboardingTour = (
  action: 'start' | 'next' | 'back' | 'skip' | 'complete',
  stepIndex?: number,
  stepId?: string
): void => {
  trackEvent('onboarding_tour', {
    action,
    step_index: stepIndex,
    step_id: stepId,
    event_category: 'Onboarding',
  });
};

// Track onboarding completion
export const trackOnboardingCompletion = (
  completedSteps: number,
  skippedSteps: number,
  totalTimeSeconds?: number
): void => {
  trackEvent('onboarding_completion', {
    completed_steps: completedSteps,
    skipped_steps: skippedSteps,
    total_time_seconds: totalTimeSeconds,
    event_category: 'Onboarding',
  });
};

// ===== HOME PAGE & MARKETING TRACKING =====

export type MarketingCTAType =
  | 'scroll_to_download'
  | 'how_it_works'
  | 'features'
  | 'compare'
  | 'docs'
  | 'contact'
  | 'enterprise_inquiry'
  | 'more_details'
  | 'demo';

export type DownloadClickSource =
  | 'home'
  | 'home_download_section'
  | 'download_page'
  | 'header';

/** Nav and in-page marketing CTA clicks (header, hero, footer, sections). */
export const trackMarketingCTAClick = (
  ctaType: MarketingCTAType,
  location?: string,
  linkTarget?: string,
): void => {
  trackEvent('marketing_cta_click', {
    cta_type: ctaType,
    location: location?.substring(0, 100),
    link_target: linkTarget?.substring(0, 200),
    event_category: 'Marketing',
  });
};

/** @deprecated Prefer trackMarketingCTAClick */
export const trackHomeCTAClick = (
  ctaType: MarketingCTAType | 'get_started' | 'download' | 'demo' | 'docs',
  location?: string,
): void => {
  const normalized: MarketingCTAType =
    ctaType === 'get_started'
      ? 'how_it_works'
      : ctaType === 'download'
        ? 'scroll_to_download'
        : (ctaType as MarketingCTAType);
  trackMarketingCTAClick(normalized, location);
};

export const trackMarketingFooterClick = (
  link: 'home' | 'docs' | 'privacy' | 'terms' | 'contact' | 'github',
  location: 'header' | 'footer' = 'footer',
): void => {
  trackEvent('marketing_footer_click', {
    link,
    location,
    event_category: 'Marketing',
  });
};

// Track download button clicks
export const trackDownloadClick = (
  targetOs: 'mac' | 'windows' | 'linux' | 'unknown',
  source: DownloadClickSource,
): void => {
  trackEvent('download_click', {
    // Named target_os (not platform) so it isn't clobbered by trackEvent's
    // own `platform` field (web/desktop app platform, a different concept).
    target_os: targetOs,
    source,
    event_category: 'Marketing',
  });
};

export const trackContactFormSubmit = (
  outcome: 'success' | 'error',
  inquiryType?: string,
): void => {
  trackEvent('contact_form_submit', {
    outcome,
    inquiry_type: inquiryType?.substring(0, 50),
    event_category: 'Marketing',
  });
};

export const trackMarketingThemeChange = (
  themeMode: 'auto' | 'sand' | 'dark',
  location = 'header',
): void => {
  trackEvent('marketing_theme_change', {
    theme_mode: themeMode,
    location,
    event_category: 'Marketing',
  });
};

// ===== SETTINGS TRACKING =====

// Track settings modal interactions
export const trackSettingsInteraction = (
  action:
    | 'open'
    | 'close'
    | 'tab_change'
    | 'analytics_opted_in'
    | 'mcp_copy_claude'
    | 'mcp_copy_cursor'
    | 'mcp_copy_vscode'
    | 'mcp_copy_claude_code'
    | 'mcp_copy_codex'
    | 'mcp_copy_kiro'
    | 'mcp_copy_copilot_cli',
  tab?: 'theme' | 'update' | 'about' | 'mcp' | 'cli'
): void => {
  trackEvent('settings_interaction', {
    action,
    tab,
    event_category: 'Settings',
  });
};

// Track theme changes
export const trackThemeChange = (
  theme: 'light' | 'dark' | 'system' | 'sky-sand' | 'sky-ember',
  previousTheme?: 'light' | 'dark' | 'system' | 'sky-sand' | 'sky-ember'
): void => {
  trackEvent('theme_change', {
    theme,
    previous_theme: previousTheme,
    event_category: 'Settings',
  });
};

// Track update check actions
export const trackUpdateCheck = (
  action: 'check' | 'download' | 'install',
  version?: string
): void => {
  trackEvent('update_check', {
    action,
    version: version?.substring(0, 50),
    event_category: 'Settings',
  });
};

// ===== RESPONSE PANEL TRACKING =====

// Track response panel interactions
export const trackResponsePanelInteraction = (
  action: 'tab_switch' | 'copy' | 'collapse' | 'expand' | 'search',
  tab?: 'decoded' | 'rawProto' | 'headers',
  copiedField?: string
): void => {
  trackEvent('response_panel_interaction', {
    action,
    tab,
    copied_field: copiedField?.substring(0, 50),
    event_category: 'Response',
  });
};

// ===== EDITOR INTERACTIONS TRACKING =====

// Track body editor interactions
export const trackBodyEditorInteraction = (
  action:
    | 'generate_from_proto'
    | 'add_field'
    | 'remove_field'
    | 'cleanup'
    | 'field_update'
    | 'fill_sample'
    | 'clear_all',
  fieldCount?: number,
  hasProtoMessage?: boolean
): void => {
  trackEvent('body_editor_interaction', {
    action,
    field_count: fieldCount,
    has_proto_message: hasProtoMessage,
    event_category: 'Editor',
  });
};

// Track headers editor interactions
export const trackHeadersEditorInteraction = (
  action: 'add_header' | 'remove_header' | 'cleanup' | 'header_update',
  headerCount?: number
): void => {
  trackEvent('headers_editor_interaction', {
    action,
    header_count: headerCount,
    event_category: 'Editor',
  });
};

// Track request editor field changes
export const trackRequestEditorChange = (
  field: 'method' | 'url' | 'proto_message' | 'response_type' | 'error_response_type' | 'timeout',
  previousValue?: string,
  newValue?: string
): void => {
  trackEvent('request_editor_change', {
    field,
    previous_value: previousValue?.substring(0, 100),
    new_value: newValue?.substring(0, 100),
    event_category: 'Editor',
  });
};

// ===== PROFILE & ACCOUNT TRACKING =====

// Track profile modal interactions
export const trackProfileInteraction = (
  action: 'open' | 'close' | 'tab_change',
  tab?: 'account' | 'security' | 'data'
): void => {
  trackEvent('profile_interaction', {
    action,
    tab,
    event_category: 'Profile',
  });
};

// Track password change attempts
export const trackPasswordChange = (
  success: boolean,
  errorType?: string
): void => {
  trackEvent('password_change', {
    success,
    error_type: errorType?.substring(0, 100),
    event_category: 'Profile',
  });
};

// Track account deletion
export const trackAccountDeletion = (
  confirmed: boolean
): void => {
  trackEvent('account_deletion', {
    confirmed,
    event_category: 'Profile',
  });
};

// Track logout
export const trackLogout = (
  source: 'profile' | 'topbar' | 'profile_page'
): void => {
  trackEvent('logout', {
    source,
    event_category: 'Profile',
  });
};

// ===== AUTHENTICATION TRACKING =====

// Track sign-in started (user clicks login button)
export const trackSignInStarted = (
  method: 'web' | 'desktop',
  screenHint?: 'signup'
): void => {
  trackEvent('sign_in_started', {
    method,
    screen_hint: screenHint || 'login',
    event_category: 'Authentication',
  });
};

// Track sign-in completed (session authenticated)
export const trackSignInCompleted = (
  authMethod: string,
  isFirstSignIn: boolean
): void => {
  setAnalyticsAuthState('signed_in');
  trackEvent('sign_in_completed', {
    auth_method: authMethod,
    is_first_sign_in: isFirstSignIn,
    event_category: 'Authentication',
  });
  setAnalyticsUserProperties({
    auth_method: authMethod,
    guest_mode: 'false',
    auth_state: 'signed_in',
    ...(analyticsInstallId ? { install_id: analyticsInstallId } : {}),
  });
};

// Track sign-in failed
export const trackSignInFailed = (
  errorType: string
): void => {
  trackEvent('sign_in_failed', {
    error_type: errorType,
    event_category: 'Authentication',
  });
};

// ===== ACTIVATION MILESTONE TRACKING =====

const MILESTONE_PREFIX = 'dh:milestone:';

// Check if a milestone has already been tracked (fires only once per device)
const isMilestoneTracked = (milestone: string): boolean => {
  try {
    return localStorage.getItem(`${MILESTONE_PREFIX}${milestone}`) === 'true';
  } catch {
    return false;
  }
};

// Mark a milestone as tracked
const markMilestoneTracked = (milestone: string): void => {
  try {
    localStorage.setItem(`${MILESTONE_PREFIX}${milestone}`, 'true');
  } catch {}
};

// Get the first launch timestamp (for time-to-value calculations)
const getFirstLaunchTimestamp = (): number | null => {
  try {
    const ts = localStorage.getItem(`${MILESTONE_PREFIX}first_launch_ts`);
    return ts ? parseInt(ts, 10) : null;
  } catch {
    return null;
  }
};

// Get minutes since first launch
const getMinutesSinceFirstLaunch = (): number | undefined => {
  const ts = getFirstLaunchTimestamp();
  if (!ts) return undefined;
  return Math.round((Date.now() - ts) / 60000);
};

// Track app first launch (fires once per device; call after installId is known)
export const trackFirstLaunch = (installId: string, appVersion: string): void => {
  if (isMilestoneTracked('first_launch')) return;
  markMilestoneTracked('first_launch');
  setAnalyticsInstallId(installId);
  try {
    localStorage.setItem(`${MILESTONE_PREFIX}first_launch_ts`, String(Date.now()));
  } catch {}
  trackEvent('app_first_launch', {
    install_id: installId,
    app_version: appVersion,
    os: (window as any).dh?.os || navigator.platform,
    event_category: 'Activation',
  });
  setAnalyticsUserProperties({ install_id: installId });
};

// Track activation milestones (first_collection, first_proto, first_request, first_response)
export const trackActivationMilestone = (
  milestone: 'first_collection' | 'first_environment' | 'first_proto' | 'first_request_created' | 'first_request_sent' | 'first_response_received'
): void => {
  if (isMilestoneTracked(milestone)) return;
  markMilestoneTracked(milestone);
  trackEvent('activation_milestone', {
    milestone,
    minutes_since_install: getMinutesSinceFirstLaunch(),
    event_category: 'Activation',
  });
};

// ===== USER PROPERTIES =====

// Set GA4 user properties for segmentation
export const setAnalyticsUserProperties = (props: {
  auth_method?: string;
  auth_state?: AnalyticsAuthState;
  app_version?: string;
  install_id?: string;
  guest_mode?: string;
  client_surface?: AnalyticsClientSurface;
  total_collections?: number;
  total_environments?: number;
  total_protos?: number;
}): void => {
  if (!isGA4Enabled() || !window.gtag) return;
  window.gtag('set', 'user_properties', {
    ...props,
    platform: getAnalyticsPlatform(),
    client_surface: props.client_surface || getAnalyticsClientSurface(),
  });
  gaDebug('GA4: User properties set', props);
};

/** Marketing-site visitor (web). Distinguishes website traffic from signed-in web app usage. */
export const bootstrapWebsiteAnalytics = (): void => {
  if (getAnalyticsPlatform() === 'desktop') return;
  setAnalyticsClientSurface(getAnalyticsClientSurface());
  if (getAnalyticsClientSurface() === 'web_app') return;
  setAnalyticsAuthState('web_anonymous');
  setAnalyticsUserProperties({
    auth_state: 'web_anonymous',
    guest_mode: 'false',
    client_surface: 'website',
  });
};

export const trackDesktopLoginShown = (): void => {
  setAnalyticsClientSurface('desktop_app');
  setAnalyticsAuthState('guest');
  trackEvent('desktop_login_shown', {
    event_category: 'Authentication',
  });
};

export const trackDesktopContinueAsGuest = (): void => {
  setAnalyticsClientSurface('desktop_app');
  setAnalyticsAuthState('guest');
  trackEvent('desktop_continue_as_guest', {
    event_category: 'Authentication',
  });
};

// Phase 0 guest-local funnel events (desktop)
export const trackAppOpened = (installId?: string): void => {
  trackEvent('app_opened', {
    ...(installId ? { install_id: installId } : {}),
    platform: getAnalyticsPlatform(),
    event_category: 'Activation',
  });
};

/** Signed-in web app load — parallel retention signal to desktop app_opened. */
export const trackWebAppOpened = (): void => {
  setAnalyticsClientSurface('web_app');
  setAnalyticsAuthState('signed_in');
  trackAppOpened();
};

/** Guest desktop boot: first launch + session after installId is resolved. */
export const bootstrapGuestDesktopAnalytics = async (
  installId: string,
  appVersion?: string
): Promise<void> => {
  setAnalyticsInstallId(installId);
  setAnalyticsClientSurface('desktop_app');
  setAnalyticsAuthState('guest');
  let version = appVersion;
  if (!version && window.dh?.getAppVersion) {
    try {
      version = await window.dh.getAppVersion();
    } catch {
      version = undefined;
    }
  }
  if (version) {
    trackFirstLaunch(installId, version);
  }
  trackAppOpened(installId);
  setAnalyticsUserProperties({
    install_id: installId,
    guest_mode: 'true',
    auth_state: 'guest',
    client_surface: 'desktop_app',
    ...(version ? { app_version: version } : {}),
  });
};

/** Signed-in desktop boot: first launch + session (guest path uses bootstrapGuestDesktopAnalytics). */
export const bootstrapSignedInDesktopAnalytics = async (installId: string): Promise<void> => {
  setAnalyticsInstallId(installId);
  setAnalyticsClientSurface('desktop_app');
  setAnalyticsAuthState('signed_in');
  let appVersion: string | undefined;
  if (window.dh?.getAppVersion) {
    try {
      appVersion = await window.dh.getAppVersion();
    } catch {
      appVersion = undefined;
    }
  }
  if (appVersion) {
    trackFirstLaunch(installId, appVersion);
  }
  trackAppOpened(installId);
  setAnalyticsUserProperties({
    install_id: installId,
    guest_mode: 'false',
    auth_state: 'signed_in',
    client_surface: 'desktop_app',
    ...(appVersion ? { app_version: appVersion } : {}),
  });
};

export const trackProtoLoaded = (installId: string, protoCount: number): void => {
  trackEvent('proto_loaded', {
    install_id: installId,
    proto_count: protoCount,
    platform: getAnalyticsPlatform(),
  });
};

export const trackRpcMethodSelected = (installId: string, methodName: string, collectionId?: string): void => {
  trackEvent('rpc_method_selected', {
    install_id: installId,
    method_name: methodName,
    collection_id: collectionId,
    platform: getAnalyticsPlatform(),
  });
};
