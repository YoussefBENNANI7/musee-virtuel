import * as THREE from 'three';
import { EYE_HEIGHT } from './layout';

/**
 * Cartel en pupitre : une tablette inclinée vers le visiteur, portée par le socle d'un objet. Collé à plat sur le
 * côté du socle, un cartel ne se lit pas quand on regarde l'objet de près, d'en haut ; incliné, il fait face au
 * regard. Le titre y vient en premier, puis la date, puis l'auteur ou la collection.
 *
 * Tout se mesure dans le plan qui coupe le socle par son milieu : `out`, la distance à la face du socle, vers le
 * visiteur ; `y`, la hauteur au-dessus du sol.
 */

export const LECTERN = {
  /** Largeur de la tablette, au plus (elle ne dépasse jamais du socle), et longueur de sa pente, en mètres. */
  width: 0.44,
  length: 0.24,
  /** Pente de la tablette, au-dessus de l'horizontale : à 40°, elle fait face au regard d'un visiteur tout proche. */
  slope: THREE.MathUtils.degToRad(40),
  thickness: 0.012,
  /** Bord de la tablette laissé nu autour du texte. */
  border: 0.007,
  /** En dessous de cette hauteur de socle, la tablette ne tient plus sur son bord : elle se pose au sol, devant lui. */
  minPlinth: 0.6,
  /** Hauteur du bord haut d'une tablette posée au sol, et sa pente, plus couchée : on la lit de plus loin, debout. */
  floorTop: 0.3,
  floorSlope: THREE.MathUtils.degToRad(28),
};

/** Place d'une tablette, vue en coupe : `out` se compte depuis la face du socle, vers le visiteur. */
export interface LecternPlace {
  /** Largeur de la tablette, et longueur de sa pente. */
  width: number;
  length: number;
  /** Pente de la tablette (radians). */
  slope: number;
  /** Vrai pour une tablette posée au sol, devant un socle bas. */
  floor: boolean;
  /** Bord haut de la tablette : sa distance à la face du socle, et sa hauteur. */
  start: number;
  top: number;
  /** Centre de la tablette. */
  out: number;
  y: number;
  /** Bord bas : le point le plus avancé vers le visiteur, et le plus bas. */
  edgeOut: number;
  edgeY: number;
}

/**
 * Place de la tablette d'un socle de hauteur `plinth` et de côté `side`. `overhang` : ce dont l'objet déborde du
 * socle, de ce côté ; la tablette s'en écarte, sinon l'objet la cacherait à qui la regarde d'en haut.
 */
export function lecternPlace(plinth: number, side: number, overhang = 0): LecternPlace {
  const floor = plinth < LECTERN.minPlinth;
  const over = Math.max(0, overhang);
  const slope = floor ? LECTERN.floorSlope : LECTERN.slope;
  // Une tablette plus étroite que d'ordinaire garde ses proportions.
  const width = Math.max(0.2, Math.min(LECTERN.width, side - 0.06));
  const length = (LECTERN.length * width) / LECTERN.width;
  // Sur le bord du socle, juste sous son arête, et d'autant plus bas que l'objet déborde ; au sol, à hauteur de
  // cheville, juste devant l'objet.
  const top = floor ? Math.max(LECTERN.floorTop, plinth + 0.06) : plinth - 0.015 - Math.min(0.2, over);
  const start = floor ? over + (over > 0 ? 0.03 : 0) : 0;
  const reach = length * Math.cos(slope);
  const drop = length * Math.sin(slope);
  return { width, length, slope, floor, start, top, out: start + reach / 2, y: top - drop / 2, edgeOut: start + reach, edgeY: top - drop };
}

/** Ce qu'il faut cadrer pour voir ensemble un objet et son cartel : le haut de l'objet, et le bord bas de la tablette. */
export interface LecternSight {
  /** Hauteur du haut de l'objet. */
  top: number;
  /** Hauteur du bord bas de la tablette, et sa distance à l'axe de l'objet, vers le visiteur. */
  bottom: number;
  out: number;
}

/**
 * Regard d'un visiteur placé à `reach` mètres de l'axe de l'objet, du côté du cartel : l'angle qui vise le milieu
 * entre le haut de l'objet et le bas du cartel (`pitch`, négatif vers le bas), et le demi-angle qui les sépare.
 */
export function lecternSight(sight: LecternSight, reach: number, eye = EYE_HEIGHT): { pitch: number; half: number } {
  const up = Math.atan2(sight.top - eye, reach);
  const down = Math.atan2(sight.bottom - eye, Math.max(0.05, reach - sight.out));
  return { pitch: (up + down) / 2, half: (up - down) / 2 };
}

/**
 * Plus petite distance à l'axe de l'objet, à partir de `from`, d'où l'objet et son cartel tiennent ensemble à l'écran.
 * `limit` : la tangente du demi-angle que l'écran peut montrer en hauteur, marge comprise.
 */
export function lecternReach(sight: LecternSight, limit: number, from: number): number {
  for (let reach = from; reach < from + 3; reach += 0.05) {
    if (Math.tan(lecternSight(sight, reach).half) <= limit) return reach;
  }
  return from + 3;
}

/**
 * Console qui porte la tablette : un coin plein, dans le plan (z vers le visiteur, y vers le haut), étiré sur la
 * largeur x. Son dessus suit la pente de la tablette ; son dessous est horizontal, ou repose au sol.
 */
