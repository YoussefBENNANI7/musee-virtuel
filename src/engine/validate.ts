import { DECORS, clearHeight, coveOf, isDecorId, resolveDecor, type Decor } from './decors';
import { frameMargin } from './accrochage';
import { FRAMES, isFrameId } from './cadres';
import { FOUNTAIN_RADIUS } from './fontaine';
import { COUNTER, benchFootprint, counterPlan } from './furniture';
import { ART_CENTER_Y, MIN_DOOR_WIDTH, WALLS, buildLayout, inside, roomRect, wallFrame } from './layout';
import { LETTERING, lineHeight } from './lettrage';
import { isStyleId, type Style } from './styles';
import type { ArtworkConfig, L10n, MuseumConfig, RoomConfig, WallId } from './types';
import { SLOTS, VITRINE_RADIUS } from './vitrines';
import { soffitOf, underSoffit } from './plafond';
import { rotundaShape } from './rotonde';

/**
 * Contrôle d'une configuration de musée avant de la construire.
 * Une erreur empêche l'ouverture du musée ; un avertissement signale un défaut sans gravité.
 */
export interface Issue {
  level: 'error' | 'warning';
  /** Élément concerné, par exemple « Salle "hall" » ou « Œuvre "equilibre-no-7" ». */
  where: string;
  message: string;
}

const PAINTING_GENERATORS = ['geometric', 'fields', 'lines', 'circles', 'mosaic', 'landscape'];
const SCULPTURE_GENERATORS = ['knot', 'blob', 'rings', 'stack', 'ribbon'];
const SCULPTURE_MATERIALS = ['bronze', 'marble', 'patina', 'lacquer'];
const COIN_METALS = ['gold', 'silver', 'bronze'];
const ROTUNDA_PARTS = ['doors', 'joints', 'panelling', 'base', 'niche', 'lattice'];
const FLOORINGS = ['concrete', 'parquet', 'chevron', 'stone', 'zellige'];
const WALL_FINISHES = ['paint', 'limewash'];
const BASEBOARDS = ['skirting', 'shadow-gap', 'none'];
const CEILINGS = ['flat', 'skylight', 'cove'];
/** Une couleur s'écrit "#rgb" ou "#rrggbb". */
const isColor = (value: unknown) => typeof value === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);

export function validateMuseum(museum: MuseumConfig, style: Style): Issue[] {
  const issues: Issue[] = [];
  const error = (where: string, message: string) => issues.push({ level: 'error', where, message });
  const warning = (where: string, message: string) => issues.push({ level: 'warning', where, message });
  try {
    check(museum, style, error, warning);
  } catch (err) {
    // Une configuration trop incomplète pour être analysée jusqu'au bout.
    error('Configuration', `structure illisible (${err instanceof Error ? err.message : String(err)})`);
  }
  return issues;
}

type Report = (where: string, message: string) => void;

