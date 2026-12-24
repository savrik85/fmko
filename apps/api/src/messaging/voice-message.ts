/**
 * Hlasovky od hráčů.
 *
 * Když se hráč ozve sám (`ai-player-spawn`), může místo SMS poslat hlasovku:
 * text zprávy namluví Gemini TTS jeho stálým hlasem. Text zůstává v těle zprávy
 * jako přepis, takže AI má při odpovědi trenéra stejný kontext jako u SMS.
 *
 * Nanejvýš `VOICE_MESSAGES_PER_WEEK` na tým za 7 dní a jen přes Gemini
 * (Workers AI mluvit neumí). Každá nahrávka projde kontrolou (`voice-check.ts`),
 * a když namluvení selže nebo zazní něco jiného než zpráva, odejde obyčejná SMS.
 */

import { geminiFetch } from "../lib/gemini-usage";
import { logger } from "../lib/logger";
import { getOccupationByName } from "../generators/occupations";
import type { KdePije, Situace } from "./chat-kontext";
import { checkSpeech } from "./voice-check";

const M = "voice-message";

export const GEMINI_TTS_MODEL = "gemini-3.8-flash-tts";
export const VOICE_MESSAGES_PER_WEEK = 2;
/** Šance, že zpráva od hráče půjde hlasem, dokud tým nemá týdenní strop. Část zůstane SMS. */
export const VOICE_MESSAGE_CHANCE = 0.75;

const SAMPLE_RATE = 24000;
const PEAK_BARS = 40;

/**
 * Mužské hlasy Gemini podle věku hráče. Rozdělené podle naměřené výšky hlasu
 * (2026-10-24, medián F0 krátké věty): mladí 140–188 Hz, dospělí 128–144 Hz,
 * starší 100–133 Hz. Orus zní nejvýš, proto jen mladým.
 */
export const VOICES_BY_AGE = {
  young: ["Orus", "Zubenelgenubi", "Achird", "Iapetus", "Puck", "Fenrir"],
  adult: ["Charon", "Umbriel", "Sadachbia", "Alnilam", "Rasalgethi"],
  senior: ["Algieba", "Enceladus", "Sadaltager", "Schedar", "Algenib"],
} as const;

/**
 * Rozlišovací rys, aby dva hráči se stejným hlasem nezněli stejně. Anglicky,
 * protože jde do režijních poznámek pro model.
 */
export const VOICE_TRAITS = [
  "slightly raspy voice",
  "speaks fast",
  "speaks slowly and calmly",
  "a bit nasal",
  "deep, warm voice",
  "slight lisp",
  "strong South Bohemian accent",
  "loud and direct",
  "swallows word endings",
  "soft-spoken",
] as const;

export interface PlayerVoice {
  name: string;
  trait: string;
}

