/**
 * Carries a "从相册识别" suggestion from the trips page to the backfill form. The route only has
 * room for the time range (`routes.newTrip({ mode: 'backfill', start, end })`), but creating the
 * trip must also record the suggestion as accepted and can prefill the name. The form takes the
 * handoff only when the range it was opened with is the one that was stored.
 */
export type SuggestionHandoff = { key: string; startAt: number; endAt: number; name: string };

let pending: SuggestionHandoff | null = null;

export function setSuggestionHandoff(handoff: SuggestionHandoff): void {
  pending = handoff;
}

export function peekSuggestionHandoff(
  startAt: number | null,
  endAt: number | null,
): SuggestionHandoff | null {
  return pending && pending.startAt === startAt && pending.endAt === endAt ? pending : null;
}

export function clearSuggestionHandoff(): void {
  pending = null;
}
