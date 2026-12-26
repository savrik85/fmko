import { describe, expect, it } from "vitest";
import { detectFineForgiveness, forgivenNote, pickForgiven, type FineForgiveness } from "./forgive-sms";

describe("prominutí pokuty v SMS trenéra", () => {
  it("skutečné zprávy z produkce, kterými trenér pokutu promíjel", () => {
    const real = "Ahoj Jiří, nejsme profíci, povýšení je adekvátní důvod k oslavě, tuhle pokutu ti prominu 😉 Ale moc si na to nezvykej, abys to nezačal flákat, makej furt dál!";
    expect(detectFineForgiveness(real)).toEqual({ explicit: true, count: 1, amount: null, partial: false, outOf: false, conditional: false });
    expect(detectFineForgiveness("Čau Jony, úplně v pohodě, povýšení beru, pade ti prominu")).toMatchObject({ explicit: true, amount: 50 });
  });

  it.each([
    ["Pokutu ti promíjím.", null], ["Tu stovku ti prominu", 100], ["Tu dvacku ti prominu", 20], ["Čtyřicku ti promíjím", 40], ["Těch čtyřicet korun ti prominu", 40], ["Tu pokutu ti ruším, zapomeň na to.", null],
    ["Pokutu platit nemusíš.", null], ["Prominul jsem ti tu pokutu", null], ["Tu pokutu jsem ti prominul", null],
    ["Prominu ti těch 150 Kč", 150], ["Tentokrát ti pokutu promíjím, příště už ne.", null], ["pokutu 18.12. ti prominu", null], ["Pokutu z 18. 12. ti prominu", null],
  ])("%s", (text, amount) => {
    expect(detectFineForgiveness(text)).toMatchObject({ explicit: true, count: 1, amount, partial: false });
  });

  it.each([
    ["Ty pokuty ti promíjím", "all"], ["Pokuty ti promíjím.", "all"], ["Všechny pokuty ti prominu", "all"], ["tyhle pokuty ti rusim", "all"],
    ["Všechny ty pokuty ti ruším", "all"], ["Obě pokuty ti prominu", 2], ["Ty dvě pokuty ti promíjím", 2], ["Ty tři poslední pokuty ti prominu", 3],
  ])("víc pokut jen když to trenér řekne: %s", (text, count) => {
    expect(detectFineForgiveness(text)).toMatchObject({ count, partial: false, outOf: false });
  });

  it.each([
    "Tak pade z té pokuty ti prominu.", "Pade z te pokuty ti prominu", "50 Kč z tý pokuty ti prominu", "50 korun z pokuty ti promíjím",
    "Pade z tvojí poslední pokuty ti prominu", "Z těch pokut... pade z pokut ti prominu",
  ])("část jedné pokuty nejsou všechny: %s", (text) => {
    expect(detectFineForgiveness(text)).toMatchObject({ count: 1, amount: 50, outOf: true });
  });

  it.each(["Půlku pokuty ti prominu", "Zbytek pokuty ti prominu", "Půlku tý pokuty ti prominu", "Část té pokuty ti promíjím", "Něco málo z té pokuty ti prominu"])("jen část: %s", (text) => {
    expect(detectFineForgiveness(text)).toMatchObject({ partial: true, count: 1 });
  });

  it.each(["Pozdravuj všechny, pokutu ti prominu.", "Všechno dobrý, pokutu ti promíjím", "Placení té pokuty ti prominu", "V pohodě, všechno ti promíjím."])("jen jedna pokuta: %s", (text) => {
    expect(detectFineForgiveness(text)).toMatchObject({ count: 1 });
  });

  it.each([
    "Honzo, když máš prázdný kapsy, tak těch čtyřicet korun ti prominu.", "Když je to tak, tu pokutu ti promíjím.", "Pokutu ti prominu, když jsi byl nemocný.",
    "kdyz mas prazdny kapsy tak tu pokutu ti prominu", "Když se ti narodil kluk, tu pokutu ti promíjím.", "Když ses omluvil, pokutu ti promíjím.",
    "Jestli přijdeš v úterý, zahraješ si. Tu pokutu ti promíjím.",
  ])("důvod není podmínka: %s", (text) => {
    expect(detectFineForgiveness(text)).toMatchObject({ conditional: false, count: 1 });
  });

  it.each([
    "Pokutu ti prominu, když přijdeš na trénink.", "Když dáš gól, tu pokutu ti prominu.", "Když budeš v úterý na tréninku, prominu ti tu pokutu.",
    "Když máš čas a přijdeš v úterý, pokutu ti prominu.", "Až přijdeš na trénink, tu pokutu ti prominu.", "Jestli vyhrajeme, prominu ti tu pokutu.",
    "Když je to poprvé a v úterý přijdeš, pokutu ti prominu.", "Možná ti tu pokutu prominu.", "Když vyhrajem, pokutu ti prominu.",
  ])("podmínka: %s", (text) => {
    expect(detectFineForgiveness(text)).toMatchObject({ conditional: true });
  });

  it("bez zmínky o pokutě je to jen v souvislosti s ní", () => {
    expect(detectFineForgiveness("V pohodě, promíjím ti to.")).toMatchObject({ explicit: false });
  });

  it.each([
    "Je 11 hodin poledne, promin",
    "promin jestli rusim ale musim protoze na to nejak kasle",
    "Když mi napíšeš pádný důvod, tak taky zvážím tvoje prominutí",
    "Mám ti tu pokutu prominout?", "Prominu ti tu pokutu?",
    "Tuhle pokutu ti neprominu.", "Příště ti pokutu prominu.", "Nikdy ti pokutu neodpustím.",
    "Klid, Ondro, první vynechaný trénink se promíjí.",
    "Ten incident s grilem ti odpoustim. Ale uz zadny kraviny.",
    "Cufe, odpustim ti to a ty stejně nepřijdeš na zapas na pohár, boze",
    "Rozhodčí mu tu pokutu prominul.", "Pokutu pořád neplatíš, dej to do pořádku.",
    "Příště si je odpust.", "Pravidla jsou pro všechny stejný. Platili i ostatní...",
  ])("prominutí to není: %s", (text) => {
    expect(detectFineForgiveness(text)).toBeNull();
  });
});

