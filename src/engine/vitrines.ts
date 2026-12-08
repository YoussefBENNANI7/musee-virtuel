import * as THREE from 'three';
import { litColor, type ArtworkContext, type PlacedArtwork } from './artworks';
import { objectLight, type Decor } from './decors';
import { groundShadow } from './furniture';
import { coinGeometry, mirrorOutline, readCoinPhoto, regularOutline } from './monnaie';
import { lightBeam } from './rotonde';
import { reliefTexture } from './relief';
import { poolTexture } from './textures';
import type { CoinMetal, RoomConfig, SculptureConfig, VitrineConfig } from './types';

/**
 * Vitrine à pièces de monnaie : un socle, un plateau, une cloche de verre, et jusqu'à cinq cubes
 * noirs de hauteurs différentes. Chaque pièce est une œuvre à part entière : on clique dessus pour
 * ouvrir sa fiche, et on l'examine seule sous tous les angles.
 */
export const VITRINE = { side: 0.66, plinth: 0.92, glass: 0.6 };
/** Titre lettré sur la face avant du socle : hauteur de son centre, hauteur de ligne, couleur de laiton. */
export const VITRINE_TITLE = { y: 0.66, height: 0.05, color: '#c9a45a' };
/** Rayon au sol que le visiteur contourne. */
export const VITRINE_RADIUS = VITRINE.side * 0.71 + 0.22;
/** Places des pièces sur le plateau : position, côté et hauteur du cube. La face avant de la vitrine regarde le centre de la salle. */
export const SLOTS = [
  { x: 0, z: -0.03, side: 0.2, height: 0.3 },
  { x: -0.2, z: 0.17, side: 0.18, height: 0.13 },
  { x: 0.2, z: 0.17, side: 0.18, height: 0.13 },
  { x: -0.21, z: -0.2, side: 0.18, height: 0.2 },
  { x: 0.21, z: -0.2, side: 0.18, height: 0.2 },
];
const METALS: Record<CoinMetal, { color: string; roughness: number }> = {
  gold: { color: '#e3b34a', roughness: 0.32 },
  silver: { color: '#d2d2cc', roughness: 0.38 },
  bronze: { color: '#9a6a38', roughness: 0.45 },
};
/**
 * Relief d'une face de pièce : part de métal qui reflète la salle, vigueur du relief déduit de la photo, force des
 * reflets. La photo garde toutes ses couleurs ; les reflets s'y ajoutent, discrets : plus forts, ils la délavent
 * et la pièce prend l'air d'un papier d'aluminium froissé (essais du 21 novembre 2026).
 */
const RELIEF = { metal: 0.22, depth: 0.8, glints: 0.4 };
/**
 * Tranche d'une pièce dont la photo est détourée : part de la teinte de la photo qu'elle montre d'elle-même, part de
 * métal qui reflète la salle, force de ces reflets. `roughness` : grain ajouté à celui du métal, pour toutes les pièces.
 */
const EDGE = { glow: 0.6, metal: 0.4, glints: 0.7, roughness: 0.12 };
/** Inclinaison des pièces vers le visiteur, en radians : couchées à plat, on ne les verrait pas. */
const TILT = 0.5;
/** Grossissement des pièces dans leur vitrine : 1 = taille réelle, choix du porteur (18 novembre 2026). */
const DISPLAY_SCALE = 1;
const noRaycast = () => {};

/** Construit la vitrine vide. `beamTop` : hauteur d'où tombe son faisceau de lumière, ou 0 pour aucun. */
/** Part de lumière que le verre renvoie : vu de face, puis vu en biais. */
export const GLASS = { face: 0.07, grazing: 0.55 };

/**
 * Verre d'une cloche : presque invisible vu de face, il renvoie de plus en plus la salle à mesure que le regard
 * devient rasant, comme un vrai verre. Sans environnement à refléter, il garde sa transparence uniforme.
 */
export function glassMaterial(env: THREE.Texture | null): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: '#cfe8e2', transparent: true, opacity: GLASS.face, roughness: 0.05, depthWrite: false, envMap: env, envMapIntensity: 0.9 });
  if (!env) return material;
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      float rasant = pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normal)), 0.0, 1.0), 3.0);
      diffuseColor.a = mix(${GLASS.face.toFixed(3)}, ${GLASS.grazing.toFixed(3)}, rasant);
      #include <opaque_fragment>`,
    );
  };
  material.customProgramCacheKey = () => 'verre-de-vitrine';
  return material;
}