function check(museum: MuseumConfig, style: Style, error: Report, warning: Report) {
  const langs = Array.isArray(museum.langs) ? museum.langs : [];
  if (langs.length === 0) error('Musée', 'aucune langue déclarée dans "langs"');
  if (!langs.includes(museum.defaultLang)) error('Musée', `la langue par défaut "${museum.defaultLang}" n'est pas dans "langs"`);
  if (museum.style !== undefined && !isStyleId(museum.style)) error('Musée', `style inconnu : "${museum.style}"`);
  if (museum.lumiere !== undefined && (typeof museum.lumiere !== 'string' || !museum.lumiere.endsWith('.json'))) {
    error('Musée', 'lumière précalculée : "lumiere" doit être le chemin d\'un fichier .json');
  }

  const translated = (where: string, field: string, text: L10n | undefined) => {
    if (!text || typeof text !== 'object') return error(where, `texte manquant : ${field}`);
    const missing = langs.filter((l) => !text[l]?.trim());
    if (missing.length) warning(where, `${field} : traduction manquante (${missing.join(', ')})`);
  };
  translated('Musée', 'nom', museum.name);

  const rooms = Array.isArray(museum.rooms) ? museum.rooms : [];
  if (rooms.length === 0) return error('Musée', 'aucune salle');
  const half = style.wallThickness / 2;

  // --- Salles ----------------------------------------------------------------
  const roomIds = new Set<string>();
  for (const room of rooms) {
    const where = `Salle "${room.id}"`;
    if (roomIds.has(room.id)) error(where, 'identifiant utilisé par plusieurs salles');
    roomIds.add(room.id);
    translated(where, 'nom', room.name);
    if (room.intro !== undefined) translated(where, 'présentation', room.intro.text);
    const [w, h, d] = room.size;
    if (!(w > 0 && h > 0 && d > 0)) error(where, 'dimensions invalides');
    else {
      if (h < 2.4) error(where, `plafond trop bas (${h} m, minimum 2,4 m)`);
      if (Math.min(w, d) < style.wallThickness + 2) error(where, 'salle trop étroite pour y circuler');
    }
    if (room.light !== undefined && !(room.light >= 0 && room.light <= 2)) error(where, 'niveau d\'éclairage invalide (entre 0 et 2)');
    if (room.wall !== undefined && !isColor(room.wall)) error(where, `couleur de mur invalide : "${room.wall}" (attendu : "#rrggbb")`);
    checkDecor(room, where, error);
    for (const [i, bench] of (room.benches ?? []).entries()) {
      const { hx, hz } = benchFootprint(bench);
      const clear = half + 0.3;
      if (Math.abs(bench.position[0]) + hx > w / 2 - clear || Math.abs(bench.position[1]) + hz > d / 2 - clear) {
        error(where, `banc n° ${i + 1} : posé hors de la salle ou trop près d'un mur`);
      }
    }
    if (room.counters !== undefined && !Array.isArray(room.counters)) error(where, 'comptoirs : "counters" doit être une liste de murs');
    const counterWalls = new Set<unknown>();
    for (const [i, counter] of (Array.isArray(room.counters) ? room.counters : []).entries()) {
      const spot = `${where}, comptoir n° ${i + 1}`;
      // Un comptoir s'écrit par le nom de son mur, ou en détail : { "wall": …, "glass": true }.
      const detailed = typeof counter === 'object' && counter !== null;
      const wall: unknown = detailed ? counter.wall : counter;
      if (!WALLS.includes(wall as WallId)) {
        error(spot, `mur inconnu : "${wall}" (north, south, east ou west)`);
        continue;
      }
      if (counterWalls.has(wall)) error(spot, `le mur ${wall} a déjà son comptoir`);
      counterWalls.add(wall);
      if (detailed && counter.glass !== undefined && typeof counter.glass !== 'boolean') error(spot, 'vitre : indiquez true ou false dans "glass"');
    }
    const round = rotundaShape(room);
    if (round && round.radius < 3) error(where, 'salle trop petite pour une rotonde (rayon minimal : 3 m)');
    if (room.music !== undefined) {
      const music = room.music;
      if (typeof music?.src !== 'string' || !/^[\w./-]+\.(mp3|m4a|ogg|wav)$/i.test(music.src) || music.src.split('/').includes('..')) {
        error(where, 'musique : fichier invalide (attendu : un chemin dans le dossier du musée, par exemple "audio/musique-hall.mp3")');
      }
      if (music?.volume !== undefined && !(music.volume >= 0 && music.volume <= 2)) error(where, 'musique : volume invalide (entre 0 et 2)');
      if (music?.loop !== undefined && !(Array.isArray(music.loop) && music.loop.length === 2 && music.loop[0] >= 0 && music.loop[1] > music.loop[0] + 1)) {
        error(where, 'musique : boucle invalide (attendu : [début, fin] en secondes, la fin après le début)');
      }
      if (music?.credit !== undefined) translated(where, 'mention de la musique', music.credit);
    }
    if (room.rotunda && round) {
      for (const [key, max] of [['dome', 1.5], ['safes', 2]] as const) {
        const value = room.rotunda[key];
        if (value !== undefined && !(value >= 0 && value <= max)) error(where, `rotonde : "${key}" invalide (entre 0 et ${String(max).replace('.', ',')})`);
      }
      for (const [part, color] of Object.entries(room.rotunda.palette ?? {})) {
        if (!ROTUNDA_PARTS.includes(part)) error(where, `rotonde : matière inconnue dans "palette" : "${part}" (${ROTUNDA_PARTS.join(', ')})`);
        else if (!isColor(color)) error(where, `rotonde : couleur invalide pour "${part}" : "${color}" (attendu : "#rrggbb")`);
      }
      if (room.rotunda.labelsBelow !== undefined && typeof room.rotunda.labelsBelow !== 'boolean') error(where, 'rotonde : indiquez true ou false dans "labelsBelow"');
      if (room.rotunda.domePattern !== undefined && room.rotunda.domePattern !== 'grid' && room.rotunda.domePattern !== 'radial') error(where, 'rotonde : dessin de coupole inconnu dans "domePattern" ("grid" ou "radial")');
      const frieze = room.rotunda.frieze;
      if (frieze !== undefined) {
        if (!(frieze.from >= 0.3 && frieze.to > frieze.from + 0.2 && frieze.to <= 3.3)) error(where, 'rotonde : frise invalide (de 0,3 m à 3,3 m de haut, sur 20 cm au moins)');
        if (!isColor(frieze.color)) error(where, `rotonde : couleur de frise invalide : "${frieze.color}" (attendu : "#rrggbb")`);
        if (frieze.spans !== undefined && !(Array.isArray(frieze.spans) && frieze.spans.every((s) => Array.isArray(s) && s.length === 2 && s[0] >= 0 && s[1] > s[0] && s[1] - s[0] <= 360))) {
          error(where, 'rotonde : panneaux de frise invalides (des paires d\'angles [début, fin], en degrés, début < fin)');
        }
      }
      if (room.rotunda.niches !== undefined && typeof room.rotunda.niches !== 'boolean') error(where, 'rotonde : indiquez true ou false dans "niches"');
    }
    const vitrineIds = new Set<string>();
    for (const vitrine of room.vitrines ?? []) {
      const spot = `${where}, vitrine "${vitrine.id}"`;
      if (vitrineIds.has(vitrine.id)) error(spot, 'identifiant utilisé par plusieurs vitrines');
      vitrineIds.add(vitrine.id);
      if (vitrine.title !== undefined) translated(spot, 'titre', vitrine.title);
      const [vx, vz]: number[] = Array.isArray(vitrine.position) ? vitrine.position : [NaN, NaN];
      const reach = round ? round.radius - 0.5 - VITRINE_RADIUS - Math.hypot(vx, vz) : Math.min(w / 2 - Math.abs(vx), d / 2 - Math.abs(vz)) - half - VITRINE_RADIUS;
      if (!(reach >= 0)) error(spot, 'posée hors de la salle ou trop près d\'un mur');
    }
    if (room.fountain) {
      const [fx, fz] = room.fountain.position ?? [NaN, NaN];
      const clear = half + FOUNTAIN_RADIUS + 0.9;
      if (!(Math.abs(fx) <= w / 2 - clear && Math.abs(fz) <= d / 2 - clear)) error(where, 'fontaine : posée hors de la salle ou trop près d\'un mur');
    }
    for (const [i, zone] of (room.zones ?? []).entries()) {
      const spot = `${where}, zone au sol n° ${i + 1}`;
      const [zx, zz]: number[] = Array.isArray(zone.position) ? zone.position : [NaN, NaN];
      const [zw, zd]: number[] = Array.isArray(zone.size) ? zone.size : [NaN, NaN];
      if (!(zw > 0 && zd > 0)) error(spot, 'dimensions invalides');
      else if (!(Math.abs(zx) + zw / 2 <= w / 2 - half && Math.abs(zz) + zd / 2 <= d / 2 - half)) error(spot, 'elle dépasse de la salle');
      for (const key of ['color', 'border'] as const) {
        if (zone[key] !== undefined && !isColor(zone[key])) error(spot, `couleur invalide : "${zone[key]}" (attendu : "#rrggbb")`);
      }
    }
    for (const [i, lettering] of (room.lettering ?? []).entries()) {
      const spot = `${where}, lettrage n° ${i + 1}`;
      // Dans une rotonde, le lettrage se place par son angle sur le mur courbe ; ailleurs, sur un mur.
      if (room.rotunda) {
        if (!Number.isFinite(lettering.angle)) {
          error(spot, 'dans une rotonde, placez le lettrage par son angle sur le mur courbe ("angle", en degrés, 0 = nord)');
          continue;
        }
      } else if (lettering.angle !== undefined) {
        error(spot, 'placé par un angle, mais la salle n\'est pas une rotonde');
        continue;
      } else if (!WALLS.includes(lettering.wall as WallId)) {
        error(spot, `mur inconnu : "${lettering.wall}"`);
        continue;
      }
      translated(spot, 'texte', lettering.text);
      if (lettering.kind !== undefined && !['title', 'text'].includes(lettering.kind)) error(spot, `genre inconnu : "${lettering.kind}" (title ou text)`);
      const line = lineHeight(lettering);
      if (!(line >= 0.02 && line <= 1)) error(spot, 'hauteur de ligne invalide (entre 2 cm et 1 m)');
      if (lettering.width !== undefined && !(lettering.width >= 0.3 && lettering.width <= 8)) error(spot, 'largeur de paragraphe invalide (entre 30 cm et 8 m)');
      if (!room.rotunda) {
        const along = lettering.wall === 'north' || lettering.wall === 'south' ? w : d;
        if (!(Math.abs(lettering.offset ?? NaN) <= along / 2 - half)) error(spot, 'placé hors du mur');
      }
      const y = lettering.y ?? (lettering.kind === 'text' ? LETTERING.text.y : LETTERING.title.y);
      const top = round ? round.wallHeight : h;
      if (!(y > 0.2 && y < top - 0.1)) error(spot, 'placé hors du mur, en hauteur');
      if (lettering.color !== undefined && !isColor(lettering.color)) error(spot, `couleur invalide : "${lettering.color}" (attendu : "#rrggbb")`);
      if (lettering.counter !== undefined && typeof lettering.counter !== 'boolean') error(spot, 'vitre : indiquez true ou false dans "counter"');
      else if (lettering.counter) {
        const plan = glassCounter(room, lettering.wall, style.wallThickness);
        if (!plan) error(spot, NO_GLASS.replace('posée', 'posé'));
        else {
          if (!(Math.abs(lettering.offset ?? NaN) <= plan.length / 2 - 0.05)) error(spot, 'déborde de la vitre du comptoir');
          if (!(y - line / 2 >= GLASS_BAND.bottom && y + line / 2 <= GLASS_BAND.top)) error(spot, `déborde de la vitre en hauteur : ${GLASS_BAND.text}`);
        }
      }
    }
    if (room.ceiling !== undefined && !CEILINGS.includes(room.ceiling?.type)) error(where, `plafond inconnu : "${room.ceiling?.type}"`);
    if (room.ceiling?.type === 'skylight') {
      const margin = room.ceiling.margin ?? 1.2;
      if (Math.min(w, d) - margin * 2 < 1) error(where, 'verrière : marge trop grande pour la taille de la salle');
      if (room.ceiling.bars !== undefined && room.ceiling.bars !== 'fine') error(where, 'verrière : pour des traverses fines, indiquez "fine" dans "bars"');
    }
    const cove = coveOf(room, resolveDecor(style, room));
    if (cove) {
      if (!(cove.inset >= 0.1 && cove.drop >= 0.1)) error(where, 'plafond flottant : gorge trop fine (minimum 0,1 m)');
      else if (Math.min(w, d) - (half + cove.inset) * 2 < 1) error(where, 'plafond flottant : gorge trop large pour la taille de la salle');
      else if (h - cove.drop < 2.4) error(where, 'plafond flottant : trop bas (minimum 2,4 m sous le panneau)');
    }
    if (room.flyingPages !== undefined) {
      const pages = room.flyingPages;
      const [px, pz]: number[] = Array.isArray(pages?.position) ? pages.position : [];
      if (!(Math.abs(px!) <= w / 2 - half - 0.5 && Math.abs(pz!) <= d / 2 - half - 0.5)) error(where, 'pages volantes : point d\'envol hors de la salle ou trop près d\'un mur');
      if (pages?.count !== undefined && !(Number.isInteger(pages.count) && pages.count >= 3 && pages.count <= 16)) error(where, 'pages volantes : nombre de feuilles invalide (de 3 à 16)');
      if (pages?.images !== undefined && !(Array.isArray(pages.images) && pages.images.every((f) => typeof f === 'string' && f.trim()))) error(where, 'pages volantes : "images" doit être une liste de fichiers');
      if (pages?.direction !== undefined && !Number.isFinite(pages.direction)) error(where, 'pages volantes : direction invalide (en degrés, 0 = nord)');
      if (h < 4.2) error(where, 'pages volantes : plafond trop bas (4,2 m au moins)');
    }
    if (room.soffit !== undefined) {
      const soffit = room.soffit;
      const depths = Array.isArray(soffit?.depth) ? soffit.depth : [soffit?.depth];
      if (!WALLS.includes(soffit?.wall)) error(where, 'faux plafond : mur inconnu (north, south, east ou west)');
      else if (round) error(where, 'faux plafond : une rotonde n\'en reçoit pas');
      else if (!(depths.length >= 1 && depths.length <= 8 && depths.every((v) => typeof v === 'number' && v >= 0.4))) {
        error(where, 'faux plafond : avancée invalide (une à huit valeurs, de 0,4 m au moins)');
      } else {
        // Largeur de la salle en face du mur : le faux plafond en laisse au moins un mètre à découvert.
        const across = (soffit.wall === 'north' || soffit.wall === 'south' ? d : w) - half * 2;
        const deepest = Math.max(...(depths as number[]));
        const under = clearHeight(room, resolveDecor(style, room)) - (soffit.drop ?? 0.6);
        if (deepest > across - 1) error(where, 'faux plafond : il couvrirait presque toute la salle (laissez au moins 1 m à découvert)');
        if (room.ceiling?.type === 'skylight' && deepest > (room.ceiling.margin ?? 1.2) - half - 0.05) error(where, 'faux plafond : il passerait sous la verrière (avancée à réduire, ou marge de la verrière à agrandir)');
        if (soffit.drop !== undefined && !(soffit.drop >= 0.2)) error(where, 'faux plafond : retombée trop faible (minimum 0,2 m)');
        else if (under < 2.4) error(where, 'faux plafond : trop bas (minimum 2,4 m sous sa sous-face)');
      }
      if (soffit?.color !== undefined && !isColor(soffit.color)) error(where, `faux plafond : couleur invalide : "${soffit.color}" (attendu : "#rrggbb")`);
      if (soffit?.spots !== undefined && !(soffit.spots === 0 || (soffit.spots >= 0.6 && soffit.spots <= 5))) error(where, 'faux plafond : écart des spots invalide (0 pour aucun, sinon de 0,6 à 5 m)');
    }
  }
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const a = roomRect(rooms[i], 0.005);
      const b = roomRect(rooms[j], 0.005);
      if (a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ) {
        error(`Salle "${rooms[i].id}"`, `chevauche la salle "${rooms[j].id}"`);
      }
    }
  }

  // --- Portes ----------------------------------------------------------------
  const doors = Array.isArray(museum.doors) ? museum.doors : [];
  for (const door of doors) {
    const where = `Porte de "${door.room}" (mur ${door.wall})`;
    const room = rooms.find((r) => r.id === door.room);
    if (!room) {
      error(where, 'salle inconnue');
      continue;
    }
    if (!WALLS.includes(door.wall)) {
      error(where, 'mur inconnu (north, south, east ou west)');
      continue;
    }
    if (!(door.width >= MIN_DOOR_WIDTH)) error(where, `trop étroite (minimum ${MIN_DOOR_WIDTH} m)`);
    const usable = wallFrame(room, door.wall, half).length;
    if (Math.abs(door.offset) + door.width / 2 > usable / 2) error(where, 'dépasse du mur');
    if (typeof door.height === 'number' && door.height < 2) error(where, 'trop basse (minimum 2 m)');
    if (door.arch !== undefined && door.arch !== 'horseshoe') error(where, `arc inconnu : "${door.arch}"`);
    if (door.arch === 'horseshoe' && door.width < 1.6) error(where, 'trop étroite pour un arc outrepassé (minimum 1,6 m)');
  }
  const layout = buildLayout({ ...museum, rooms, doors }, { wallThickness: style.wallThickness, doorHeight: style.doorHeight });
  for (const door of layout.deadEnds) {
    error(`Porte de "${door.room}" (mur ${door.wall})`, 'ne débouche sur aucune salle voisine');
  }
  // Une porte ne monte pas plus haut que le faux plafond sous lequel elle s'ouvre.
  for (const room of rooms) {
    const soffit = soffitFor(room, resolveDecor(style, room), style.wallThickness);
    if (!soffit) continue;
    for (const passage of layout.passages) {
      if (!passage.rooms.includes(room)) continue;
      // Un point juste derrière la porte, du côté de cette salle.
      const side = passage.rooms[0] === room ? 1 : -1;
      const at = passage.center.clone().addScaledVector(passage.normal, side * (half + 0.1));
      if (underSoffit(room, soffit, style.wallThickness, at.x, at.z) && passage.height > soffit.height - 0.05) error(`Salle "${room.id}"`, 'faux plafond : une porte monte plus haut que lui');
    }
  }

  // --- Départ et accessibilité -------------------------------------------------
  const startRoom = rooms.find((r) => r.id === museum.start?.room);
  if (!startRoom) error('Départ', `salle inconnue : "${museum.start?.room}"`);
  else {
    const s = layout.spawn(startRoom.id);
    if (!inside(layout.standingArea(startRoom), s.x, s.z)) error('Départ', 'la position de départ est hors de la salle ou dans un mur');
    const reachable = layout.reachable(startRoom.id);
    for (const room of rooms) {
      if (!reachable.has(room.id)) error(`Salle "${room.id}"`, 'inaccessible depuis la salle de départ : aucune porte n\'y mène');
    }
  }

  for (const room of rooms) {
    const bottom = room.cubes?.bottom;
    if (bottom !== undefined && (typeof bottom !== 'string' || !bottom || /^[a-z]+:|^\/|\.\./i.test(bottom))) error(`Salle "${room.id}"`, 'cubes : "bottom" doit être une image du dossier du musée, par exemple "images/logo.webp"');
  }

  // --- Ouverture : la caméra derrière l'écran d'accueil ---------------------------
  if (museum.welcome !== undefined) {
    const welcome = museum.welcome as Partial<NonNullable<MuseumConfig['welcome']>> | null;
    const home = rooms.find((r) => r.id === welcome?.room);
    const shots = welcome && typeof welcome === 'object' && (welcome.camera !== undefined || welcome.room !== undefined);
    // Un film : un fichier vidéo du dossier du musée, sans détour par un dossier parent.
    const film = (file: unknown) => typeof file === 'string' && /^[a-z0-9][a-z0-9/_.-]*\.(mp4|webm|m4v)$/i.test(file) && !file.includes('..');
    if (!welcome || typeof welcome !== 'object') error('Accueil', 'réglage de l\'ouverture illisible');
    else if (welcome.video === undefined && !shots) error('Accueil', 'l\'ouverture n\'a ni plan de caméra ni film');
    if (welcome && typeof welcome === 'object' && welcome.video !== undefined) {
      const video = welcome.video as Partial<NonNullable<MuseumConfig['welcome']>['video']> | null;
      if (!video || typeof video !== 'object' || !film(video.src) || (video.small !== undefined && !film(video.small))) {
        error('Accueil', 'film d\'ouverture : un fichier vidéo (.mp4 ou .webm) du dossier du musée, par exemple "videos/intro.mp4"');
      }
    }
    if (!shots || !welcome) {
      // Pas de plans de caméra : rien d'autre à vérifier.
    } else if (!home) error('Accueil', `salle inconnue : "${welcome.room}"`);
    else if (!Array.isArray(welcome.camera) || !welcome.camera.length) error('Accueil', 'la caméra de l\'ouverture a besoin d\'au moins un plan');
    else {
      const point = (p: unknown) => Array.isArray(p) && p.length === 3 && p.every((v) => typeof v === 'number' && Number.isFinite(v));
      welcome.camera.forEach((shot, i) => {
        const where = `Accueil, plan ${i + 1}`;
        if (!point(shot?.position) || !point(shot?.look)) {
          error(where, 'la position de la caméra et le point regardé ont chacun trois nombres : x, hauteur, z');
          return;
        }
        const [x, y, z] = shot.position;
        const [lx, ly, lz] = shot.look;
        if (Math.hypot(lx - x, ly - y, lz - z) < 0.1) error(where, 'le point regardé se confond avec la caméra');
        const inRoom = layout.roomAt(home.position[0] + x, home.position[1] + z);
        if (!inRoom) error(where, 'la caméra est hors du musée');
        else if (y < 0.3 || y > inRoom.size[1] - 0.2) error(where, `la caméra se tient entre 0,3 m du sol et 0,2 m sous le plafond (${inRoom.size[1]} m dans la salle "${inRoom.id}")`);
        if (shot.fov !== undefined && !(typeof shot.fov === 'number' && shot.fov >= 20 && shot.fov <= 90)) error(where, 'le champ de la caméra va de 20 à 90 degrés');
        if (shot.seconds !== undefined && !(typeof shot.seconds === 'number' && shot.seconds > 0 && shot.seconds <= 300)) error(where, 'la durée du trajet va de plus de 0 à 300 secondes');
      });
    }
  }

  // --- Œuvres ------------------------------------------------------------------
  const artIds = new Set<string>();
  for (const room of rooms) {
    if (!Array.isArray(room.artworks)) {
      error(`Salle "${room.id}"`, 'liste d\'œuvres manquante');
      continue;
    }
    const decor = resolveDecor(style, room);
    for (const art of room.artworks) {
      const where = `Œuvre "${art.id}"`;
      if (artIds.has(art.id)) error(where, 'identifiant utilisé par plusieurs œuvres');
      artIds.add(art.id);
      translated(where, 'titre', art.title);
      translated(where, 'technique', art.medium);
      translated(where, 'description', art.description);
      if (art.narration !== undefined) translated(where, 'texte de l\'audioguide', art.narration);
      if (art.testimony !== undefined) {
        if (!art.testimony.audio || typeof art.testimony.audio !== 'object' || !Object.values(art.testimony.audio).some((f) => typeof f === 'string' && f)) error(where, 'témoignage : indiquez son fichier audio');
        translated(where, 'bouton du témoignage', art.testimony.label);
      }
      if (!art.artist) warning(where, 'artiste manquant');
      else if (typeof art.artist !== 'string') translated(where, 'artiste', art.artist);
      if (art.year && typeof art.year !== 'string') translated(where, 'date', art.year);
      if (art.credit !== undefined) translated(where, 'mention', art.credit);
      if (art.link !== undefined && !/^https:\/\/\S+$/.test(String(art.link))) error(where, `lien invalide : "${art.link}" (attendu : une adresse en https://)`);
      if (art.type === 'painting') {
        (art.details ?? []).forEach((detail, i) => {
          const spot = `${where}, détail ${i + 1}`;
          const [x, y]: number[] = Array.isArray(detail.at) ? detail.at : [];
          if (!(x! >= 0 && x! <= 1 && y! >= 0 && y! <= 1)) error(spot, 'position invalide (attendu : deux nombres entre 0 et 1, depuis la gauche puis depuis le haut)');
          translated(spot, 'titre', detail.title);
          translated(spot, 'texte', detail.text);
        });
        if (art.details?.length && !('src' in art.image)) warning(where, 'les détails commentés ne s’affichent que pour une œuvre fournie en fichier image');
        if (art.back !== undefined) {
          const back = art.back as unknown;
          if (!back || typeof back !== 'object' || typeof (back as { src?: unknown }).src !== 'string' || !(back as { src: string }).src.trim()) {
            error(where, 'le verso ("back") doit donner un fichier image : { "src": "images/….webp" }');
          } else if (!('src' in art.image)) {
            warning(where, 'le verso ne se montre que pour une œuvre fournie en fichier image');
          }
        }
      }
      if (art.type === 'painting' && art.rotunda) {
        if (!room.rotunda) error(where, 'placée sur un mur courbe, mais la salle n\'est pas une rotonde');
        if (!Number.isFinite(art.rotunda.angle)) error(where, 'angle invalide (attendu : des degrés, 0 = nord)');
        if (!(art.width > 0 && art.height > 0)) error(where, 'dimensions invalides');
      } else if (art.type === 'painting') checkPainting(art, room, layout, decor, where, error, warning);
      else if (art.type === 'sculpture') {
        if (art.tone !== undefined && !(art.tone > 0 && art.tone <= 1)) error(where, 'réglage "tone" invalide (attendu : un nombre entre 0 et 1)');
        if (art.turn !== undefined && !Number.isFinite(art.turn)) error(where, 'réglage "turn" invalide (attendu : un angle en degrés)');
        checkSculpture(art, room, half, where, error);
      }
      else error(where, `type inconnu : "${(art as ArtworkConfig).type}"`);
    }
    checkOverlaps(room, decor, warning);
  }

  // --- Parcours ----------------------------------------------------------------
  const tourIds = new Set<string>();
  for (const tour of museum.tours ?? []) {
    const where = `Parcours "${tour.id}"`;
    if (tourIds.has(tour.id)) error(where, 'identifiant utilisé par plusieurs parcours');
    tourIds.add(tour.id);
    translated(where, 'nom', tour.name);
    translated(where, 'description', tour.description);
    if (!tour.stops?.length) error(where, 'aucune étape');
    for (const id of tour.stops ?? []) {
      if (!artIds.has(id)) error(where, `étape inconnue : "${id}"`);
    }
  }
}

