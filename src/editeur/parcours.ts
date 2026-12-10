/**
 * Parcours et détails commentés, sans écran (testés seuls).
 *
 * - Un parcours propose au visiteur une suite d'œuvres à voir dans l'ordre (`tours` de museum.json).
 * - Un détail désigne un endroit de la photo d'une œuvre, avec un titre et quelques lignes (`details`).
 *
 * Le moteur de visite sait déjà les montrer : ces règles les écrivent comme il les attend. Une exigence
 * compte plus que les autres : la visite refuse de s'ouvrir si un parcours est vide, ou s'il passe par une
 * œuvre qui n'est accrochée dans aucune salle. `tidyTours`, appelé après chaque modification, y veille.
 */
import type { ArtworkConfig, DetailConfig, L10n, MuseumConfig, PaintingConfig, TourConfig } from '../engine/types';
import { allWorks, slugify, unique } from './modele';

/** Zone gardée d'une photo, de 0 à 1 : depuis la gauche, depuis le haut, largeur, hauteur. */
export interface Zone {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const WHOLE: Zone = { x: 0, y: 0, w: 1, h: 1 };

const say = (museum: MuseumConfig, value: L10n | string | undefined) =>
  typeof value === 'string' ? value : (value?.[museum.defaultLang] ?? Object.values(value ?? {})[0] ?? '').trim();
const quoted = (name: string) => `«\u00a0${name}\u00a0»`;
const titleIn = (museum: MuseumConfig, art: ArtworkConfig | undefined) => say(museum, art?.title) || 'Sans titre';
const tourName = (museum: MuseumConfig, tour: TourConfig) => say(museum, tour.name) || 'Sans nom';
/** Un texte vide dans chaque langue du musée. */
const blank = (museum: MuseumConfig): L10n => Object.fromEntries(museum.langs.map((lang) => [lang, '']));

// --- Parcours ---------------------------------------------------------------------------------------------

/** Les œuvres accrochées, salle par salle : les seules qu'un parcours peut montrer. */
export const hungWorks = (museum: MuseumConfig): ArtworkConfig[] => museum.rooms.flatMap((r) => r.artworks);

/** Nom proposé pour un nouveau parcours : « Parcours 1 », « Parcours 2 »… */
export function newTourName(museum: MuseumConfig): string {
  const taken = new Set((museum.tours ?? []).map((t) => tourName(museum, t)));
  let n = (museum.tours?.length ?? 0) + 1;
  while (taken.has(`Parcours ${n}`)) n++;
  return `Parcours ${n}`;
}

/**
 * Crée un parcours qui commence par une œuvre accrochée, et l'ajoute au musée. Son identifiant vient de son
 * premier nom et ne change plus : une adresse qui lance ce parcours reste bonne quand on le renomme.
 */
export function addTour(museum: MuseumConfig, first: string, name = newTourName(museum)): TourConfig {
  if (!hungWorks(museum).some((a) => a.id === first)) throw new Error(`œuvre non accrochée : ${first}`);
  const tour: TourConfig = {
    id: unique(slugify(name, 'parcours'), (museum.tours ?? []).map((t) => t.id)),
    name: { ...blank(museum), [museum.defaultLang]: name },
    description: blank(museum),
    stops: [first],
  };
  museum.tours = [...(museum.tours ?? []), tour];
  return tour;
}

/** Ajoute une œuvre à la fin du parcours. Faux si elle y est déjà. */
export function addStop(tour: TourConfig, id: string): boolean {
  if (tour.stops.includes(id)) return false;
  tour.stops.push(id);
  return true;
}

/** Avance (-1) ou recule (+1) une œuvre d'un cran dans le parcours. Faux si elle est déjà au bout. */
export function moveStop(tour: TourConfig, index: number, direction: -1 | 1): boolean {
  const other = index + direction;
  if (index < 0 || index >= tour.stops.length || other < 0 || other >= tour.stops.length) return false;
  [tour.stops[index], tour.stops[other]] = [tour.stops[other]!, tour.stops[index]!];
  return true;
}

/** Retire une œuvre du parcours. La dernière reste : un parcours vide empêcherait le musée de s'ouvrir. */
export function removeStop(tour: TourConfig, index: number): boolean {
  if (tour.stops.length <= 1 || index < 0 || index >= tour.stops.length) return false;
  tour.stops.splice(index, 1);
  return true;
}

/** Supprime un parcours. */
export function removeTour(museum: MuseumConfig, tour: TourConfig) {
  museum.tours = (museum.tours ?? []).filter((t) => t !== tour);
}

/**
 * Garde les parcours valides après une modification : une œuvre qui n'est plus accrochée (mise en réserve,
 * supprimée, ou délogée d'une salle trop petite) quitte les parcours, et un parcours resté sans œuvre est
 * retiré. Renvoie ce qui a changé, en mots, pour le dire à l'utilisateur.
 */
export function tidyTours(museum: MuseumConfig): string[] {
  if (!museum.tours?.length) return [];
  const hung = new Set(hungWorks(museum).map((a) => a.id));
  const works = new Map(allWorks(museum).map((a) => [a.id, a]));
  const gone = new Set<string>();
  const shortened: TourConfig[] = [];
  for (const tour of museum.tours) {
    const kept = tour.stops.filter((id) => hung.has(id));
    if (kept.length === tour.stops.length) continue;
    for (const id of tour.stops) if (!hung.has(id)) gone.add(id);
    tour.stops = kept;
    shortened.push(tour);
  }
  // Vidé ici, ou déjà vide : une œuvre supprimée en quitte les parcours avant ce rangement.
  const emptied = museum.tours.filter((t) => t.stops.length === 0);
  if (!gone.size && !emptied.length) return [];
  for (const tour of emptied) removeTour(museum, tour);
  const notes: string[] = [];
  const remaining = shortened.filter((t) => t.stops.length > 0);
  if (remaining.length) {
    const who = gone.size === 1
      ? `l’œuvre ${quoted(titleIn(museum, works.get([...gone][0]!)))} n’est plus accrochée\u00a0: elle quitte`
      : `${gone.size} œuvres qui ne sont plus accrochées quittent`;
    notes.push(`${who} ${remaining.length > 1 ? `${remaining.length} parcours` : `le parcours ${quoted(tourName(museum, remaining[0]!))}`}`);
  }
  if (emptied.length === 1) notes.push(`le parcours ${quoted(tourName(museum, emptied[0]!))}, vide désormais, est retiré`);
  else if (emptied.length > 1) notes.push(`${emptied.length} parcours, vides désormais, sont retirés`);
  return notes;
}

// --- Détails commentés ------------------------------------------------------------------------------------

const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n));
const point = (x: number, y: number): [number, number] => [Math.round(clamp(x) * 1000) / 1000, Math.round(clamp(y) * 1000) / 1000];