export function buildVitrine(cfg: VitrineConfig, room: RoomConfig, decor: Decor, beamTop = 0, env: THREE.Texture | null = null): THREE.Group {
  const group = new THREE.Group();
  group.position.set(room.position[0] + cfg.position[0], 0, room.position[1] + cfg.position[1]);
  // La face avant regarde le centre de la salle ; une vitrine placée au centre regarde le sud.
  if (Math.hypot(cfg.position[0], cfg.position[1]) > 0.01) group.rotation.y = Math.atan2(-cfg.position[0], -cfg.position[1]);
  const { side, plinth, glass } = VITRINE;
  const body = new THREE.Mesh(new THREE.BoxGeometry(side, plinth, side), new THREE.MeshStandardMaterial({ color: litColor(decor.colors.plinth, decor), roughness: 0.85 }));
  body.position.y = plinth / 2;
  const tray = new THREE.Mesh(new THREE.BoxGeometry(side + 0.03, 0.025, side + 0.03), new THREE.MeshStandardMaterial({ color: litColor('#0c0b0a', decor), roughness: 0.9 }));
  tray.position.y = plinth + 0.0125;
  // Cloche de verre : presque invisible, on la devine à ses arêtes.
  const box = new THREE.BoxGeometry(side - 0.02, glass, side - 0.02);
  const pane = new THREE.Mesh(box, glassMaterial(env));
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: '#a9d6cb', transparent: true, opacity: 0.45 * objectLight(decor) + 0.2 }));
  pane.position.y = edges.position.y = plinth + 0.025 + glass / 2;
  pane.raycast = noRaycast;
  edges.raycast = noRaycast;
  // Lumière concentrée sur le plateau, et faisceau qui tombe de la coupole.
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(side * 1.7, side * 1.7),
    new THREE.MeshBasicMaterial({ map: poolTexture(), color: '#ffe2b0', opacity: 0.5, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  );
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = plinth + 0.027;
  pool.raycast = noRaycast;
  group.add(body, tray, pane, edges, pool, groundShadow(side, side));
  if (beamTop > plinth + 1) group.add(lightBeam(plinth + 0.03, beamTop, side * 0.62));
  return group;
}

