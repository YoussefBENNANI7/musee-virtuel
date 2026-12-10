import type { ArtworkConfig, ImageSource, L10n, MuseumConfig, PaintingConfig, RoomConfig } from '../engine/types';
import { allWorks, hangIn, newPainting, slugify, titleFromFile, toReserve, unique } from './modele';
import { TableError, type Sheet, type SheetOut } from './tableur';

/*
 * Import d'un tableau d'œuvres : une ligne par œuvre, avec le nom de sa photo, ses textes, sa taille et sa salle.
 * Les règles d'abord (planImport), sans rien changer : ce qui sera créé ou complété, et ce qui ne va pas.
 * Puis, une fois les photos envoyées par la page, applyImport fait ce qui était prévu.
 * Rien ici ne touche à l'écran ni au disque : tout se teste seul.
 */

type StoredImage = Extract<ImageSource, { src: string }>;

/** Ce qu'une colonne peut contenir. */
export type Field = 'photo' | 'ref' | 'title' | 'artist' | 'year' | 'medium' | 'height' | 'width' | 'dimensions' | 'description' | 'credit' | 'link' | 'room';
/** Textes qui s'écrivent dans chaque langue du musée. */
export type TextField = 'title' | 'medium' | 'description' | 'credit';
const TEXT_FIELDS: TextField[] = ['title', 'medium', 'description', 'credit'];

/** Noms de colonnes reconnus, une fois simplifiés (sans accents, sans majuscules, ponctuation réduite à des espaces). */
const NAMES: Record<Field, string[]> = {
  photo: ['photo', 'photos', 'fichier', 'nom du fichier', 'fichier photo', 'nom de la photo', 'image', 'photographie', 'visuel', 'file', 'filename', 'picture'],
  ref: ['reference', 'reference ne pas modifier', 'ref', 'identifiant', 'id'],
  title: ['titre', 'title', 'titre de l oeuvre', 'oeuvre', 'nom de l oeuvre', 'intitule'],
  artist: ['artiste', 'artist', 'auteur', 'auteurs', 'createur', 'artiste ou origine', 'origine'],
  year: ['date', 'annee', 'year', 'datation', 'epoque'],
  medium: ['technique', 'medium', 'materiaux', 'materiau', 'matiere', 'technique et materiaux', 'support'],
  height: ['hauteur', 'hauteur cm', 'h', 'h cm', 'height', 'haut'],
  width: ['largeur', 'largeur cm', 'l', 'l cm', 'width', 'larg'],
  dimensions: ['dimensions', 'dimensions cm', 'taille', 'format', 'mesures', 'size'],
  description: ['commentaire', 'commentaires', 'cartel', 'texte', 'texte du cartel', 'description', 'notice', 'texte pour le visiteur', 'presentation'],
  credit: ['mention', 'mentions', 'credit', 'credits', 'credit photo', 'copyright', 'droits', 'collection'],
  link: ['lien', 'lien vers une notice', 'url', 'adresse', 'site', 'lien internet', 'link'],
  room: ['salle', 'room', 'piece', 'section', 'salle d exposition'],
};

/** Langues que l'on peut trouver au bout d'un nom de colonne : « Titre (anglais) », « Commentaire EN ». */
const LANG_WORDS: Record<string, string[]> = {
  fr: ['francais', 'fr', 'french'],
  en: ['anglais', 'en', 'english', 'eng'],
  ar: ['arabe', 'ar', 'arabic'],
  es: ['espagnol', 'es', 'spanish'],
  de: ['allemand', 'de', 'german'],
  it: ['italien', 'it', 'italian'],
  pt: ['portugais', 'pt', 'portuguese'],
  nl: ['neerlandais', 'nl', 'dutch'],
  zh: ['chinois', 'zh', 'chinese'],
  ja: ['japonais', 'ja', 'japanese'],
};
export const LANG_LABELS: Record<string, string> = { fr: 'français', en: 'anglais', ar: 'arabe', es: 'espagnol', de: 'allemand', it: 'italien', pt: 'portugais', nl: 'néerlandais', zh: 'chinois', ja: 'japonais' };

