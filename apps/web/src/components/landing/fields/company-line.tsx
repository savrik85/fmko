import styles from "./landing-fields.module.css";

/** Kdo Prales provozuje; údaje z obchodního rejstříku musí být na webu (§ 435 občanského zákoníku). */
export function CompanyLine() {
  return (
    <span className={styles.footerCompany}>
      Jungvirt, s.r.o., Školská 660/3, 110&nbsp;00 Praha&nbsp;1, IČO&nbsp;30338646, C&nbsp;461242 u&nbsp;Městského soudu v&nbsp;Praze
    </span>
  );
}
