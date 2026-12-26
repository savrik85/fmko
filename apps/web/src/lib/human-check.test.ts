/** Políčko „nejsem robot“: kdy registrace počká, kdy projde a co se řekne hráči. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HumanCheck, type TurnstileApi, type TurnstileOptions } from "./human-check";

const place = {} as HTMLElement;
function setup(over: { siteKey?: () => Promise<string | null>; load?: () => Promise<TurnstileApi> } = {}) {
  const rendered: TurnstileOptions[] = [];
  const api = { render: vi.fn((_el: HTMLElement, options: TurnstileOptions) => { rendered.push(options); return "widget"; }), reset: vi.fn(), remove: vi.fn() };
  const check = new HumanCheck(over.siteKey ?? (async () => "site"), over.load ?? (async () => api));
  return { check, api, widget: () => rendered[rendered.length - 1] };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("ověření, že nejde o robota", () => {
  it("s vypnutou ochranou nic nenačítá a registraci nezdrží", async () => {
    const load = vi.fn();
    const { check } = setup({ siteKey: async () => null, load });
    check.mount(place); await settle();
    expect(await check.token()).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });
  it("odeslání počká na token, který teprve dorazí", async () => {
    const { check, widget } = setup();
    check.mount(place); await settle();
    const token = check.token();
    await vi.advanceTimersByTimeAsync(2000);
    widget().callback("abc");
    expect(await token).toBe("abc");
  });
  it("použitý token se podruhé nepošle, políčko si řekne o nový", async () => {
    const { check, api, widget } = setup();
    check.mount(place); await settle();
    widget().callback("first");
    expect(await check.token()).toBe("first");
    check.renew();
    expect(api.reset).toHaveBeenCalledWith("widget");
    const next = check.token();
    widget().callback("second");
    expect(await next).toBe("second");
  });
  it("prošlý token se nepošle", async () => {
    const { check, widget } = setup();
    check.mount(place); await settle();
    widget().callback("old");
    widget()["expired-callback"]();
    const next = check.token();
    widget().callback("fresh");
    expect(await next).toBe("fresh");
  });
  it("když má hráč něco potvrdit, dozví se to hned a nečeká", async () => {
    const { check, widget } = setup();
    check.mount(place); await settle();
    widget()["before-interactive-callback"]();
    await expect(check.token()).rejects.toThrow("Potvrď prosím nad tlačítkem, že nejsi robot.");
    widget()["after-interactive-callback"]();
    widget().callback("abc");
    expect(await check.token()).toBe("abc");
  });
  it("chyba políčka i nekonečné čekání skončí srozumitelnou hláškou", async () => {
    const { check, widget } = setup();
    check.mount(place); await settle();
    const waiting = expect(check.token()).rejects.toThrow("Nepovedlo se ověřit");
    expect(widget()["error-callback"]("300010")).toBe(true);
    await waiting;
    const slow = setup();
    slow.check.mount(place); await settle();
    const late = expect(slow.check.token()).rejects.toThrow("Nepovedlo se ověřit");
    await vi.advanceTimersByTimeAsync(20_000);
    await late;
  });
  it("když se napoprvé nic nenačte, další odeslání to zkusí znovu", async () => {
    const api = setup().api;
    const load = vi.fn<() => Promise<TurnstileApi>>().mockRejectedValueOnce(new Error("blokováno")).mockResolvedValue(api);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { check } = setup({ load });
    check.mount(place); await settle();
    await expect(check.token()).rejects.toThrow("Nepovedlo se ověřit");
    await settle();
    expect(api.render).toHaveBeenCalledTimes(1);
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
  });
  it("na úzkém telefonu se vykreslí menší políčko, široké by roztáhlo stránku", async () => {
    for (const [clientWidth, size] of [[286, "compact"], [299, "compact"], [300, "flexible"], [343, "flexible"]] as const) {
      const { check, widget } = setup();
      check.mount({ clientWidth } as HTMLElement); await settle();
      expect(widget().size).toBe(size);
    }
  });
  it("rychlé odpojení a připojení na stejné místo vykreslí políčko jen jednou", async () => {
    const { check, api } = setup();
    check.mount(place); check.unmount(); check.mount(place); await settle();
    expect(api.render).toHaveBeenCalledTimes(1);
  });
  it("po odchodu ze stránky po sobě políčko uklidí", async () => {
    const { check, api } = setup();
    check.mount(place); await settle();
    check.unmount();
    expect(api.remove).toHaveBeenCalledWith("widget");
    // Stránka zmizela dřív, než se skript načetl: nic se už nevykreslí.
    const late = setup();
    late.check.mount(place); late.check.unmount(); await settle();
    expect(late.api.render).not.toHaveBeenCalled();
  });
});