/** Texte comparable : sans accents ni majuscules, la ponctuation réduite à des espaces. */
export function simplify(text: string): string {
  return text
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const fieldOf = (name: string) => (Object.entries(NAMES) as [Field, string[]][]).find(([, names]) => names.includes(name))?.[0];
const langOfWord = (word: string | undefined) => (word ? Object.entries(LANG_WORDS).find(([, words]) => words.includes(word))?.[0] : undefined);

/** Ce que contient une colonne, d'après son titre ; la langue est celle du musée si le titre n'en dit rien. */
export function recognize(header: string, defaultLang: string): { field: Field; lang: string } | undefined {
  const name = simplify(header);
  if (!name) return undefined;
  const direct = fieldOf(name);
  if (direct) return { field: direct, lang: defaultLang };
  const words = name.split(' ');
  for (const [rest, lang] of [[words.slice(0, -1), langOfWord(words.at(-1))], [words.slice(1), langOfWord(words[0])]] as const) {
    if (!lang || rest.length === 0) continue;
    // « Titre en anglais » : la préposition s'en va avec la langue.
    const field = fieldOf(rest.join(' ')) ?? (rest.length > 1 && ['en', 'in'].includes(rest.at(-1)!) ? fieldOf(rest.slice(0, -1).join(' ')) : undefined);
    if (field) return { field, lang };
  }
  return undefined;
}

export interface Column {
  index: number;
  field: Field;
  lang: string;
  header: string;
}

/** La ligne des titres de colonnes : la première, parmi les quinze premières, qui en nomme au moins deux. */
function findHeader(sheet: Sheet, museum: MuseumConfig): { row: number; columns: Column[]; ignored: string[] } | null {
  for (let r = 0; r < Math.min(sheet.rows.length, 15); r++) {
    const found = sheet.rows[r].map((cell, index) => ({ index, header: cell.trim(), match: recognize(cell, museum.defaultLang) }));
    const known = found.filter((f) => f.match);
    if (known.length < 2 || !known.some((f) => ['photo', 'ref', 'title'].includes(f.match!.field))) continue;
    const columns: Column[] = [];
    const ignored: string[] = [];
    for (const { index, header, match } of found) {
      if (!header) continue;
      if (!match) {
        ignored.push(`« ${header} »`);
        continue;
      }
      const text = (TEXT_FIELDS as Field[]).includes(match.field);
      if (text && !museum.langs.includes(match.lang)) {
        ignored.push(`« ${header} » (le musée n’est pas en ${LANG_LABELS[match.lang] ?? match.lang})`);
        continue;
      }
      const lang = text ? match.lang : museum.defaultLang;
      if (columns.some((c) => c.field === match.field && c.lang === lang)) {
        ignored.push(`« ${header} » (en double)`);
        continue;
      }
      columns.push({ index, field: match.field, lang, header });
    }
    return { row: r, columns, ignored };
  }
  return null;
}

export const NO_HEADER =
  'Ce tableau n’a pas de ligne de titres reconnue. La première ligne doit nommer les colonnes : « Photo », « Titre », « Artiste »… Le plus simple : partir du tableau à remplir, à télécharger dans l’éditeur.';

// --- Valeurs d'une ligne ------------------------------------------------------------------------

/** Ce qu'une ligne apporte à une œuvre. Une case vide n'apporte rien : elle ne change rien. */
export interface WorkValues {
  texts: Partial<Record<TextField, L10n>>;
  artist?: string;
  year?: string;
  link?: string;
  /** Hauteur et largeur, en mètres. */
  height?: number;
  width?: number;
}

/** Limites de l'éditeur pour la taille d'une œuvre, en mètres (celles de sa fiche). */
const HEIGHT = [0.05, 6];
const WIDTH = [0.05, 9];

/** Longueur en mètres d'après un texte : « 65 », « 65,5 cm », « 1,2 m », « 650 mm » (en centimètres par défaut). */
export function parseLength(text: string): number | undefined {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m)?\.?\s*$/i.exec(text);
  if (!m) return undefined;
  const value = Number(m[1].replace(',', '.'));
  const unit = (m[2] ?? 'cm').toLowerCase();
  return unit === 'm' ? value : unit === 'mm' ? value / 1000 : value / 100;
}

