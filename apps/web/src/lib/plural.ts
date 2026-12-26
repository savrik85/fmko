/** Český tvar podle počtu: 1 klub, 2 kluby, 5 klubů. */
export function plural(n: number, one: string, few: string, many: string): string {
  return n === 1 ? one : n >= 2 && n <= 4 ? few : many;
}
