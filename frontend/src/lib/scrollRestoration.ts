/** Reset window + marketing layout scroll containers to the top. */
export function scrollToPageTop(behavior: ScrollBehavior = 'auto') {
  try {
    window.scrollTo({ top: 0, left: 0, behavior });
  } catch {
    window.scrollTo(0, 0);
  }
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  document.querySelectorAll('.home-page main').forEach((el) => {
    el.scrollTop = 0;
  });
}
