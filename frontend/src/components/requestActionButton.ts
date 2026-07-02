/** Shared height for compact action buttons (Send, modal Save/Cancel, top-bar actions). */
export const REQUEST_TOOLBAR_CONTROL_HEIGHT_CLASS = 'h-9';

const appActionButtonBaseClass = [
  'inline-flex items-center justify-center whitespace-nowrap gap-2',
  REQUEST_TOOLBAR_CONTROL_HEIGHT_CLASS,
  'px-panel py-0 rounded-md text-sm font-medium flex-shrink-0',
  'transition-colors',
].join(' ');

const requestAccentActionBaseClass = [
  'border border-transparent',
  'text-white bg-accent hover:bg-accent/90',
  'focus:outline-none focus:ring-2 focus:ring-accent/50',
  'disabled:opacity-50 disabled:cursor-not-allowed',
].join(' ');

/** Secondary actions in modals and dialogs (Cancel, dismiss). */
export const appSecondaryButtonClass = [
  appActionButtonBaseClass,
  'border border-border text-fg bg-transparent hover:bg-accent/10',
  'focus:outline-none focus:ring-2 focus:ring-ring',
  'disabled:opacity-50 disabled:cursor-not-allowed',
].join(' ');

/** Primary accent actions without fixed width (modal Save, form submit). */
export const appPrimaryButtonClass = [
  appActionButtonBaseClass,
  requestAccentActionBaseClass,
].join(' ');

/** Shared layout for Manage protos in the top bar. */
export const REQUEST_ACTION_BUTTON_WIDTH_CLASS = 'w-[8.25rem]';

export const requestPrimaryActionButtonClass = [
  appActionButtonBaseClass,
  REQUEST_ACTION_BUTTON_WIDTH_CLASS,
  requestAccentActionBaseClass,
].join(' ');

/** Compact fixed width for Save, Send, and Start stream in the request header. */
export const REQUEST_HEADER_ACTION_BUTTON_WIDTH_CLASS = 'w-[7rem]';

export const requestHeaderActionButtonLayoutClass = [
  appActionButtonBaseClass,
  REQUEST_HEADER_ACTION_BUTTON_WIDTH_CLASS,
  'px-2.5',
].join(' ');

export const requestToolbarDropdownButtonClass = [
  REQUEST_TOOLBAR_CONTROL_HEIGHT_CLASS,
  'py-0 flex items-center',
].join(' ');

export const requestToolbarInputClass = [
  REQUEST_TOOLBAR_CONTROL_HEIGHT_CLASS,
  'py-0',
].join(' ');

/** Send / Start stream / End stream — same height as modal primary buttons. */
export const requestSendActionButtonClass = [
  requestHeaderActionButtonLayoutClass,
  requestAccentActionBaseClass,
].join(' ');

/** Cancel an in-flight Send — distinct from accent Send; stop action, not destructive delete. */
export const requestCancelInFlightButtonClass = [
  requestHeaderActionButtonLayoutClass,
  'border border-warning/40 text-warning-fg bg-warning/10',
  'hover:bg-warning/20 hover:border-warning/60',
  'focus:outline-none focus:ring-2 focus:ring-warning/40',
].join(' ');
