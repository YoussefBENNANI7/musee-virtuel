import * as THREE from 'three';
import { wallFrame } from './layout';
import type { RoomConfig, SoffitConfig } from './types';

/**
 * Faux plafond : un plafond suspendu qui court le long d'un mur et ne couvre qu'une partie de la salle.
 * Son bord libre dessine une courbe ; sa sous-face porte des spots encastrés. Le reste de la salle garde
 * son plafond haut.
 *
 * Tout se calcule dans le repère du mur : x le long du mur, de gauche à droite quand on le regarde depuis
 * la salle ; la distance au mur, comptée depuis sa surface visible.
 */

export const SOFFIT_DEFAULTS = { drop: 0.6, spots: 1.2 };
/** Les spots encastrés se tiennent à cette distance du mur et du bord libre, au moins. */
const SPOT_MARGIN = 0.45;
/** Rayon de la lampe d'un spot, et de sa collerette. */
export const SPOT_RADIUS = { lamp: 0.045, trim: 0.065 };
/** Pas des sommets le long du mur : le bord en courbe reste lisse. */
const STEP = 0.25;

/** Forme d'un faux plafond dans une salle. */
export interface Soffit {
  config: SoffitConfig;
  /** Longueur visible du mur. */
  length: number;
  /** Hauteur de la sous-face au-dessus du sol. */
  height: number;
  /** Avancée dans la salle à l'abscisse x du mur (de -length / 2 à length / 2). */
  depthAt(x: number): number;
  /** Plus petite et plus grande avancée, et avancée moyenne. */
  min: number;
  max: number;
  mean: number;
}

/** Avancées du bord, de gauche à droite : au moins une. */
const depthsOf = (config: SoffitConfig): number[] => (Array.isArray(config.depth) ? config.depth : [config.depth]);

/**
 * Avancée du bord à la fraction t de la longueur du mur (0 à gauche, 1 à droite). Le bord passe par les
 * avancées données, également réparties, et va de l'une à l'autre en douceur : il arrive à plat sur chacune,
 * et ne dépasse jamais les valeurs qu'il relie.
 */
export function edgeDepth(depths: number[], t: number): number {
  if (depths.length === 1) return depths[0];
  const at = Math.min(1, Math.max(0, t)) * (depths.length - 1);
  const i = Math.min(depths.length - 2, Math.floor(at));
  const f = at - i;
  const ease = f * f * (3 - 2 * f);
  return depths[i] + (depths[i + 1] - depths[i]) * ease;
}

/**
 * Faux plafond d'une salle, ou null. `top` : la hauteur libre sous le plafond de la salle, d'où il descend ;
 * `wallThickness` : l'épaisseur des murs du musée.
 */
export function soffitOf(room: Pick<RoomConfig, 'soffit' | 'size' | 'position'>, top: number, wallThickness: number): Soffit | null {
  const config = room.soffit;
  if (!config) return null;
  const depths = depthsOf(config);
  const length = wallFrame(room as RoomConfig, config.wall, wallThickness / 2).length;
  const depthAt = (x: number) => edgeDepth(depths, x / length + 0.5);
  let sum = 0;
  const steps = 64;
  for (let k = 0; k < steps; k++) sum += depthAt(((k + 0.5) / steps - 0.5) * length);
  return { config, length, height: top - (config.drop ?? SOFFIT_DEFAULTS.drop), depthAt, min: Math.min(...depths), max: Math.max(...depths), mean: sum / steps };
}

/**
 * Coordonnées d'un point du musée dans le repère du mur qui porte le faux plafond : abscisse le long du mur,
 * et distance à sa surface visible.
 */
export function alongWall(room: RoomConfig, soffit: Soffit, wallThickness: number, x: number, z: number): { along: number; out: number } {
  const frame = wallFrame(room, soffit.config.wall, wallThickness / 2);
  const dx = x - frame.center.x;
  const dz = z - frame.center.z;
  return { along: dx * frame.tangent.x + dz * frame.tangent.z, out: dx * frame.normal.x + dz * frame.normal.z };
}