export interface VoiceMessageMeta {
  type: "voice";
  audioKey: string;
  durationSec: number;
  peaks: number[];
  voice: string;
  /** Zvuk pod hlasem, když se přimíchal. */
  ambience?: Ambience;
  /** Opilá hlasovka z hospody. Hráč pak v odpovědích nezapírá, že pil (player-memory.ts). */
  drunk?: true;
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export function ageGroup(age: number): keyof typeof VOICES_BY_AGE {
  if (age <= 23) return "young";
  if (age <= 31) return "adult";
  return "senior";
}

function isPlayerVoice(value: unknown): value is PlayerVoice {
  const v = value as Partial<PlayerVoice> | null;
  return !!v && typeof v.name === "string" && typeof v.trait === "string"
    && Object.values(VOICES_BY_AGE).some((pool) => (pool as readonly string[]).includes(v.name!));
}

/**
 * Stálý hlas hráče. Uložený má přednost: věk se každou sezónu mění a hráč
 * nesmí jednoho dne začít mluvit cizím hlasem.
 */
export function pickPlayerVoice(playerId: string, age: number, stored?: unknown): PlayerVoice {
  if (isPlayerVoice(stored)) return stored;
  const pool = VOICES_BY_AGE[ageGroup(age)];
  const h = hash(playerId);
  return { name: pool[h % pool.length], trait: VOICE_TRAITS[Math.floor(h / pool.length) % VOICE_TRAITS.length] };
}

/**
 * Text k namluvení: bez emoji, které by model buď přečetl, nebo zakoktal, a bez
 * scénických poznámek v hvězdičkách („*škyt*"), které by přečetl nahlas.
 */
export function spokenText(body: string): string {
  return body
    .replace(/\*[^*\n]{1,40}\*/g, "")
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Opilý hlas. Pokyny samotné dají huhlání a pauzy, smích ale skoro ne.
 * Ze tří variant (2026-10-24) vyhrála ta, kde je opilý i samotný text:
 * natažené samohlásky, „hehe“, „ehm“ a opakovaná slova. Model je pak zahraje.
 */
const DRUNK_STYLE = "Heavily drunk after far too many beers: slurred speech, poor articulation, mushy consonants, stretched vowels, "
  + "words running into each other. Slow, uneven tempo with long pauses in the middle of sentences. Giggles at his own words.";

/** Co opilý hráč v hospodě utrousí. */
const DRUNK_SWEARS = ["kurva", "ty vole", "do prdele", "kurva fix", "do píči"] as const;

/** Krátká slova, která opilý člověk opakuje („vy… vy jste“). U jmen by opakování znělo divně. */
const REPEATABLE_WORDS = new Set(["vy", "ty", "já", "my", "to", "ale", "hele", "jo", "no", "tak", "fakt", "prostě", "víte"]);

/**
 * Text, jak ho namluví opilý hráč: natažená samohláska v prvním slově
 * (Šééfe), smích po zvoláních, „ehm“ uprostřed, zopakované krátké slovo,
 * „fakt fakt“ a zopakované krátké rozloučení. Obsah zprávy zůstává stejný.
 */
/**
 * Bez oslovení „trenére“. Opilý model ho zhruba napůl vyslovuje „trenéře“, i když se
 * nenatahuje a dostane pokyn k výslovnosti (2026-10-24). Komu hráč mluví, je z hlasovky jasné.
 */
export function withoutCoachAddress(text: string): string {
  const t = text
    .replace(/\s*,?\s*\btrenére\b\s*,?\s*/giu, ", ")
    .replace(/^,\s*/, "")
    .replace(/,\s*([.!?…])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
  return t.charAt(0).toLocaleUpperCase("cs") + t.slice(1);
}

export function drunkSpeech(input: string): string {
  const text = withoutCoachAddress(input);
  const sentences = (text.match(/[^.!?…]+[.!?…]*/g) ?? [text]).map((s) => s.trim()).filter(Boolean);
  if (sentences.length === 0) return text;

  sentences[0] = sentences[0].replace(/[áéíóúůý]|[aeiouy]/i, (vowel) => vowel + vowel);

  let laughs = 0;
  for (let i = 0; i < sentences.length && laughs < 2; i++) {
    if (sentences[i].endsWith("!")) {
      sentences[i] += laughs === 0 ? " Hehehe." : " Hehe.";
      laughs++;
    }
  }

  if (sentences.length >= 2) {
    const middle = Math.max(1, Math.floor(sentences.length / 2));
    sentences[middle] = `Ehm... ${sentences[middle]}`;
  }

  // „fakt fakt“ jen ve delší větě, samotné „Fakt.“ si nechá opakování níž.
  const emphasisIndex = sentences.findIndex((s, i) => i > 0 && /\bfakt\b/i.test(s) && s.split(/\s+/).length >= 3);
  if (emphasisIndex >= 0) {
    sentences[emphasisIndex] = sentences[emphasisIndex].replace(/\bfakt\b/i, (word) => `${word} ${word.toLocaleLowerCase("cs")}`);
  }

  for (let i = sentences.length - 2; i >= 1; i--) {
    const first = sentences[i].match(/^\p{L}+/u)?.[0];
    if (i !== emphasisIndex && first && REPEATABLE_WORDS.has(first.toLocaleLowerCase("cs"))) {
      sentences[i] = `${first}... ${first.toLocaleLowerCase("cs")}${sentences[i].slice(first.length)}`;
      break;
    }
  }

  const last = sentences.length - 1;
  const farewell = sentences[last].match(/^(\p{L}+)([.!?…]*)$/u);
  if (last > 0 && farewell) {
    sentences[last] = `${farewell[1]}... ${farewell[1].toLocaleLowerCase("cs")}${farewell[2] || "."}`;
  }

  // Opilý nadává (přání uživatele 2026-10-24): za oslovením a na konci nejdelší věty uprostřed.
  const swear = (salt: number) => DRUNK_SWEARS[(hash(text) + salt) % DRUNK_SWEARS.length];
  const opener = swear(0);
  sentences[0] = sentences[0].includes(",")
    ? sentences[0].replace(/,\s*/, `, ${opener}, `)
    : `${sentences[0]} ${opener.charAt(0).toLocaleUpperCase("cs")}${opener.slice(1)}.`;
  let longest = -1;
  for (let i = 1; i < last; i++) {
    if (longest < 0 || sentences[i].length > sentences[longest].length) longest = i;
  }
  // Krátká zpráva nemá větu uprostřed, druhá nadávka pak přijde do poslední.
  const target = longest > 0 ? longest : last;
  if (target > 0) {
    const closer = swear(1) === opener ? swear(2) : swear(1);
    sentences[target] = sentences[target].replace(/([.!?…]*)( Hehe(?:he)?\.)?$/, (_m, punct: string, laugh: string | undefined) =>
      `, ${closer}${punct || "."}${laugh ?? ""}`);
  }

  return sentences.join(" ");
}

function languageNote(nationality: string | null): string {
  switch (nationality) {
    case null:
    case "CZ":
      return "Native Czech speaker from a South Bohemian village, casual spoken Czech.";
    case "SK":
      return "Native Slovak speaker with a Slovak accent.";
    case "DE":
    case "AT":
      return "Native German speaker with a strong German accent.";
    case "UA":
      return "Native Ukrainian speaker with a Ukrainian accent.";
    default:
      return "Foreigner living in Bohemia with a noticeable foreign accent.";
  }
}

/**
 * Pokyny pro hlas. Do modelu jdou odděleně od zprávy (`speechMetadata.style`), protože
 * Gemini 3.8 TTS bere text části doslova jako to, co má přečíst. Dokud stály ve stejném
 * textu nad zprávou, zhruba každou dvacátou hlasovku je model přečetl nahlas (oprava 2026-12-24).
 * Krátké a anglicky: dlouhé pokyny podle dokumentace rozhodí hlas.
 */
export function buildVoiceStyle(opts: {
  age: number;
  voice: PlayerVoice;
  nationality: string | null;
  drunk?: boolean;
}): string {
  return [
    `Real voice message recorded on a phone by an ordinary ${opts.age}-year-old man, natural and unscripted, `
      + "with small hesitations. Not a performance.",
    ...(opts.drunk ? [DRUNK_STYLE] : []),
    `Voice: ${opts.voice.trait}.`,
    languageNote(opts.nationality),
  ].join(" ");
}

/**
 * Holý zvuk (PCM) z odpovědi modelu. Gemini 3.8 vrací celý WAV i s hlavičkou, starší modely
 * vracely PCM bez ní. Hlavička do zvuku nepatří, na začátku nahrávky by mohla lupnout.
 */
export function pcmFromAudio(audio: Uint8Array): Uint8Array {
  const tag = (at: number) => String.fromCharCode(...audio.subarray(at, at + 4));
  if (audio.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return audio;
  const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
  for (let at = 12; at + 8 <= audio.length;) {
    const size = view.getUint32(at + 4, true);
    if (tag(at) === "data") return audio.slice(at + 8, Math.min(audio.length, at + 8 + size));
    at += 8 + size + (size % 2);
  }
  return audio;
}

/** WAV obálka kolem PCM z Gemini (24 kHz, 16 bit, mono). */
export function pcmToWav(pcm: Uint8Array, sampleRate = SAMPLE_RATE): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const v = new DataView(out.buffer);
  const text = (offset: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(offset + i, s.charCodeAt(i)); };
  text(0, "RIFF");
  v.setUint32(4, 36 + pcm.length, true);
  text(8, "WAVE");
  text(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

/** Obrys nahrávky pro bublinu: hlasitost úseků 0–1. Odmocnina zvedá tiché části, ať je vidět i šepot. */
export function peaksFromPcm(pcm: Uint8Array, bars = PEAK_BARS): number[] {
  const samples = Math.floor(pcm.length / 2);
  const view = new DataView(pcm.buffer, pcm.byteOffset, samples * 2);
  const segment = Math.max(1, Math.floor(samples / bars));
  const rms: number[] = [];
  for (let b = 0; b < bars; b++) {
    let sum = 0;
    let n = 0;
    for (let i = b * segment; i < Math.min(samples, (b + 1) * segment); i++) {
      const s = view.getInt16(i * 2, true);
      sum += s * s;
      n++;
    }
    rms.push(n ? Math.sqrt(sum / n) : 0);
  }
  const top = Math.max(...rms) || 1;
  return rms.map((r) => Math.round(Math.sqrt(r / top) * 100) / 100);
}

/**
 * Zvuk pod hlasovkou podle toho, kde hráč zrovna je. Uživatel chtěl po hospodě
 * pod opilými hlasovkami zvuk pod každou (2026-10-24). Nahrávky jsou CC0
 * z freesound.org, v R2 jako PCM 24 kHz mono 16 bit (`ambienceKey`).
 *
 * `level` je hlasitost podkladu proti hlasu (RMS). Hospodu 0,22 odladil uživatel,
 * tiché místnosti jdou níž, ať z nich nezačne šumět ticho.
 */
export const AMBIENCES = {
  /** freesound 376456 „Pub in Cambridge“ */
  pub: { level: 0.22 },
  home: { level: 0.16 },
  village: { level: 0.2 },
  street: { level: 0.2 },
  farm: { level: 0.2 },
  forest: { level: 0.2 },
  car: { level: 0.2 },
  kitchen: { level: 0.2 },
  construction: { level: 0.18 },
  workshop: { level: 0.18 },
  office: { level: 0.16 },
  shop: { level: 0.18 },
  pitch: { level: 0.2 },
} as const satisfies Record<string, { level: number }>;

export type Ambience = keyof typeof AMBIENCES;

export function ambienceKey(ambience: Ambience): string {
  return `voice/ambience/${ambience}-24k.pcm`;
}

/** Kde hráč pracuje, podle id povolání (`generators/occupations.ts`). Kdo tu není, pracuje venku. */
const WORKPLACE_AMBIENCE: Record<string, Ambience> = {
  zemedelec: "farm", traktorista: "farm", kombajner: "farm", chovatel: "farm", sezonni_delnik: "farm",
  lesni_delnik: "forest", drevorubec: "forest", hajny: "forest", myslivec: "forest", delnik_v_pile: "forest",
  zednik: "construction", tesar: "construction", pokryvac: "construction", instalater: "construction",
  malir_pokoju: "construction", elektrikar: "construction", delnik_v_kamenolomu: "construction",
  kovar: "workshop", truhlar: "workshop", stolar: "workshop", automechanik: "workshop", svarac: "workshop",
  opravar: "workshop", mistr_v_tovarne: "workshop", skladnik: "workshop", hasic: "workshop",
  hospodsky: "pub", barman: "pub", cisnik: "pub",
  kuchar: "kitchen", pekar: "kitchen",
  reznik: "shop", prodavac: "shop", obchodnik: "shop", prodavac_trafika: "shop",
  ridic_autobusu: "car", ridic_mhd: "car", ridic_kamionu: "car", taxikar: "car", ridic_boltu: "car",
  tramvajak: "car", strojvedouci_metro: "car", policista: "car", zachranar: "car", postovni: "car",
  ucetni: "office", urednik: "office", programator: "office", podnikatel: "office", ucitel: "office",
  strojni_inzenyr: "office", vratny: "office", uklidova_firma: "office",
  spravce_hriste: "pitch",
};

/**
 * Zvuk pod hlasovku. Řídí se stejným časovým kontextem jako text zprávy
 * (`chat-kontext.ts`), takže kdo píše, že je v práci, je slyšet z práce.
 * Opilý volá vždycky z hospody, jak to říká i scéna v pokynech pro hlas.
 */
export function pickAmbience(opts: {
  drunk: boolean;
  situation: Situace;
  drinksAt: KdePije | null;
  occupation?: string;
  /** Praha nebo město: venku je slyšet ulice, ne vesnice. */
  urban: boolean;
  /** Pro volno, kdy může být doma i venku. */
  seed: string;
}): Ambience {
  if (opts.drunk) return "pub";
  const outdoor: Ambience = opts.urban ? "street" : "village";
  switch (opts.situation) {
    case "pije":
      return opts.drinksAt === "hospoda" ? "pub" : "home";
    case "prace": {
      // Hráči koupení z profi klubů mají povolání „Fotbalista“, v katalogu povolání není.
      if (opts.occupation === "Fotbalista") return "pitch";
      const id = opts.occupation ? getOccupationByName(opts.occupation)?.id : undefined;
      return (id ? WORKPLACE_AMBIENCE[id] : undefined) ?? outdoor;
    }
    case "volno":
      return hash(opts.seed) % 2 === 0 ? "home" : outdoor;
    default:
      // Po šichtě je podle textu doma, kdo spí, taky.
      return "home";
  }
}

/**
 * Pod hlas přimíchá podklad: začne 0,6 s před hlasem, 0,8 s po něm dozní
 * a okraje se prolnou. Hlasitost podle `level`, u hospody kolem pětiny hlasu,
 * odladěno uživatelem na ukázkových hlasovkách 2026-10-24 („zvuk hospody je top“).
 * Špičky podkladu (kladivo, cinknutí) zůstanou pod polovinou špiček hlasu.
 */
export function mixAmbience(voice: Uint8Array, ambience: Uint8Array, seed: number, level: number = AMBIENCES.pub.level): Uint8Array {
  const v = new Int16Array(voice.buffer.slice(voice.byteOffset, voice.byteOffset + (voice.length & ~1)));
  const a = new Int16Array(ambience.buffer.slice(ambience.byteOffset, ambience.byteOffset + (ambience.length & ~1)));
  if (a.length === 0) return voice;
  const pre = Math.round(0.6 * SAMPLE_RATE);
  const post = Math.round(0.8 * SAMPLE_RATE);
  const fade = Math.round(0.3 * SAMPLE_RATE);
  const total = pre + v.length + post;
  const start = seed % Math.max(1, a.length - total);
  const at = (i: number) => a[(start + i) % a.length];

  let voiceSum = 0;
  let voiceCount = 0;
  let voicePeak = 0;
  for (const sample of v) {
    if (sample !== 0) { voiceSum += sample * sample; voiceCount++; }
    voicePeak = Math.max(voicePeak, Math.abs(sample));
  }
  let bedSum = 0;
  let bedPeak = 0;
  for (let i = 0; i < total; i++) {
    bedSum += at(i) * at(i);
    bedPeak = Math.max(bedPeak, Math.abs(at(i)));
  }
  const voiceRms = voiceCount ? Math.sqrt(voiceSum / voiceCount) : 3000;
  const rmsGain = (voiceRms * level) / (Math.sqrt(bedSum / total) || 1);
  const peakGain = voicePeak && bedPeak ? (voicePeak * 0.5) / bedPeak : rmsGain;
  const gain = Math.min(rmsGain, peakGain);

  const mix = new Float64Array(total);
  let peak = 0;
  for (let i = 0; i < total; i++) {
    const ramp = i < fade ? i / fade : i >= total - fade ? (total - 1 - i) / fade : 1;
    mix[i] = at(i) * gain * ramp + (i >= pre && i < pre + v.length ? v[i - pre] : 0);
    peak = Math.max(peak, Math.abs(mix[i]));
  }
  const scale = peak > 31128 ? 31128 / peak : 1;
  const out = new Uint8Array(total * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < total; i++) view.setInt16(i * 2, Math.round(mix[i] * scale), true);
  return out;
}

/** Nahrávka podkladu z R2. Když chybí, hlasovka jde bez ní. */
async function loadAmbience(bucket: R2Bucket, ambience: Ambience): Promise<Uint8Array | null> {
  const key = ambienceKey(ambience);
  const obj = await bucket.get(key)
    .catch((e) => { logger.warn({ module: M }, `načtení podkladu ${key}`, e); return null; });
  if (!obj) {
    logger.warn({ module: M }, `podklad ${key} chybí, hlasovka jde bez něj`);
    return null;
  }
  return new Uint8Array(await obj.arrayBuffer());
}

export function durationSecFromPcm(pcm: Uint8Array, sampleRate = SAMPLE_RATE): number {
  return Math.round(pcm.length / 2 / sampleRate);
}

/** Náhled v seznamu konverzací, místo přepisu. */
export function voicePreviewText(durationSec: number): string {
  const s = Math.max(0, Math.round(durationSec));
  return `🎤 Hlasová zpráva (${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")})`;
}

/** Namluví `text`. Pokyny patří do `style`, v textu by je model mohl přečíst. Vrací PCM. */
export async function synthesizeSpeech(
  apiKey: string, speech: { text: string; style: string; voiceName: string },
): Promise<Uint8Array | null> {
  const res = await geminiFetch(GEMINI_TTS_MODEL, `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TTS_MODEL}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      contents: [{ parts: [{ text: speech.text, speechMetadata: { style: speech.style } }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: speech.voiceName } } },
      },
    }),
  }).catch((e) => { logger.warn({ module: M }, "TTS se nepodařilo zavolat", e); return null; });

  if (!res || !res.ok) {
    const errBody = res ? await res.text().catch((e) => { logger.warn({ module: M }, "tělo chybové odpovědi TTS", e); return ""; }) : "";
    logger.warn({ module: M }, `TTS http ${res?.status ?? "no-response"}: ${errBody.slice(0, 200)}`);
    return null;
  }

  const json = await res.json().catch((e) => { logger.warn({ module: M }, "odpověď TTS není JSON", e); return null; }) as
    | { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string } }> } }> }
    | null;
  const b64 = json?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data;
  if (!b64) {
    logger.warn({ module: M }, "TTS nevrátil zvuk");
    return null;
  }
  return pcmFromAudio(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
}

/** Kolikrát se zpráva zkusí namluvit, než odejde jako SMS. */
const SPEECH_ATTEMPTS = 2;

/** Namluví text a pustí dál jen nahrávku, ve které zazní právě on. Jinak null. */
async function recordCheckedSpeech(
  env: { GEMINI_API_KEY: string; AI?: Ai },
  speech: { messageId: string; text: string; style: string; voiceName: string; drunk: boolean },
): Promise<Uint8Array | null> {
  for (let attempt = 1; attempt <= SPEECH_ATTEMPTS; attempt++) {
    const pcm = await synthesizeSpeech(env.GEMINI_API_KEY, speech);
    // Chyba volání (kredit, limit) se hned neopraví, druhý pokus je jen pro vadnou nahrávku.
    if (!pcm) return null;
    // Pod půl vteřiny to není hlasovka, ale useknutá odpověď.
    const problem = pcm.length < SAMPLE_RATE
      ? "je kratší než půl vteřiny"
      : await checkSpeech(env.AI, pcmToWav(pcm), pcm.length / 2 / SAMPLE_RATE, speech);
    if (!problem) return pcm;
    logger.warn({ module: M }, `hlasovka ${speech.messageId} neprošla kontrolou (pokus ${attempt}/${SPEECH_ATTEMPTS}): ${problem}`);
  }
  return null;
}

/** Kolik hlasovek tým dostal za posledních 7 dní. */
export async function voiceMessagesLastWeek(db: D1Database, teamId: string, now: Date): Promise<number> {
  const since = new Date(now.getTime() - 7 * 86400_000).toISOString();
  const row = await db.prepare(
    `SELECT COUNT(*) AS n
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.team_id = ? AND m.sent_at > ? AND json_extract(m.metadata, '$.type') = 'voice'`,
  ).bind(teamId, since).first<{ n: number }>();
  return row?.n ?? 0;
}

export interface RecordedVoiceMessage {
  meta: VoiceMessageMeta;
  /** Co v nahrávce zazní. U opilé hlasovky se liší od textu SMS, proto jde do těla zprávy jako přepis. */
  transcript: string;
}

export interface VoicePlayer {
  id: string;
  firstName: string;
  age: number;
  nationality: string | null;
  /** `players.life_context` tak, jak leží v DB (JSON text). */
  lifeContext: string | null;
}

/**
 * Zkusí zprávu od hráče namluvit a uložit do R2. Vrací metadata hlasovky a přepis,
 * nebo null, když má odejít obyčejná SMS: týdenní strop, náhoda, jiný
 * poskytovatel než Gemini, chybějící úložiště nebo chyba namluvení.
 *
 * `force` obchází strop i náhodu, je jen pro ruční spuštění z adminu.
 */
export async function recordVoiceMessage(
  db: D1Database,
  env: { GEMINI_API_KEY?: string; CACHE_KV?: KVNamespace; SEED_DATA?: R2Bucket; AI?: Ai },
  opts: {
    teamId: string;
    messageId: string;
    player: VoicePlayer;
    body: string;
    /** Hráč volá z hospody: opilý hlas se smíchem a škytáním. */
    drunk?: boolean;
    /** Zvuk pod hlasem (`pickAmbience`). Opilý je vždycky v hospodě. */
    ambience?: Ambience;
    force?: boolean;
    random?: () => number;
    now?: Date;
  },
): Promise<RecordedVoiceMessage | null> {
  if (!env.GEMINI_API_KEY || !env.SEED_DATA) return null;
  const { readAiProvider } = await import("../lib/ai-provider");
  if ((await readAiProvider(env.CACHE_KV)) !== "gemini") return null;

  if (!opts.force) {
    const sent = await voiceMessagesLastWeek(db, opts.teamId, opts.now ?? new Date())
      .catch((e) => { logger.warn({ module: M }, "počet hlasovek za týden", e); return null; });
    // Když se počet nedá zjistit, radši SMS než hlasovky bez stropu.
    if (sent === null || sent >= VOICE_MESSAGES_PER_WEEK) return null;
    if ((opts.random ?? Math.random)() >= VOICE_MESSAGE_CHANCE) return null;
  }

  const plain = spokenText(opts.body);
  if (!plain) return null;
  const transcript = opts.drunk ? drunkSpeech(plain) : plain;

  let stored: unknown = null;
  try {
    stored = opts.player.lifeContext ? (JSON.parse(opts.player.lifeContext) as { voice?: unknown }).voice : null;
  } catch (e) {
    logger.warn({ module: M }, `life_context hráče ${opts.player.id} není JSON`, e);
  }
  const voice = pickPlayerVoice(opts.player.id, opts.player.age, stored);
  if (!isPlayerVoice(stored)) {
    await db.prepare(
      "UPDATE players SET life_context = json_set(COALESCE(life_context, '{}'), '$.voice', json(?)) WHERE id = ?",
    ).bind(JSON.stringify(voice), opts.player.id).run()
      .catch((e) => { logger.warn({ module: M }, `uložení hlasu hráče ${opts.player.id}`, e); return null; });
  }

  const raw = await recordCheckedSpeech({ GEMINI_API_KEY: env.GEMINI_API_KEY, AI: env.AI }, {
    messageId: opts.messageId,
    text: transcript,
    style: buildVoiceStyle({ age: opts.player.age, voice, nationality: opts.player.nationality, drunk: opts.drunk }),
    voiceName: voice.name,
    drunk: opts.drunk ?? false,
  });
  if (!raw) return null;
  const ambience: Ambience | undefined = opts.drunk ? "pub" : opts.ambience;
  const bed = ambience ? await loadAmbience(env.SEED_DATA, ambience) : null;
  const pcm = ambience && bed ? mixAmbience(raw, bed, hash(opts.messageId), AMBIENCES[ambience].level) : raw;

  const audioKey = `voice/${opts.messageId}.wav`;
  const saved = await env.SEED_DATA.put(audioKey, pcmToWav(pcm), { httpMetadata: { contentType: "audio/wav" } })
    .catch((e) => { logger.warn({ module: M }, `uložení hlasovky ${audioKey}`, e); return null; });
  if (!saved) return null;

  return {
    meta: {
      type: "voice", audioKey, durationSec: durationSecFromPcm(pcm), peaks: peaksFromPcm(pcm), voice: voice.name,
      ...(ambience && bed ? { ambience } : {}),
      ...(opts.drunk ? { drunk: true as const } : {}),
    },
    transcript,
  };
}

/**
 * Přehraje už odeslané hlasovky s daným tématem opilým hlasem (varianta C):
 * stejný hráč, stejný hlas i text, jen opilá mluva. Přepíše nahrávku v R2,
 * přepis v těle zprávy, délku a obrys. Zprávy se nemažou.
 *
 * Po `limit` kusech, ať jeden požadavek nečeká minuty. Hotové mají v metadatech
 * `drunk: 1`, takže opakované volání pokračuje tam, kde skončilo.
 */
export async function rerecordVoiceMessagesDrunk(
  db: D1Database,
  env: { GEMINI_API_KEY?: string; SEED_DATA?: R2Bucket; AI?: Ai },
  /** `fixAddress`: jen už opilé hlasovky, které začínají „Treenére“ (model četl „trenéře“), oslovení se opraví. */
  opts: { scenarioId: string; limit: number; fixAddress?: boolean },
): Promise<{ done: Array<{ messageId: string; player: string; durationSec: number }>; failed: string[]; left: number }> {
  const pending = opts.fixAddress
    ? "json_extract(m.metadata, '$.drunk') = 1 AND m.body LIKE 'Treen%'"
    : "json_extract(m.metadata, '$.drunk') IS NULL";
  if (!env.GEMINI_API_KEY || !env.SEED_DATA) throw new Error("chybí klíč Gemini nebo úložiště");
  const rows = await db.prepare(
    `SELECT m.id, m.conversation_id, m.body, m.metadata, p.first_name, p.age, p.nationality, p.life_context
       FROM messages m JOIN players p ON p.id = m.sender_id
      WHERE json_extract(m.metadata, '$.scenario_id') = ? AND json_extract(m.metadata, '$.type') = 'voice'
        AND ${pending}
      ORDER BY m.sent_at LIMIT ?`,
  ).bind(opts.scenarioId, opts.limit).all<{
    id: string; conversation_id: string; body: string; metadata: string;
    first_name: string; age: number; nationality: string | null; life_context: string | null;
  }>();

  const done: Array<{ messageId: string; player: string; durationSec: number }> = [];
  const failed: string[] = [];
  const pub = rows.results.length > 0 ? await loadAmbience(env.SEED_DATA, "pub") : null;
  for (const row of rows.results) {
    const meta = JSON.parse(row.metadata) as VoiceMessageMeta;
    let stored: unknown = null;
    try {
      stored = row.life_context ? (JSON.parse(row.life_context) as { voice?: unknown }).voice : null;
    } catch (e) {
      logger.warn({ module: M }, `life_context zprávy ${row.id} není JSON`, e);
    }
    const voice: PlayerVoice = isPlayerVoice(stored) ? stored : { name: meta.voice, trait: VOICE_TRAITS[0] };
    const transcript = opts.fixAddress ? row.body.replace(/^Treenére/, "Trenére") : drunkSpeech(spokenText(row.body));
    const raw = await recordCheckedSpeech({ GEMINI_API_KEY: env.GEMINI_API_KEY, AI: env.AI }, {
      messageId: row.id,
      text: transcript,
      style: buildVoiceStyle({ age: row.age, voice, nationality: row.nationality, drunk: true }),
      voiceName: voice.name,
      drunk: true,
    });
    if (!raw) {
      failed.push(row.id);
      continue;
    }
    const pcm = pub ? mixAmbience(raw, pub, hash(row.id), AMBIENCES.pub.level) : raw;
    await env.SEED_DATA.put(meta.audioKey, pcmToWav(pcm), { httpMetadata: { contentType: "audio/wav" } });
    const durationSec = durationSecFromPcm(pcm);
    await db.batch([
      db.prepare(
        `UPDATE messages SET body = ?, metadata = json_set(metadata, '$.durationSec', ?, '$.peaks', json(?), '$.drunk', 1, '$.rev', ?)
          WHERE id = ?`,
      ).bind(transcript, durationSec, JSON.stringify(peaksFromPcm(pcm)), opts.fixAddress ? 3 : 2, row.id),
      db.prepare(
        "UPDATE conversations SET last_message_text = ? WHERE id = ? AND last_message_text LIKE '🎤%'",
      ).bind(voicePreviewText(durationSec), row.conversation_id),
    ]);
    done.push({ messageId: row.id, player: row.first_name, durationSec });
  }

  const left = await db.prepare(
    `SELECT COUNT(*) AS n FROM messages m
      WHERE json_extract(m.metadata, '$.scenario_id') = ? AND json_extract(m.metadata, '$.type') = 'voice'
        AND ${pending}`,
  ).bind(opts.scenarioId).first<{ n: number }>();
  return { done, failed, left: left?.n ?? 0 };
}
