import { benchFootprint } from '../engine/furniture';
import { MARGIN, MIN_DOOR_WIDTH, WALLS, buildLayout, roomRect, wallFrame } from '../engine/layout';
import { resolveStyle } from '../engine/styles';
import type { ArtworkConfig, DoorConfig, MuseumConfig, RoomConfig, WallId } from '../engine/types';
import { validateMuseum, type Issue } from '../engine/validate';

/*
 * Plan d'un musée créé avec l'éditeur : dimensions des salles, salles ajoutées ou retirées, portes.
 *
 * Chaque opération travaille sur un brouillon du musée. Le plan y reste toujours d'un seul tenant :
 * - une salle qui change de taille garde fixe le mur par lequel on y entre en venant du départ ;
 *   les salles collées au mur qui bouge le suivent, avec tout ce qui se visite après elles ;
 * - une porte reste entre ses deux salles, au même endroit de la part de mur qu'elles partagent ;
 * - ce qui casserait le plan est refusé (exception Refusal), avec une phrase qui dit pourquoi.
 * Rien ici ne touche à l'écran ni au disque : tout se teste seul.
 */

/** Une opération impossible, et pourquoi, dans les mots de la personne (sans majuscule ni point final). */
export class Refusal extends Error {}

/** Ce qu'une opération réussie a dû faire en plus, et la salle à montrer ensuite. */
export interface PlanChange {
  notes: string[];
  select?: string;
}

/** Limites des dimensions proposées par l'éditeur, en mètres. */
export const LIMITS = { side: [3, 40], height: [3, 9] } as const;
/** Une salle ajoutée : sa largeur le long du mur où elle se colle, sa profondeur, sa hauteur ; et son plus petit côté. */
export const NEW_ROOM = { along: 9, across: 8, height: 4.2, min: 4 };
const DOOR_WIDTH = 2.2;
/** Largeur minimale d'une porte en arc outrepassé (voir validate). */
export const ARCH_MIN = 1.6;
/** Écart minimal entre deux portes d'un même mur. */
const DOOR_GAP = 0.3;
const EPS = 0.01;

export const OPPOSITE: Record<WallId, WallId> = { north: 'south', south: 'north', east: 'west', west: 'east' };
export const WALL_LABELS: Record<WallId, string> = { north: 'nord', south: 'sud', east: 'est', west: 'ouest' };
export const TOWARD: Record<WallId, string> = { north: 'au nord', south: 'au sud', east: 'à l’est', west: 'à l’ouest' };

const round = (value: number) => Math.round(value * 1000) / 1000;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const alongX = (wall: WallId) => wall === 'north' || wall === 'south';
const byId = (museum: MuseumConfig, id: string) => museum.rooms.find((r) => r.id === id);
const needRoom = (museum: MuseumConfig, id: string) => {
  const room = byId(museum, id);
  if (!room) throw new Refusal('cette salle n’existe plus');
  return room;
};

/** Nom d'une salle entre guillemets, dans la langue principale du musée. */
export const nameOf = (museum: MuseumConfig, room: RoomConfig) => `« ${room.name[museum.defaultLang] ?? Object.values(room.name)[0] ?? room.id} »`;
const half = (museum: MuseumConfig) => resolveStyle(museum).wallThickness / 2;
/** Recul d'une porte depuis le bout de la part de mur qu'elle partage : la moitié du mur, et un peu d'air. */
const doorMargin = (museum: MuseumConfig) => half(museum) + 0.15;

/** Éléments réglés à la main, que l'éditeur ne sait pas encore suivre quand une salle change de taille. */
const HAND_MADE = ['rotunda', 'counters', 'lettering', 'soffit', 'vitrines', 'zones', 'cubes', 'flyingPages', 'fountain', 'lanterns'] as const;

/**
 * Le plan se modifie dans l'éditeur si toutes les salles viennent de lui : accrochage automatique, que
 * des tableaux aux murs (une sculpture est posée au sol à la main), rien d'autre de posé à la main.
 */
export function planEditable(museum: MuseumConfig): boolean {
  return Array.isArray(museum.doors) && museum.rooms.every((r) => r.autoHang === true && r.artworks.every((a) => a.type === 'painting') && HAND_MADE.every((key) => r[key] === undefined));
}