/** Décor d'une salle : un nom de la bibliothèque, ou des réglages dont chacun doit être connu. */
function checkDecor(room: RoomConfig, where: string, error: Report) {
  if (room.decor === undefined) return;
  const config = typeof room.decor === 'string' ? { preset: room.decor } : room.decor;
  if (!config || typeof config !== 'object') return error(where, 'décor illisible');
  if (config.preset !== undefined && !isDecorId(config.preset)) {
    error(where, `décor inconnu : "${config.preset}" (décors disponibles : ${Object.keys(DECORS).join(', ')})`);
  }
  for (const [name, value] of Object.entries(config.colors ?? {})) {
    if (!isColor(value)) error(where, `décor : couleur invalide pour "${name}" : "${value}" (attendu : "#rrggbb")`);
  }
  if (config.floor !== undefined && !FLOORINGS.includes(config.floor)) error(where, `décor : sol inconnu : "${config.floor}"`);
  if (config.walls !== undefined && !WALL_FINISHES.includes(config.walls)) error(where, `décor : finition de mur inconnue : "${config.walls}"`);
  if (config.baseboard !== undefined && !BASEBOARDS.includes(config.baseboard)) error(where, `décor : bas de mur inconnu : "${config.baseboard}"`);
  if (config.ceiling !== undefined && !['flat', 'cove'].includes(config.ceiling?.type)) {
    error(where, `décor : plafond inconnu : "${config.ceiling?.type}" (une verrière se déclare sur la salle)`);
  }
  for (const key of ['dado', 'frieze'] as const) {
    if (config[key] !== undefined && !(config[key]! >= 0 && config[key]! <= 3)) error(where, `décor : hauteur de ${key === 'dado' ? 'soubassement' : 'frise'} invalide (entre 0 et 3 m)`);
  }
  if (config.gloss !== undefined && !(config.gloss >= 0 && config.gloss <= 1)) error(where, 'décor : brillance du sol invalide (entre 0 et 1)');
  if (config.labels !== undefined && !['light', 'dark'].includes(config.labels)) error(where, `décor : cartels inconnus : "${config.labels}"`);
  const light = config.light;
  if (light?.level !== undefined && !(light.level >= 0 && light.level <= 2)) error(where, 'décor : niveau d\'éclairage invalide (entre 0 et 2)');
  if (light?.spots !== undefined && !(light.spots >= 0 && light.spots <= 4)) error(where, 'décor : force des projecteurs invalide (entre 0 et 4)');
  if (light?.accents !== undefined && !(light.accents >= 0 && light.accents <= 2)) error(where, 'décor : force de l\'éclairage d\'accent des objets invalide (entre 0 et 2)');
  if (light?.tint !== undefined && !isColor(light.tint)) error(where, `décor : teinte de lumière invalide : "${light.tint}" (attendu : "#rrggbb")`);
  for (const [use, id] of Object.entries(config.frames ?? {})) {
    if (!Object.hasOwn(FRAMES, id as string)) error(where, `décor : cadre inconnu pour "${use}" : "${id}" (cadres disponibles : ${Object.keys(FRAMES).join(', ')})`);
  }
}

