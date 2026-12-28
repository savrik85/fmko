/**
 * Předložka před číslem: „ze“ tam, kde číslovka začíná na č, š nebo s
 * (ze čtyř, ze šesti, ze sedmi, ze čtrnácti, ze sta), jinak „z“.
 */
export function fromPreposition(n: number): "z" | "ze" {
  if (n >= 100 && n < 200) return "ze";
  if ([4, 6, 7, 14, 16, 17].includes(n)) return "ze";
  if (n >= 20 && n < 100) return [4, 6, 7].includes(Math.floor(n / 10)) ? "ze" : "z";
  return "z";
}