/** Pose un détail à un endroit de la photo : de 0 à 1, depuis la gauche puis depuis le haut. */
export function addDetail(museum: MuseumConfig, art: PaintingConfig, x: number, y: number): DetailConfig {
  const detail: DetailConfig = { at: point(x, y), title: blank(museum), text: blank(museum) };
  art.details = [...(art.details ?? []), detail];
  return detail;
}

/** Déplace un détail sur la photo. */
export function moveDetail(detail: DetailConfig, x: number, y: number) {
  detail.at = point(x, y);
}

/** Retire un détail. Sans détail, l'œuvre n'en garde pas la liste vide. */
export function removeDetail(art: PaintingConfig, detail: DetailConfig) {
  art.details = (art.details ?? []).filter((d) => d !== detail);
  if (art.details.length === 0) delete art.details;
}

/**
 * Recadrer une photo change ce que montre chaque endroit : les détails suivent ce qu'ils désignent.
 * `before` et `after` : la zone de la photo d'origine gardée avant et après le recadrage. Un détail sorti du
 * nouveau cadre est posé tout près du bord ; renvoie leur nombre, pour qu'on les replace.
 */
export function followCrop(details: DetailConfig[], before: Zone, after: Zone): number {
  let outside = 0;
  for (const detail of details) {
    const x = (before.x + detail.at[0] * before.w - after.x) / after.w;
    const y = (before.y + detail.at[1] * before.h - after.y) / after.h;
    const out = x < 0 || x > 1 || y < 0 || y > 1;
    if (out) outside++;
    detail.at = out ? point(clamp(x, 0.03, 0.97), clamp(y, 0.03, 0.97)) : point(x, y);
  }
  return outside;
}
