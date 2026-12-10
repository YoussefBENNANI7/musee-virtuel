import { roomRect, wallFrame } from '../engine/layout';
import { rotundaShape } from '../engine/rotonde';
import type { MuseumConfig, RoomConfig, WallId } from '../engine/types';
import { shapeOf } from './salles';

/*
 * Plan de l'onglet Salles, vu de dessus, nord en haut. On y choisit une salle d'un clic ; ses portes
 * sont des ouvertures dans les murs ; des boutons « + » ajoutent une salle contre l'un de ses murs.
 * Le dessin est en mètres : le navigateur le met à l'échelle de la place disponible.
 */

const NS = 'http://www.w3.org/2000/svg';
function draw<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  parent?.append(node);
  return node;
}

/** Un nombre de mètres à la française, sans zéro inutile : « 12 », « 4,2 ». */
export const num = (value: number) => String(Math.round(value * 100) / 100).replace('.', ',');

/** Bouton « + » : une salle peut s'ajouter contre ce mur de la salle choisie. */
export interface AddHandle {
  wall: WallId;
  /** Point du plan où poser le bouton : dans l'emprise de la future salle, près du mur. */
  at: [number, number];
  label: string;
  run(): void;
}

export interface PlanOptions {
  /** Salle mise en valeur. */
  selected: string;
  /** Nom d'une salle tel qu'il s'affiche. */
  name(room: RoomConfig): string;
  onSelect(id: string): void;
  add?: AddHandle[];
}

/**
 * Déclenche une action au clic, au toucher ou au clavier. Elle part dès que le doigt (ou le bouton de la
 * souris) se lève : si un champ quitté à ce moment fait redessiner le plan, le clic qui suit n'atteindrait
 * plus sa cible. Ce clic-là, qui termine le même geste, est alors ignoré ; un clic seul (lecteur d'écran)
 * agit normalement.
 */
let pointerRun = -Infinity;
document.addEventListener('pointerdown', () => (pointerRun = -Infinity), true);
function activate(node: Element, run: () => void) {
  node.addEventListener('pointerup', (e) => {
    if ((e as PointerEvent).button !== 0) return;
    pointerRun = performance.now();
    run();
  });
  node.addEventListener('click', () => {
    const sameGesture = performance.now() - pointerRun < 1000;
    pointerRun = -Infinity;
    if (!sameGesture) run();
  });
  node.addEventListener('keydown', (e) => {
    const key = (e as KeyboardEvent).key;
    if (key !== 'Enter' && key !== ' ') return;
    e.preventDefault();
    run();
  });
}