// --- Géométrie du plan ------------------------------------------------------------------------

/** Un mur vu de dessus : sa coordonnée fixe (z pour nord et sud, x pour est et ouest) et son étendue sur l'autre axe. */
export interface Line {
  at: number;
  from: number;
  to: number;
}
export function wallLine(room: RoomConfig, wall: WallId): Line {
  const r = roomRect(room);
  if (wall === 'north') return { at: r.minZ, from: r.minX, to: r.maxX };
  if (wall === 'south') return { at: r.maxZ, from: r.minX, to: r.maxX };
  if (wall === 'east') return { at: r.maxX, from: r.minZ, to: r.maxZ };
  return { at: r.minX, from: r.minZ, to: r.maxZ };
}

export interface Contact {
  room: RoomConfig;
  from: number;
  to: number;
}
/** Les salles collées à un mur d'une salle, et la part de mur que chacune partage avec elle. */
export function touching(museum: MuseumConfig, room: RoomConfig, wall: WallId): Contact[] {
  const a = wallLine(room, wall);
  const found: Contact[] = [];
  for (const other of museum.rooms) {
    if (other === room) continue;
    const b = wallLine(other, OPPOSITE[wall]);
    if (Math.abs(a.at - b.at) > EPS) continue;
    const from = Math.max(a.from, b.from);
    const to = Math.min(a.to, b.to);
    if (to - from > EPS) found.push({ room: other, from, to });
  }
  return found;
}

/** Milieu d'une porte le long de son mur, sur l'axe du plan (x pour un mur nord ou sud, z sinon). */
export function doorCenter(room: RoomConfig, door: DoorConfig): number {
  const f = wallFrame(room, door.wall);
  return alongX(door.wall) ? f.center.x + f.tangent.x * door.offset : f.center.z + f.tangent.z * door.offset;
}
/** Décalage d'une porte (depuis le milieu de son mur) dont le milieu est au point `at` de l'axe du plan. */
function offsetAt(room: RoomConfig, wall: WallId, at: number): number {
  const f = wallFrame(room, wall);
  return round(alongX(wall) ? (at - f.center.x) * f.tangent.x : (at - f.center.z) * f.tangent.z);
}

/** Une porte, les deux salles qu'elle relie, et la part de mur qu'elles partagent. */
export interface DoorLink {
  index: number;
  door: DoorConfig;
  /** Salle où la porte est déclarée, puis salle voisine. */
  room: RoomConfig;
  other: RoomConfig;
  from: number;
  to: number;
}
export function doorLinks(museum: MuseumConfig): DoorLink[] {
  const links: DoorLink[] = [];
  museum.doors.forEach((door, index) => {
    const room = byId(museum, door.room);
    if (!room) return;
    const at = doorCenter(room, door);
    const contact = touching(museum, room, door.wall).find((c) => at - door.width / 2 >= c.from - EPS && at + door.width / 2 <= c.to + EPS);
    if (contact) links.push({ index, door, room, other: contact.room, from: contact.from, to: contact.to });
  });
  return links;
}

/** Portes posées sur une même ligne de mur, hors `except` : leur étendue le long du mur. */
function doorsOnLine(museum: MuseumConfig, wall: WallId, at: number, except?: DoorConfig): [number, number][] {
  const taken: [number, number][] = [];
  for (const door of museum.doors) {
    const room = byId(museum, door.room);
    if (door === except || !room || alongX(door.wall) !== alongX(wall)) continue;
    if (Math.abs(wallLine(room, door.wall).at - at) > EPS) continue;
    const c = doorCenter(room, door);
    taken.push([c - door.width / 2, c + door.width / 2]);
  }
  return taken.sort((a, b) => a[0] - b[0]);
}

/** Parties libres d'un intervalle, une fois retirées des parties prises (chacune élargie de `spacing`). */
function freeParts(from: number, to: number, taken: [number, number][], spacing = 0): [number, number][] {
  const parts: [number, number][] = [];
  let cursor = from;
  for (const [a, b] of [...taken].sort((p, q) => p[0] - q[0])) {
    if (a - spacing > cursor) parts.push([cursor, Math.min(to, a - spacing)]);
    cursor = Math.max(cursor, b + spacing);
  }
  if (cursor < to) parts.push([cursor, to]);
  return parts.filter(([a, b]) => b - a > EPS);
}

