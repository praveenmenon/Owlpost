/** Shared layout for Save, Send, and Manage protos so they match in size. */
export const REQUEST_ACTION_BUTTON_WIDTH_CLASS = 'w-[8.25rem]';

export const requestActionButtonLayoutClass = [
  'inline-flex items-center justify-center whitespace-nowrap',
  REQUEST_ACTION_BUTTON_WIDTH_CLASS,
  'px-4 py-2 rounded-md text-sm font-medium flex-shrink-0',
].join(' ');