export function lecternWedge(place: LecternPlace, inset = 0.03): THREE.BufferGeometry {
  const half = Math.max(0.02, place.width / 2 - inset);
  // Un peu en retrait du bord bas de la tablette, qui la déborde comme une feuille.
  const back = place.start;
  const front = place.edgeOut - 0.02;
  const low = place.top - (front - back) * Math.tan(place.slope);
  // Le contour, vu de côté, dans le sens qui met ses faces vers l'extérieur. Posée au sol, la console y descend.
  const section: [number, number][] = place.floor ? [[back, place.top], [front, low], [front, 0], [back, 0]] : [[back, place.top], [front, low], [back, low]];
  const position: number[] = [];
  const push = (x: number, [z, y]: [number, number]) => position.push(x, y, z);
  const n = section.length;
  // Les deux joues.
  for (let k = 1; k < n - 1; k++) {
    push(half, section[0]);
    push(half, section[k]);
    push(half, section[k + 1]);
    push(-half, section[0]);
    push(-half, section[k + 1]);
    push(-half, section[k]);
  }
  // Les faces qui les relient.
  for (let k = 0; k < n; k++) {
    const a = section[k];
    const b = section[(k + 1) % n];
    push(-half, a);
    push(half, b);
    push(half, a);
    push(-half, a);
    push(-half, b);
    push(half, b);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Coupe un texte en lignes qui tiennent dans la largeur donnée, sans couper les mots. */
function wrap(g: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Corps possibles du titre, du plus grand au plus petit : on garde le plus grand qui tient dans la hauteur prévue. */
export const LECTERN_TITLE_SIZES = [108, 96, 84, 74, 64, 56];

/**
 * Texte de la tablette : le titre, en grand ; un filet de la couleur d'accent du musée ; la date ; puis, en bas, en
 * petites capitales, l'auteur ou la collection. `dark` : dans une salle obscure, une tablette sombre à lettres claires.
 */
export function lecternTexture(title: string, year: string, artist: string, options: { accent: string; dark?: boolean; anisotropy?: number; size?: number }): THREE.Texture {
  const width = options.size ?? 1024;
  const height = Math.round((width * (LECTERN.length - LECTERN.border * 2)) / (LECTERN.width - LECTERN.border * 2));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d')!;
  // Tout est dessiné pour une largeur de 1024 points, puis mis à l'échelle.
  const k = width / 1024;
  g.scale(k, k);
  const W = 1024;
  const H = height / k;
  const dark = options.dark === true;
  g.fillStyle = dark ? '#191a1d' : '#fbfaf6';
  g.fillRect(0, 0, W, H);
  const margin = 60;
  const inner = W - margin * 2;
  const spaced = g as CanvasRenderingContext2D & { letterSpacing?: string };
  g.textBaseline = 'alphabetic';

  // L'auteur ou la collection, en bas, en petites capitales espacées : sa hauteur fixe la place qui reste au titre.
  g.font = '600 30px system-ui, "Helvetica Neue", Arial, sans-serif';
  // L'espacement des lettres n'existe pas partout : on le demande, sans en dépendre.
  spaced.letterSpacing = '3px';
  const last = artist.trim() ? wrap(g, artist.toUpperCase(), inner).slice(0, 2) : [];
  spaced.letterSpacing = '0px';
  const hasYear = year.trim() !== '';
  const below = (hasYear ? 96 : 30) + last.length * 40 + (last.length ? 26 : 0);

  // Le titre : le plus grand corps dont les lignes tiennent au-dessus.
  const room = H - margin * 2 - below;
  let size = LECTERN_TITLE_SIZES[LECTERN_TITLE_SIZES.length - 1];
  let lines: string[] = [];
  for (const candidate of LECTERN_TITLE_SIZES) {
    g.font = `italic ${candidate}px Georgia, 'Times New Roman', serif`;
    lines = wrap(g, title, inner);
    size = candidate;
    if (lines.length * candidate * 1.12 <= room) break;
  }
  const leading = size * 1.12;
  const most = Math.max(1, Math.floor(room / leading));
  if (lines.length > most) lines = [...lines.slice(0, most - 1), `${lines[most - 1].replace(/\s+\S*$/, '')}…`];
  g.fillStyle = dark ? '#ece7dc' : '#1c1b19';
  let y = margin + size * 0.8;
  for (const line of lines) {
    g.fillText(line, margin, y, inner);
    y += leading;
  }

  // Le filet, puis la date.
  const rule = y - leading + size * 0.36;
  g.fillStyle = options.accent;
  g.fillRect(margin, rule, 110, 6);
  if (hasYear) {
    g.fillStyle = dark ? '#c9c3b6' : '#3f3c37';
    g.font = `56px Georgia, 'Times New Roman', serif`;
    g.fillText(year, margin, rule + 78, inner);
  }

  g.fillStyle = dark ? '#a9a498' : '#6b6760';
  g.font = '600 30px system-ui, "Helvetica Neue", Arial, sans-serif';
  spaced.letterSpacing = '3px';
  last.forEach((line, i) => g.fillText(line, margin, H - margin + 6 - (last.length - 1 - i) * 40, inner));
  spaced.letterSpacing = '0px';

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = options.anisotropy ?? 8;
  return texture;
}
