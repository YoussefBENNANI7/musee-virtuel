/*
 * Tableaux lus et écrits par l'éditeur, sans bibliothèque :
 * - un classeur Excel (.xlsx) est une archive zip de fichiers XML. Le navigateur la décompresse
 *   (DecompressionStream), et les quelques balises utiles se lisent directement ;
 * - un texte à séparateurs (.csv, .tsv), tel qu'Excel ou Numbers l'enregistrent : point-virgule,
 *   virgule ou tabulation ; UTF-8, UTF-16, Windows ou Mac Roman.
 * Rien ici ne touche à l'écran : tout se teste seul, dans Node.
 */

/** Une feuille lue : ses lignes de haut en bas, chaque cellule en texte ('' si elle est vide). */
export interface Sheet {
  name: string;
  rows: string[][];
}

/** Un tableau illisible. Le message dit pourquoi, et quoi faire, en mots simples. */
export class TableError extends Error {}

/** Vrai pour un fichier qui se présente comme un tableau (les fichiers cachés et les verrous d'Excel exceptés). */
export function isTable(name: string): boolean {
  const base = name.split('/').pop() ?? name;
  return !base.startsWith('.') && !base.startsWith('~$') && /\.(xlsx|xlsm|xls|csv|tsv|numbers|ods)$/i.test(base);
}

const NUMBERS = 'Un tableau Numbers ne se lit pas directement. Dans Numbers : Fichier, Exporter vers, Excel… ; puis donnez le fichier .xlsx obtenu.';
const ODS = 'Un tableau LibreOffice (.ods) ne se lit pas directement. Enregistrez-le au format Excel (.xlsx).';
const XLS = 'Ce tableau est à l’ancien format d’Excel (.xls). Dans Excel : Fichier, Enregistrer sous…, format « Classeur Excel (.xlsx) ».';
const OLD_BROWSER = 'Ce navigateur ne sait pas ouvrir un classeur Excel. Mettez-le à jour, ou enregistrez le tableau au format « CSV UTF-8 ».';
const broken = (name: string) => `« ${name} » est abîmé ou n’est pas un classeur Excel. Ouvrez-le dans Excel et enregistrez-le de nouveau.`;

/** Au-delà, un tableau d'œuvres n'a plus de sens : on s'arrête plutôt que d'encombrer la mémoire. */
const MAX_ROWS = 20000;
const MAX_COLUMNS = 200;
const MAX_BYTES = 50 * 1024 * 1024;

/** Lit un tableau : ses feuilles visibles, dans l'ordre du classeur (une seule pour un CSV). */
export async function readTable(name: string, bytes: Uint8Array): Promise<Sheet[]> {
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  if (bytes.length > MAX_BYTES) throw new TableError(`« ${name} » est trop gros pour un tableau d’œuvres.`);
  if (ext === 'numbers') throw new TableError(NUMBERS);
  if (ext === 'ods') throw new TableError(ODS);
  const zipped = bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  const ole = bytes.length > 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (ole || ext === 'xls') throw new TableError(ole ? XLS : broken(name));
  if (zipped) {
    const zip = openZip(bytes, name);
    if (zip.names.some((n) => n.startsWith('Index/'))) throw new TableError(NUMBERS);
    if (zip.has('content.xml') && !zip.has('[Content_Types].xml')) throw new TableError(ODS);
    return readWorkbook(zip, name);
  }
  if (ext === 'xlsx' || ext === 'xlsm') throw new TableError(broken(name));
  return [{ name, rows: parseDelimited(decodeText(bytes)) }];
}

// --- Archive zip --------------------------------------------------------------------------------

interface Zip {
  names: string[];
  has(path: string): boolean;
  read(path: string): Promise<Uint8Array>;
}