/** Hauteur et largeur d'après « 65 × 81 cm », « 65 x 81 », « H. 65 ; L. 81 cm » : la hauteur d'abord, comme sur un cartel. */
export function parseDimensions(text: string): { height?: number; width?: number } | undefined {
  const numbers = [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*(cm|mm|m\b)?/gi)].map((m) => ({ value: Number(m[1].replace(',', '.')), unit: m[2]?.toLowerCase() }));
  if (numbers.length === 0) return undefined;
  const unit = [...numbers].reverse().find((n) => n.unit)?.unit ?? 'cm';
  const metres = (n: { value: number; unit?: string }) => {
    const u = n.unit ?? unit;
    return u === 'm' ? n.value : u === 'mm' ? n.value / 1000 : n.value / 100;
  };
  return { height: metres(numbers[0]), width: numbers[1] ? metres(numbers[1]) : undefined };
}

const round = (metres: number) => Math.round(metres * 1000) / 1000;
const cm = (metres: number) => Math.round(metres * 1000) / 10;
/** Centimètres écrits à la française, pour les messages : « 88,8 ». */
const cmText = (metres: number) => String(cm(metres)).replace('.', ',');
export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Vrai pour une photo que l'éditeur sait recevoir (les fichiers cachés exceptés). */
export const isPhoto = (name: string) => !baseName(name).startsWith('.') && /\.(jpe?g|png|webp|gif|avif|heic|heif|tiff?|bmp)$/i.test(name);

// --- Plan d'import --------------------------------------------------------------------------------

export interface PlannedWork {
  /** Ligne du tableau, numérotée comme dans Excel ; null pour une photo sans ligne, ajoutée telle quelle. */
  line: number | null;
  kind: 'new' | 'update';
  /** Identifiant de l'œuvre : choisi pour une œuvre nouvelle, existant pour une œuvre complétée. */
  id: string;
  title: string;
  /** Photo à envoyer, pour une œuvre nouvelle : son nom tel qu'il a été donné à planImport. */
  photo?: string;
  /** Salle où l'accrocher. Œuvre nouvelle : null pour la réserve. Œuvre complétée : absente si elle ne change pas de salle. */
  room?: string | null;
  values: WorkValues;
}

export interface Problem {
  line: number | null;
  text: string;
}

export interface ImportPlan {
  table: string;
  works: PlannedWork[];
  /** Lignes laissées de côté, ou importées autrement que demandé : à lire avant d'importer. */
  problems: Problem[];
  /** Photos du dossier qu'aucune ligne ne nomme, et que le musée n'a pas déjà. */
  extras: string[];
  /** Lignes d'œuvres déjà dans le musée, qui n'y changeraient rien. */
  unchanged: number;
  /** Colonnes qui ne seront pas lues. */
  ignored: string[];
  /** Salle des œuvres nouvelles dont la ligne ne dit pas la salle ('' : la réserve), et leur nombre. */
  fallbackRoom: string;
  fallbackCount: number;
}

export interface ImportInput {
  /** Nom du fichier du tableau, pour les messages. */
  table: string;
  sheets: Sheet[];
  /** Photos choisies avec le tableau (noms, avec leur dossier s'il y en a un). */
  photos: string[];
  /** Salle choisie dans l'éditeur, pour les lignes sans salle. */
  fallbackRoom: string;
  /** Vrai : les photos qu'aucune ligne ne nomme deviennent aussi des œuvres, dans la salle choisie. */
  withExtras?: boolean;
}

const roomName = (museum: MuseumConfig, room: RoomConfig) => room.name[museum.defaultLang] ?? Object.values(room.name)[0] ?? room.id;
const textOf = (museum: MuseumConfig, value: string | L10n | undefined) => (typeof value === 'string' ? value : (value?.[museum.defaultLang] ?? Object.values(value ?? {})[0] ?? ''));
const nameKey = (name: string) => baseName(name).normalize('NFC').toLowerCase().trim();
const stemKey = (name: string) => simplify(baseName(name).replace(/\.[a-z0-9]{2,5}$/i, ''));

