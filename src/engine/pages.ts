import * as THREE from 'three';
import { clearHeight, objectLight, type Decor } from './decors';
import { rotundaShape } from './rotonde';
import type { FlyingPagesConfig, RoomConfig } from './types';

/**
 * Pages qui s'envolent : des feuilles imprimées, pliées comme une page qu'on tourne, suspendues à des fils au-dessus
 * d'un point de la salle (un grand livre ouvert). Elles montent en traînée en s'en éloignant, comme emportées par le vent.
 */

/** Format d'une feuille, en mètres : à l'italienne, comme les pages du grand livre de l'exposition, en plus petit. */
export const PAGE = { width: 0.8, height: 0.56 };
export const PAGES_DEFAULT_COUNT = 9;
/** La plus basse passe au-dessus de la tête du visiteur ; la plus haute monte de `RISE` mètres de plus. */
const LOWEST = 2.15;
const RISE = 2.0;
/** Les feuilles s'éloignent du point d'envol de `REACH` mètres, dans la direction donnée. */
const REACH = 2.9;

export interface PagePlace {
  /** Position du centre de la feuille, depuis le point d'envol : x, hauteur au-dessus du sol, z. */
  x: number;
  y: number;
  z: number;
  /** Orientation de la feuille couchée : cap (autour de la verticale), bascule vers le visiteur, inclinaison (radians). */
  turn: number;
  tilt: number;
  roll: number;
  /** Pli : la part de la feuille qui reste à plat (de -1 à 1, depuis un bord), et l'angle dont se relève le reste. */
  fold: number;
  lift: number;
  /** Côté qui se relève : 1 à droite, -1 à gauche. */
  side: 1 | -1;
}

/**
 * Places des feuilles : une traînée qui part au-dessus du livre et monte en s'en éloignant, dans la direction
 * `direction` (degrés, 0 = nord, 90 = est), comme si le vent les emportait. Toujours les mêmes.
 */
export function pagePlaces(count: number, direction = 90): PagePlace[] {
  const heading = (direction * Math.PI) / 180;
  // Vers le nord, z diminue ; vers l'est, x augmente.
  const ahead = { x: Math.sin(heading), z: -Math.cos(heading) };
  const across = { x: -ahead.z, z: ahead.x };
  return Array.from({ length: count }, (_, i) => {
    const t = count > 1 ? i / (count - 1) : 0;
    // Un léger désordre, figé : chaque feuille a son mouvement propre.
    const a = Math.sin(i * 12.9898 + 1.3);
    const b = Math.cos(i * 7.31 + 0.4);
    const along = 0.15 + REACH * t + a * 0.12;
    // La traînée s'élargit en montant, de part et d'autre de sa ligne.
    const side = (i % 2 ? 1 : -1) * (0.12 + 0.35 * t) + b * 0.1;
    return {
      x: ahead.x * along + across.x * side,
      y: LOWEST + RISE * t ** 0.85 + a * 0.1,
      z: ahead.z * along + across.z * side,
      // La feuille a sa largeur dans le sens du vent, et bascule vers le côté droit de la traînée : vue depuis l'endroit
      // d'où le vent l'emporte vers la droite, elle montre sa face, comme sur le mur de l'exposition.
      turn: Math.PI / 2 - heading + a * 0.35,
      tilt: 0.7 + 0.2 * b,
      roll: a * 0.25,
      fold: -0.15 + 0.25 * b,
      lift: 0.9 + 0.45 * Math.abs(a),
      side: i % 3 === 1 ? -1 : 1,
    };
  });
}

/**
 * Feuille pliée, dans le plan XY, tournée vers +Z : à plat d'un bord jusqu'à `fold` (de -1 à 1 sur sa largeur),
 * puis relevée en s'arrondissant, jusqu'à faire l'angle `lift` (radians) au bord opposé, comme une page qu'on tourne.
 * `side` : -1 pour que ce soit le bord gauche qui se relève.
 */