/** Ouvre une archive zip : on lit son sommaire, à la fin du fichier, puis chaque fichier à la demande. */
function openZip(bytes: Uint8Array, name: string): Zip {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new TableError(broken(name));
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new TableError(`« ${name} » est trop gros pour un tableau d’œuvres.`);
  const entries = new Map<string, { method: number; compressed: number; size: number; offset: number }>();
  const utf8 = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new TableError(broken(name));
    const length = view.getUint16(at + 28, true);
    const entry = {
      method: view.getUint16(at + 10, true),
      compressed: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      offset: view.getUint32(at + 42, true),
    };
    entries.set(utf8.decode(bytes.subarray(at + 46, at + 46 + length)).replace(/\\/g, '/'), entry);
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return {
    names: [...entries.keys()],
    has: (path) => entries.has(path),
    async read(path) {
      const entry = entries.get(path);
      if (!entry) throw new TableError(broken(name));
      if (entry.size > MAX_BYTES) throw new TableError(`« ${name} » est trop gros pour un tableau d’œuvres.`);
      const { offset } = entry;
      if (offset + 30 > bytes.length || view.getUint32(offset, true) !== 0x04034b50) throw new TableError(broken(name));
      const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
      const data = bytes.subarray(start, start + entry.compressed);
      if (entry.method === 0) return data;
      if (entry.method === 8) return inflate(data, name);
      throw new TableError(broken(name));
    },
  };
}

async function inflate(data: Uint8Array, name: string): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new TableError(OLD_BROWSER);
  try {
    const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw new TableError(broken(name));
  }
}

// --- Classeur Excel -----------------------------------------------------------------------------

/** Balise ouvrante d'un élément, avec ou sans préfixe d'espace de noms (« <c », « <x:c »). */
const open = (tag: string) => `<(?:[\\w.-]+:)?${tag}\\b`;
const close = (tag: string) => `<\\/(?:[\\w.-]+:)?${tag}\\s*>`;
/** Élément complet : ses attributs (1) et son contenu (2), absent s'il se ferme seul. */
const element = (tag: string) => new RegExp(`${open(tag)}([^>]*?)(?:\\/>|>([\\s\\S]*?)${close(tag)})`, 'g');

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] !== '#') return ENTITIES[entity.toLowerCase()] ?? whole;
    const code = entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Texte d'une cellule : Excel note certains caractères « _x000D_ », et les fins de ligne varient. */
const cleanText = (text: string) => text.replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))).replace(/\r\n?/g, '\n');

function attributes(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of source.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decodeXml(m[2] ?? m[3] ?? '');
  return out;
}

/** Texte d'un élément riche (<si>, <is>) : ses morceaux <t>, sans les indications de prononciation. */
function richText(inner: string): string {
  const visible = inner.replace(new RegExp(`${open('rPh')}[\\s\\S]*?${close('rPh')}`, 'g'), '');
  let text = '';
  for (const t of visible.matchAll(element('t'))) text += decodeXml(t[2] ?? '');
  return cleanText(text);
}

/** Relations d'un fichier du classeur : identifiant → chemin dans l'archive. */
function relations(xml: string | null, base: string): Map<string, { target: string; type: string }> {
  const out = new Map<string, { target: string; type: string }>();
  for (const m of (xml ?? '').matchAll(element('Relationship'))) {
    const a = attributes(m[1]);
    if (a.Id && a.Target && a.TargetMode !== 'External') out.set(a.Id, { target: resolvePath(base, a.Target), type: a.Type ?? '' });
  }
  return out;
}

function resolvePath(base: string, target: string): string {
  const parts = (target.startsWith('/') ? target.slice(1) : base + target).split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
}