/** Index de noms de fichiers : le nom exact d'abord, puis le nom sans extension ni accents. */
function finder<T>(items: { name: string; item: T }[]) {
  const exact = new Map<string, T[]>();
  const loose = new Map<string, T[]>();
  for (const { name, item } of items) {
    exact.set(nameKey(name), [...(exact.get(nameKey(name)) ?? []), item]);
    loose.set(stemKey(name), [...(loose.get(stemKey(name)) ?? []), item]);
  }
  return (name: string): T[] => {
    const found = exact.get(nameKey(name));
    if (found) return found;
    return stemKey(name) ? (loose.get(stemKey(name)) ?? []) : [];
  };
}

/** Salle désignée par un texte : son nom (dans une langue du musée), son identifiant, ou son numéro (« 2 », « Salle 2 »). */
function findRoom(museum: MuseumConfig, value: string): RoomConfig[] {
  const key = simplify(value);
  const named = museum.rooms.filter((r) => Object.values(r.name).some((n) => simplify(n) === key));
  if (named.length) return named;
  const byId = museum.rooms.filter((r) => simplify(r.id) === key);
  if (byId.length) return byId;
  const number = /^(?:salle )?(\d+)$/.exec(key);
  const room = number ? museum.rooms[Number(number[1]) - 1] : undefined;
  return room ? [room] : [];
}

/**
 * Prévoit l'import d'un tableau : quelles œuvres créer, lesquelles compléter, et ce qui ne va pas.
 * Ne change rien au musée. Lève TableError si aucune feuille n'a de ligne de titres reconnue.
 */