/** Marge occupée autour d'une œuvre par son passe-partout (ou le vide du cadre) et son cadre. */
/** Demi-largeur occupée sur le mur par un tableau, son passe-partout et son cadre. */
const framedHalfWidth = (art: Extract<ArtworkConfig, { type: 'painting' }>, decor: Decor) => art.width / 2 + frameMargin(art, decor);

/** Faux plafond d'une salle, s'il est assez bien décrit pour être construit (ses erreurs sont signalées avec la salle). */
function soffitFor(room: RoomConfig, decor: Decor, wallThickness: number) {
  const soffit = room.soffit;
  if (!soffit || !WALLS.includes(soffit.wall) || rotundaShape(room)) return null;
  const depths = Array.isArray(soffit.depth) ? soffit.depth : [soffit.depth];
  if (!depths.length || !depths.every((v) => typeof v === 'number' && v > 0)) return null;
  return soffitOf(room, clearHeight(room, decor), wallThickness);
}

/** Plan du comptoir vitré qui longe ce mur, ou null s'il n'y en a pas : la vitre de ses guichets reçoit documents et lettres. */
function glassCounter(room: RoomConfig, wall: WallId | undefined, wallThickness: number) {
  const glazed = (Array.isArray(room.counters) ? room.counters : []).some((c) => typeof c === 'object' && c !== null && c.wall === wall && c.glass === true);
  return glazed && wall ? counterPlan(room, wall, wallThickness) : null;
}