/** Où une porte peut glisser sans quitter sa part de mur ni toucher une autre porte, et sa largeur au plus. */
export interface DoorRoom {
  at: number;
  /** Bornes du milieu de la porte, pour sa largeur actuelle. */
  min: number;
  max: number;
  /** Largeur que la porte peut prendre là où elle est. */
  widest: number;
}
export function doorRoom(museum: MuseumConfig, index: number): DoorRoom | null {
  const link = doorLinks(museum).find((l) => l.index === index);
  if (!link) return null;
  const { door, room } = link;
  const at = doorCenter(room, door);
  const m = doorMargin(museum);
  const others = doorsOnLine(museum, door.wall, wallLine(room, door.wall).at, door);
  const part = freeParts(link.from + m, link.to - m, others, DOOR_GAP).find(([a, b]) => at >= a - EPS && at <= b + EPS) ?? [at - door.width / 2, at + door.width / 2];
  const min = part[0] + door.width / 2;
  const max = part[1] - door.width / 2;
  return { at, min: Math.min(min, at), max: Math.max(max, at), widest: Math.max(door.width, part[1] - part[0]) };
}

// --- Parcours du plan depuis le départ --------------------------------------------------------

/** Pour chaque salle, la salle d'où l'on y entre en venant du départ, et le mur (de la salle) par lequel on y entre. */
function entries(museum: MuseumConfig): Map<string, { parent: string; wall: WallId }> {
  const links = doorLinks(museum);
  const found = new Map<string, { parent: string; wall: WallId }>();
  const queue = [museum.start.room];
  const seen = new Set(queue);
  while (queue.length) {
    const id = queue.shift()!;
    for (const l of links) {
      const next = l.room.id === id ? { room: l.other, wall: OPPOSITE[l.door.wall] } : l.other.id === id ? { room: l.room, wall: l.door.wall } : null;
      if (!next || seen.has(next.room.id)) continue;
      seen.add(next.room.id);
      found.set(next.room.id, { parent: id, wall: next.wall });
      queue.push(next.room.id);
    }
  }
  return found;
}

function ancestors(tree: Map<string, { parent: string }>, id: string): Set<string> {
  const found = new Set<string>();
  for (let at = tree.get(id); at && !found.has(at.parent); at = tree.get(at.parent)) found.add(at.parent);
  return found;
}

/**
 * Salles qui suivent le mur `wall` d'une salle quand il bouge : celles qui y sont collées, puis, de proche
 * en proche, celles collées à leur mur du même côté, et tout ce qui se visite après chacune d'elles.
 */
function followers(museum: MuseumConfig, room: RoomConfig, wall: WallId, tree: Map<string, { parent: string }>): Set<RoomConfig> {
  const moving = new Set<RoomConfig>();
  const add = (r: RoomConfig) => {
    if (moving.has(r)) return;
    moving.add(r);
    for (const c of touching(museum, r, wall)) add(c.room);
    for (const [id, entry] of tree) if (entry.parent === r.id) add(byId(museum, id)!);
  };
  for (const c of touching(museum, room, wall)) add(c.room);
  return moving;
}

/** Déplace une salle de `distance` mètres vers l'extérieur du mur `wall` (vers l'intérieur si la distance est négative). */
function push(room: RoomConfig, wall: WallId, distance: number) {
  const [x, z] = room.position;
  const sign = wall === 'north' || wall === 'west' ? -1 : 1;
  room.position = alongX(wall) ? [x, round(z + sign * distance)] : [round(x + sign * distance), z];
}

/** Recule le mur `wall` d'une salle de `distance` mètres vers l'extérieur : la salle grandit d'autant de ce côté. */
function grow(room: RoomConfig, wall: WallId, distance: number) {
  const [w, h, d] = room.size;
  room.size = alongX(wall) ? [w, h, round(d + distance)] : [round(w + distance), h, d];
  push(room, wall, distance / 2);
}