export function planImport(museum: MuseumConfig, input: ImportInput): ImportPlan {
  const sheet = input.sheets.map((s) => ({ s, header: findHeader(s, museum) })).find((x) => x.header);
  if (!sheet?.header) throw new TableError(NO_HEADER);
  const { columns, ignored } = sheet.header;
  const works = allWorks(museum);
  const byId = new Map(works.map((a) => [a.id, a]));
  const findPhoto = finder(input.photos.map((name) => ({ name, item: name })));
  const findWork = finder(works.filter((a) => a.file).map((a) => ({ name: a.file!, item: a })));
  const taken = new Set(works.map((a) => a.id));
  const fallback = museum.rooms.find((r) => r.id === input.fallbackRoom && r.autoHang);
  const plan: ImportPlan = { table: input.table, works: [], problems: [], extras: [], unchanged: 0, ignored, fallbackRoom: fallback?.id ?? '', fallbackCount: 0 };
  const usedPhotos = new Map<string, number>();
  const usedWorks = new Map<string, number>();
  const problem = (line: number | null, text: string) => plan.problems.push({ line, text });

  for (let r = sheet.header.row + 1; r < sheet.s.rows.length; r++) {
    const cells = sheet.s.rows[r];
    const line = r + 1;
    const at = (c: Column) => (cells[c.index] ?? '').trim();
    if (!columns.some((c) => at(c))) continue;
    const get = (field: Field) => {
      const c = columns.find((x) => x.field === field);
      return c ? at(c) : '';
    };
    const photo = get('photo');
    const ref = get('ref');
    const said = `Ligne ${line}`;

    // L'œuvre que la ligne désigne : par sa référence, sinon par le nom de sa photo déjà déposée.
    let target: ArtworkConfig | undefined = ref ? byId.get(ref) : undefined;
    const refUnknown = Boolean(ref) && !target;
    if (!target && photo) {
      const same = findWork(photo);
      if (same.length === 1) target = same[0];
    }
    let newPhoto: string | undefined;
    if (target) {
      const before = usedWorks.get(target.id);
      if (before) {
        problem(line, `${said} : c’est la même œuvre que ligne ${before} ; la ligne est laissée de côté.`);
        continue;
      }
      usedWorks.set(target.id, line);
      if (refUnknown) problem(line, `${said} : la référence « ${ref} » ne correspond à aucune œuvre ; l’œuvre est reconnue par sa photo.`);
      // La photo de cette œuvre est peut-être dans le dossier : elle n'est pas « sans ligne ».
      for (const p of photo ? findPhoto(photo) : []) usedPhotos.set(p, line);
    } else if (photo) {
      const found = findPhoto(photo);
      if (found.length > 1) {
        problem(line, `${said} : « ${photo} » peut désigner plusieurs photos (${found.map(baseName).join(', ')}) ; écrivez le nom complet, avec l’extension.`);
        continue;
      }
      if (found.length === 0) {
        problem(line, input.photos.length
          ? `${said} : la photo « ${photo} » n’est pas dans le dossier ; la ligne est laissée de côté.`
          : `${said} : la photo « ${photo} » n’est pas encore dans le musée ; choisissez le dossier qui la contient.`);
        continue;
      }
      const before = usedPhotos.get(found[0]);
      if (before) {
        problem(line, `${said} : la photo « ${baseName(found[0])} » sert déjà ligne ${before} ; la ligne est laissée de côté.`);
        continue;
      }
      usedPhotos.set(found[0], line);
      newPhoto = found[0];
      if (refUnknown) problem(line, `${said} : la référence « ${ref} » ne correspond à aucune œuvre du musée ; une nouvelle œuvre est créée.`);
    } else {
      problem(line, refUnknown
        ? `${said} : la référence « ${ref} » ne correspond à aucune œuvre du musée ; la ligne est laissée de côté.`
        : `${said} : ni photo, ni référence ; la ligne est laissée de côté.`);
      continue;
    }

    const values = readValues(columns, at, line, problem);
    const roomText = get('room');
    const rooms = roomText ? findRoom(museum, roomText) : [];
    const roomProblem = !roomText
      ? null
      : rooms.length === 0
        ? `la salle « ${roomText} » n’existe pas`
        : rooms.length > 1
          ? `« ${roomText} » désigne plusieurs salles`
          : !rooms[0].autoHang
            ? `les œuvres de « ${roomName(museum, rooms[0])} » sont placées à la main`
            : null;

    if (target) {
      const title = textOf(museum, values.texts.title ?? target.title) || 'Sans titre';
      const home = museum.rooms.find((x) => x.artworks.includes(target));
      let room: string | undefined;
      if (roomText && roomProblem) problem(line, `${said} : ${roomProblem} ; « ${title} » reste où elle est.`);
      else if (roomText && rooms[0] !== home) {
        if (target.type === 'painting') room = rooms[0].id;
        else problem(line, `${said} : « ${title} » est posée à la main ; elle reste où elle est.`);
      }
      // Une ligne qui ne changerait rien n'est pas comptée parmi les œuvres complétées.
      const copy = structuredClone(target);
      const note = fillWork(museum, copy, values);
      if (room === undefined && JSON.stringify(copy) === JSON.stringify(target)) {
        plan.unchanged++;
        continue;
      }
      if (note) problem(line, `${said} : ${note}`);
      plan.works.push({ line, kind: 'update', id: target.id, title, room, values });
    } else {
      const title = values.texts.title?.[museum.defaultLang] || titleFromFile(baseName(newPhoto!));
      const id = unique(slugify(title === 'Sans titre' ? stemKey(newPhoto!) || 'oeuvre' : title, 'oeuvre'), taken);
      taken.add(id);
      let room: string | null;
      if (roomProblem) {
        problem(line, `${said} : ${roomProblem} ; « ${title} » ira en réserve.`);
        room = null;
      } else if (roomText) room = rooms[0].id;
      else {
        room = plan.fallbackRoom || null;
        plan.fallbackCount++;
      }
      plan.works.push({ line, kind: 'new', id, title, photo: newPhoto, room, values });
    }
  }

  // Les photos qu'aucune ligne ne nomme, et que le musée n'a pas déjà.
  const known = finder(works.filter((a) => a.file).map((a) => ({ name: a.file!, item: a })));
  plan.extras = input.photos.filter((p) => !usedPhotos.has(p) && known(p).length === 0);
  if (input.withExtras) {
    for (const photo of plan.extras) {
      const title = titleFromFile(baseName(photo));
      const id = unique(slugify(title === 'Sans titre' ? stemKey(photo) || 'oeuvre' : title, 'oeuvre'), taken);
      taken.add(id);
      plan.works.push({ line: null, kind: 'new', id, title, photo, room: plan.fallbackRoom || null, values: { texts: {} } });
      plan.fallbackCount++;
    }
  }
  return plan;
}

