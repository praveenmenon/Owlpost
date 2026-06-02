import { getUrlHistoryDropdownEntries, type UrlHistoryEntry } from './urlHistory';

export type GrpcSuggestionItem = {
  label: string;
  fullMethod: string;
  url: string;
};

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

function filterGrpcSuggestions(items: GrpcSuggestionItem[], inputValue: string): GrpcSuggestionItem[] {
  const q = (inputValue || '').toLowerCase().trim();
  if (!q) return [];
  return items.filter((item) => {
    const label = item.label.toLowerCase();
    const fullMethod = item.fullMethod.toLowerCase();
    const url = item.url.toLowerCase();
    return label.includes(q) || fullMethod.includes(q) || url.includes(q);
  });
}

/** Open decision using filtered history + gRPC rows for the current input (avoids open-then-close flicker). */
export function shouldOpenUrlSuggestionsForInput(
  historyEntries: UrlHistoryEntry[],
  inputValue: string,
  grpcSuggestions: GrpcSuggestionItem[],
): boolean {
  const historyCount = getUrlHistoryDropdownEntries(historyEntries, inputValue).length;
  const grpcCount = filterGrpcSuggestions(grpcSuggestions, inputValue).length;
  return shouldOpenUrlSuggestions(historyCount, inputValue, grpcCount);
}
