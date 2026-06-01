/**
 * Whether the URL history / gRPC suggestion dropdown should be open for the current input.
 * gRPC catalog rows are only shown when the field has text (see UrlHistoryInput rows builder).
 */
export function shouldOpenUrlSuggestions(
  historyEntryCount: number,
  inputValue: string,
  grpcCatalogCount: number,
): boolean {
  const trimmed = (inputValue || '').trim();
  return historyEntryCount > 0 || (trimmed.length > 0 && grpcCatalogCount > 0);
}