const NO_GLASS = 'posée sur la vitre d\'un guichet, mais aucun comptoir vitré ne longe ce mur (dans "counters" : { "wall": …, "glass": true })';
/** Hauteurs utiles de la vitre d'un guichet : au-dessus de la parclose du plateau, sous la lisse. */
const GLASS_BAND = (() => {
  const bottom = COUNTER.height + 0.03;
  const top = COUNTER.rail - 0.03;
  const m = (x: number) => x.toFixed(2).replace('.', ',');
  return { bottom, top, text: `elle va de ${m(bottom)} m à ${m(top)} m du sol` };
})();

/** Document posé sur la vitre d'un guichet : il lui faut un comptoir vitré le long de son mur, et il tient dans une vitre. */
function checkOnGlass(art: Extract<ArtworkConfig, { type: 'painting' }>, room: RoomConfig, wallThickness: number, where: string, error: Report, warning: Report) {
  const plan = glassCounter(room, art.wall, wallThickness);
  if (!plan) return error(where, NO_GLASS);
  const [left, right] = [art.offset - art.width / 2, art.offset + art.width / 2];
  if (left < -plan.length / 2 + 0.02 || right > plan.length / 2 - 0.02) error(where, 'dépasse de la vitre du comptoir');
  const centerY = art.y ?? ART_CENTER_Y;
  if (centerY - art.height / 2 < GLASS_BAND.bottom || centerY + art.height / 2 > GLASS_BAND.top) error(where, `dépasse de la vitre en hauteur : ${GLASS_BAND.text}`);
  if (plan.posts.some((x) => x > left - 0.03 && x < right + 0.03)) warning(where, 'à cheval sur un montant de laiton : décalez-la pour qu\'elle tienne dans une seule vitre');
  if (art.frame !== undefined || art.mat !== undefined || art.turn !== undefined) warning(where, 'sur la vitre d\'un guichet, une œuvre n\'a ni cadre, ni passe-partout, ni angle : "frame", "mat" et "turn" ne servent pas');
}