describe("která pokuta se promine", () => {
  const f = (id: string, status: "paid" | "refused" | "forgiven", amount: number) => ({ id, status, amount_czk: amount });
  const say = (o: Partial<Pick<FineForgiveness, "count" | "amount" | "outOf">>): FineForgiveness => ({ explicit: true, count: 1, amount: null, partial: false, outOf: false, conditional: false, ...o });

  it("poslední, podle částky, nebo všechny", () => {
    const fines = [f("new", "paid", 100), f("old", "refused", 50)];
    expect(pickForgiven(say({}), fines).map((x) => x.id)).toEqual(["new"]);
    expect(pickForgiven(say({ amount: 50 }), fines).map((x) => x.id)).toEqual(["old"]);
    expect(pickForgiven(say({ count: "all" }), fines).map((x) => x.id)).toEqual(["new", "old"]);
    expect(pickForgiven(say({ amount: 300 }), fines)).toEqual([]);
  });

  it("vyjmenovaný počet bere poslední neprominuté", () => {
    const fines = [f("a", "paid", 40), f("b", "forgiven", 40), f("c", "paid", 40), f("d", "paid", 40)];
    expect(pickForgiven(say({ count: 2 }), fines).map((x) => x.id)).toEqual(["a", "c"]);
  });

  it("pokuta, o které si píšou, má přednost před novější za stejné peníze", () => {
    const fines = [f("new", "paid", 40), f("talk", "refused", 40), f("big", "paid", 100)];
    expect(pickForgiven(say({}), fines, ["talk"]).map((x) => x.id)).toEqual(["talk"]);
    expect(pickForgiven(say({ amount: 40 }), fines, ["talk"]).map((x) => x.id)).toEqual(["talk"]);
    expect(pickForgiven(say({ amount: 100 }), fines, ["talk"]).map((x) => x.id)).toEqual(["big"]);
    expect(pickForgiven(say({ amount: 20, outOf: true }), fines, ["talk"])).toEqual([]);
  });

  it("když je poslední prominutá, vezme se starší dluh, zaplacená ne (E2E 26. 12.)", () => {
    expect(pickForgiven(say({ amount: 40 }), [f("a", "forgiven", 40), f("b", "paid", 40), f("c", "refused", 40)], ["a"]).map((x) => x.id)).toEqual(["c"]);
    expect(pickForgiven(say({ amount: 40 }), [f("a", "forgiven", 40), f("b", "paid", 40)])).toEqual([]);
  });

  it("část pokuty nepromine nic, jiná pokuta za stejnou částku se nedotkne", () => {
    const fines = [f("new", "paid", 100), f("old", "paid", 50)];
    expect(pickForgiven(say({ amount: 50, outOf: true }), fines)).toEqual([]);
    expect(pickForgiven(say({ amount: 100, outOf: true }), fines).map((x) => x.id)).toEqual(["new"]);
  });

  it("když je poslední už prominutá, na starší se nesahá", () => {
    expect(pickForgiven(say({}), [f("new", "forgiven", 50), f("old", "paid", 50)])).toEqual([]);
  });

  it("poznámka pro trenéra řekne, kolik a jestli to jiným vadí", () => {
    expect(forgivenNote([f("a", "paid", 50)], 50, "Jeden hráč za totéž platil a ví to.")).toBe("ℹ️ Pokuta 50 Kč je prominutá, peníze se vrátily z kasy. Jeden hráč za totéž platil a ví to.");
    expect(forgivenNote([f("a", "refused", 50)], 0, "")).toBe("ℹ️ Pokuta 50 Kč je prominutá.");
    expect(forgivenNote([f("a", "paid", 1000), f("b", "paid", 200)], 1200, "")).toBe("ℹ️ Prominuto: 2 pokuty, dohromady 1 200 Kč, peníze se vrátily z kasy.");
    // V kase bylo jen 10 Kč (E2E 26. 12.): poznámka nesmí tvrdit, že se vrátilo všech 80.
    expect(forgivenNote([f("a", "paid", 40), f("b", "paid", 40)], 10, "")).toBe("ℹ️ Prominuto: 2 pokuty, dohromady 80 Kč. Z kasy se vrátilo jen 10 Kč, víc v ní nebylo.");
    expect(forgivenNote([f("a", "paid", 40), f("b", "refused", 40)], 40, "")).toBe("ℹ️ Prominuto: 2 pokuty, dohromady 80 Kč, peníze se vrátily z kasy.");
    expect(forgivenNote([f("a", "paid", 40)], 0, "")).toBe("ℹ️ Pokuta 40 Kč je prominutá. Kasa je prázdná, nebylo z čeho vracet.");
  });
});
