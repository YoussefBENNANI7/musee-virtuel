import type { MuseumConfig } from './types';

/**
 * Ouverture de la visite, comme le premier plan d'un film : derrière l'écran d'accueil, la caméra suit le
 * trajet que le musée lui donne (`welcome`), en partant doucement et en se posant sur son dernier plan.
 * Quand le visiteur entre, elle le rejoint en douceur à son point de départ, d'où la visite commence.
 */

/** Une pose de caméra : position en mètres (repère du musée), regard en radians, champ vertical en degrés. */
export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  fov: number;
}

/** Champ vertical d'un plan quand le musée n'en donne pas, pour un écran 16:10 : celui d'un objectif de cinéma. */
export const WELCOME_FOV = 50;
/** Proportions de l'écran pour lequel le champ d'un plan est donné. */
const REFERENCE_ASPECT = 1.6;
/** Durée du trajet d'un plan au suivant, quand le musée ne la donne pas (secondes). */
export const SHOT_SECONDS = 30;
/** Trajet vers le point de départ : à cette allure (m/s), mais jamais moins de `min` ni plus de `max` secondes. */
export const FLIGHT = { speed: 2.2, min: 2.5, max: 6 };

/** Allure d'un mouvement de caméra, de 0 à 1 : il part doucement, file, puis se pose sans à-coup. */
export function smooth(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/** L'angle b, ramené à moins d'un demi-tour de a : pour tourner par le plus court chemin. */
export function nearestAngle(a: number, b: number): number {
  return a + Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

/** Pose d'une caméra placée en `from` et qui regarde le point `to`. */
export function lookAt(from: readonly number[], to: readonly number[], fov: number): Pose {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  return { x: from[0], y: from[1], z: from[2], yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), fov };
}

/** Entre deux poses, à la fraction t (de 0 à 1) : la position en ligne droite, le regard par le plus court chemin. */
export function mix(a: Pose, b: Pose, t: number): Pose {
  const yaw = nearestAngle(a.yaw, b.yaw);
  const at = (u: number, v: number) => u + (v - u) * t;
  return { x: at(a.x, b.x), y: at(a.y, b.y), z: at(a.z, b.z), yaw: at(a.yaw, yaw), pitch: at(a.pitch, b.pitch), fov: at(a.fov, b.fov) };
}

export interface Opening {
  /** Poses successives de la caméra, et l'instant (en secondes) où elle atteint chacune. */
  poses: Pose[];
  times: number[];
  /** Durée du trajet entier : passé ce temps, la caméra se tient sur la dernière pose. */
  duration: number;
}

/**
 * Le plan d'ouverture d'un musée, en poses du repère du musée (les plans sont donnés depuis le centre
 * de la salle de l'accueil) ; null s'il n'en a pas, ou si sa salle n'existe pas.
 */
export function openingOf(museum: Pick<MuseumConfig, 'welcome' | 'rooms'>): Opening | null {
  const cfg = museum.welcome;
  const room = cfg && museum.rooms.find((r) => r.id === cfg.room);
  const camera = cfg?.camera;
  if (!room || !Array.isArray(camera) || !camera.length) return null;
  const [ox, oz] = room.position;
  const poses = camera.map((shot) =>
    lookAt([ox + shot.position[0], shot.position[1], oz + shot.position[2]], [ox + shot.look[0], shot.look[1], oz + shot.look[2]], shot.fov ?? WELCOME_FOV),
  );
  // Chaque regard est pris au plus près du précédent : la caméra ne fait jamais de tour sur elle-même.
  for (let i = 1; i < poses.length; i++) poses[i].yaw = nearestAngle(poses[i - 1].yaw, poses[i].yaw);
  const times = [0];
  for (let i = 1; i < poses.length; i++) times.push(times[i - 1] + (camera[i].seconds ?? SHOT_SECONDS));
  return { poses, times, duration: times[times.length - 1] };
}

/**
 * Pose de la caméra `seconds` secondes après le début de l'ouverture. Le trajet entier suit l'allure
 * `smooth` : la caméra part doucement du premier plan, passe par les suivants sans s'y arrêter, et se
 * pose sur le dernier, où elle reste.
 */
export function openingPose(opening: Opening, seconds: number): Pose {
  const { poses, times, duration } = opening;
  if (poses.length === 1 || !(duration > 0)) return { ...poses[poses.length - 1] };
  const time = smooth(seconds / duration) * duration;
  let i = 1;
  while (i < times.length - 1 && times[i] < time) i++;
  const span = times[i] - times[i - 1];
  return mix(poses[i - 1], poses[i], span > 0 ? Math.min(1, (time - times[i - 1]) / span) : 1);
}

/**
 * Adresse du film d'ouverture d'un musée (`base` : l'adresse de son dossier), ou null s'il n'en a pas.
 * Sur un petit écran, sa version légère, s'il en a une.
 */
export function filmOf(museum: Pick<MuseumConfig, 'welcome'>, base: string, small: boolean): string | null {
  const video = museum.welcome?.video;
  if (!video?.src) return null;
  return new URL(small && video.small ? video.small : video.src, base).href;
}

/** Durée (secondes) du trajet de la caméra vers le départ, selon la distance à parcourir et l'angle dont elle tourne. */
export function flightSeconds(from: Pose, to: Pose): number {
  const distance = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  const turn = Math.abs(nearestAngle(from.yaw, to.yaw) - from.yaw) + Math.abs(to.pitch - from.pitch);
  return Math.min(FLIGHT.max, Math.max(FLIGHT.min, distance / FLIGHT.speed, turn * 1.6));
}

/**
 * Champ vertical (degrés) qui montre, sur un écran de proportions `aspect` (largeur / hauteur), la même
 * largeur de scène qu'un champ `fov` sur un écran 16:10 : un plan garde son cadrage d'un écran à l'autre.
 * Il ne dépasse jamais `widest`, le champ de la visite sur cet écran : sur un téléphone tenu en hauteur,
 * le plan se resserre plutôt que de se déformer.
 */
export function fitFov(fov: number, aspect: number, widest: number): number {
  const half = Math.tan((fov * Math.PI) / 360) * REFERENCE_ASPECT;
  return Math.min(widest, (Math.atan(half / Math.max(0.1, aspect)) * 360) / Math.PI);
}
