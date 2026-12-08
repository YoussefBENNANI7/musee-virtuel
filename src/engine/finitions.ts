import * as THREE from 'three';
import { BloomEffect, EffectComposer, EffectPass, RenderPass, VignetteEffect } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

/**
 * Finitions de l'image, sur ordinateur : l'image du musée est d'abord dessinée à part, puis retouchée
 * avant d'arriver à l'écran, comme une photographie au tirage.
 *
 * - Ombres de contact : un léger assombrissement là où deux surfaces se touchent (un cadre contre son mur,
 *   un socle sur le sol, les pieds d'un banc). La lumière précalculée des salles ne couvre pas ces objets.
 * - Halo : les sources de lumière (spots, lanternes, verrière) rayonnent un peu autour d'elles.
 * - Coins assombris : le regard est ramené vers le centre de l'image, comme par un objectif.
 *
 * Ces retouches demandent une carte graphique. Elles sont réservées au niveau de qualité le plus élevé,
 * coupées sur un ordinateur qui dessine la 3D avec son processeur, et jamais utilisées dans le casque.
 * `?finitions=0` dans l'adresse les coupe, pour comparer ; `?finitions=1` les force.
 */
export interface Finitions {
  /** Dessine l'image retouchée. */
  render(): void;
  /** À appeler quand la taille de l'image ou sa définition change. */
  resize(width: number, height: number): void;
  /** Libère la mémoire de la carte graphique. */
  dispose(): void;
}

/** Réglages des retouches : une seule place pour les ajuster. */
export const REGLAGES = {
  /** Portée des ombres de contact, en mètres : courte, pour ne pas doubler les ombres de la lumière précalculée. */
  ombreRayon: 0.28,
  ombreForce: 2.2,
  /** Clarté à partir de laquelle une surface rayonne (1 = blanc pur), et force du halo. */
  haloSeuil: 0.96,
  haloForce: 0.28,
  /** Coins de l'image : où l'assombrissement commence, et jusqu'où il va. */
  coinsDepart: 0.32,
  coinsForce: 0.3,
};

/** Nom de la carte graphique, quand le navigateur le communique. */
export function rendererName(renderer: THREE.WebGLRenderer): string {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
}

export function createFinitions(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Finitions {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const composer = new EffectComposer(renderer, {
    // Demi-précision flottante : les lumières fortes gardent leur éclat jusqu'au halo.
    frameBufferType: THREE.HalfFloatType,
    // Le lissage des contours se fait sur l'image dessinée à part.
    multisampling: Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number),
  });

  // Chaque matière du musée décide si la correction des tons s'applique à elle : les murs et les sols,
  // peints à leur couleur exacte, y échappent ; les objets éclairés la reçoivent. Three.js n'applique cette
  // règle qu'à l'écran ou dans un casque. L'image dessinée à part se présente donc comme celle d'un casque,
  // en couleurs linéaires : les matières gardent exactement le rendu qu'elles ont sans les finitions.
  for (const buffer of [composer.inputBuffer, composer.outputBuffer]) {
    (buffer as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    buffer.texture.colorSpace = THREE.LinearSRGBColorSpace;
  }

  composer.addPass(new RenderPass(scene, camera));

  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const ombres = new N8AOPostPass(scene, camera, size.x, size.y);
  ombres.configuration.aoRadius = REGLAGES.ombreRayon;
  ombres.configuration.distanceFalloff = 1;
  ombres.configuration.intensity = REGLAGES.ombreForce;
  ombres.configuration.color = new THREE.Color('#1a140d');
  // Moitié de la définition : une ombre douce n'a pas besoin de plus, et coûte quatre fois moins.
  ombres.configuration.halfRes = true;
  ombres.setQualityMode('Medium');
  composer.addPass(ombres);

  const halo = new BloomEffect({ mipmapBlur: true, luminanceThreshold: REGLAGES.haloSeuil, luminanceSmoothing: 0.08, intensity: REGLAGES.haloForce, radius: 0.7 });
  const coins = new VignetteEffect({ offset: REGLAGES.coinsDepart, darkness: REGLAGES.coinsForce });
  composer.addPass(new EffectPass(camera, halo, coins));

  return {
    render() {
      // L'image dessinée à part gère elle-même son effacement ; le casque et les vignettes, qui dessinent
      // directement à l'écran, retrouvent ensuite le réglage d'origine.
      renderer.autoClear = false;
      composer.render();
      renderer.autoClear = true;
    },
    resize(width, height) {
      composer.setSize(width, height, false);
    },
    dispose() {
      composer.dispose();
    },
  };
}
