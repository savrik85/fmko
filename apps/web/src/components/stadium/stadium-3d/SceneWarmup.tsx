"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import * as THREE from "three";
import { useThree } from "@react-three/fiber";
import type { EffectComposer } from "postprocessing";
import { compileScene } from "./compile-scene";

/**
 * Kam se scéna kreslí: do mezipaměti efektů obrazu (počítač), nebo rovnou na obrazovku (null). Shadery jsou pro
 * každý z těch cílů jiné, takže kdo je chystá dopředu, musí je chystat pro ten správný.
 */
export const SceneTargetContext = createContext<THREE.WebGLRenderTarget | null>(null);

/** Zástupce mezipaměti efektů: na velikosti nezáleží, shadery se řídí jen tím, že se nekreslí na obrazovku. */
export const createEffectsTarget = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });

/**
 * Připraví grafickou kartu na scénu dřív, než se začne kreslit.
 *
 * První kreslení každého materiálu čeká, až se přeloží jeho shader. Scéna jich má desítky, a když se překládaly až
 * při kreslení, stránka při prvním otevření stadionu na několik vteřin zamrzla. Tady se překládají na pozadí a poprvé
 * se použijí po krocích: plátno mezitím stojí (`frameloop="never"`), stránka reaguje dál. Pak se nakreslí první celý
 * snímek, ještě pod načítáním, a teprve potom se scéna rozběhne.
 *
 * Totéž platí po změně `look` (denní doba, počasí, efekty): jiný počet světel nebo mlha znamená jiné shadery. Na
 * plátně při tom zůstává poslední obraz, takže se smí kreslit jen stranou.
 * Musí být v plátně poslední, aby v tu chvíli byla celá scéna na místě.
 */
export function SceneWarmup({ look, effects, onReady }: {
  look: string;
  effects: RefObject<EffectComposer | null>;
  onReady: (look: string) => void;
}) {
  const get = useThree((s) => s.get);
  const target = useContext(SceneTargetContext);
  /** Poprvé scénu zakrývá načítání, později je na plátně vidět poslední obraz. */
  const covered = useRef(true);
  // Zastavené plátno ještě dokreslí snímek, který měl r3f objednaný z dřívějška, a ten by celou práci udělal naráz.
  useLayoutEffect(() => {
    get().internal.frames = 0;
  }, [look, get]);
  useEffect(() => {
    let cancelled = false;
    const isCancelled = () => cancelled;
    const warm = async () => {
      const { gl, scene, camera } = get();
      await compileScene(gl, scene, camera, {
        target,
        draw: covered.current || target !== null,
        effects: covered.current ? effects.current : null,
        isCancelled,
      });
      if (cancelled) return;
      const state = get();
      state.advance(state.clock.elapsedTime);
    };
    warm()
      // Scéna se rozběhne i bez přípravy: shadery se přeloží až při kreslení, obraz se jen zadrhne.
      .catch((e) => console.warn("stadion: příprava scény selhala:", e))
      .then(() => {
        if (cancelled) return;
        covered.current = false;
        onReady(look);
      });
    return () => {
      cancelled = true;
    };
  }, [look, target, effects, get, onReady]);
  return null;
}
