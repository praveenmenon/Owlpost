/** Shared layout for Manage protos in the top bar. */
export const REQUEST_ACTION_BUTTON_WIDTH_CLASS = 'w-[8.25rem]';

export const requestActionButtonLayoutClass = [
  'inline-flex items-center justify-center whitespace-nowrap',
  REQUEST_ACTION_BUTTON_WIDTH_CLASS,
  'px-panel py-row rounded-md text-sm font-medium flex-shrink-0',
].join(' ');

/** Compact fixed width for Save, Send, and Start stream in the request header. */
export const REQUEST_HEADER_ACTION_BUTTON_WIDTH_CLASS = 'w-[7rem]';

export const requestHeaderActionButtonLayoutClass = [
  'inline-flex items-center justify-center whitespace-nowrap',
  REQUEST_HEADER_ACTION_BUTTON_WIDTH_CLASS,
  'px-2.5 py-1.5 rounded-md text-sm font-medium flex-shrink-0',
].join(' ');

const requestAccentActionBaseClass = [
  'border border-transparent',
  'text-white bg-accent hover:bg-accent/90',
  'focus:outline-none focus:ring-2 focus:ring-accent/50',
  'disabled:opacity-50 disabled:cursor-not-allowed',
  'transition-colors',
].join(' ');

/** Primary accent actions (Manage protos). */
export const requestPrimaryActionButtonClass = [
  requestActionButtonLayoutClass,
  requestAccentActionBaseClass,
].join(' ');

/** Send / Start stream / End stream — same size as Save in the request header. */
export const requestSendActionButtonClass = [
  requestHeaderActionButtonLayoutClass,
  requestAccentActionBaseClass,
].join(' ');