function readValues(columns: Column[], at: (c: Column) => string, line: number, problem: (line: number | null, text: string) => void): WorkValues {
  const said = `Ligne ${line}`;
  const values: WorkValues = { texts: {} };
  for (const c of columns) {
    const value = at(c);
    if (!value) continue;
    switch (c.field) {
      case 'title':
      case 'medium':
      case 'description':
      case 'credit':
        values.texts[c.field] = { ...(values.texts[c.field] ?? {}), [c.lang]: value };
        break;
      case 'artist':
        values.artist = value;
        break;
      case 'year':
        values.year = value;
        break;
      case 'link': {
        const link = /^www\./i.test(value) ? `https://${value}` : value;
        if (/^https?:\/\/\S+$/i.test(link)) values.link = link;
        else problem(line, `${said} : le lien « ${value} » doit commencer par https:// ; il est laissé de côté.`);
        break;
      }
      case 'height':
      case 'width': {
        const metres = parseLength(value);
        const [min, max] = c.field === 'height' ? HEIGHT : WIDTH;
        const label = c.field === 'height' ? 'hauteur' : 'largeur';
        if (metres === undefined) problem(line, `${said} : ${label} « ${value} » illisible ; elle est laissée de côté (en centimètres : 65 ou 65,5).`);
        else if (metres < min || metres > max) problem(line, `${said} : ${label} de ${cmText(metres)} cm hors des limites (${cmText(min)} à ${cmText(max)} cm) ; elle est laissée de côté.`);
        else values[c.field] = metres;
        break;
      }
      case 'dimensions':
        break;
      default:
        break;
    }
  }
  // Une colonne « Dimensions » (« 65 × 81 cm ») sert quand la hauteur et la largeur ne sont pas données à part.
  const dims = columns.find((c) => c.field === 'dimensions');
  if (dims && at(dims) && values.height === undefined && values.width === undefined) {
    const parsed = parseDimensions(at(dims));
    if (!parsed) problem(line, `${said} : dimensions « ${at(dims)} » illisibles ; elles sont laissées de côté (par exemple : 65 × 81 cm).`);
    else {
      if (parsed.height !== undefined && parsed.height >= HEIGHT[0] && parsed.height <= HEIGHT[1]) values.height = parsed.height;
      if (parsed.width !== undefined && parsed.width >= WIDTH[0] && parsed.width <= WIDTH[1]) values.width = parsed.width;
    }
  }
  return values;
}

/** Proportions de l'image d'une œuvre (largeur sur hauteur). */
function ratioOf(art: PaintingConfig): number {
  const image = 'src' in art.image ? art.image : null;
  return image?.width && image.height ? image.width / image.height : art.width / art.height;
}

/**
 * Reporte sur une œuvre ce qu'apporte une ligne. Une valeur absente ne change rien.
 * La largeur d'un tableau suit les proportions de sa photo, comme dans sa fiche : si celle du
 * tableau s'en écarte, la note renvoyée le dit. `fresh` : l'œuvre vient d'être créée, sa taille n'est encore qu'une taille d'attente.
 */
