"use client";

import { useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { Button, ErrorBox, Input } from "@/components/ui";
import styles from "@/components/landing/registration.module.css";

export default function ForgottenPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      await apiFetch("/api/password-reset/request", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }),
      });
      setSent(true);
    } catch (err) {
      const message = (err as Error).message;
      setError(message === "Network error" ? "Žádost se nepodařilo odeslat. Zkontroluj připojení a zkus to znovu." : message);
    }
    setLoading(false);
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.logo}><img src="/brand/logo-wordmark.png" alt="Prales" width={720} height={367} /></Link>
        <Link href="/prihlaseni">Přihlásit se →</Link>
      </header>
      <div className={styles.activation}>
        <section className={styles.card}>
          {sent ? (
            <div role="status" className="space-y-5">
              <h1 className="text-h1">Žádost máme</h1>
              <p className="leading-relaxed">Pokud v Pralese existuje účet s e-mailem <strong className="break-all">{email.trim()}</strong>, pošleme na něj odkaz na nové heslo.</p>
              <div className={styles.note}>Odkaz posíláme ručně, může to chvíli trvat. Mrkni i do spamu.</div>
              <Button type="button" variant="ghost" onClick={() => setSent(false)}>Zadat jiný e-mail</Button>
            </div>
          ) : (
            <>
              <h1 className="text-h1 mb-5">Zapomenuté heslo</h1>
              <p className={styles.description}>Napiš e-mail, se kterým hraješ. Pošleme ti na něj odkaz, kterým si nastavíš nové heslo.</p>
              <form onSubmit={submit} className={styles.form}>
                <Input label="E-mail" name="email" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false}
                  placeholder="tvuj@email.cz" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} required />
                <ErrorBox message={error} />
                <Button type="submit" size="lg" disabled={loading || !email.trim()} className={styles.submit}>{loading ? "Odesílám…" : "Poslat žádost →"}</Button>
              </form>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