// --- Les portes gardent leur place -------------------------------------------------------------

interface KeptDoor {
  door: DoorConfig;
  room: string;
  other: string;
  /** Place de la porte dans la part de mur partagée : 0 à un bout, 1 à l'autre. */
  t: number;
}
function keepDoors(museum: MuseumConfig): KeptDoor[] {
  const m = doorMargin(museum);
  return doorLinks(museum).map((l) => {
    const lo = l.from + m + l.door.width / 2;
    const hi = l.to - m - l.door.width / 2;
    const at = doorCenter(l.room, l.door);
    return { door: l.door, room: l.room.id, other: l.other.id, t: hi - lo > EPS ? clamp((at - lo) / (hi - lo), 0, 1) : 0.5 };
  });
}
function restoreDoors(museum: MuseumConfig, kept: KeptDoor[], notes: string[]) {
  const m = doorMargin(museum);
  for (const k of kept) {
    const room = byId(museum, k.room)!;
    const other = byId(museum, k.other)!;
    const contact = touching(museum, room, k.door.wall).find((c) => c.room === other);
    const room_ = contact ? contact.to - contact.from - 2 * m : 0;
    if (!contact || room_ < MIN_DOOR_WIDTH) throw new Refusal(`la porte entre ${nameOf(museum, room)} et ${nameOf(museum, other)} ne tiendrait plus`);
    if (k.door.width > room_ + EPS) {
      k.door.width = Math.floor(room_ * 20) / 20;
      notes.push(`la porte entre ${nameOf(museum, room)} et ${nameOf(museum, other)} est rétrécie à ${String(k.door.width).replace('.', ',')} m`);
      if (k.door.arch && k.door.width < ARCH_MIN) {
        delete k.door.arch;
        notes.push('elle perd son arc, trop large pour elle');
      }
    }
    const lo = contact.from + m + k.door.width / 2;
    const hi = contact.to - m - k.door.width / 2;
    k.door.offset = offsetAt(room, k.door.wall, lo + k.t * Math.max(0, hi - lo));
  }
}

/** Ce qui est posé dans une salle qui rétrécit y reste : bancs, point de départ, verrière. */
function fitInside(museum: MuseumConfig, room: RoomConfig, notes: string[]) {
  const [w, , d] = room.size;
  const clear = half(museum) + 0.3;
  if (room.benches) {
    room.benches = room.benches.filter((bench) => {
      const { hx, hz } = benchFootprint(bench);
      const mx = w / 2 - clear - hx;
      const mz = d / 2 - clear - hz;
      if (mx < 0 || mz < 0) {
        notes.push(`le banc de ${nameOf(museum, room)} n’y tenait plus : il est retiré`);
        return false;
      }
      bench.position = [round(clamp(bench.position[0], -mx, mx)), round(clamp(bench.position[1], -mz, mz))];
      return true;
    });
    if (room.benches.length === 0) delete room.benches;
  }
  if (museum.start.room === room.id) {
    const mx = w / 2 - half(museum) - MARGIN - 0.2;
    const mz = d / 2 - half(museum) - MARGIN - 0.2;
    museum.start.position = [round(clamp(museum.start.position[0], -mx, mx)), round(clamp(museum.start.position[1], -mz, mz))];
  }
  if (room.ceiling?.type === 'skylight') {
    const widest = (Math.min(w, d) - 1) / 2;
    if ((room.ceiling.margin ?? 1.2) > widest) room.ceiling.margin = round(widest);
  }
}

// --- Opérations ---------------------------------------------------------------------------------

/**
 * Nouvelles dimensions d'une salle : largeur (est-ouest), hauteur, profondeur (nord-sud), en mètres.
 * Le mur par lequel on entre dans la salle ne bouge pas ; pour la salle du départ, et sur l'autre axe,
 * la salle grandit autant d'un côté que de l'autre.
 */