async function readWorkbook(zip: Zip, name: string): Promise<Sheet[]> {
  const text = async (path: string | undefined) => (path && zip.has(path) ? new TextDecoder().decode(await zip.read(path)) : null);
  const root = relations(await text('_rels/.rels'), '');
  const workbookPath = [...root.values()].find((r) => r.type.endsWith('/officeDocument'))?.target ?? 'xl/workbook.xml';
  const workbook = await text(workbookPath);
  if (!workbook) throw new TableError(broken(name));
  const base = workbookPath.replace(/[^/]*$/, '');
  const rels = relations(await text(`${base}_rels/${workbookPath.split('/').pop()}.rels`), base);
  const part = (kind: string) => [...rels.values()].find((r) => r.type.endsWith(`/${kind}`))?.target;
  const shared = [...((await text(part('sharedStrings') ?? `${base}sharedStrings.xml`)) ?? '').matchAll(element('si'))].map((m) => richText(m[2] ?? ''));
  const dates = dateStyles((await text(part('styles') ?? `${base}styles.xml`)) ?? '');
  const date1904 = new RegExp(`${open('workbookPr')}[^>]*\\bdate1904\\s*=\\s*["'](1|true)["']`, 'i').test(workbook);
  const sheets: Sheet[] = [];
  for (const m of workbook.matchAll(element('sheet'))) {
    const a = attributes(m[1]);
    if (a.state === 'hidden' || a.state === 'veryHidden') continue;
    const id = Object.entries(a).find(([key]) => /(^|:)id$/.test(key))?.[1];
    const xml = await text(id ? rels.get(id)?.target : undefined);
    if (xml !== null) sheets.push({ name: a.name ?? '', rows: sheetRows(xml, shared, dates, date1904) });
  }
  if (sheets.length === 0) throw new TableError(broken(name));
  return sheets;
}

/** Rang d'une colonne d'après une référence de cellule : « A7 » → 0, « AB7 » → 27. */
function columnOf(reference: string): number {
  let n = 0;
  for (const c of reference.toUpperCase()) {
    if (c < 'A' || c > 'Z') break;
    n = n * 26 + (c.charCodeAt(0) - 64);
  }
  return n - 1;
}

function sheetRows(xml: string, shared: string[], dates: Map<number, DateKind>, date1904: boolean): string[][] {
  const rows: string[][] = [];
  let next = 0;
  for (const row of xml.matchAll(element('row'))) {
    const a = attributes(row[1]);
    const index = a.r ? Number(a.r) - 1 : next;
    next = index + 1;
    if (!(index >= 0) || index >= MAX_ROWS) break;
    const cells: string[] = [];
    let column = 0;
    for (const cell of (row[2] ?? '').matchAll(element('c'))) {
      const c = attributes(cell[1]);
      const at = c.r ? columnOf(c.r) : column;
      column = at + 1;
      if (at < 0 || at >= MAX_COLUMNS) continue;
      const value = cellValue(c, cell[2] ?? '', shared, dates, date1904);
      if (value === '') continue;
      while (cells.length < at) cells.push('');
      cells[at] = value;
    }
    if (cells.length) rows[index] = cells;
  }
  return Array.from(rows, (r) => r ?? []);
}

function cellValue(a: Record<string, string>, inner: string, shared: string[], dates: Map<number, DateKind>, date1904: boolean): string {
  const v = new RegExp(`${open('v')}[^>]*>([\\s\\S]*?)${close('v')}`).exec(inner)?.[1];
  switch (a.t) {
    case 's':
      return shared[Number(v)] ?? '';
    case 'inlineStr': {
      const is = new RegExp(`${open('is')}[^>]*>([\\s\\S]*?)${close('is')}`).exec(inner)?.[1];
      return is ? richText(is) : '';
    }
    case 'str':
      return cleanText(decodeXml(v ?? ''));
    case 'b':
      return v === '1' ? 'VRAI' : v === '0' ? 'FAUX' : '';
    case 'e':
      return '';
    case 'd': {
      // Date écrite en clair (AAAA-MM-JJ…) : on la remet dans l'ordre français, sans passer par un fuseau horaire.
      const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(decodeXml(v ?? ''));
      return iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : decodeXml(v ?? '');
    }
    default: {
      if (v === undefined || v.trim() === '') return '';
      const n = Number(v);
      if (!Number.isFinite(n)) return decodeXml(v);
      const kind = a.s === undefined ? undefined : dates.get(Number(a.s));
      if (kind && n >= 1 && n < 2958466) return formatDate(serialDate(n, date1904), kind);
      return Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(12)));
    }
  }
}

