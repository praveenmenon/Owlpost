/** True when Enter on this target should not trigger dialog-level confirm. */
export function isDialogInteractiveElement(el: EventTarget | null): boolean {
  if (!el || typeof el !== 'object' || !('tagName' in el)) return false;
  const html = el as HTMLElement;
  const tag = String(html.tagName).toLowerCase();
  const contentEditable =
    html.isContentEditable === true ||
    String(html.getAttribute('contenteditable') ?? '').toLowerCase() === 'true';
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    tag === 'button' ||
    tag === 'a' ||
    contentEditable
  );
}
