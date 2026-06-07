import { describe, expect, it } from 'vitest';
import { isDialogInteractiveElement } from './confirmDialogKeyboard';

describe('isDialogInteractiveElement', () => {
  it('returns false for null and non-elements', () => {
    expect(isDialogInteractiveElement(null)).toBe(false);
    expect(isDialogInteractiveElement(document)).toBe(false);
  });

  it('treats form controls and buttons as interactive', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const button = document.createElement('button');
    const link = document.createElement('a');

    expect(isDialogInteractiveElement(input)).toBe(true);
    expect(isDialogInteractiveElement(textarea)).toBe(true);
    expect(isDialogInteractiveElement(select)).toBe(true);
    expect(isDialogInteractiveElement(button)).toBe(true);
    expect(isDialogInteractiveElement(link)).toBe(true);
  });

  it('treats contenteditable elements as interactive', () => {
    const div = document.createElement('div');
    div.setAttribute('contenteditable', 'true');
    expect(isDialogInteractiveElement(div)).toBe(true);
  });

  it('returns false for non-interactive elements', () => {
    const div = document.createElement('div');
    const span = document.createElement('span');
    expect(isDialogInteractiveElement(div)).toBe(false);
    expect(isDialogInteractiveElement(span)).toBe(false);
  });
});
