import type { BodyField } from './types';

export type ConfirmVariant = 'default' | 'warning' | 'danger';

export interface ConfirmRequestOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmVariant;
  focusTarget?: 'confirm' | 'cancel';
}

export type ConfirmRequest = (options: ConfirmRequestOptions) => Promise<boolean>;

function valueToText(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function hasNonEmptyValue(value: unknown): boolean {
  if (value == null) return false;
  const trimmed = valueToText(value).trim();
  return trimmed.length > 0 && trimmed !== '""';
}

export function bodyFieldsHaveContent(fields: BodyField[]): boolean {
  return (fields || []).some((field) => hasNonEmptyValue(field?.value));
}

export async function confirmFillSample(
  confirm: ConfirmRequest,
  fields: BodyField[],
  onApply: () => void,
): Promise<boolean> {
  if (bodyFieldsHaveContent(fields)) {
    const ok = await confirm({
      title: 'Replace body with sample values?',
      description: 'This will overwrite all current request fields.',
      confirmLabel: 'Fill sample',
      variant: 'warning',
    });
    if (!ok) return false;
  }
  onApply();
  return true;
}

export async function confirmClearAll(
  confirm: ConfirmRequest,
  fields: BodyField[],
  onApply: () => void,
): Promise<boolean> {
  if (bodyFieldsHaveContent(fields)) {
    const ok = await confirm({
      title: 'Clear all request body fields?',
      description: 'This will remove all current request fields.',
      confirmLabel: 'Clear all',
      variant: 'danger',
      focusTarget: 'cancel',
    });
    if (!ok) return false;
  }
  onApply();
  return true;
}