/** Pose une pièce dans sa vitrine, sur son cube. `holder` : la vitrine construite par `buildVitrine`. */
export function placeCoin(cfg: SculptureConfig, room: RoomConfig, holder: THREE.Group, ctx: ArtworkContext): PlacedArtwork {
  const model = cfg.model as { coin: string; coinBack?: string; metal: CoinMetal; square?: boolean };
  const decor = ctx.decor(room.id);
  const slot = SLOTS[cfg.vitrine!.slot] ?? SLOTS[0];
  const top = VITRINE.plinth + 0.025 + slot.height;
  const radius = (cfg.height / 2) * DISPLAY_SCALE;
  const art = new THREE.Group();
  holder.add(art);

  const cube = new THREE.Mesh(new THREE.BoxGeometry(slot.side, slot.height, slot.side), new THREE.MeshStandardMaterial({ color: litColor('#111010', decor), roughness: 0.92 }));
  cube.position.set(slot.x, top - slot.height / 2, slot.z);
  const card = new THREE.Mesh(new THREE.PlaneGeometry(slot.side * 0.82, slot.side * 0.41), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }));
  card.position.set(slot.x, top - Math.min(slot.height / 2, 0.08), slot.z + slot.side / 2 + 0.001);

  // La pièce : un disque de métal, sa face photographiée, relevée vers le visiteur sur le bord du cube.
  const metal = METALS[model.metal] ?? METALS.bronze;
  // Une pièce reste en pleine lumière, même dans une salle tamisée : c'est elle qu'on vient voir.
  const light = Math.min(1, 0.55 + 0.45 * objectLight(decor));
  const edgeMaterial = new THREE.MeshStandardMaterial({ color: new THREE.Color(metal.color).multiplyScalar(light * 0.7), metalness: 0.9, roughness: metal.roughness + EDGE.roughness, envMap: ctx.env, envMapIntensity: 1.1 });
  // Une face est montrée dans les couleurs de sa photo, comme un tableau : la photo est sa propre lumière, que l'éclairage
  // de la salle ne change pas. En attendant l'image, elle a la teinte du métal.
  const faceMaterial = () =>
    new THREE.MeshStandardMaterial({ color: '#000000', emissive: new THREE.Color(metal.color).multiplyScalar(0.8), metalness: 1, roughness: 0.36, envMap: ctx.env, envMapIntensity: 0, toneMapped: false });
  /**
   * Habille une face de sa photo. Sur un appareil qui le permet, s'y ajoute un relief déduit de la photo : de fins
   * reflets de métal, qui bougent quand le visiteur tourne autour de la pièce.
   */
  const dress = (material: THREE.MeshStandardMaterial, texture: THREE.Texture, side: 'front' | 'back') => {
    // Une photo détourée donne à la pièce sa vraie silhouette, et à sa tranche la teinte de son métal.
    const photo = readCoinPhoto(texture.image as CanvasImageSource);
    if (photo.outline) {
      outlines[side] = photo.outline;
      shape();
    }
    if (photo.tint && (side === 'front' || !outlines.front)) {
      // Comme la face, la tranche est d'abord sa propre lumière, dans la teinte de la photo ; les reflets de la salle s'y ajoutent.
      edgeMaterial.emissive.setRGB(...photo.tint, THREE.SRGBColorSpace).multiplyScalar(EDGE.glow);
      edgeMaterial.color.setRGB(...photo.tint, THREE.SRGBColorSpace).multiplyScalar(EDGE.metal);
      edgeMaterial.envMapIntensity = EDGE.glints;
      edgeMaterial.toneMapped = false;
      edgeMaterial.needsUpdate = true;
    }
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = ctx.quality.anisotropy;
    material.emissiveMap = texture;
    material.emissive.set('#ffffff');
    if (!ctx.quality.lightModels) {
      // Le métal reflète la salle à la mesure de la photo : les creux sombres de la patine restent sombres.
      material.map = texture;
      material.color.set(metal.color).multiplyScalar(RELIEF.metal);
      material.normalMap = reliefTexture(texture.image as CanvasImageSource);
      material.normalScale.setScalar(RELIEF.depth);
      material.envMapIntensity = RELIEF.glints;
    }
    material.needsUpdate = true;
  };
  const front = faceMaterial();
  const backMaterial = model.coinBack ? faceMaterial() : null;
  // L'or se frappe en flans minces ; l'argent et le bronze sont plus épais.
  const thickness = Math.max(0.001, radius * (model.metal === 'gold' ? 0.085 : 0.105));
  const coin = new THREE.Group();
  // La tranche, la face exposée, l'autre face : sans photo du revers, celle-ci est de métal nu.
  const rim = new THREE.Mesh(undefined, edgeMaterial);
  const face = new THREE.Mesh(undefined, front);
  const back = new THREE.Mesh(undefined, backMaterial ?? edgeMaterial);
  // Le contour de chaque face : lu sur sa photo quand elle est détourée ; d'ici là, un disque, ou un carré pour un qirat.
  const outlines: { front: Float32Array | null; back: Float32Array | null } = { front: null, back: null };
  const shape = () => {
    const ahead = outlines.front ?? (outlines.back ? mirrorOutline(outlines.back) : regularOutline(Boolean(model.square)));
    const geometry = coinGeometry(ahead, outlines.back ?? mirrorOutline(ahead), radius, thickness);
    for (const [mesh, part] of [[rim, geometry.rim], [face, geometry.face], [back, geometry.back]] as const) {
      mesh.geometry.dispose();
      mesh.geometry = part;
    }
  };
  shape();
  coin.add(rim, face, back);
  coin.rotation.x = -TILT;
  coin.position.set(slot.x, top + radius * Math.cos(TILT) + 0.002, slot.z + 0.02);
  art.add(cube, card, coin);

  holder.updateMatrixWorld(true);
  const center = coin.getWorldPosition(new THREE.Vector3());
  const placed: PlacedArtwork = {
    config: cfg,
    room,
    center,
    span: cfg.height * 1.6,
    depth: VITRINE.side / 2,
    closest: 0.4,
    label: card,
    ready: false,
    obstacle: { x: holder.position.x, z: holder.position.z, r: VITRINE_RADIUS },
    shape: coin,
  };
  new THREE.TextureLoader().load(
    new URL(model.coin, ctx.base).href,
    (texture) => {
      dress(front, texture, 'front');
      placed.ready = true;
      ctx.onLoad();
    },
    undefined,
    () => console.error(`[musée] image de pièce introuvable : ${model.coin}`),
  );
  if (backMaterial && model.coinBack) {
    new THREE.TextureLoader().load(
      new URL(model.coinBack, ctx.base).href,
      (texture) => {
        dress(backMaterial, texture, 'back');
        ctx.onLoad();
      },
      undefined,
      () => console.error(`[musée] image du revers introuvable : ${model.coinBack}`),
    );
  }
  art.userData.artwork = placed;
  return placed;
}