export function resizeRoom(museum: MuseumConfig, roomId: string, size: [number, number, number]): PlanChange {
  const room = needRoom(museum, roomId);
  const [w, h, d] = size.map((v) => Math.round(v * 100) / 100);
  const [min, max] = LIMITS.side;
  if (!(w >= min && w <= max) || !(d >= min && d <= max)) throw new Refusal(`la largeur et la profondeur d’une salle vont de ${min} à ${max} m`);
  if (!(h >= LIMITS.height[0] && h <= LIMITS.height[1])) throw new Refusal(`la hauteur sous plafond va de ${LIMITS.height[0]} à ${LIMITS.height[1]} m`);
  const notes: string[] = [];
  const kept = keepDoors(museum);
  const tree = entries(museum);
  const entry = tree.get(room.id)?.wall ?? null;
  const above = ancestors(tree, room.id);

  const stretch = (plus: WallId, minus: WallId, delta: number) => {
    if (Math.abs(delta) < EPS) return;
    const moves: [WallId, number][] = entry === minus ? [[plus, delta]] : entry === plus ? [[minus, delta]] : [[plus, delta / 2], [minus, delta / 2]];
    const groups = moves.map(([wall]) => followers(museum, room, wall, tree));
    const caught = groups.flatMap((g) => [...g]).find((r) => r === room || above.has(r.id) || groups.filter((g2) => g2.has(r)).length > 1);
    if (caught) throw new Refusal(`${nameOf(museum, room)} est entourée de salles qui se touchent entre elles : elle ne peut pas changer de taille dans ce sens`);
    moves.forEach(([wall, distance], i) => {
      for (const r of groups[i]) push(r, wall, distance);
      grow(room, wall, distance);
    });
  };
  stretch('east', 'west', w - room.size[0]);
  stretch('south', 'north', d - room.size[2]);
  room.size = [room.size[0], h, room.size[2]];
  restoreDoors(museum, kept, notes);
  fitInside(museum, room, notes);
  return { notes };
}

/** Numéro libre pour une nouvelle salle : « salle-4 », « Salle 4 ». */
function nextRoomNumber(museum: MuseumConfig): number {
  const ids = new Set(museum.rooms.map((r) => r.id));
  const names = new Set(museum.rooms.map((r) => r.name.fr));
  let n = museum.rooms.length + 1;
  while (ids.has(`salle-${n}`) || names.has(`Salle ${n}`)) n++;
  return n;
}

/** Ajoute une salle collée au mur `wall` d'une salle, avec une porte entre les deux. */
export function addRoom(museum: MuseumConfig, fromId: string, wall: WallId): PlanChange {
  const from = needRoom(museum, fromId);
  const line = wallLine(from, wall);
  const m = doorMargin(museum);
  const free = freeParts(line.from, line.to, touching(museum, from, wall).map((c) => [c.from, c.to]))
    .filter(([a, b]) => b - a >= NEW_ROOM.min - EPS)
    .sort((p, q) => q[1] - q[0] - (p[1] - p[0]));
  if (free.length === 0) throw new Refusal(`pas de place ${TOWARD[wall]} de ${nameOf(museum, from)} : d’autres salles occupent ce mur`);
  const outward = (x: number, z: number) => (wall === 'north' ? -z : wall === 'south' ? z : wall === 'east' ? x : -x);
  const base = alongX(wall) ? outward(0, line.at) : outward(line.at, 0);
  for (const [a, b] of free) {
    const along = Math.min(NEW_ROOM.along, b - a);
    const center = (a + b) / 2;
    // Profondeur libre devant le mur, entre les deux bords de la future salle.
    let depth = NEW_ROOM.across;
    for (const other of museum.rooms) {
      if (other === from) continue;
      const r = roomRect(other);
      const [s0, s1] = alongX(wall) ? [r.minX, r.maxX] : [r.minZ, r.maxZ];
      if (s1 <= center - along / 2 + EPS || s0 >= center + along / 2 - EPS) continue;
      const corners = alongX(wall) ? [outward(0, r.minZ), outward(0, r.maxZ)] : [outward(r.minX, 0), outward(r.maxX, 0)];
      const near = Math.min(...corners) - base;
      const far = Math.max(...corners) - base;
      if (far <= EPS) continue;
      depth = Math.min(depth, Math.max(0, near));
    }
    if (depth < NEW_ROOM.min - EPS) continue;
    const n = nextRoomNumber(museum);
    // Milieu de la nouvelle salle sur l'autre axe : à mi-profondeur, de l'autre côté du mur.
    const across = line.at + (wall === 'north' || wall === 'west' ? -depth / 2 : depth / 2);
    const added: RoomConfig = {
      id: `salle-${n}`,
      name: { fr: `Salle ${n}`, en: `Room ${n}` },
      position: alongX(wall) ? [round(center), round(across)] : [round(across), round(center)],
      size: alongX(wall) ? [round(along), NEW_ROOM.height, round(depth)] : [round(depth), NEW_ROOM.height, round(along)],
      autoHang: true,
      artworks: [],
    };
    // Même décor que la salle d'où l'on vient (ou, comme elle, celui du style du musée).
    if (from.decor !== undefined) added.decor = JSON.parse(JSON.stringify(from.decor));
    museum.rooms.push(added);
    const width = Math.min(DOOR_WIDTH, Math.floor((along - 2 * m) * 20) / 20);
    museum.doors.push({ room: from.id, wall, offset: offsetAt(from, wall, center), width });
    return { notes: [], select: added.id };
  }
  throw new Refusal(`pas de place ${TOWARD[wall]} de ${nameOf(museum, from)} : une autre salle est trop proche`);
}

