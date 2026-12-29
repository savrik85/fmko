"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLeavingEntryPage, useTeam } from "@/context/team-context";
import { REGISTRATION_DISTRICTS, type RegistrationDistrict } from "@okresni-masina/shared";
import { apiFetch } from "@/lib/api";
import { Button, Input, ErrorBox, PageLoading } from "@/components/ui";
import { OpenDistricts } from "@/components/landing/open-districts";
import { playsNow, startLabel, startNote } from "@/lib/district-start";
import { HumanCheck } from "@/lib/human-check";
import { rememberLandingVillage } from "@/lib/landing-village";
import styles from "@/components/landing/registration.module.css";

export default function RegisterPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [district, setDistrict] = useState("");
  const [districts, setDistricts] = useState<RegistrationDistrict[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [waitlisted, setWaitlisted] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  // Přímý odkaz s okresem (?okres=Prachatice) je pozvánka do konkrétní ligy: rovnou formulář, bez úvodu o zakládání.
  const [direct, setDirect] = useState(false);
  // Obec vybraná na úvodní mapě (?obec=…). Platí jen pro okres z odkazu.
  const [village, setVillage] = useState<{ district: string; name: string } | null>(null);
  // Příchod z /onboarding bez účtu (?vstup=hra): úvod o hraní, ne o zakládání nové ligy.
  const [wantsToPlay, setWantsToPlay] = useState(false);
  // Číslo hrané sezóny z API; texty ho nemají napevno.
  const [season, setSeason] = useState<number | null>(null);
  const { login } = useTeam();
  const leaving = useLeavingEntryPage();
  const router = useRouter();
  const [human] = useState(() => new HumanCheck(async () => (await apiFetch<{ siteKey: string | null }>("/api/registration/human-check")).siteKey));
  const humanPlace = useRef<HTMLDivElement>(null);
  // Po odeslání žádosti formulář zmizí a při volbě jiného okresu se vrátí i s novým políčkem.
  // Stejně tak po ověření starého přihlášení, které už neplatí.
  useEffect(() => {
    if (submitted || leaving || !humanPlace.current) return;
    human.mount(humanPlace.current);
    return () => human.unmount();
  }, [human, submitted, leaving]);
  const selected = districts.find(d => d.name === district);
  const status = selected?.status;
  // Plný nebo zavřený okres: účet nevzniká, nabízí se čekací listina a jiné okresy.
  const waitlist = status === "ready" && Boolean(selected?.full);
  // Zavřel ho správce. Liga v něm být plná nemusí, okres může být i prázdný.
  const closed = waitlist && Boolean(selected?.closed);
  const instant = status === "ready" && !waitlist;
  const openDistricts = districts.filter(d => d.status === "ready" && !d.full)
    .sort((a, b) => Number(playsNow(b.start)) - Number(playsNow(a.start)) || (b.managers ?? 0) - (a.managers ?? 0) || a.name.localeCompare(b.name, "cs"));
  const note = instant ? startNote(district, selected?.start) : null;

  function pickDistrict(name: string) {
    setDistrict(name); setError(""); setSubmitted(false); setWaitlisted(false);
  }

  function optionLabel(name: string): string {
    const option = districts.find(d => d.name === name);
    if (option?.status === "ready") return `${name} · ${option.closed ? "zatím zavřeno" : option.full ? "plno" : startLabel(option.start)}`;
    return option?.status === "preparing" ? `${name} · v přípravě` : name;
  }

  async function loadDistricts(): Promise<RegistrationDistrict[]> {
    setLoadError(false);
    try {
      const list = await apiFetch<RegistrationDistrict[]>("/api/registration/districts");
      setDistricts(list);
      return list;
    } catch (e) {
      console.warn("Stav okresů se nenačetl:", e);
      setLoadError(true);
      return [];
    }
  }
  useEffect(() => {
    loadDistricts();
    const query = new URLSearchParams(window.location.search);
    const requested = query.get("okres");
    if (requested && (REGISTRATION_DISTRICTS as readonly string[]).includes(requested)) {
      setDistrict(requested); setDirect(true);
      const requestedVillage = query.get("obec")?.trim() ?? "";
      if (/^[\p{L}\d .()-]{2,60}$/u.test(requestedVillage)) setVillage({ district: requested, name: requestedVillage });
    }
    setWantsToPlay(query.get("vstup") === "hra");
    apiFetch<{ stats: { season?: number | null } }>("/api/public/landing")
      .then(data => setSeason(data.stats.season ?? null))
      .catch(e => console.warn("Číslo sezóny pro registraci se nenačetlo:", e));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    if (instant && password !== confirm) { setError("Hesla se neshodují."); return; }
    setLoading(true); setError("");
    let humanToken: string | undefined;
    try {
      humanToken = await human.token();
      if (instant) {
        const result = await apiFetch<{ token: string; user: { id: string; email: string; teamId: null; teamName: null } }>("/api/registration/join", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, email, password, district, humanToken }) });
        sessionStorage.removeItem("onboarding_step"); sessionStorage.removeItem("onboarding_state");
        if (village?.district === district) rememberLandingVillage(village);
        login(result.token, result.user); router.replace("/onboarding");
        return;
      }
      const accepted = await apiFetch<{ accepted: boolean; waitlist?: boolean }>("/api/registration/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, email, district, humanToken }) });
      setWaitlisted(Boolean(accepted.waitlist) || waitlist);
      setSubmitted(true);
    } catch (err) {
      if (humanToken) human.renew();
      const message = (err as Error).message;
      if (message === "district_not_ready") { loadDistricts(); setError("Tenhle okres se ještě připravuje. Odešli žádost a ozveme se."); }
      else if (message === "district_full") {
        const nowClosed = (await loadDistricts()).find(d => d.name === district)?.closed;
        setError(`${nowClosed ? `Okres ${district} je zatím zavřený.` : `Liga v okrese ${district} se mezitím zaplnila.`} Zapiš se na čekací listinu, nebo si vyber jiný okres.`);
      }
      else setError(message === "Network error" ? "Registraci se nepodařilo odeslat. Zkontroluj připojení a zkus to znovu." : message);
    }
    setLoading(false);
  }

  /** Nabídka pro toho, kdo čeká. Účet má jen jeden klub, žádost o původní okres tím končí. */
  const elsewhere = openDistricts.length > 0 && <div className={styles.note}>
    Nechceš čekat? Založ si klub v okrese s volným místem. Mít můžeš jen jeden, žádost o okres {district} se tím zruší.
    <OpenDistricts districts={openDistricts} onPick={pickDistrict} />
  </div>;

  function districtHelp(): React.ReactNode {
    if (waitlist) return <>
      {closed
        ? <><strong>Okres {district} je zatím zavřený.</strong> Zapiš se a dáme ti vědět, až ho otevřeme.</>
        : <><strong>Liga v okrese {district} je plná.</strong> Zapiš se na čekací listinu a ozveme se, až se uvolní místo.</>}
      {openDistricts.length > 0 && <> Nebo si založ klub v okrese s volným místem:<OpenDistricts districts={openDistricts} onPick={pickDistrict} /></>}
    </>;
    if (instant) {
      const lead = selected?.founderFree
        ? "Okres je připravený a zatím v něm nikdo nehraje. Kdo založí klub první, povede ligu jako její předseda na první období."
        : "Okres je připravený. Připojíš se jako manažer a klub založíš hned po registraci.";
      return note ? `${lead} ${note}` : lead;
    }
    return <>
      {status === "preparing"
        ? "Tenhle okres už má svého zakladatele a připravuje se. Přidej se k němu jako manažer. Až bude hotovo, pošleme ti odkaz do hry."
        : "Založením nové ligy se staneš jejím prvním předsedou na první období. Data okresu připravujeme ručně, a až budou hotová, pošleme ti odkaz do hry."}
      {/* Úvod pro příchozí ze hry má stejnou nabídku vedle formuláře. */}
      {openDistricts.length > 0 && (district || !wantsToPlay) && <> Nechceš čekat? Klub si můžeš založit hned tady:<OpenDistricts districts={openDistricts} onPick={pickDistrict} /></>}
    </>;
  }

  if (leaving) return <main className="min-h-dvh bg-paper"><PageLoading /></main>;

  return <main className={styles.page}>
    <header className={styles.header}><Link className={styles.logo} href="/"><img src="/brand/logo-wordmark.png" alt="Prales" width={720} height={367} /></Link><Link href="/prihlaseni">Už mám účet →</Link></header>
    <div className={styles.layout}>
      {!direct && wantsToPlay && <section className={styles.intro}><p className={styles.eyebrow}>NEJDŘÍV SI ZALOŽ ÚČET</p><h1>Klub založíš<br />za pár<br /><em>minut.</em></h1><p>{season ? `Hraje se ${season}. sezóna. ` : ""}{openDistricts.length > 0 ? `Volné místo je teď v ${openDistricts.length === 1 ? "okrese" : "okresech"} ${openDistricts.map(d => d.name).join(", ")}. Vyber si a po registraci rovnou zakládáš klub.` : "Vyber svůj okres a po registraci zakládáš klub."}</p>{openDistricts.length > 0 && <OpenDistricts districts={openDistricts} onPick={pickDistrict} />}<p className={styles.small}>Váš okres v seznamu není připravený? Pošli žádost, připravíme místní obce, příjmení a sponzory a ozveme se.</p><Link href="/" className={styles.back}>Zpátky na hřiště</Link></section>}
      {!direct && !wantsToPlay && <section className={styles.intro}><p className={styles.eyebrow}>PRVNÍ KROK DO VAŠÍ LIGY</p><h1>Každý okres<br />potřebuje<br /><em>svého předsedu.</em></h1><p>Začni u vás doma. Pozvi kamarády z hospody, práce nebo kabiny a veď první období ligy, která bude patřit vašemu okresu.{season && districts.some(d => d.status === "ready") ? ` Právě se hraje ${season}. sezóna, připravených okresů je ${districts.filter(d => d.status === "ready").length}.` : ""}</p><ol><li><strong>Ty vybereš okres.</strong><span>{instant ? "Jméno, e-mail a heslo. Nic dalšího nepotřebujeme." : "Jméno a e-mail. Nic dalšího teď nepotřebujeme."}</span></li>{waitlist ? <><li><strong>{closed ? "Okres je zatím zavřený." : "Liga v okrese je plná."}</strong><span>Zapiš se na čekací listinu. Ozveme se, až {closed ? "ho otevřeme" : "se uvolní místo"}.</span></li><li><strong>Nebo začni jinde.</strong><span>Vyber si okres s volným místem a klub založíš hned po registraci.</span></li></> : instant ? <><li><strong>Okres je připravený.</strong><span>Místní obce, jména a sponzoři už čekají. Klub zakládáš hned po registraci.</span></li><li><strong>Pozveš kamarády.</strong><span>{selected?.founderFree ? "Kdo založí klub první, povede ligu jako předseda na první období." : "Každý vede svůj klub, derby se pak řeší u piva."}</span></li></> : <><li><strong>My připravíme váš okres.</strong><span>Místní jména, obce, sponzory a atmosféru chystáme ručně, aby to bylo opravdu vaše. Až bude hotovo, pošleme ti odkaz do hry.</span></li><li><strong>Ty začneš jako předseda.</strong><span>Po aktivaci založíš klub, pozveš kamarády a na první období povedeš celou soutěž.</span></li></>}</ol><Link href="/" className={styles.back}>Zpátky na hřiště</Link></section>}
      <section className={styles.card} aria-labelledby="registration-title">
        {submitted ? <div role="status" className={styles.success}>
          <span className={styles.check} aria-hidden="true">✓</span>{waitlisted ? <><p className={styles.eyebrow}>JSI NA ČEKACÍ LISTINĚ</p><h2 id="registration-title">{district}: dáme ti vědět.</h2><p>{closed ? "Okres je zatím zavřený. Jakmile ho otevřeme" : `Liga v okrese ${district} je teď plná. Jakmile se v ní uvolní místo`}, napíšeme ti na <strong>{email.trim()}</strong>.</p>{elsewhere}<p className={styles.small}>S dotazem napiš na <a href="mailto:admin@prales.fun">admin@prales.fun</a>.</p></> : <><p className={styles.eyebrow}>ŽÁDOST JE U NÁS</p><h2 id="registration-title">{district} jde do hry.</h2><p>Žádost jsme přijali. Okres připravujeme ručně, a jakmile bude hotový, pošleme ti na <strong>{email.trim()}</strong> odkaz do hry. Zatím dej vědět kamarádům, že se chystá vaše liga.</p>{elsewhere}<p className={styles.small}>Mrkni občas i do spamu. S dotazem napiš na <a href="mailto:admin@prales.fun">admin@prales.fun</a>.</p></>}<Link href="/" className={styles.submit}>Zpět do Pralesa →</Link>
        </div> : <>
          <p className={styles.eyebrow}>{closed ? "ČEKACÍ LISTINA" : waitlist ? "LIGA JE PLNÁ" : instant ? "PÁR ÚDAJŮ A JSI NA HŘIŠTI" : "JEN TŘI ÚDAJE A JSME VE HŘE"}</p><h2 id="registration-title">{closed ? `${district}: zatím zavřeno` : waitlist ? `${district}: plno` : direct ? `Registrace: ${district}` : selected?.founderFree ? "Založ ligu jako první" : instant ? "Přidej se do okresu" : "Rozjeď svůj okres"}</h2><p className={styles.description}>{closed ? "Nové kluby sem teď nebereme." : waitlist ? "V téhle lize teď není volný klub. Zapiš se na čekací listinu, nebo si vyber okres s volným místem." : instant ? (village?.district === district ? `Klub zakládáš v obci ${village.name}, hned po registraci.` : "Okres je připravený. Po registraci rovnou zakládáš klub.") : "Heslo a vlastní tým vyřešíš až po přípravě dat."}</p>
          <form onSubmit={submit} className={styles.form}>
            <Input label="Tvoje jméno" name="name" autoComplete="name" placeholder="Jak ti máme říkat?" value={name} minLength={2} maxLength={80} onChange={e => setName(e.target.value)} required />
            <Input label="E-mail" name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} placeholder="tvuj@email.cz" maxLength={254} value={email} onChange={e => setEmail(e.target.value)} required />
            <div><label htmlFor="district" className="input-label">Váš okres</label><select id="district" name="district" className="input" value={district} onChange={e => setDistrict(e.target.value)} required aria-describedby="district-help"><option value="" disabled>Vyber okres</option>{REGISTRATION_DISTRICTS.map(name => <option key={name} value={name}>{optionLabel(name)}</option>)}</select></div>
            <div id="district-help" className={styles.note}>{districtHelp()}</div>
            {instant && <>
              <Input label="Heslo" type="password" name="new-password" autoComplete="new-password" minLength={8} maxLength={128} pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,128}" title="8 až 128 znaků, malé i velké písmeno a číslo" aria-describedby="password-help" value={password} onChange={e => setPassword(e.target.value)} required />
              <p id="password-help" className={styles.small}>Alespoň 8 znaků, malé i velké písmeno a číslo.</p>
              <Input label="Heslo znovu" type="password" name="new-password-confirm" autoComplete="new-password" maxLength={128} value={confirm} onChange={e => setConfirm(e.target.value)} required />
            </>}
            {loadError && <p role="alert" className={styles.small}>Stav okresů teď nejde načíst. <button type="button" onClick={loadDistricts} className="underline">Zkusit znovu</button></p>}
            <ErrorBox message={error} />
            <div className={styles.action}>
              <div className={styles.human} ref={humanPlace} />
              <Button type="submit" size="lg" disabled={loading || !district || !name.trim() || districts.length === 0} className={styles.submit}>{loading ? (instant ? "Zakládám účet…" : waitlist ? "Zapisuji…" : "Odesílám žádost…") : waitlist ? "Zapsat se na čekací listinu ↗" : instant ? "Registrovat a založit klub ↗" : status === "available" ? "Založit vlastní ligu ↗" : "Odeslat registraci ↗"}</Button>
            </div>
            <p className={styles.small}>{waitlist ? `E-mail použijeme jen k tomu, abychom ti dali vědět, ${closed ? "že je okres otevřený" : "že je v lize volné místo"}. Účet ani tým se tím nezakládá.` : instant ? "E-mail slouží k přihlášení do hry." : "E-mail použijeme pro vyřízení registrace a přístup do hry. Odesláním žádosti se ještě nezakládá tým."}</p>
            <p className={styles.small}>{!waitlist && <>Odesláním souhlasíš s <Link href="/podminky" target="_blank">podmínkami hry</Link> a potvrzuješ, že je ti aspoň 15 let. </>}Jak se zachází s údaji, popisují <Link href="/soukromi" target="_blank">zásady ochrany osobních údajů</Link>.</p>
          </form>
        </>}
      </section>
    </div>
  </main>;
}