function checkPainting(
  art: Extract<ArtworkConfig, { type: 'painting' }>,
  room: RoomConfig,
  layout: ReturnType<typeof buildLayout>,
  decor: Decor,
  where: string,
  error: Report,
  warning: Report,
) {
  if (!WALLS.includes(art.wall)) return error(where, 'mur inconnu (north, south, east ou west)');
  if (!(art.width > 0 && art.height > 0)) return error(where, 'dimensions invalides');
  if (art.frame !== undefined && !isFrameId(art.frame)) error(where, `cadre inconnu : "${art.frame}"`);
  if (art.mat !== undefined && !(art.mat >= 0 && art.mat <= 0.4)) error(where, 'passe-partout invalide (entre 0 et 0,4 m)');
  if (art.turn !== undefined && !(Math.abs(art.turn) <= 60)) error(where, 'angle invalide (entre -60 et 60 degrés)');
  if (art.thickness !== undefined && !(art.thickness > 0 && art.thickness <= 1)) error(where, 'épaisseur invalide (entre 0 et 1 m)');
  const reach = framedHalfWidth(art, decor);
  const usable = wallFrame(room, art.wall, layout.wallThickness / 2).length;
  if (Math.abs(art.offset) + reach > usable / 2) error(where, 'dépasse du mur');
  for (const gap of layout.openings(room.id, art.wall)) {
    if (Math.abs(art.offset - gap.offset) < reach + gap.width / 2) error(where, 'accrochée en travers d\'une porte');
  }
  const margin = frameMargin(art, decor);
  const centerY = art.y ?? ART_CENTER_Y;
  if (art.y !== undefined && !(art.y > 0)) error(where, 'hauteur d\'accrochage invalide');
  if (centerY + art.height / 2 + margin > room.size[1] - 0.1) error(where, 'trop haute pour le plafond de la salle');
  // Sous un faux plafond, la hauteur disponible est celle de sa sous-face.
  const soffit = soffitFor(room, decor, layout.wallThickness);
  if (soffit) {
    const frame = wallFrame(room, art.wall, layout.wallThickness / 2);
    const at = frame.center.clone().addScaledVector(frame.tangent, art.offset).addScaledVector(frame.normal, 0.1);
    if (underSoffit(room, soffit, layout.wallThickness, at.x, at.z) && centerY + art.height / 2 + margin > soffit.height - 0.05) error(where, 'trop haute pour le faux plafond de la salle');
  }
  // Un objet sans cadre peut descendre presque jusqu'au sol, comme une porte ; un tableau, non.
  if (centerY - art.height / 2 - margin < (art.frameless ? 0.03 : 0.2)) error(where, 'trop haute : elle toucherait le sol');
  if (art.counter !== undefined && typeof art.counter !== 'boolean') error(where, 'vitre : indiquez true ou false dans "counter"');
  else if (art.counter) checkOnGlass(art, room, layout.wallThickness, where, error, warning);

  const image = art.image as { src?: unknown; generator?: unknown } | undefined;
  if (typeof image?.src === 'string') {
    if (!image.src.trim()) error(where, 'image : chemin vide');
    const { width, height } = image as { width?: number; height?: number };
    if (width !== undefined || height !== undefined) {
      if (!(width! > 0 && height! > 0)) error(where, 'image : dimensions invalides');
      else if (Math.abs(art.width / art.height / (width! / height!) - 1) > 0.02) {
        warning(where, 'ses proportions ne sont pas celles de son image, qui sera déformée : relancez « npm run images »');
      }
    }
  } else if (!PAINTING_GENERATORS.includes(image?.generator as string)) {
    error(where, 'image : indiquez "src" (fichier) ou un "generator" connu');
  }
}