export function fillWork(museum: MuseumConfig, art: ArtworkConfig, values: WorkValues, fresh = false): string | null {
  for (const field of TEXT_FIELDS) {
    for (const [lang, text] of Object.entries(values.texts[field] ?? {})) {
      if (field === 'credit') art.credit = { ...(art.credit ?? {}), [lang]: text };
      else art[field] = { ...(art[field] ?? {}), [lang]: text };
    }
  }
  // Un artiste ou une date écrits dans chaque langue restent ainsi tant que le tableau redit la même chose.
  const same = (current: string | L10n, value: string) => (typeof current === 'string' ? current === value : current[museum.defaultLang] === value);
  if (values.artist !== undefined && !same(art.artist, values.artist)) art.artist = values.artist;
  if (values.year !== undefined && !same(art.year, values.year)) art.year = values.year;
  if (values.link !== undefined) art.link = values.link;
  // Une mesure qui redit la taille actuelle ne compte pas : un tableau exporté puis réimporté ne change rien,
  // même pour une œuvre réglée à la main, dont la taille ne suit pas exactement sa photo.
  const asked = (value: number | undefined, current: number) => (value !== undefined && (fresh || Math.abs(value - current) >= 0.0005) ? value : undefined);
  const askedHeight = asked(values.height, art.height);
  if (art.type !== 'painting') {
    if (askedHeight !== undefined) art.height = round(askedHeight);
    return null;
  }
  const askedWidth = asked(values.width, art.width);
  if (askedHeight === undefined && askedWidth === undefined) return null;
  const ratio = ratioOf(art);
  const height = askedHeight ?? askedWidth! / ratio;
  const width = height * ratio;
  art.height = round(height);
  art.width = round(width);
  if (askedHeight !== undefined && askedWidth !== undefined && Math.abs(askedWidth - width) > 0.05 * askedWidth) {
    return `${cmText(askedHeight)} × ${cmText(askedWidth)} cm ne suit pas les proportions de la photo ; la largeur suit la photo (${cmText(width)} cm).`;
  }
  return null;
}

// --- Import ---------------------------------------------------------------------------------------

export interface ImportReport {
  created: string[];
  updated: string[];
  /** Œuvres nouvelles rangées en réserve : sans salle, ou leur salle était pleine. */
  reserved: string[];
  notes: string[];
  /** Œuvres non créées : leur photo n'a pas pu être envoyée. */
  failed: string[];
}

/** Fait ce que le plan a prévu, avec les images déjà envoyées (identifiant de l'œuvre → image enregistrée). */
export function applyImport(museum: MuseumConfig, plan: ImportPlan, images: Map<string, StoredImage>): ImportReport {
  const report: ImportReport = { created: [], updated: [], reserved: [], notes: [], failed: [] };
  for (const work of plan.works) {
    const room = work.room ? museum.rooms.find((r) => r.id === work.room) : undefined;
    if (work.kind === 'new') {
      const image = images.get(work.id);
      if (!image || !work.photo) {
        report.failed.push(work.title);
        continue;
      }
      const art = newPainting(museum, baseName(work.photo), image, work.id);
      art.file = baseName(work.photo);
      const note = fillWork(museum, art, work.values, true);
      if (note) report.notes.push(`« ${work.title} » : ${note}`);
      report.created.push(work.title);
      if (!(room && hangIn(museum, room, art))) {
        toReserve(museum, art);
        report.reserved.push(work.title);
      }
    } else {
      const art = allWorks(museum).find((a) => a.id === work.id);
      if (!art) {
        report.failed.push(work.title);
        continue;
      }
      fillWork(museum, art, work.values);
      report.updated.push(work.title);
      if (room && art.type === 'painting' && !hangIn(museum, room, art)) {
        report.notes.push(`« ${work.title} » : « ${roomName(museum, room)} » est pleine ; l’œuvre reste où elle était.`);
      }
    }
  }
  return report;
}

// --- Tableau à remplir ----------------------------------------------------------------------------

