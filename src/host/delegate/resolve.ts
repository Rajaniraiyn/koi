// Names a model or harness the way a person (or a model tuned on another product) would: `haiku`, `claude`, `gpt-6`.
// A name resolves when exactly one candidate fits it at the first tier that fits any; otherwise the caller lists what
// is valid. Pure, so the same rule serves harnesses and models, here and on any machine.

export type Named = { id: string; label?: string };

export type Match<T extends Named> = { found: T } | { found?: undefined; matches: T[] };

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** The tiers a query may fit a candidate at, strictest first. */
const tiers: ((query: string, candidate: Named) => boolean)[] = [
  (query, { id }) => id === query,
  (query, { id }) => id.toLowerCase() === query.toLowerCase(),
  (query, { label }) => label?.toLowerCase() === query.toLowerCase(),
  (query, { id, label }) => squash(id) === squash(query) || (label !== undefined && squash(label) === squash(query)),
  (query, { id, label }) => squash(id).startsWith(squash(query)) || (label !== undefined && squash(label).startsWith(squash(query))),
  (query, { id, label }) => squash(id).includes(squash(query)) || (label !== undefined && squash(label).includes(squash(query))),
];

/** The one candidate `query` names; else the candidates it fits at the first tier that fits any (none, or several). */
export function matchOne<T extends Named>(candidates: readonly T[], query: string): Match<T> {
  const wanted = query.trim();
  if (!squash(wanted)) return { matches: [] };
  for (const fits of tiers) {
    const matches = candidates.filter((candidate) => fits(wanted, candidate));
    if (matches.length === 1) return { found: matches[0] };
    if (matches.length > 1) return { matches };
  }
  return { matches: [] };
}

/** Every candidate `query` fits at any tier: the `search` of the capabilities list. */
export const matchAny = <T extends Named>(candidates: readonly T[], query: string): T[] =>
  squash(query) ? candidates.filter((candidate) => squash(candidate.id).includes(squash(query)) || (candidate.label !== undefined && squash(candidate.label).includes(squash(query)))) : [];

/** `id` or `id (label)`, as an error lists a candidate. */
export const nameOf = ({ id, label }: Named) => (label && label !== id ? `${id} (${label})` : id);