function checkSculpture(
  art: Extract<ArtworkConfig, { type: 'sculpture' }>,
  room: RoomConfig,
  half: number,
  where: string,
  error: Report,
) {
  if (!(art.height > 0 && art.plinth >= 0)) return error(where, 'dimensions invalides');
  const coin = art.model as { coin?: unknown; metal?: unknown } | undefined;
  if (art.vitrine || coin?.coin !== undefined) {
    // Pièce de monnaie : elle n'a de place que dans une vitrine de sa salle.
    if (typeof coin?.coin !== 'string') return error(where, 'pièce : indiquez l\'image de sa face dans "model.coin"');
    const back = (coin as { coinBack?: unknown }).coinBack;
    if (back !== undefined && !(typeof back === 'string' && back.trim())) error(where, 'pièce : "model.coinBack" doit donner l\'image de son autre face');
    if (!COIN_METALS.includes(coin.metal as string)) error(where, `métal inconnu : "${coin.metal}" (gold, silver ou bronze)`);
    if (!(room.vitrines ?? []).some((v) => v.id === art.vitrine?.id)) return error(where, `vitrine inconnue : "${art.vitrine?.id}"`);
    if (!(Number.isInteger(art.vitrine!.slot) && art.vitrine!.slot >= 0 && art.vitrine!.slot < SLOTS.length)) error(where, `place invalide dans la vitrine (de 0 à ${SLOTS.length - 1})`);
    if (art.height > 0.12) error(where, 'pièce trop grande pour une vitrine (diamètre maximal : 12 cm)');
    return;
  }
  if (art.cardSide !== undefined && !WALLS.includes(art.cardSide)) error(where, `côté du cartel inconnu : "${art.cardSide}" (north, south, east ou west)`);
  if (art.hood !== undefined && typeof art.hood !== 'boolean') error(where, 'cloche de verre : indiquez true ou false dans "hood"');
  if (art.sourcePhoto !== undefined && !(typeof art.sourcePhoto === 'string' && art.sourcePhoto.trim())) error(where, 'photographie de l\'objet réel : indiquez son fichier dans "sourcePhoto"');
  if (art.plinthSide !== undefined && !(typeof art.plinthSide === 'number' && art.plinthSide >= 0.2 && art.plinthSide <= 2)) error(where, 'côté du socle : indiquez une longueur en mètres, de 0,2 à 2 ("plinthSide")');
  const [w, h, d] = room.size;
  const clear = half + 0.5;
  if (Math.abs(art.position[0]) > w / 2 - clear || Math.abs(art.position[1]) > d / 2 - clear) {
    error(where, 'posée hors de la salle ou trop près d\'un mur');
  }
  if (art.height + art.plinth > h - 0.1) error(where, 'trop haute pour le plafond de la salle');
  const model = art.model as { src?: unknown; generator?: unknown } | undefined;
  if (typeof model?.src === 'string') {
    if (!/\.glb$/i.test(model.src)) error(where, 'modèle : le fichier doit être au format GLB');
  } else {
    if (!SCULPTURE_GENERATORS.includes(model?.generator as string)) error(where, 'modèle : indiquez "src" (fichier GLB) ou un "generator" connu');
    if (!SCULPTURE_MATERIALS.includes(art.material as string)) error(where, `matériau inconnu : "${art.material}"`);
  }
}