/** Titres des colonnes du tableau à remplir, dans la langue du musée ; les autres langues suivent, puis la référence. */
function headers(museum: MuseumConfig): { title: string; field: Field; lang: string; width: number }[] {
  const main = museum.defaultLang;
  const others = museum.langs.filter((l) => l !== main);
  return [
    { title: 'Photo', field: 'photo', lang: main, width: 26 },
    { title: 'Titre', field: 'title', lang: main, width: 34 },
    { title: 'Artiste', field: 'artist', lang: main, width: 24 },
    { title: 'Date', field: 'year', lang: main, width: 12 },
    { title: 'Technique', field: 'medium', lang: main, width: 22 },
    { title: 'Hauteur (cm)', field: 'height', lang: main, width: 13 },
    { title: 'Largeur (cm)', field: 'width', lang: main, width: 13 },
    { title: 'Commentaire', field: 'description', lang: main, width: 60 },
    { title: 'Mention', field: 'credit', lang: main, width: 28 },
    { title: 'Lien', field: 'link', lang: main, width: 28 },
    { title: 'Salle', field: 'room', lang: main, width: 24 },
    ...others.flatMap((lang) => {
      const name = LANG_LABELS[lang] ?? lang;
      return [
        { title: `Titre (${name})`, field: 'title' as Field, lang, width: 34 },
        { title: `Technique (${name})`, field: 'medium' as Field, lang, width: 22 },
        { title: `Commentaire (${name})`, field: 'description' as Field, lang, width: 60 },
        { title: `Mention (${name})`, field: 'credit' as Field, lang, width: 28 },
      ];
    }),
    { title: 'Référence (ne pas modifier)', field: 'ref', lang: main, width: 26 },
  ];
}

export const GUIDE = [
  'Une ligne par œuvre. Ne changez pas la première ligne : elle nomme les colonnes.',
  'Photo : le nom du fichier de la photo, tel qu’il est dans le dossier (par exemple iris.jpg).',
  'Titre, Artiste, Date, Technique : comme sur le cartel. Date : 1889, ou « vers 1900 ».',
  'Hauteur et largeur : la vraie taille de l’œuvre, en centimètres. La largeur suit les proportions de la photo.',
  'Commentaire : quelques phrases pour le visiteur. L’audioguide les lit.',
  'Mention : collection, crédit photographique. Lien : l’adresse d’une notice, qui commence par https://.',
  'Salle : le nom d’une salle du musée (liste dans la feuille « Salles »). Vide : la salle choisie dans l’éditeur.',
  'Référence : ne la changez pas. Elle relie la ligne à une œuvre déjà dans le musée ; vide pour une nouvelle œuvre.',
  'Une case vide ne change rien à une œuvre déjà dans le musée. Rien n’est jamais supprimé par un tableau.',
  'Ensuite, dans l’éditeur, onglet « Œuvres » : « Choisir le dossier », avec les photos et ce tableau dedans.',
];

/** Le tableau à remplir : une ligne par œuvre déjà dans le musée, une feuille des salles, et le mode d'emploi. */
export function tableFor(museum: MuseumConfig): SheetOut[] {
  const columns = headers(museum);
  const located = [
    ...museum.rooms.flatMap((room) => room.artworks.map((art) => ({ art, room: roomName(museum, room) }))),
    ...(museum.reserve ?? []).map((art) => ({ art, room: '' })),
  ];
  const cell = (art: ArtworkConfig, room: string, field: Field, lang: string): string | number => {
    switch (field) {
      case 'photo':
        return art.file ?? '';
      case 'ref':
        return art.id;
      case 'room':
        return room;
      case 'artist':
        return textOf(museum, art.artist);
      case 'year':
        return textOf(museum, art.year);
      case 'link':
        return art.link ?? '';
      case 'height':
        return cm(art.height);
      case 'width':
        return art.type === 'painting' ? cm(art.width) : '';
      case 'title':
      case 'medium':
      case 'description':
      case 'credit':
        return art[field]?.[lang] ?? '';
      default:
        return '';
    }
  };
  const roomCount = Math.max(1, museum.rooms.length);
  const roomColumn = columns.findIndex((c) => c.field === 'room');
  return [
    {
      name: 'Œuvres',
      header: true,
      widths: columns.map((c) => c.width),
      wrap: columns.flatMap((c, i) => (c.field === 'description' ? [i] : [])),
      lists: [{ column: roomColumn, source: `Salles!$A$1:$A$${roomCount}`, rows: Math.max(500, located.length + 200) }],
      rows: [columns.map((c) => c.title), ...located.map(({ art, room }) => columns.map((c) => cell(art, room, c.field, c.lang)))],
    },
    { name: 'Salles', widths: [40], rows: museum.rooms.map((room) => [roomName(museum, room)]) },
    { name: 'Mode d’emploi', widths: [110], rows: GUIDE.map((line) => [line]) },
  ];
}