/** Vrai si le point (x, z) du musée se trouve sous le faux plafond de la salle. */
export function underSoffit(room: RoomConfig, soffit: Soffit | null, wallThickness: number, x: number, z: number): boolean {
  if (!soffit) return false;
  const { along, out } = alongWall(room, soffit, wallThickness, x, z);
  return Math.abs(along) <= soffit.length / 2 && out >= 0 && out <= soffit.depthAt(along);
}

/** Abscisses des rangées de sommets le long du mur : régulières, bouts compris. */
function columns(length: number): number[] {
  const n = Math.max(2, Math.ceil(length / STEP));
  return Array.from({ length: n + 1 }, (_, i) => -length / 2 + (length * i) / n);
}

/**
 * Sous-face du faux plafond, dans le plan XY, tournée vers +Z : x le long du mur, y la distance au mur.
 * Prête à recevoir une couleur par sommet, comme les autres surfaces du bâtiment.
 */
export function soffitUnderside(soffit: Soffit): THREE.BufferGeometry {
  const xs = columns(soffit.length);
  // Rangées plus serrées près du mur et du bord, où la lumière varie vite.
  const rows = [0, 0.06, 0.18, 0.38, 0.62, 0.82, 0.94, 1];
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (const x of xs) {
    const depth = soffit.depthAt(x);
    for (const f of rows) {
      position.push(x, f * depth, 0);
      uv.push(x / soffit.length + 0.5, (f * depth) / soffit.max);
    }
  }
  const n = rows.length;
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < n - 1; j++) {
      const p = i * n + j;
      index.push(p, p + n, p + 1, p + 1, p + n, p + n + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(position.length).fill(1), 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Retombée du faux plafond : la bande verticale qui suit son bord libre, de la sous-face (y = 0) jusqu'à
 * `rise` mètres plus haut. Repère du mur : x le long du mur, z vers la salle. Chaque sommet porte la
 * direction vers laquelle la bande est tournée, pour recevoir la lumière de la salle.
 */
export function soffitFascia(soffit: Soffit, rise: number): THREE.BufferGeometry {
  const xs = columns(soffit.length);
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  const dx = 0.01;
  xs.forEach((x, i) => {
    const depth = soffit.depthAt(x);
    // La bande regarde vers la salle, perpendiculairement au bord.
    const slope = (soffit.depthAt(Math.min(soffit.length / 2, x + dx)) - soffit.depthAt(Math.max(-soffit.length / 2, x - dx))) / (2 * dx);
    const len = Math.hypot(slope, 1);
    for (const y of [0, rise]) {
      position.push(x, y, depth);
      normal.push(-slope / len, 0, 1 / len);
    }
    if (i < xs.length - 1) {
      const p = i * 2;
      index.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(position.length).fill(1), 3));
  geometry.setIndex(index);
  return geometry;
}

/**
 * Places des spots encastrés, dans le repère du mur : [abscisse, distance au mur]. Ils forment des rangées
 * parallèles au mur, espacées de `spacing` mètres, et s'arrêtent avant le bord libre.
 */
export function soffitSpots(soffit: Soffit): [number, number][] {
  const spacing = soffit.config.spots ?? SOFFIT_DEFAULTS.spots;
  if (!(spacing > 0)) return [];
  const out: [number, number][] = [];
  const count = Math.max(1, Math.round(soffit.length / spacing));
  const step = soffit.length / count;
  for (let i = 0; i < count; i++) {
    const x = -soffit.length / 2 + step * (i + 0.5);
    const depth = soffit.depthAt(x);
    // Une avancée trop étroite pour deux marges ne reçoit pas de spot.
    for (let distance = Math.max(SPOT_MARGIN, spacing / 2); distance <= depth - SPOT_MARGIN; distance += spacing) out.push([x, distance]);
  }
  return out;
}

/** Disques posés à plat aux places données, dans le plan XY, tournés vers +Z : les lampes, ou leurs collerettes. */
export function discs(places: [number, number][], radius: number, segments = 20): THREE.BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  places.forEach(([cx, cy], k) => {
    const base = k * (segments + 1);
    position.push(cx, cy, 0);
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      position.push(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, 0);
      index.push(base, base + 1 + s, base + 1 + ((s + 1) % segments));
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  return geometry;
}