/** Retire une salle : ses œuvres vont en réserve, ses portes disparaissent. Refusé si d'autres salles s'en trouveraient coupées. */
export function removeRoom(museum: MuseumConfig, roomId: string): PlanChange {
  const room = needRoom(museum, roomId);
  if (museum.rooms.length < 2) throw new Refusal('un musée garde au moins une salle');
  const links = doorLinks(museum).filter((l) => l.room === room || l.other === room);
  const neighbours = links.map((l) => (l.room === room ? l.other : l.room));
  const gone = new Set(links.map((l) => l.door));
  museum.doors = museum.doors.filter((d) => d.room !== room.id && !gone.has(d));
  museum.rooms = museum.rooms.filter((r) => r !== room);
  const notes: string[] = [];
  if (room.artworks.length) {
    museum.reserve = [...(museum.reserve ?? []), ...room.artworks];
    notes.push(room.artworks.length > 1 ? `ses ${room.artworks.length} œuvres sont rangées en réserve` : 'son œuvre est rangée en réserve');
    // Les parcours ne passent que par des œuvres accrochées.
    const moved = new Set(room.artworks.map((a: ArtworkConfig) => a.id));
    for (const tour of museum.tours ?? []) tour.stops = tour.stops.filter((id) => !moved.has(id));
    const emptied = (museum.tours ?? []).filter((t) => t.stops.length === 0);
    if (emptied.length) {
      museum.tours = museum.tours!.filter((t) => t.stops.length > 0);
      notes.push(emptied.length > 1 ? `${emptied.length} parcours, vides désormais, sont retirés` : 'un parcours, vide désormais, est retiré');
    }
  }
  if (museum.start.room === room.id) {
    const next = neighbours[0] ?? museum.rooms[0];
    museum.start = { room: next.id, position: startSpot(museum, next), yaw: 0 };
    notes.push(`la visite commence désormais dans ${nameOf(museum, next)}`);
  }
  if (museum.welcome?.room === room.id) {
    delete museum.welcome.room;
    delete museum.welcome.camera;
    if (!museum.welcome.video) delete museum.welcome;
  }
  const lost = unreachable(museum);
  if (lost.length) throw new Refusal(`${lost.map((r) => nameOf(museum, r)).join(', ')} ne ${lost.length > 1 ? 'seraient' : 'serait'} plus ${lost.length > 1 ? 'reliées' : 'reliée'} au reste du musée`);
  return { notes, select: (neighbours[0] ?? museum.rooms[0]).id };
}

/** Point de départ dans une salle : près du mur sud, face au nord, loin des bancs. */
function startSpot(museum: MuseumConfig, room: RoomConfig): [number, number] {
  const limit = room.size[2] / 2 - half(museum) - MARGIN - 0.2;
  return [0, round(clamp(room.size[2] / 2 - 1.6, 0, Math.max(0, limit)))];
}

