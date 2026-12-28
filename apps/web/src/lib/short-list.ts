/** Dlouhý výčet do jednoho řádku: prvních `max` položek a kolik jich zbývá. Kvůli jediné navíc se nekrátí. */
export function shortList<T>(items: T[], max: number): { shown: T[]; rest: number } {
  return items.length <= max + 1 ? { shown: items, rest: 0 } : { shown: items.slice(0, max), rest: items.length - max };
}
