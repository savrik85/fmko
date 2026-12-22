export type HallVenue = "sokol_hall" | "school_gym" | "bubble" | "culture_house" | "riding_hall" | "main_hall";
export interface HallKit { shirt: string; secondary: string; pattern: string; shorts: string; socks: string }

/** Hráč v hale. Co o jeho podobě nevíme, to chybí a kreslí se průměr. */
export interface HallPerson {
  id: string; name: string;
  skin?: string;
  /** null = holá hlava. */
  hair?: string | null;
  /** Účes, vousy a brýle z obličeje hráče (facesjs). */
  hairStyle?: string; beard?: string; glasses?: boolean;
  /** Výška v cm a váha v kg. */
  height?: number; weight?: number;
  build?: string; age?: number;
}
