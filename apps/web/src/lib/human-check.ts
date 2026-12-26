/**
 * Ochrana registrace proti robotům (Cloudflare Turnstile), webová půlka. Token odtud ověřuje
 * server (apps/api/src/auth/human-check.ts), ten také rozhoduje, jestli je ochrana zapnutá.
 *
 * Návštěvník většinou nic nevidí: token dorazí sám během vyplňování. Políčko se ukáže,
 * jen když si Cloudflare není jistý.
 */

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** Široká podoba políčka se pod tuhle šířku nezmenší a roztáhla by stránku. */
const FLEXIBLE_MIN_WIDTH = 300;
/** Jak dlouho odeslání formuláře počká na token. */
const WAIT_MS = 15_000;

export const CONFIRM_MESSAGE = "Potvrď prosím nad tlačítkem, že nejsi robot.";
export const FAILED_MESSAGE = "Nepovedlo se ověřit, že nejsi robot. Vypni pro tuhle stránku blokování reklam nebo zkus jiný prohlížeč a odešli to znovu.";

export interface TurnstileOptions {
  sitekey: string;
  callback: (token: string) => void;
  "expired-callback": () => void;
  "error-callback": (code: string) => boolean;
  "before-interactive-callback": () => void;
  "after-interactive-callback": () => void;
  appearance: "interaction-only";
  size: "flexible" | "compact";
  theme: "light";
  language: "cs";
}
export interface TurnstileApi {
  render: (element: HTMLElement, options: TurnstileOptions) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}
type State = "idle" | "off" | "checking" | "interactive" | "ready" | "failed";

let script: Promise<TurnstileApi> | null = null;

/** Načte skript Cloudflare jednou za stránku. Po neúspěchu to jde zkusit znovu. */
export function loadTurnstile(): Promise<TurnstileApi> {
  script ??= new Promise<TurnstileApi>((resolve, reject) => {
    const element = document.createElement("script");
    element.src = SCRIPT_URL;
    element.async = true;
    element.onload = () => {
      const api = (window as unknown as { turnstile?: TurnstileApi }).turnstile;
      if (api) resolve(api); else reject(new Error("Turnstile se nenačetl"));
    };
    element.onerror = () => { element.remove(); reject(new Error("Turnstile se nenačetl")); };
    document.head.append(element);
  }).catch((e) => { script = null; throw e; });
  return script;
}

export class HumanCheck {
  private state: State = "idle";
  private value: string | null = null;
  private place: HTMLElement | null = null;
  private api: TurnstileApi | null = null;
  private widgetId: string | null = null;
  private waiting = new Set<() => void>();
  /** Každé spuštění i odpojení zneplatní rozdělané načítání před ním. */
  private run = 0;

  constructor(private readonly siteKey: () => Promise<string | null>, private readonly load: () => Promise<TurnstileApi> = loadTurnstile) {}

  mount(place: HTMLElement): void {
    this.place = place;
    void this.start();
  }

  unmount(): void {
    this.place = null;
    this.run += 1;
    this.dropWidget();
    this.change("idle");
  }

  /**
   * Token pro odeslání formuláře, s vypnutou ochranou undefined. Když ještě nedorazil, počká na něj.
   * Chyba nese hotovou hlášku pro hráče.
   */
  async token(): Promise<string | undefined> {
    if (this.state === "checking") await this.settled();
    if (this.state === "off") return undefined;
    if (this.state === "ready" && this.value) return this.value;
    if (this.state === "interactive") throw new Error(CONFIRM_MESSAGE);
    // Zkusí se to od začátku, ať další odeslání může projít.
    this.dropWidget();
    void this.start();
    throw new Error(FAILED_MESSAGE);
  }

  /** Token jde použít jen jednou: po každém odeslání si políčko řekne o nový. */
  renew(): void {
    if (this.state === "off" || !this.api || !this.widgetId) return;
    this.change("checking");
    this.api.reset(this.widgetId);
  }

  private async start(): Promise<void> {
    const place = this.place;
    if (!place) return;
    const run = ++this.run;
    this.change("checking");
    try {
      const sitekey = await this.siteKey();
      if (run !== this.run) return;
      if (!sitekey) { this.change("off"); return; }
      const api = await this.load();
      if (run !== this.run) return;
      this.api = api;
      this.widgetId = api.render(place, {
        sitekey, appearance: "interaction-only", theme: "light", language: "cs",
        size: place.clientWidth < FLEXIBLE_MIN_WIDTH ? "compact" : "flexible",
        callback: (token) => this.change("ready", token),
        "expired-callback": () => this.change("checking"),
        "error-callback": (code) => { console.warn("ověření, že nejde o robota:", code); this.change("failed"); return true; },
        "before-interactive-callback": () => this.change("interactive"),
        "after-interactive-callback": () => { if (this.state === "interactive") this.change("checking"); },
      });
    } catch (e) {
      console.error("ověření, že nejde o robota, se nenačetlo:", e);
      if (run === this.run) this.change("failed");
    }
  }

  private change(state: State, value: string | null = null): void {
    this.state = state;
    this.value = value;
    if (state === "checking") return;
    for (const wake of [...this.waiting]) wake();
  }

  /** Doběhne, jakmile je rozhodnuto, nejpozději po WAIT_MS. */
  private settled(): Promise<void> {
    return new Promise((resolve) => {
      const wake = () => { clearTimeout(timer); this.waiting.delete(wake); resolve(); };
      const timer = setTimeout(wake, WAIT_MS);
      this.waiting.add(wake);
    });
  }

  private dropWidget(): void {
    if (this.api && this.widgetId) this.api.remove(this.widgetId);
    this.widgetId = null;
  }
}
