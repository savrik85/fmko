import styles from "./landing-fields.module.css";

/** Dopravní značka „Obec“, s `ending` značka „Konec obce“ (červený pruh přes název). */
export function VillageSign({ name, ending = false, large = false }: { name: string; ending?: boolean; large?: boolean }) {
  return (
    <span className={`${styles.sign} ${large ? styles.signLarge : ""}`}>
      <span className={styles.signPlate}>
        {name}
        {ending && <svg className={styles.signStrike} viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40L100 0" stroke="#C8261B" strokeWidth="6" vectorEffect="non-scaling-stroke" /></svg>}
      </span>
      <span className={styles.signPosts} aria-hidden="true" />
    </span>
  );
}