/** Ce qu'un format de date montre : jour, mois et année ; mois et année ; ou l'année seule. */
type DateKind = 'dmy' | 'my' | 'y';

/** Styles de cellule qui affichent une date : Excel range une date comme un nombre de jours. */
function dateStyles(xml: string): Map<number, DateKind> {
  const custom = new Map<number, string>();
  for (const m of xml.matchAll(element('numFmt'))) {
    const a = attributes(m[1]);
    custom.set(Number(a.numFmtId), a.formatCode ?? '');
  }
  const kindOf = (id: number): DateKind | undefined => {
    if ([14, 15, 16, 22].includes(id) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return 'dmy';
    if (id === 17) return 'my';
    const code = custom.get(id)?.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '').toLowerCase();
    if (!code || !/[dy]/.test(code)) return undefined;
    return code.includes('d') ? 'dmy' : code.includes('m') ? 'my' : 'y';
  };
  const out = new Map<number, DateKind>();
  const block = new RegExp(`${open('cellXfs')}[^>]*>([\\s\\S]*?)${close('cellXfs')}`).exec(xml)?.[1] ?? '';
  [...block.matchAll(element('xf'))].forEach((m, index) => {
    const kind = kindOf(Number(attributes(m[1]).numFmtId ?? 0));
    if (kind) out.set(index, kind);
  });
  return out;
}

/** Date d'un nombre de jours Excel (calendrier 1900, avec son faux 29 février, ou calendrier 1904 des anciens Mac). */
function serialDate(serial: number, date1904: boolean): Date {
  const day = 86400000;
  const days = Math.floor(serial);
  if (date1904) return new Date(Date.UTC(1904, 0, 1) + days * day);
  return new Date(Date.UTC(1899, 11, days < 61 ? 31 : 30) + days * day);
}

function formatDate(date: Date, kind: DateKind): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const [d, m, y] = [pad(date.getUTCDate()), pad(date.getUTCMonth() + 1), String(date.getUTCFullYear())];
  return kind === 'dmy' ? `${d}/${m}/${y}` : kind === 'my' ? `${m}/${y}` : y;
}

// --- Texte à séparateurs ------------------------------------------------------------------------

/** Lettres accentuées courantes du français, codées en Mac Roman puis sous Windows. */
const MAC_ROMAN_LETTERS = new Set([0x88, 0x89, 0x8d, 0x8e, 0x8f, 0x90, 0x94, 0x99, 0x9d, 0x9e]);
const WINDOWS_LETTERS = new Set([0xe0, 0xe2, 0xe7, 0xe8, 0xe9, 0xea, 0xee, 0xf4, 0xf9, 0xfb]);

/** Texte d'un fichier : UTF-8 ou UTF-16 (marqués ou non), sinon Windows ou Mac Roman, selon ses lettres accentuées. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    let mac = 0;
    let windows = 0;
    for (const b of bytes) {
      if (MAC_ROMAN_LETTERS.has(b)) mac++;
      else if (WINDOWS_LETTERS.has(b)) windows++;
    }
    return new TextDecoder(mac > windows ? 'macintosh' : 'windows-1252').decode(bytes);
  }
}

/** Lignes d'un texte à séparateurs. Le séparateur est celui qui revient le plus sur la première ligne. */
export function parseDelimited(text: string): string[][] {
  const source = text.replace(/^﻿/, '');
  const separator = guessSeparator(source);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else if (c === '\r') {
        field += '\n';
        if (source[i + 1] === '\n') i++;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === separator) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (rows.length >= MAX_ROWS) return rows;
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function guessSeparator(text: string): string {
  const counts = new Map([['\t', 0], [';', 0], [',', 0]]);
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && counts.has(c)) counts.set(c, counts.get(c)! + 1);
  }
  let best = ',';
  let most = 0;
  for (const [c, n] of counts) {
    if (n > most) {
      best = c;
      most = n;
    }
  }
  return best;
}

// --- Écriture d'un classeur Excel ---------------------------------------------------------------