export function drawPlan(museum: MuseumConfig, options: PlanOptions): SVGSVGElement {
  const rects = museum.rooms.map((r) => roomRect(r));
  const minX = Math.min(...rects.map((r) => r.minX));
  const maxX = Math.max(...rects.map((r) => r.maxX));
  const minZ = Math.min(...rects.map((r) => r.minZ));
  const maxZ = Math.max(...rects.map((r) => r.maxZ));
  // Marge autour du musée : la place des boutons « + » et de la rose des vents.
  const pad = 2.4;
  // Taille des lettres : à peu près la même à l'écran, quelle que soit la taille du musée.
  const font = Math.max(0.6, Math.max(maxX - minX, (maxZ - minZ) * 1.3) / 30);
  const svg = draw('svg', {
    viewBox: `${minX - pad} ${minZ - pad} ${maxX - minX + pad * 2} ${maxZ - minZ + pad * 2}`,
    class: 'plan-svg',
    role: 'group',
    'aria-label': 'Plan du musée, nord en haut',
  });

  for (const room of museum.rooms) {
    const r = roomRect(room);
    const [w, , d] = room.size;
    const [cx, cz] = room.position;
    const selected = room.id === options.selected;
    const name = options.name(room);
    const g = draw('g', {
      class: selected ? 'plan-room selected' : 'plan-room',
      id: `plan-${room.id}`,
      role: 'button',
      tabindex: 0,
      'aria-pressed': String(selected),
      'aria-label': `${name}, ${num(w)} m sur ${num(d)} m`,
    }, svg);
    // Une rotonde se dessine telle que le visiteur la parcourt : un cercle (comme sur le plan du musée).
    const round = rotundaShape(room);
    if (round) draw('circle', { cx: round.cx, cy: round.cz, r: round.radius }, g);
    else draw('rect', { x: r.minX, y: r.minZ, width: w, height: d }, g);
    // Nom et dimensions, centrés. Un nom trop long pour la largeur de la salle passe sur deux lignes ;
    // s'il ne tient toujours pas, les lettres rapetissent.
    const fit = (text: string) => (w - 0.6) / (0.58 * Math.max(text.length, 7));
    const rows = fit(name) < font * 0.8 ? split(name) : [name];
    const size = Math.max(0.25, Math.min(font, ...rows.map(fit), (d - 0.4) / (1.2 * (rows.length + 1))));
    const gap = 1.15 * size;
    let y = cz - ((rows.length - 1) * gap) / 2 - 0.15 * size;
    for (const row of rows) {
      draw('text', { x: cx, y, 'font-size': size, 'text-anchor': 'middle', class: 'plan-name' }, g).textContent = row;
      y += gap;
    }
    draw('text', { x: cx, y: y - gap + 1.2 * size, 'font-size': size * 0.82, 'text-anchor': 'middle', class: 'plan-size' }, g).textContent = `${num(w)} × ${num(d)} m`;
    activate(g, () => options.onSelect(room.id));
  }

  // Les portes, par-dessus les murs : une ouverture, ses deux montants, et un pointillé pour un arc.
  for (const door of museum.doors ?? []) {
    const room = museum.rooms.find((r) => r.id === door.room);
    if (!room) continue;
    const f = wallFrame(room, door.wall);
    const a = f.center.clone().addScaledVector(f.tangent, door.offset - door.width / 2);
    const b = f.center.clone().addScaledVector(f.tangent, door.offset + door.width / 2);
    const mine = door.room === options.selected || museum.rooms.some((r) => r.id === options.selected && touchesDoor(r, a, b));
    const g = draw('g', { class: mine ? 'plan-door mine' : 'plan-door', 'aria-hidden': 'true' }, svg);
    draw('line', { class: 'plan-gap', x1: a.x, y1: a.z, x2: b.x, y2: b.z }, g);
    if (shapeOf(door) === 'arc') draw('line', { class: 'plan-arch', x1: a.x, y1: a.z, x2: b.x, y2: b.z }, g);
    for (const p of [a, b]) draw('line', { class: 'plan-jamb', x1: p.x - f.normal.x * 0.3, y1: p.z - f.normal.z * 0.3, x2: p.x + f.normal.x * 0.3, y2: p.z + f.normal.z * 0.3 }, g);
  }

  // Boutons « + » : ils doublent ceux de la fiche de la salle, seuls lus par un lecteur d'écran.
  for (const add of options.add ?? []) {
    const g = draw('g', { class: 'plan-add', 'aria-hidden': 'true' }, svg);
    draw('title', {}, g).textContent = add.label;
    draw('circle', { cx: add.at[0], cy: add.at[1], r: 0.62 * font }, g);
    draw('text', { x: add.at[0], y: add.at[1] + 0.38 * font, 'font-size': 1.15 * font, 'text-anchor': 'middle' }, g).textContent = '+';
    activate(g, add.run);
  }

  // Le nord, en haut à droite.
  const north = draw('g', { class: 'plan-north', 'aria-hidden': 'true' }, svg);
  const nx = maxX + pad - 0.9 * font;
  const nz = minZ - pad + 0.45 * font;
  draw('path', { d: `M${nx} ${nz} l${-0.32 * font} ${0.75 * font} l${0.64 * font} 0 Z` }, north);
  draw('text', { x: nx, y: nz + 1.65 * font, 'font-size': 0.78 * font, 'text-anchor': 'middle' }, north).textContent = 'N';
  return svg;
}

/** Coupe un nom en deux lignes, à l'espace le plus proche du milieu. */
function split(name: string): string[] {
  let cut = -1;
  for (let i = 0; i < name.length; i++) if (name[i] === ' ' && (cut < 0 || Math.abs(i - name.length / 2) < Math.abs(cut - name.length / 2))) cut = i;
  return cut < 0 ? [name] : [name.slice(0, cut), name.slice(cut + 1)];
}

/** Vrai si l'ouverture [a, b] est posée sur un mur de la salle (porte déclarée par la salle voisine). */
function touchesDoor(room: RoomConfig, a: { x: number; z: number }, b: { x: number; z: number }) {
  const r = roomRect(room);
  const on = (p: { x: number; z: number }) => p.x >= r.minX - 0.01 && p.x <= r.maxX + 0.01 && p.z >= r.minZ - 0.01 && p.z <= r.maxZ + 0.01;
  return on(a) && on(b);
}
