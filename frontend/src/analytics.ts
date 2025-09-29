// Google Analytics 4 (GA4) integration for DataHopper
// This module provides GA4 tracking functionality for the React SPA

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
  window.gtag('config', GA4_MEASUREMENT_ID, {
    page_title: document.title,
    page_location: window.location.href,
    send_page_view: false, // We'll handle page views manually for SPA
  });

  gaDebug(`GA4: Initialized with measurement ID ${GA4_MEASUREMENT_ID}`);
};

// Track page view
export const trackPageView = (pagePath: string, pageTitle?: string): void => {
  if (!isGA4Enabled() || !window.gtag) {
    return;
  }

  window.gtag('event', 'page_view', {
    page_path: pagePath,
    page_title: pageTitle || document.title,
    page_location: window.location.origin + pagePath,
  });

  gaDebug(`GA4: Page view tracked - ${pagePath}`);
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

  gaDebug(`GA4: Event tracked - ${eventName}`, parameters);
};

// Debug logger for GA4 (off by default). Enable by setting localStorage 'dh:ga4_debug' to 'true'.
function gaDebug(...args: any[]) {
  try {
    if (localStorage.getItem('dh:ga4_debug') === 'true') {
      // eslint-disable-next-line no-console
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
