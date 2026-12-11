/**
 * Pick `count` distinct items using weighted random sampling without replacement.
 *
 * Each item gets an Efraimidis–Spirakis key of `random^(1/weight)`; keeping the
 * largest keys is equivalent to drawing items one at a time with probability
 * proportional to their weight. Items with equal weights therefore get a fair
 * random shuffle, while more active chatters get proportionally better odds.
 */
export function pickWeightedRandom<T>(
  items: Array<{ item: T; weight: number }>,
  count: number
): T[] {
  if (count <= 0 || items.length === 0) return [];

  return items
    .map(({ item, weight }) => ({
      item,
      key: Math.random() ** (1 / Math.max(weight, 1)),
    }))
    .sort((a, b) => b.key - a.key)
    .slice(0, Math.min(count, items.length))
    .map(({ item }) => item);
}