export interface SheetOut {
  /** Nom de l'onglet : 31 caractères au plus, sans [ ] : * ? / \. */
  name: string;
  rows: (string | number)[][];
  /** Largeur de chaque colonne, en caractères. */
  widths?: number[];
  /** Vrai : la première ligne est en gras et reste en haut quand on fait défiler. */
  header?: boolean;
  /** Colonnes dont le texte revient à la ligne dans la case. */
  wrap?: number[];
  /** Colonnes dont les cases proposent un choix dans une liste, par exemple « Salles!$A$1:$A$4 ». */
  lists?: { column: number; source: string; rows: number }[];
}

/** Nom de colonne d'Excel : 0 → « A », 27 → « AB ». */
export function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

const escapeXml = (text: string) =>
  text
    // Caractères interdits en XML : Excel les écrirait « _x0001_ » ; ils n'ont rien à faire dans un cartel.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006/relationships';

/** Classeur Excel (.xlsx) de quelques feuilles : du texte et des nombres, une première ligne en gras. */
export function writeWorkbook(sheets: SheetOut[]): Uint8Array<ArrayBuffer> {
  const files: { name: string; text: string }[] = [
    {
      name: '[Content_Types].xml',
      text:
        `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
        '</Types>',
    },
    {
      name: '_rels/.rels',
      text: `${XML}<Relationships xmlns="${PACKAGE}"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      text:
        `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>` +
        sheets.map((s, i) => `<sheet name="${escapeXml(s.name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
        '</sheets></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      text:
        `${XML}<Relationships xmlns="${PACKAGE}">` +
        sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${sheets.length + 1}" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`,
    },
    {
      // Trois styles de cellule : normal, gras (titres des colonnes), texte qui revient à la ligne.
      name: 'xl/styles.xml',
      text:
        `${XML}<styleSheet xmlns="${MAIN}">` +
        '<fonts count="2"><font><sz val="12"/><name val="Calibri"/></font><font><b/><sz val="12"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    },
    ...sheets.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: sheetXml(sheet) })),
  ];
  const encoder = new TextEncoder();
  return zip(files.map((f) => ({ name: f.name, data: encoder.encode(f.text) })));
}

function sheetXml(sheet: SheetOut): string {
  const wrap = new Set(sheet.wrap ?? []);
  const rows = sheet.rows.map((row, r) => {
    const cells = row.map((value, c) => {
      const ref = `${columnName(c)}${r + 1}`;
      const style = sheet.header && r === 0 ? ' s="1"' : wrap.has(c) ? ' s="2"' : '';
      if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${style}><v>${value}</v></c>`;
      const text = String(value ?? '');
      if (text === '') return '';
      return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
    });
    return `<row r="${r + 1}">${cells.join('')}</row>`;
  });
  const views = sheet.header
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const cols = sheet.widths?.length
    ? `<cols>${sheet.widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const lists = sheet.lists?.length
    ? `<dataValidations count="${sheet.lists.length}">${sheet.lists
        .map((l) => `<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="${columnName(l.column)}2:${columnName(l.column)}${l.rows}"><formula1>${escapeXml(l.source)}</formula1></dataValidation>`)
        .join('')}</dataValidations>`
    : '';
  return `${XML}<worksheet xmlns="${MAIN}" xmlns:r="${RELS}">${views}<sheetFormatPr defaultRowHeight="16"/>${cols}<sheetData>${rows.join('')}</sheetData>${lists}</worksheet>`;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Archive zip sans compression : un tableau à remplir ne pèse que quelques kilo-octets. */
function zip(files: { name: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  // Date fixe (1er janvier 2026) : le même tableau donne toujours le même fichier.
  const date = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, file.data.length, true);
    local.setUint32(22, file.data.length, true);
    local.setUint16(26, name.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(14, date, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, file.data.length, true);
    central.setUint32(24, file.data.length, true);
    central.setUint16(28, name.length, true);
    central.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), name, file.data);
    directory.push(new Uint8Array(central.buffer), name);
    offset += 30 + name.length + file.data.length;
  }
  const size = directory.reduce((n, part) => n + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...directory, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
