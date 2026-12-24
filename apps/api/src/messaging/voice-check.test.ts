import { describe, expect, it } from "vitest";
import { checkSpeech, compareSpeech, leakedInstructions, longestUnheardSec, maxSpeechSec } from "./voice-check";

// Skutečná zpráva z 24. 12. 2026, ke které model přečetl i pokyny (56 s místo 12 s).
const TEXT = "Trenére, malej je konečně na světě, máma v pořádku! Teď nestíhám psát, valím v rachotě, "
  + "ale na dnešní mač s Jihostrojem se mnou fakt nepočítej, platí ta omluvenka. Večer dám vědět víc.";
const STYLE = "Real voice message recorded on a phone by an ordinary man. Native Czech speaker.";

type Segment = { start: number; end: number };

/** Whisper: co slyší s češtinou a co s angličtinou. Volání si pamatuje. */
function whisper(cs: string | null, opts: { en?: string; segments?: Segment[] } = {}): Ai & { languages: string[] } {
  const languages: string[] = [];
  return {
    languages,
    run: async (_model: string, input: { language: string }) => {
      languages.push(input.language);
      if (input.language === "en") return { text: opts.en ?? "Coach, the boy is finally here." };
      return cs === null ? {} : { text: cs, segments: opts.segments ?? [{ start: 0, end: 12 }] };
    },
  } as unknown as Ai & { languages: string[] };
}

function wav(seconds: number): Uint8Array {
  return new Uint8Array(44 + seconds * 48_000);
}

describe("délka nahrávky proti textu", () => {
  it("běžné tempo projde, přečtený celý prompt ne", () => {
    expect(maxSpeechSec(TEXT, false)).toBeGreaterThan(20);
    expect(maxSpeechSec(TEXT, false)).toBeLessThan(31);
  });

  it("opilý mluví pomaleji a dělá pauzy, dostane víc času", () => {
    expect(maxSpeechSec(TEXT, true)).toBeGreaterThan(maxSpeechSec(TEXT, false) * 1.3);
  });
});

describe("přepis proti textu", () => {
  it("skutečné přepisy s chybami Whisperu sedí", () => {
    const pairs: Array<[string, string]> = [
      [TEXT, "Trenére, malej je konečně na světě, máma v pořádku. Teď nestíhám psahat, valím v rachotě, ale na dnešní mač s jeho strojem se mnou fakt nepočítej. Platí ta omluvenka. Večer dám vědě víc."],
      ["Trenére, neštvi mě s tím. Celej tejden makám!", "Treneren neštvím mě s tím, celý týden makám."],
      ["Vyyhráli jsme, ty vole! Hehehe. Ehm... My tu u Ježka ještě sedíme a Tonda platí rundu, do prdele. Vy... vy jste nejlepší trenér v okrese. Dobrou... dobrou.",
        "Vyhráli jsme, ty vole, my tu u Ježka ještě sedíme a Tonda platí rundu, hurdele, vy, vy jste nejlepší trenér v okrese, dobrou, dobrou."],
    ];
    for (const [text, heard] of pairs) expect(compareSpeech(text, heard)).toBeNull();
  });

  it("přečtené pokyny před zprávou neprojdou", () => {
    expect(compareSpeech(TEXT, `Audio profile Bohuslav 33 player of a village football club in South Bohemia. ${TEXT}`)).not.toBeNull();
  });

  it("useknutá zpráva neprojde", () => {
    expect(compareSpeech(TEXT, "Trenére, malej je konečně na světě, máma v pořádku.")).not.toBeNull();
  });
});

// Zkušební nahrávka z 24. 12. 2026: 22 s, prvních 8,5 s anglické pokyny. Whisper s češtinou je
// přeskočil a zbytek seděl na text, s angličtinou je přepsal doslova.
describe("pokyny, které český přepis přeskočí", () => {
  const HEARD_EN = "The mood follows the situation. Real voice message, native Czech speaker. Trenére, male je konečně na světě.";

  it("nejdelší úsek bez řeči hledá i na začátku a na konci", () => {
    expect(longestUnheardSec([{ start: 8.9, end: 11.1 }, { start: 11.8, end: 22 }], 22)).toBeCloseTo(8.9);
    expect(longestUnheardSec([{ start: 0, end: 5 }, { start: 5.4, end: 10 }], 18)).toBeCloseTo(8);
    expect(longestUnheardSec([{ start: 0, end: 8.6 }, { start: 10.5, end: 16.4 }], 16.5)).toBeCloseTo(1.9);
  });

  it("v anglickém přepisu pozná aspoň tři slova z pokynů", () => {
    expect(leakedInstructions(STYLE, TEXT, HEARD_EN)).toMatch(/voice/);
    expect(leakedInstructions(STYLE, TEXT, "Hello, I sat the whole game on the bench.")).toBeNull();
    // Jedno dvě slova mohou být překlad toho, co hráč říká.
    expect(leakedInstructions(STYLE, TEXT, "Coach, I got your message on my phone.")).toBeNull();
  });

  it("slova, která hráč opravdu říká, se nepočítají", () => {
    expect(leakedInstructions(STYLE, "Native speaker? Phone message? To nemyslíš vážně.", "Native speaker? Phone message? You are not serious.")).toBeNull();
  });
});

describe("kontrola nahrávky", () => {
  const input = { text: TEXT, style: STYLE, drunk: false };

  it("dobrá nahrávka projde", async () => {
    expect(await checkSpeech(whisper(TEXT), wav(12), 12, input)).toBeNull();
  });

  it("dlouhou nahrávku zamítne bez přepisu", async () => {
    let calls = 0;
    const ai = { run: async () => { calls++; return { text: TEXT }; } } as unknown as Ai;
    expect(await checkSpeech(ai, wav(55), 55, input)).toMatch(/55/);
    expect(calls).toBe(0);
  });

  it("nahrávka s řečí, kterou český přepis přeskočil, neprojde", async () => {
    expect(await checkSpeech(whisper(TEXT, { segments: [{ start: 8.9, end: 22 }] }), wav(22), 22, input)).toMatch(/9 s/);
  });

  it("pokyny v anglickém přepisu neprojdou, i když český sedí", async () => {
    const ai = whisper(TEXT, { en: "Real voice message recorded on a phone. Trenére, male je konečně na světě." });
    expect(await checkSpeech(ai, wav(14), 14, input)).toMatch(/pokyn/);
    expect(ai.languages.sort()).toEqual(["cs", "en"]);
  });

  it("opilý smí mít v řeči delší pauzu než střízlivý", async () => {
    const paused = { segments: [{ start: 0, end: 6 }, { start: 10, end: 16 }] };
    expect(await checkSpeech(whisper(TEXT, paused), wav(16), 16, { ...input, drunk: true })).toBeNull();
    expect(await checkSpeech(whisper(TEXT, paused), wav(16), 16, input)).not.toBeNull();
  });

  it("bez přepisu se nahrávce nevěří", async () => {
    expect(await checkSpeech(whisper(null), wav(12), 12, input)).not.toBeNull();
    expect(await checkSpeech(undefined, wav(12), 12, input)).not.toBeNull();
  });
});
