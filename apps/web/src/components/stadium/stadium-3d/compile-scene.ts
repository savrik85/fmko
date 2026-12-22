import type { Camera, Material, Object3D, Plane, WebGLRenderer, WebGLRenderTarget } from "three";

/** Co z vykreslovače příprava potřebuje (v testu ho zastoupí jednoduchá náhrada). */
export type SceneCompiler = Pick<WebGLRenderer, "clippingPlanes" | "getRenderTarget" | "setRenderTarget" | "compileAsync" | "render"> & {
  properties: { get: (material: Material) => unknown };
};

/** Krok kratší než tohle (ms) hráč nepozná; příští jich vezme víc najednou. */
const SHORT_STEP_MS = 16;

/**
 * Nejdéle tak dlouho (ms) se čeká na překlad na pozadí. Na vytíženém počítači se práce na pozadí skoro nedostane na
 * řadu a stadion se načítal půl minuty; co se nestihne, dopřeloží se po krocích při prvním použití. Kratší čekání
 * (1,5 s) nestačí: první krok pak čeká na celou frontu a stránka se zasekne na dvojnásobek.
 */
export const MAX_COMPILE_WAIT_MS = 5000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const nextTask = () => wait(0);

/**
 * Projde položky po krocích a mezi nimi pustí ke slovu stránku. Začíná po jedné; dokud jsou kroky krátké (shadery už
 * jsou v mezipaměti prohlížeče), zdvojnásobuje je, takže se načítání neprotahuje.
 */
export async function inSteps<T>(items: T[], run: (part: T[]) => void, isCancelled: () => boolean): Promise<void> {
  let size = 1;
  for (let i = 0; i < items.length && !isCancelled(); ) {
    const started = performance.now();
    run(items.slice(i, i + size));
    i += size;
    size = performance.now() - started < SHORT_STEP_MS ? size * 2 : 1;
    await nextTask();
  }
}

type Drawable = Object3D & { material: Material | Material[] };
const isDrawable = (object: Object3D): object is Drawable => "material" in object && object.material != null;

/** Za každý shader jeden předmět, který ho používá (zvlášť ty, co vrhají stín: ty mají ještě shader stínu). */
function oneOfEachShader(gl: SceneCompiler, scene: Object3D): Drawable[] {
  const found = new Map<unknown, Map<boolean, Drawable>>();
  scene.traverseVisible((object) => {
    if (!isDrawable(object)) return;
    for (const material of [object.material].flat()) {
      const shader = (gl.properties.get(material) as { currentProgram?: unknown }).currentProgram;
      const users = found.get(shader) ?? new Map<boolean, Drawable>();
      if (!users.has(object.castShadow)) users.set(object.castShadow, object);
      found.set(shader, users);
    }
  });
  return [...new Set([...found.values()].flatMap((users) => [...users.values()]))];
}

/** Nakreslí jen vybrané předměty; ostatní na tu chvíli schová přes vrstvy, aby světla a potomci zůstali. */
export function drawOnly(gl: Pick<SceneCompiler, "render">, scene: Object3D, camera: Camera, shown: Object3D[]): void {
  const picked = new Set(shown);
  const restore: (() => void)[] = [];
  scene.traverse((object) => {
    const { frustumCulled } = object;
    const { mask } = object.layers;
    if (picked.has(object)) {
      // Nakreslit se musí i to, co kamera zrovna nevidí.
      object.frustumCulled = false;
      restore.push(() => { object.frustumCulled = frustumCulled; });
    } else if (isDrawable(object)) {
      object.layers.mask = 0;
      restore.push(() => { object.layers.mask = mask; });
    }
  });
  try {
    gl.render(scene, camera);
  } finally {
    for (const undo of restore) undo();
  }
}

interface CompileOptions {
  /** Kam se scéna kreslí: mezipaměť efektů obrazu, nebo obrazovka (null). */
  target: WebGLRenderTarget | null;
  /** Shadery po přípravě i poprvé použít, po krocích. Bez mezipaměti efektů se při tom kreslí na obrazovku, takže jen pod načítáním. */
  draw: boolean;
  /** Efekty obrazu, které se mají taky poprvé spustit; kreslí na obrazovku, takže jen pod načítáním. */
  effects?: EffectPasses | null;
  isCancelled: () => boolean;
}

interface EffectPasses {
  passes: { enabled: boolean }[];
  render: (delta?: number) => void;
}

/**
 * Přeloží shadery celé scény na pozadí, přesně v té podobě, ve které se pak kreslí: pro stejný cíl a stejný ořez.
 * Video ze zápasu scénu ořezává (kamera stojí v tribuně), pohled z výšky ne, proto se u něj chystá obojí, včetně
 * efektů obrazu: three.js má i pro ně zvláštní shader podle toho, jestli se ořezává.
 */
export async function compileScene(gl: SceneCompiler, scene: Object3D, camera: Camera, { target, draw, effects, isCancelled }: CompileOptions): Promise<void> {
  const clip = gl.clippingPlanes;
  for (const planes of clip.length > 0 ? [[], clip] : [clip]) {
    if (isCancelled()) return;
    /** Vykreslovač se vrátí do původního stavu dřív, než se dostane ke slovu cokoliv jiného. */
    const prepared = <T,>(run: () => T): T => {
      const previous = gl.getRenderTarget();
      gl.clippingPlanes = planes as Plane[];
      gl.setRenderTarget(target);
      try {
        return run();
      } finally {
        gl.setRenderTarget(previous);
        gl.clippingPlanes = clip;
      }
    };
    const compiled = prepared(() => gl.compileAsync(scene, camera));
    // Bez kreslení po krocích by nedodělané shadery zasekly první snímek, tam se čeká na všechny.
    await (draw ? Promise.race([compiled, wait(MAX_COMPILE_WAIT_MS)]) : compiled);
    // První použití shaderu na grafickou kartu čeká, i když je přeložený. Všechny najednou by stránku zasekly.
    if (draw && !isCancelled()) {
      await inSteps(oneOfEachShader(gl, scene), (part) => prepared(() => drawOnly(gl, scene, camera, part)), isCancelled);
    }
    if (effects && !isCancelled()) await warmEffects(effects, prepared, isCancelled);
  }
}

/** Efekty obrazu: každý průchod má vlastní shadery, poprvé se proto spustí po jednom. */
async function warmEffects(composer: EffectPasses, prepared: (run: () => void) => void, isCancelled: () => boolean): Promise<void> {
  const active = composer.passes.filter((pass) => pass.enabled);
  await inSteps(active, (part) => {
    for (const pass of active) pass.enabled = part.includes(pass);
    try {
      prepared(() => composer.render(0));
    } finally {
      for (const pass of active) pass.enabled = true;
    }
  }, isCancelled);
}
