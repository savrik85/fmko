/**
 * Kroky zakládání klubu v historii prohlížeče. Všechny mají jednu adresu, takže bez vlastních
 * záznamů vyhodí tlačítko nebo gesto Zpět hráče rovnou ven na pozvánku či přihlášení.
 */
const STATE_KEY = "onboardingStep";

/** Krok, ke kterému patří právě otevřený záznam. */
export function stepInHistory(): number | null {
  const value: unknown = (window.history.state as Record<string, unknown> | null)?.[STATE_KEY];
  return typeof value === "number" ? value : null;
}

export function pushStep(step: number): void {
  window.history.pushState({ [STATE_KEY]: step }, "");
}

export function replaceStep(step: number): void {
  window.history.replaceState({ [STATE_KEY]: step }, "");
}

/** Rozdělané zakládání se otevírá rovnou na dalším kroku, předchozí se do historie doplní. */
export function seedSteps(step: number): void {
  if (stepInHistory() === step) return;
  replaceStep(1);
  for (let previous = 2; previous <= step; previous++) pushStep(previous);
}