/** Salles qu'aucune porte ne relie à la salle du départ. */
function unreachable(museum: MuseumConfig): RoomConfig[] {
  const style = resolveStyle(museum);
  const reach = buildLayout(museum, { wallThickness: style.wallThickness, doorHeight: style.doorHeight }).reachable(museum.start.room);
  return museum.rooms.filter((r) => !reach.has(r.id));
}

/** Ajoute une porte entre deux salles collées, là où il reste le plus de place sur le mur qu'elles partagent. */
export function addDoor(museum: MuseumConfig, roomId: string, otherId: string): PlanChange {
  const room = needRoom(museum, roomId);
  const other = needRoom(museum, otherId);
  const m = doorMargin(museum);
  for (const wall of WALLS) {
    const contact = touching(museum, room, wall).find((c) => c.room === other);
    if (!contact) continue;
    const taken = doorsOnLine(museum, wall, wallLine(room, wall).at);
    const [a, b] = freeParts(contact.from + m, contact.to - m, taken, DOOR_GAP).sort((p, q) => q[1] - q[0] - (p[1] - p[0]))[0] ?? [0, 0];
    const width = Math.min(DOOR_WIDTH, Math.floor((b - a) * 20) / 20);
    if (width < MIN_DOOR_WIDTH) throw new Refusal(`plus de place pour une porte entre ${nameOf(museum, room)} et ${nameOf(museum, other)}`);
    museum.doors.push({ room: room.id, wall, offset: offsetAt(room, wall, (a + b) / 2), width });
    return { notes: [] };
  }
  throw new Refusal(`${nameOf(museum, room)} et ${nameOf(museum, other)} ne se touchent pas`);
}

function needDoor(museum: MuseumConfig, index: number) {
  const door = museum.doors[index];
  const room = door && byId(museum, door.room);
  const place = doorRoom(museum, index);
  if (!door || !room || !place) throw new Refusal('cette porte n’existe plus');
  return { door, room, place };
}

/** Fait glisser une porte le long de son mur : son milieu va au point `at` de l'axe du plan, ou au plus près. */
export function moveDoor(museum: MuseumConfig, index: number, at: number): PlanChange {
  const { door, room, place } = needDoor(museum, index);
  door.offset = offsetAt(room, door.wall, clamp(at, place.min, place.max));
  return { notes: [] };
}

/** Change la largeur d'une porte, sans qu'elle quitte sa part de mur ni touche une autre porte. */
export function setDoorWidth(museum: MuseumConfig, index: number, width: number): PlanChange {
  const { door, room, place } = needDoor(museum, index);
  const wanted = Math.round(width * 100) / 100;
  if (!(wanted >= MIN_DOOR_WIDTH)) throw new Refusal(`une porte mesure au moins ${String(MIN_DOOR_WIDTH).replace('.', ',')} m de large`);
  if (door.arch && wanted < ARCH_MIN) throw new Refusal(`une porte en arc mesure au moins ${String(ARCH_MIN).replace('.', ',')} m de large`);
  const notes: string[] = [];
  const next = Math.min(wanted, Math.floor(place.widest * 20) / 20);
  if (next < wanted - EPS) notes.push(`la porte s’arrête à ${String(next).replace('.', ',')} m : il n’y a pas plus de place`);
  // La porte garde son milieu tant qu'elle tient ; sinon elle glisse juste assez.
  const lo = place.min - door.width / 2 + next / 2;
  const hi = place.max + door.width / 2 - next / 2;
  door.width = next;
  door.offset = offsetAt(room, door.wall, clamp(place.at, lo, hi));
  return { notes };
}

export type DoorShape = 'droite' | 'arc' | 'haute';
export const shapeOf = (door: DoorConfig): DoorShape => (door.arch === 'horseshoe' ? 'arc' : door.height === 'full' ? 'haute' : 'droite');

