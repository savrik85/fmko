import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { compileScene, drawOnly, inSteps, MAX_COMPILE_WAIT_MS, type SceneCompiler } from "./compile-scene";

const camera = new THREE.PerspectiveCamera();
const running = () => false;

/** Vykreslovač, který si jen pamatuje, pro jaký cíl a ořez se shadery chystaly a co se při tom kreslilo. */
function recorder(clippingPlanes: THREE.Plane[] = []) {
  let current: THREE.WebGLRenderTarget | null = null;
  const compiled: { target: THREE.WebGLRenderTarget | null; planes: number }[] = [];
  const drawn: string[][] = [];
  const gl = {
    clippingPlanes,
    getRenderTarget: () => current,
    setRenderTarget: (target: THREE.WebGLRenderTarget | null) => { current = target; },
    compileAsync: async () => { compiled.push({ target: current, planes: gl.clippingPlanes.length }); },
    render: (scene: THREE.Object3D) => {
      const names: string[] = [];
      scene.traverseVisible((o) => { if (o.name && o.layers.test(camera.layers)) names.push(o.name); });
      drawn.push(names);
    },
    // Shader zastupuje barva materiálu: stejná barva, stejný shader.
    properties: { get: (material: THREE.Material) => ({ currentProgram: (material as THREE.MeshBasicMaterial).color.getHex() }) },
  };
  return { gl: gl as unknown as SceneCompiler, compiled, drawn };
}

function mesh(name: string, color: string, castShadow = false) {
  const made = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color }));
  return Object.assign(made, { name, castShadow });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("příprava shaderů scény", () => {
  it("chystá je pro cíl, do kterého se scéna kreslí, a vykreslovač vrátí do původního stavu", async () => {
    const target = new THREE.WebGLRenderTarget(1, 1);
    const { gl, compiled } = recorder();
    await compileScene(gl, new THREE.Scene(), camera, { target, draw: false, isCancelled: running });
    expect(compiled).toEqual([{ target, planes: 0 }]);
    expect(gl.getRenderTarget()).toBeNull();
  });

  it("u videa ze zápasu je připraví s ořezem i bez něj", async () => {
    const clip = [new THREE.Plane()];
    const { gl, compiled } = recorder(clip);
    await compileScene(gl, new THREE.Scene(), camera, { target: null, draw: false, isCancelled: running });
    expect(compiled.map((c) => c.planes)).toEqual([0, 1]);
    expect(gl.clippingPlanes).toBe(clip);
  });

  it("po chybě nenechá vykreslovač kreslit jinam", async () => {
    const clip = [new THREE.Plane()];
    const { gl } = recorder(clip);
    gl.compileAsync = () => { throw new Error("ztracený kontext"); };
    await expect(compileScene(gl, new THREE.Scene(), camera, { target: new THREE.WebGLRenderTarget(1, 1), draw: false, isCancelled: running })).rejects.toThrow("ztracený kontext");
    expect(gl.getRenderTarget()).toBeNull();
    expect(gl.clippingPlanes).toBe(clip);
  });

  it("poprvé kreslí od každého shaderu jeden předmět, zvlášť ty se stínem", async () => {
    const scene = new THREE.Scene().add(mesh("trávník", "red"), mesh("lavička", "blue"), mesh("plot", "red"), mesh("tribuna", "red", true));
    const { gl, drawn } = recorder();
    await compileScene(gl, scene, camera, { target: null, draw: true, isCancelled: running });
    expect(drawn.flat().sort()).toEqual(["lavička", "tribuna", "trávník"]);
  });

  it("na překlad na pozadí nečeká déle, než je nutné, zbytek dodělá po krocích", async () => {
    vi.useFakeTimers();
    const { gl, drawn } = recorder();
    gl.compileAsync = () => new Promise(() => undefined);
    const scene = new THREE.Scene().add(mesh("trávník", "red"));
    let finished = false;
    void compileScene(gl, scene, camera, { target: null, draw: true, isCancelled: running }).then(() => { finished = true; });
    await vi.advanceTimersByTimeAsync(MAX_COMPILE_WAIT_MS - 1);
    expect(drawn).toEqual([]);
    await vi.advanceTimersByTimeAsync(50);
    expect(drawn).toEqual([["trávník"]]);
    expect(finished).toBe(true);
  });

  it("když se po krocích kreslit nesmí, počká na všechny shadery", async () => {
    vi.useFakeTimers();
    const { gl } = recorder();
    gl.compileAsync = () => new Promise(() => undefined);
    let finished = false;
    void compileScene(gl, new THREE.Scene(), camera, { target: null, draw: false, isCancelled: running }).then(() => { finished = true; });
    await vi.advanceTimersByTimeAsync(MAX_COMPILE_WAIT_MS * 4);
    expect(finished).toBe(false);
  });

  it("po zavření stránky už nic nekreslí", async () => {
    const { gl, drawn } = recorder();
    await compileScene(gl, new THREE.Scene().add(mesh("trávník", "red")), camera, { target: null, draw: true, isCancelled: () => true });
    expect(drawn).toEqual([]);
  });
});

describe("kreslení jen vybraných předmětů", () => {
  it("nechá světla i potomky schovaných předmětů a po chybě všechno vrátí", () => {
    const light = Object.assign(new THREE.DirectionalLight(), { name: "slunce" });
    const roof = mesh("střecha", "red");
    const flag = mesh("vlajka", "blue");
    roof.add(flag);
    const scene = new THREE.Scene().add(light, roof);
    const { gl, drawn } = recorder();
    drawOnly(gl, scene, camera, [flag]);
    expect(drawn).toEqual([["slunce", "vlajka"]]);
    expect(() => drawOnly({ render: () => { throw new Error("chyba"); } }, scene, camera, [flag])).toThrow("chyba");
    expect(roof.layers.test(camera.layers)).toBe(true);
    expect(flag.frustumCulled).toBe(true);
  });
});

describe("práce po krocích", () => {
  it("krátké kroky slučuje, dlouhé dělá po jednom", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const steps: number[][] = [];
    await inSteps([1, 2, 3, 4, 5, 6, 7, 8, 9], (part) => { steps.push(part); now += part.includes(4) ? 100 : 1; }, running);
    expect(steps).toEqual([[1], [2, 3], [4, 5, 6, 7], [8], [9]]);
  });

  it("efekty obrazu pustí po jednom, s ořezem i bez něj, a vypnutých se nedotkne", async () => {
    const clip = [new THREE.Plane()];
    const { gl } = recorder(clip);
    const passes = [{ enabled: true }, { enabled: false }, { enabled: true }];
    const seen: string[] = [];
    const effects = { passes, render: () => { seen.push(`${gl.clippingPlanes.length}:${passes.map((p) => Number(p.enabled)).join("")}`); } };
    await compileScene(gl, new THREE.Scene(), camera, { target: null, draw: false, effects, isCancelled: running });
    expect(seen).toEqual(["0:100", "0:001", "1:100", "1:001"]);
    expect(passes.map((p) => p.enabled)).toEqual([true, false, true]);
  });
});
