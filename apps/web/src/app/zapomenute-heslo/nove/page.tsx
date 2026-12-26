"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { Button, ErrorBox, Input } from "@/components/ui";
import styles from "@/components/landing/registration.module.css";

const STORAGE_KEY = "prales_password_reset";

/** Nové heslo z jednorázového odkazu. Odkaz vyrábí správce v administraci. */
export default function NewPasswordPage() {
  const [token, setToken] = useState("");
  const [email, setEmail] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(false);

  useEffect(() => {
    // Část adresy za # neodchází serveru ani v Referer. Po převzetí se z adresy odstraní.
    const fromLink = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? sessionStorage.getItem(STORAGE_KEY) ?? "";
    window.history.replaceState(null, "", window.location.pathname);
    if (!fromLink) { setError("Otevři odkaz, který ti přišel e-mailem."); setLoading(false); return; }
    sessionStorage.setItem(STORAGE_KEY, fromLink);
    setToken(fromLink);
    apiFetch<{ email: string }>("/api/password-reset/check", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: fromLink }),
    })
      .then((data) => setEmail(data.email))
      .catch((e: Error) => {
        if (e.message !== "Network error") sessionStorage.removeItem(STORAGE_KEY);
        setError(e.message === "Network error" ? "Odkaz teď nejde ověřit. Zkus obnovit stránku." : e.message);
      })
      .finally(() => setLoading(false));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    if (password !== confirm) { setError("Hesla se neshodují."); return; }
    setLoading(true);
    setError("");
    try {
      await apiFetch("/api/password-reset/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, password }),
      });
      sessionStorage.removeItem(STORAGE_KEY);
      setDone(true);
    } catch (err) {
      const message = (err as Error).message;
      setError(message === "Network error" ? "Heslo se nepodařilo uložit. Zkontroluj připojení a zkus to znovu." : message);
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
          {done ? (
            <div role="status" className="space-y-5">
              <h1 className="text-h1">Heslo je změněné</h1>
              <p className="leading-relaxed">Na všech zařízeních jsme tě odhlásili. Přihlas se novým heslem a hraj dál.</p>
              <Link href="/prihlaseni" className={`btn btn-primary btn-lg ${styles.submit}`}>Přihlásit se →</Link>
            </div>
          ) : (
            <>
              <h1 className="text-h1 mb-5">Nové heslo</h1>
              {loading && !email && <p role="status">Ověřuji odkaz…</p>}
              {email && (
                <form onSubmit={submit} className={styles.form}>
                  <Input label="E-mail" autoComplete="username" value={email} readOnly />
                  <Input label="Nové heslo" type="password" name="new-password" autoComplete="new-password" minLength={8} maxLength={128}
                    pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,128}" title="8 až 128 znaků, malé i velké písmeno a číslo" aria-describedby="password-help"
                    value={password} onChange={(e) => setPassword(e.target.value)} required />
                  <p id="password-help" className={styles.small}>Alespoň 8 znaků, malé i velké písmeno a číslo.</p>
                  <Input label="Heslo znovu" type="password" name="new-password-confirm" autoComplete="new-password" maxLength={128}
                    value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
                  <Button type="submit" size="lg" disabled={loading} className={styles.submit}>{loading ? "Ukládám…" : "Uložit nové heslo →"}</Button>
                </form>
              )}
              <div className="mt-5"><ErrorBox message={error} /></div>
              {!email && !loading && <p className={`${styles.small} mt-5`}><Link href="/zapomenute-heslo">Požádat o nový odkaz</Link></p>}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