/**
 * Deux tableaux qui se recouvrent sur un même mur : gênant, mais pas bloquant. Sur un mur, deux œuvres se gênent
 * dès qu'elles se recouvrent en largeur. La vitre d'un comptoir est à part : ses documents, qui peuvent s'y ranger
 * les uns au-dessus des autres, ne se gênent que s'ils se recouvrent en largeur et en hauteur.
 */
function checkOverlaps(room: RoomConfig, decor: Decor, warning: Report) {
  for (const wall of WALLS) {
    const onWall = room.artworks.filter((a) => a.type === 'painting' && !a.rotunda && a.wall === wall) as Extract<ArtworkConfig, { type: 'painting' }>[];
    for (const glass of [false, true]) {
      const hung = onWall.filter((a) => (a.counter === true) === glass);
      for (let i = 0; i < hung.length; i++) {
        for (let j = i + 1; j < hung.length; j++) {
          const gap = Math.abs(hung[i].offset - hung[j].offset) - framedHalfWidth(hung[i], decor) - framedHalfWidth(hung[j], decor);
          const rise = Math.abs((hung[i].y ?? ART_CENTER_Y) - (hung[j].y ?? ART_CENTER_Y)) - (hung[i].height + hung[j].height) / 2;
          if (gap < 0 && (!glass || rise < 0)) warning(`Œuvre "${hung[i].id}"`, `recouvre l'œuvre "${hung[j].id}" ${glass ? 'sur la vitre du comptoir' : 'sur le mur'} ${wall}`);
        }
      }
    }
  }
}