export function pageGeometry(fold: number, lift: number, side: 1 | -1 = 1): THREE.BufferGeometry {
  const half = PAGE.width / 2;
  const geometry = new THREE.PlaneGeometry(PAGE.width, PAGE.height, 28, 2);
  const pos = geometry.attributes.position;
  const start = fold * half;
  const length = half - start;
  const radius = length / Math.max(0.01, lift);
  for (let k = 0; k < pos.count; k++) {
    const x = side * pos.getX(k);
    if (x <= start) continue;
    const angle = (x - start) / radius;
    pos.setX(k, side * (start + radius * Math.sin(angle)));
    pos.setZ(k, radius * (1 - Math.cos(angle)));
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Hauteur du plafond au-dessus d'un point de la salle (repère de la salle) : sous une coupole, elle suit sa courbe. */
export function ceilingAbove(room: RoomConfig, decor: Pick<Decor, 'ceiling'>, x: number, z: number): number {
  const shape = rotundaShape(room);
  if (!shape) return clearHeight(room, decor);
  const rise = Math.min(room.size[1] - shape.wallHeight - 0.25, shape.radius * 0.4);
  const r = Math.min(1, Math.hypot(room.position[0] + x - shape.cx, room.position[1] + z - shape.cz) / shape.radius);
  return shape.wallHeight + rise * Math.sqrt(1 - r * r);
}

/** Recto imprimé d'une feuille : un titre, des lignes de texte et, si elle est donnée, une photographie. */
function printPage(index: number, photo?: CanvasImageSource): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 512;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#f7f4ec';
  g.fillRect(0, 0, 384, 512);
  // Filet d'en-tête et titre.
  g.fillStyle = '#b8ab90';
  g.fillRect(28, 30, 328, 2);
  g.fillStyle = '#3a3530';
  g.fillRect(28, 50, 150 + ((index * 41) % 120), 16);
  // La photographie, en haut ou en bas selon la feuille.
  const photoTop = index % 2 ? 84 : 290;
  if (photo) {
    const w = (photo as HTMLImageElement).width || 1;
    const h = (photo as HTMLImageElement).height || 1;
    // Recadrée pour remplir son cadre, sans être déformée.
    const scale = Math.max(328 / w, 180 / h);
    const sw = 328 / scale;
    const sh = 180 / scale;
    g.drawImage(photo, (w - sw) / 2, (h - sh) / 2, sw, sh, 28, photoTop, 328, 180);
  } else {
    g.fillStyle = '#d9d2c3';
    g.fillRect(28, photoTop, 328, 180);
  }
  // Lignes de texte, de longueurs variées.
  g.fillStyle = '#8f877b';
  const textTop = index % 2 ? 290 : 84;
  for (let line = 0; line < 13; line++) {
    const width = line % 6 === 5 ? 120 + ((index * 29 + line * 17) % 140) : 300 + ((index + line) % 3) * 9;
    g.fillRect(28, textTop + line * 14, width, 5);
  }
  return canvas;
}

/**
 * Construit les pages qui s'envolent. `base` : adresse du dossier du musée ; `onLoad` : appelé quand une
 * photographie est chargée.
 */
export function buildFlyingPages(cfg: FlyingPagesConfig, room: RoomConfig, decor: Decor, base: string, onLoad: () => void): THREE.Group {
  const group = new THREE.Group();
  group.position.set(room.position[0] + cfg.position[0], 0, room.position[1] + cfg.position[1]);
  group.name = 'pages-volantes';
  const level = Math.min(1, 0.45 + 0.55 * objectLight(decor));
  const paper = new THREE.Color('#ffffff').multiplyScalar(level);
  const wire = new THREE.MeshBasicMaterial({ color: '#8d8a84', toneMapped: false });
  const images = cfg.images ?? [];
  const places = pagePlaces(cfg.count ?? PAGES_DEFAULT_COUNT, cfg.direction ?? 90);
  /** Une face de la feuille, imprimée ; `mirror` remet à l'endroit l'impression d'un verso, vu par-derrière. */
  const face = (print: number, image: string | null, side: THREE.Side, mirror: boolean) => {
    const texture = new THREE.CanvasTexture(printPage(print));
    texture.colorSpace = THREE.SRGBColorSpace;
    if (mirror) {
      texture.wrapS = THREE.RepeatWrapping;
      texture.repeat.x = -1;
    }
    if (image) {
      new THREE.ImageLoader().load(new URL(image, base).href, (photo) => {
        texture.image = printPage(print, photo);
        texture.needsUpdate = true;
        onLoad();
      });
    }
    return new THREE.MeshBasicMaterial({ map: texture, color: side === THREE.BackSide ? paper.clone().multiplyScalar(0.94) : paper, side, toneMapped: false });
  };
  const imageFor = (k: number) => (images.length ? images[k % images.length] : null);
  places.forEach((place, i) => {
    // Une feuille est imprimée des deux côtés : le verso porte une autre page, une autre photographie.
    const front = face(i, imageFor(i), THREE.FrontSide, false);
    const back = face(i + 1, imageFor(i + places.length), THREE.BackSide, true);
    const geometry = pageGeometry(place.fold, place.lift, place.side);
    const sheet = new THREE.Group();
    sheet.add(new THREE.Mesh(geometry, front), new THREE.Mesh(geometry, back));
    sheet.position.set(place.x, place.y, place.z);
    // Couchée, face imprimée vers le haut, un peu basculée vers le visiteur : le pli relève un de ses côtés.
    sheet.rotation.set(-Math.PI / 2 + place.tilt, place.turn, place.roll, 'YXZ');
    // Le fil part de la feuille et monte jusqu'au plafond.
    const top = ceilingAbove(room, decor, cfg.position[0] + place.x, cfg.position[1] + place.z);
    const from = place.y + 0.05;
    const thread = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, Math.max(0.1, top - from), 4), wire);
    thread.position.set(place.x, (top + from) / 2, place.z);
    group.add(sheet, thread);
  });
  group.traverse((node) => {
    node.raycast = () => {};
  });
  return group;
}