/** Porte droite, en arc outrepassé (à la marocaine), ou grande ouverture jusqu'au plafond. */
export function setDoorShape(museum: MuseumConfig, index: number, shape: DoorShape): PlanChange {
  const { door } = needDoor(museum, index);
  const notes: string[] = [];
  delete door.arch;
  delete door.height;
  if (shape === 'haute') door.height = 'full';
  if (shape === 'arc') {
    if (door.width < ARCH_MIN) {
      notes.push(...setDoorWidth(museum, index, ARCH_MIN).notes);
      if (door.width < ARCH_MIN) throw new Refusal(`pas assez de place pour une porte en arc (${String(ARCH_MIN).replace('.', ',')} m de large au moins)`);
      notes.push(`la porte est élargie à ${String(ARCH_MIN).replace('.', ',')} m pour recevoir son arc`);
    }
    door.arch = 'horseshoe';
  }
  return { notes };
}

/** Retire une porte (même une porte qui ne mène nulle part), sauf si une salle n'avait plus d'autre entrée. */
export function removeDoor(museum: MuseumConfig, index: number): PlanChange {
  if (!museum.doors[index]) throw new Refusal('cette porte n’existe plus');
  museum.doors = museum.doors.filter((_, i) => i !== index);
  const lost = unreachable(museum);
  if (lost.length) throw new Refusal(`${lost.map((r) => nameOf(museum, r)).join(', ')} n’${lost.length > 1 ? 'auraient' : 'aurait'} plus d’entrée`);
  return { notes: [] };
}

// --- Contrôle du plan ----------------------------------------------------------------------------

/** Une erreur du contrôle, dans les mots de l'éditeur : noms des salles et des œuvres, murs en français. */
export function describeIssue(museum: MuseumConfig, issue: Issue): string {
  const names = new Map<string, string>(museum.rooms.map((r) => [r.id, nameOf(museum, r)]));
  for (const art of [...museum.rooms.flatMap((r) => r.artworks), ...(museum.reserve ?? [])]) {
    const title = typeof art.title === 'string' ? art.title : (art.title[museum.defaultLang] ?? Object.values(art.title)[0] ?? '');
    names.set(art.id, `« ${title.trim() || 'Sans titre'} »`);
  }
  return `${issue.where} : ${issue.message}`
    .replace(/"([^"]+)"/g, (_, id: string) => names.get(id) ?? `« ${id} »`)
    .replace(/mur (north|south|east|west)/g, (_, wall: WallId) => `mur ${WALL_LABELS[wall]}`);
}

/**
 * Ce qui ne va pas dans le plan d'un brouillon, ou null : salles qui empiètent l'une sur l'autre, porte
 * qui ne mène nulle part, portes qui se chevauchent, salle coupée du départ ; puis toute erreur du
 * contrôle du musée que le musée d'avant n'avait pas.
 */
export function planProblem(before: MuseumConfig, after: MuseumConfig): string | null {
  const style = resolveStyle(after);
  const rooms = after.rooms;
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const a = roomRect(rooms[i], 0.005);
      const b = roomRect(rooms[j], 0.005);
      if (a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ) return `${nameOf(after, rooms[i])} empiéterait sur ${nameOf(after, rooms[j])}`;
    }
  }
  const layout = buildLayout(after, { wallThickness: style.wallThickness, doorHeight: style.doorHeight });
  for (const door of layout.deadEnds) {
    const room = byId(after, door.room);
    return `une porte de ${room ? nameOf(after, room) : 'une salle'} ne mènerait plus nulle part`;
  }
  for (const room of rooms) {
    for (const wall of WALLS) {
      const spans = doorsOnLine(after, wall, wallLine(room, wall).at).filter(([a, b]) => b > wallLine(room, wall).from && a < wallLine(room, wall).to);
      if (spans.some(([, b], i) => i + 1 < spans.length && spans[i + 1][0] < b - EPS)) return `deux portes de ${nameOf(after, room)} se chevaucheraient`;
    }
  }
  const lost = unreachable(after);
  if (lost.length) return `${nameOf(after, lost[0])} ne serait plus reliée au reste du musée`;
  const key = (i: Issue) => `${i.where}|${i.message}`;
  const known = new Set(validateMuseum(before, resolveStyle(before)).filter((i) => i.level === 'error').map(key));
  const fresh = validateMuseum(after, style).find((i) => i.level === 'error' && !known.has(key(i)));
  return fresh ? describeIssue(after, fresh) : null;
}
