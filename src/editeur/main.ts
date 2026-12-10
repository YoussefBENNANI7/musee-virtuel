import './editeur.css';
import { freeLength } from '../engine/accrochage';
import { FRAMES, GILT } from '../engine/cadres';
import { DECORS, resolveDecor } from '../engine/decors';
import { imageUrl } from '../engine/images';
import { WALLS, buildLayout } from '../engine/layout';
import { buildMap } from '../engine/map';
import { PLANS } from '../engine/plans';
import { STYLES, resolveStyle } from '../engine/styles';
import type { LumiereState } from '../engine/lumiere';
import type { ArtworkConfig, L10n, MuseumConfig, PaintingConfig, RoomConfig, StyleId, TourConfig, WallId } from '../engine/types';
import { validateMuseum, type Issue } from '../engine/validate';
import * as api from './api';
import { applyImport, baseName, isPhoto, planImport, tableFor, type ImportPlan, type ImportReport } from './import';
import { allWorks, createMuseum, hangIn, newPainting, newWorkId, rehang, removeWork, shift, toReserve } from './modele';
import { WHOLE, addDetail, addStop, addTour, followCrop, hungWorks, moveDetail, moveStop, removeDetail, removeStop, removeTour, tidyTours, type Zone } from './parcours';
import { drawPlan, num, type AddHandle } from './plan';
import {
  LIMITS,
  OPPOSITE,
  Refusal,
  TOWARD,
  WALL_LABELS,
  addDoor,
  addRoom,
  describeIssue,
  doorLinks,
  doorRoom,
  moveDoor,
  nameOf,
  planEditable,
  planProblem,
  removeDoor,
  removeRoom,
  resizeRoom,
  setDoorShape,
  setDoorWidth,
  shapeOf,
  touching,
  wallLine,
  type DoorLink,
  type DoorShape,
  type PlanChange,
} from './salles';
import { TableError, isTable, readTable, writeWorkbook, type Sheet } from './tableur';

/*
 * Éditeur de musée : il crée et modifie un musée sans que personne ne touche au fichier de
 * configuration. À gauche, les réglages ; à droite, le musée lui-même, rechargé à chaque
 * enregistrement. Tout est enregistré au fur et à mesure dans public/museums/<identifiant>/.
 */

// --- Petits outils d'affichage ---------------------------------------------------
type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value as EventListener);
    else if (key in node && key !== 'list') (node as unknown as Props)[key] = value;
    else node.setAttribute(key, String(value));
  }
  node.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return node;
}
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/** Remplace le contenu d'un élément, en ignorant les emplacements laissés vides. */
const fill = (node: HTMLElement, children: Child[]) => node.replaceChildren(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));

const WALL_NAMES: Record<WallId, string> = { north: 'Mur nord', east: 'Mur est', south: 'Mur sud', west: 'Mur ouest' };
const LANG_NAMES: Record<string, string> = { fr: 'français', en: 'anglais' };
const STYLE_NAMES: Record<StyleId, string> = {
  contemporary: 'Contemporain : murs blancs épais, béton clair, cadres fins',
  classic: 'Classique : parquet, plinthes sombres, cadres larges',
};
const metres = (value: number) => `${value.toFixed(1).replace('.', ',')} m`;
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

// --- État de l'éditeur -------------------------------------------------------------
type Tab = 'musee' | 'salles' | 'parcours' | 'oeuvres' | 'controle';
let museum: MuseumConfig;
let issues: Issue[] = [];
let tab: Tab = 'oeuvres';
let roomId = '';
/** Œuvre dont la fiche est ouverte, ou null pour la liste. */
let editing: string | null = null;
/** Parcours ouvert dans l'onglet Parcours, ou null pour la liste. */
let tourEditing: string | null = null;
/** Un nouveau parcours attend l'œuvre par laquelle il commence. */
let choosing = false;
const undoStack: string[] = [];

/**
 * Musées qui font partie du projet (la démonstration) : avant leur première modification, l'éditeur
 * demande confirmation. Si on renonce, le musée revient à son état d'avant.
 */
const PROTECTED = new Set(['demo']);
let unlocked = false;
/** Taille de l'historique avant la première modification d'un musée protégé : on y revient si on renonce. */
let guardFrom = -1;
const guarded = () => PROTECTED.has(museum.id) && !unlocked;

const base = () => new URL(`museums/${museum.id}/`, document.baseURI).href;
const room = () => museum.rooms.find((r) => r.id === roomId) ?? museum.rooms[0];
const text = (value: L10n | string | undefined, lang = museum.defaultLang) => (typeof value === 'string' ? value : (value?.[lang] ?? Object.values(value ?? {})[0] ?? ''));
const titleOf = (art: ArtworkConfig) => text(art.title).trim() || 'Sans titre';

// --- Messages ----------------------------------------------------------------------
let noticeTimer = 0;
function notify(message: string) {
  const box = $('notice');
  box.textContent = message;
  box.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => (box.hidden = true), 7000);
}
/**
 * Demande une confirmation dans la page. On n'utilise pas confirm() : certains navigateurs
 * (navigateurs intégrés, aperçus) bloquent ces fenêtres et répondent « non » sans rien afficher.
 */
function askConfirm(message: string, details = '', yes = 'Supprimer', danger = yes === 'Supprimer'): Promise<boolean> {
  return new Promise((resolve) => {
    const box = h('dialog', { class: 'confirm', 'aria-labelledby': 'confirm-title' },
      h('p', { id: 'confirm-title', class: 'confirm-title' }, message),
      details ? h('p', { class: 'muted' }, details) : null,
      h('div', { class: 'row end' },
        h('button', { type: 'button', class: 'cancel', onclick: () => box.close('non') }, 'Annuler'),
        h('button', { type: 'button', class: danger ? 'danger accept' : 'primary accept', onclick: () => box.close('oui') }, yes),
      ),
    );
    box.addEventListener('close', () => {
      box.remove();
      resolve(box.returnValue === 'oui');
    });
    document.body.append(box);
    box.showModal();
    box.querySelector<HTMLButtonElement>('.cancel')?.focus();
  });
}
function status(message: string, kind: 'ok' | 'busy' | 'error' = 'ok') {
  const node = $('status');
  node.textContent = message;
  node.dataset.kind = kind;
}

// --- Enregistrement et aperçu --------------------------------------------------------
let saveTimer = 0;
let pendingFocus: { art?: string; room?: string } | null = null;
const frame = () => $<HTMLIFrameElement>('preview');
type PreviewWindow = Window & {
  __apercu?: { goToRoom(id: string): boolean; showArtwork(id: string): boolean; lumiere(): Promise<LumiereState>; capture(): string };
};

/** Demande à l'aperçu de montrer une œuvre ou une salle ; si le musée se recharge, la demande attend sa nouvelle version. */
function focusPreview(target: { art?: string; room?: string }) {
  pendingFocus = target;
  if (!previewLoading && !saving && !saveTimer && !previewStale) applyFocus();
}
function applyFocus(since = performance.now()) {
  if (!pendingFocus || previewLoading) return;
  const view = (frame().contentWindow as PreviewWindow | null)?.__apercu;
  if (!view) {
    // Le musée de l'aperçu n'est pas encore construit : on réessaie pendant une vingtaine de secondes.
    if (performance.now() - since < 20000) window.setTimeout(() => applyFocus(since), 150);
    return;
  }
  const { art, room: target } = pendingFocus;
  pendingFocus = null;
  if (art) view.showArtwork(art);
  else if (target) view.goToRoom(target);
}

/** Qualité d'image de l'aperçu : « ?apercu=low » dans l'adresse de l'éditeur l'allège sur un ordinateur modeste. */
const previewQuality = ['low', 'medium', 'high'].find((q) => q === new URLSearchParams(location.search).get('apercu')) ?? 'medium';
let previewLoading = false;
function reloadPreview() {
  clearTimeout(previewTimer);
  previewStale = false;
  previewLoading = true;
  previewRound++;
  const view = frame();
  const url = `./?m=${encodeURIComponent(museum.id)}&apercu=1&q=${previewQuality}`;
  if (view.dataset.museum === museum.id && view.contentWindow) view.contentWindow.location.reload();
  else {
    view.dataset.museum = museum.id;
    view.src = url;
  }
}

// L'enregistrement est rapide ; reconstruire l'aperçu en 3D l'est moins. Pendant la saisie d'un
// texte, on enregistre donc au fil de l'eau, et l'aperçu ne se recharge qu'une fois la saisie finie.
let previewStale = false;
let previewTimer = 0;
let saving = false;
let unsaved = false;
function refreshPreview() {
  clearTimeout(previewTimer);
  if (!previewStale) return;
  if (typing) previewTimer = window.setTimeout(reloadPreview, 2500);
  else reloadPreview();
}

async function save() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  unsaved = true;
  // Un seul envoi à la fois : une modification arrivée entre-temps part aussitôt après.
  if (saving) return;
  saving = true;
  try {
    while (unsaved) {
      unsaved = false;
      status('Enregistrement…', 'busy');
      await api.saveMuseum(museum);
    }
    previewStale = true;
    // Une nouvelle modification attend déjà : elle donnera elle-même la suite.
    if (!saveTimer) {
      status('Enregistré');
      refreshPreview();
    }
  } catch (error) {
    unsaved = false;
    status(`Non enregistré : ${(error as Error).message}`, 'error');
  } finally {
    saving = false;
  }
}
// Fermer la page pendant qu'une modification attend d'être enregistrée : le navigateur demande confirmation.
window.addEventListener('beforeunload', (e) => {
  if (saveTimer || saving || pending?.running) e.preventDefault();
});
function scheduleSave() {
  if (guarded()) return void confirmProtectedEdit();
  lumiereDone = null;
  status('Modification en cours…', 'busy');
  clearTimeout(saveTimer);
  clearTimeout(previewTimer);
  saveTimer = window.setTimeout(save, 700);
}

function check() {
  issues = validateMuseum(museum, resolveStyle(museum));
  renderTabs();
}
function snapshot() {
  if (guarded() && guardFrom < 0) guardFrom = undoStack.length;
  undoStack.push(JSON.stringify(museum));
  if (undoStack.length > 60) undoStack.shift();
  $('undo').hidden = false;
}

// --- Musée protégé : la démonstration ----------------------------------------------------------
let asking: Promise<boolean> | null = null;
/** Vrai si l'on peut modifier le musée ; pour un musée protégé, on le demande une fois. */
function mayEdit(): Promise<boolean> {
  if (!guarded()) return Promise.resolve(true);
  asking ??= askConfirm(
    `Modifier « ${text(museum.name)} » ?`,
    'C’est le musée de démonstration : il fait partie du projet, et vos changements s’enregistreront dans ses fichiers. En cas d’erreur, le bouton « Rétablir la démonstration d’origine », dans l’onglet Musée, le remet comme avant.',
    'Modifier quand même',
  ).then((yes) => {
    asking = null;
    if (yes) {
      unlocked = true;
      guardFrom = -1;
      renderGuard();
    }
    return yes;
  });
  return asking;
}

/** Une modification attend : on l'enregistre si la personne confirme, sinon le musée revient à son état d'avant. */
async function confirmProtectedEdit() {
  if (await mayEdit()) return scheduleSave();
  if (guardFrom < 0) return;
  museum = JSON.parse(undoStack[guardFrom]);
  undoStack.length = guardFrom;
  guardFrom = -1;
  typing = false;
  $('undo').hidden = undoStack.length === 0;
  if (editing && !allWorks(museum).some((a) => a.id === editing)) editing = null;
  if (tourEditing && !(museum.tours ?? []).some((t) => t.id === tourEditing)) tourEditing = null;
  check();
  renderPane();
  renderHeader();
  status('Rien n’a été modifié');
}

function renderGuard() {
  const badge = $('guard');
  badge.hidden = !PROTECTED.has(museum.id);
  badge.textContent = unlocked ? 'Démonstration : modifications autorisées' : 'Démonstration protégée';
  badge.dataset.open = String(unlocked);
  badge.title = unlocked ? 'Les modifications s’enregistrent dans le musée de démonstration.' : 'Chaque modification demandera d’abord une confirmation.';
}

/** Applique un changement qui déplace ou transforme des œuvres : on raccroche, on contrôle, on enregistre. */
/** Applique une modification. Renvoie ce qu'elle a changé dans les parcours, en mots. */
function commit(change: () => void, redraw = true): string[] {
  snapshot();
  change();
  const moved = rehang(museum);
  // Un parcours ne passe que par des œuvres accrochées : sans ce rangement, la visite refuserait de s'ouvrir.
  const tours = tidyTours(museum);
  const parts = moved.length ? [`${plural(moved.length, 'œuvre ne tient plus', 'œuvres ne tiennent plus')} sur son mur : ${moved.length > 1 ? 'elles sont rangées' : 'elle est rangée'} en réserve`] : [];
  parts.push(...tours.map(capital));
  if (parts.length) notify(`${parts.join('. ')}.`);
  check();
  if (redraw) renderPane();
  scheduleSave();
  return tours;
}

/** Un champ de texte vient de changer : on enregistre sans redessiner, pour ne pas gêner la saisie. */
let typing = false;
function touched() {
  if (!typing) {
    typing = true;
    snapshot();
  }
  check();
  scheduleSave();
}
document.addEventListener('focusout', () => {
  if (!typing) return;
  typing = false;
  // Le champ est quitté : inutile d'attendre davantage pour enregistrer et montrer le résultat.
  if (saveTimer) void save();
  else refreshPreview();
});

$('undo').addEventListener('click', () => {
  const last = undoStack.pop();
  if (!last) return;
  museum = JSON.parse(last);
  lastReport = null;
  $('undo').hidden = undoStack.length === 0;
  if (editing && !allWorks(museum).some((a) => a.id === editing)) editing = null;
  if (tourEditing && !(museum.tours ?? []).some((t) => t.id === tourEditing)) tourEditing = null;
  check();
  renderPane();
  renderHeader();
  scheduleSave();
});

// --- Champs de saisie ---------------------------------------------------------------
function field(label: string, value: string, onInput: (value: string) => void, options: { multiline?: boolean; rows?: number; placeholder?: string; type?: string; hint?: string } = {}) {
  const input = options.multiline
    ? h('textarea', { rows: options.rows ?? 6, placeholder: options.placeholder, value })
    : h('input', { type: options.type ?? 'text', placeholder: options.placeholder, value });
  input.addEventListener('input', () => onInput(input.value));
  return h('label', { class: 'field' }, h('span', {}, label), input, options.hint ? h('small', {}, options.hint) : null);
}

/** Un texte du musée : un champ par langue. */
function l10nFields(label: string, target: L10n, options: { multiline?: boolean; rows?: number; placeholder?: string } = {}, after: () => void = touched) {
  return museum.langs.map((lang) =>
    field(museum.langs.length > 1 ? `${label} (${LANG_NAMES[lang] ?? lang})` : label, target[lang] ?? '', (value) => {
      target[lang] = value;
      after();
    }, options),
  );
}

/** Artiste et date s'écrivent une seule fois, sauf s'ils ont déjà une version par langue. */
function plainOrL10n(label: string, art: ArtworkConfig, key: 'artist' | 'year', placeholder: string) {
  const value = art[key];
  if (typeof value !== 'string') return l10nFields(label, value, { placeholder });
  return [field(label, value, (v) => {
    art[key] = v;
    touched();
  }, { placeholder })];
}

// --- En-tête et onglets ---------------------------------------------------------------
function renderHeader() {
  $('museum-title').textContent = text(museum.name);
  document.title = `${text(museum.name)} · Éditeur de musée`;
  const open = $<HTMLAnchorElement>('open');
  open.href = `./?m=${encodeURIComponent(museum.id)}`;
  open.hidden = false;
  renderGuard();
}

function renderTabs() {
  const errors = issues.filter((i) => i.level === 'error').length;
  const warnings = summarize(issues.filter((i) => i.level === 'warning')).size;
  const tabs: [Tab, string][] = [
    ['oeuvres', 'Œuvres'],
    ['salles', 'Salles'],
    ['parcours', 'Parcours'],
    ['musee', 'Musée'],
    ['controle', errors ? `Contrôle (${errors})` : warnings ? `À compléter (${warnings})` : 'Contrôle'],
  ];
  $('tabs').replaceChildren(
    ...tabs.map(([id, label]) =>
      h('button', {
        type: 'button',
        class: id === 'controle' && errors ? 'alert' : '',
        'aria-pressed': String(tab === id),
        onclick: () => {
          tab = id;
          editing = null;
          tourEditing = null;
          choosing = false;
          renderTabs();
          renderPane();
        },
      }, label),
    ),
  );
}

let shownView = '';
let listScroll = 0;
function renderPane() {
  const pane = $('pane');
  // Un import préparé occupe l'onglet Œuvres ; une fiche ouverte depuis le contrôle passe devant lui.
  const importing = tab === 'oeuvres' && pending !== null && !editing;
  const view = `${tab}:${tab === 'oeuvres' ? (importing ? '#import' : (editing ?? '')) : tab === 'parcours' ? (choosing ? '#nouveau' : (tourEditing ?? '')) : ''}`;
  const scroll = pane.scrollTop;
  // Le champ, le bouton ou la salle du plan qui avait la main la retrouve dans la vue redessinée.
  const active = document.activeElement;
  const keep = active && active !== pane && pane.contains(active) ? active.id : '';
  // On retient où en était la liste des œuvres, pour y revenir au même endroit après une fiche.
  if (shownView === 'oeuvres:') listScroll = scroll;
  if (tab === 'musee') fill(pane, museumPane());
  else if (tab === 'salles') fill(pane, roomsPane());
  else if (tab === 'parcours') fill(pane, toursPane());
  else if (tab === 'controle') fill(pane, checkPane());
  else fill(pane, importing ? importPane() : editing ? workForm() : worksPane());
  // Même vue redessinée : on ne bouge pas. Autre vue : elle s'ouvre en haut.
  pane.scrollTop = view === shownView ? scroll : view === 'oeuvres:' ? listScroll : 0;
  shownView = view;
  if (keep) (document.getElementById(keep) as HTMLOrSVGElement | null)?.focus({ preventScroll: true });
}

// --- Onglet Musée ----------------------------------------------------------------------
function museumPane(): Child[] {
  const english = museum.langs.includes('en');
  return [
    h('h2', {}, 'Le musée'),
    ...l10nFields('Nom du musée', museum.name, {}, () => {
      touched();
      renderHeader();
    }),
    h('label', { class: 'check' },
      h('input', {
        type: 'checkbox',
        checked: english,
        onchange: (e: Event) =>
          commit(() => {
            museum.langs = (e.target as HTMLInputElement).checked ? ['fr', 'en'] : ['fr'];
            museum.defaultLang = 'fr';
          }),
      }),
      h('span', {}, 'Proposer aussi le musée en anglais'),
    ),
    english ? h('p', { class: 'hint' }, 'Chaque texte a maintenant un champ en anglais. Ceux qui restent vides sont listés dans l’onglet « À compléter ».') : null,
    h('label', { class: 'field' },
      h('span', {}, 'Couleur du musée'),
      h('input', {
        type: 'color',
        value: museum.theme?.accent ?? resolveStyle(museum).palette.accent,
        oninput: (e: Event) => {
          museum.theme = { ...museum.theme, accent: (e.target as HTMLInputElement).value };
          touched();
        },
      }),
      h('small', {}, 'Elle sert aux titres, aux liens et aux repères de l’interface.'),
    ),
    h('label', { class: 'field' },
      h('span', {}, 'Style d’architecture'),
      h('select', { onchange: (e: Event) => commit(() => (museum.style = (e.target as HTMLSelectElement).value as StyleId)) },
        ...(Object.keys(STYLES) as StyleId[]).map((id) => h('option', { value: id, selected: (museum.style ?? 'contemporary') === id }, STYLE_NAMES[id])),
      ),
      h('small', {}, 'Le style règle l’épaisseur des murs et la forme des portes. Chaque salle garde son propre décor.'),
    ),
    showcaseSection(),
    lumiereSection(),
    PROTECTED.has(museum.id) ? demoSection() : null,
    h('p', { class: 'hint' }, `Dossier du musée : public/museums/${museum.id}/. C’est ce dossier, avec le moteur, qui se met en ligne.`),
  ];
}

// --- Page de choix des musées : présentation et couverture -------------------------------------------
/** Place du musée sur la page de choix, lue à l'ouverture du musée. */
let vitrine: api.Showcase | null = null;
let vitrineTimer = 0;

/** Enregistre la place du musée sur la page de choix (après une pause dans la saisie d'un texte). */
function saveShowcase(delay = 0) {
  const v = vitrine;
  if (!v) return;
  status('Modification en cours…', 'busy');
  clearTimeout(vitrineTimer);
  vitrineTimer = window.setTimeout(async () => {
    try {
      // Seule l'image vient de la réponse : le texte a pu continuer de changer pendant l'envoi.
      v.image = (await api.setShowcase(museum.id, { shown: v.shown, summary: v.summary })).image;
      status('Enregistré');
    } catch (error) {
      status(`Non enregistré : ${(error as Error).message}`, 'error');
    }
  }, delay);
}

function showcaseSection() {
  const v = vitrine;
  if (!v) return null;
  const upload = h('input', {
    type: 'file',
    accept: 'image/*',
    hidden: true,
    onchange: (e: Event) => {
      const picture = (e.target as HTMLInputElement).files?.[0];
      if (picture) void storeCover(picture);
    },
  });
  return h('section', { class: 'card', id: 'vitrine' },
    h('h3', {}, 'Page de choix des musées'),
    h('p', { class: 'hint' }, 'La page d’accueil du site présente les musées côte à côte : chacun a sa carte, avec une photo de couverture, son nom et une courte présentation.'),
    h('label', { class: 'check' },
      h('input', {
        type: 'checkbox',
        id: 'vitrine-shown',
        checked: v.shown,
        onchange: (e: Event) => {
          v.shown = (e.target as HTMLInputElement).checked;
          saveShowcase();
        },
      }),
      h('span', {}, 'Proposer ce musée sur la page de choix'),
    ),
    ...museum.langs.map((lang) =>
      field(museum.langs.length > 1 ? `Présentation courte (${LANG_NAMES[lang] ?? lang})` : 'Présentation courte', v.summary[lang] ?? '', (value) => {
        v.summary = { ...v.summary, [lang]: value };
        saveShowcase(700);
      }, { multiline: true, rows: 3, placeholder: 'Une ou deux phrases, sous le nom du musée.' }),
    ),
    h('p', { class: 'field-label' }, 'Photo de couverture'),
    v.image ? coverImage(v.image) : h('div', { class: 'cover empty', id: 'cover' }, 'Pas encore de photo de couverture'),
    h('div', { class: 'row' },
      h('button', { type: 'button', id: 'cover-shot', onclick: () => void coverFromPreview() }, 'Prendre la vue de l’aperçu'),
      h('button', { type: 'button', onclick: () => upload.click() }, 'Choisir une photo…'),
      upload,
    ),
    h('small', { class: 'muted' }, 'Pour la vue de l’aperçu : dans le musée à droite, placez-vous là où il est le plus beau, puis cliquez sur «\u00a0Prendre la vue de l’aperçu\u00a0».'),
  );
}

/**
 * Image de couverture. Le serveur de développement met parfois un instant à voir un fichier qui
 * vient d'être écrit : si l'image n'arrive pas, on la redemande, quelques fois, de plus en plus tard.
 */
function coverImage(path: string) {
  const url = new URL(`museums/${path}`, document.baseURI).href;
  const img = h('img', { class: 'cover', id: 'cover', src: url, alt: 'Couverture du musée' });
  let tries = 0;
  img.addEventListener('error', () => {
    if (++tries <= 8) window.setTimeout(() => (img.src = `${url}?essai=${tries}`), 250 * tries);
  });
  return img;
}

/** Photographie la vue actuelle de l'aperçu et en fait la couverture du musée. */
async function coverFromPreview() {
  const view = (frame().contentWindow as PreviewWindow | null)?.__apercu;
  if (!view?.capture || previewLoading) return notify('L’aperçu se charge encore : réessayez dans un instant.');
  if (!(await mayEdit())) return;
  const shot = view.capture();
  await storeCover(await (await fetch(shot)).blob());
}

async function storeCover(picture: Blob) {
  if (!(await mayEdit())) return;
  status('Enregistrement de la couverture…', 'busy');
  try {
    const image = await api.uploadCover(museum.id, picture);
    if (vitrine) vitrine.image = image;
    status('Enregistré');
    if (tab === 'musee') renderPane();
  } catch (error) {
    status(`Non enregistré : ${(error as Error).message}`, 'error');
    notify((error as Error).message);
  }
}

// --- Lumière précalculée : alerte, calcul depuis l'éditeur --------------------------------------------
/** Ce que l'aperçu dit de la lumière de chaque salle, une fois chargé ; null avant son premier chargement. */
let lumiereState: LumiereState | null = null;
/** Calcul de la lumière lancé sur cet ordinateur (en cours ou dernier terminé). */
let job: api.LumiereJob | null = null;
let jobTimer = 0;
let jobWatched = false;
/** Échec déjà lu (fermé) : on ne le montre plus. */
let failureSeen = 0;
/** Compte rendu du dernier calcul terminé, gardé dans le bandeau jusqu'à ce qu'on le ferme. */
let lumiereDone: string | null = null;
/** Chaque rechargement de l'aperçu a son numéro : la réponse d'un aperçu remplacé est ignorée. */
let previewRound = 0;

const roomLabel = (id: string) => `« ${text(museum.rooms.find((r) => r.id === id)?.name) || id} »`;
const listOf = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} et ${items.at(-1)}` : (items[0] ?? ''));
/** Salles dont la lumière calculée n'est plus à jour : l'aperçu les éclaire par formule en attendant. */
const staleRooms = () => (lumiereState && museum.lumiere ? [...lumiereState.stale, ...lumiereState.missing] : []);

/** Lit, dans l'aperçu qui vient de se charger, où en est la lumière de chaque salle. */
async function readLumiere(round: number, since = performance.now()) {
  if (round !== previewRound) return;
  const view = (frame().contentWindow as PreviewWindow | null)?.__apercu;
  if (!view?.lumiere) {
    if (performance.now() - since < 60000) window.setTimeout(() => readLumiere(round, since), 300);
    return;
  }
  const state = await view.lumiere();
  if (round !== previewRound) return;
  lumiereState = state;
  renderLumiere();
}

/** Où en est le calcul, en une phrase. */
function jobProgress(j: api.LumiereJob) {
  const minutes = j.started ? Math.floor((Date.now() - j.started) / 60000) : 0;
  const since = minutes >= 1 ? `, depuis ${minutes} min` : '';
  if (j.progress) return `Salle ${roomLabel(j.progress.room)} (${j.progress.index} sur ${j.progress.total})${since}.`;
  return `Préparation des salles${since}…`;
}

function lumiereButton(label: string) {
  return h('button', {
    type: 'button',
    class: 'primary lumiere-start',
    disabled: Boolean(job?.running || job?.busy || job?.installed === false),
    onclick: () => void startJob(),
  }, label);
}

/** Bandeau au-dessus des onglets : calcul en cours, échec, ou salles à recalculer. */
function lumiereAlert(): Child[] {
  if (job?.running) {
    return [
      h('strong', {}, 'Calcul de la lumière en cours'),
      h('span', {}, `${jobProgress(job)} Vous pouvez continuer à travailler : l’aperçu se mettra à jour à la fin.`),
    ];
  }
  if (job?.ok === false && job.ended && job.ended !== failureSeen) {
    return [
      h('strong', {}, 'Le calcul de la lumière n’a pas abouti'),
      h('pre', {}, job.lines.slice(-6).join('\n')),
      h('span', {}, 'Copiez ce message à Claude.'),
      h('div', { class: 'row' },
        lumiereButton('Réessayer'),
        h('button', { type: 'button', onclick: () => ((failureSeen = job?.ended ?? 0), renderLumiere()) }, 'Fermer'),
      ),
    ];
  }
  const stale = staleRooms();
  if (!stale.length) {
    if (!lumiereDone) return [];
    return [
      h('strong', {}, 'Lumière calculée'),
      h('span', {}, lumiereDone),
      h('button', { type: 'button', onclick: () => ((lumiereDone = null), renderLumiere()) }, 'Fermer'),
    ];
  }
  const many = stale.length > 1;
  return [
    h('strong', {}, 'Lumière à recalculer'),
    h('span', {}, `La lumière précalculée ${many ? 'des salles' : 'de la salle'} ${listOf(stale.map(roomLabel))} n’est plus à jour : en attendant, ${many ? 'elles sont éclairées' : 'elle est éclairée'} plus simplement.`),
    job?.installed === false ? h('span', {}, 'Blender n’est pas installé sur cet ordinateur : voir l’onglet Musée.') : null,
    lumiereButton('Recalculer la lumière'),
  ];
}

/** Section « Lumière précalculée » de l'onglet Musée. */
function lumiereSection() {
  const stale = staleRooms();
  const applied = lumiereState?.applied.length ?? 0;
  const state = !lumiereState
    ? 'L’aperçu se charge…'
    : !museum.lumiere
      ? 'Pas encore calculée : le musée est éclairé plus simplement.'
      : stale.length
        ? `À recalculer : ${listOf(stale.map(roomLabel))}.${applied ? ` À jour : ${plural(applied, 'salle', 'salles')}.` : ''}`
        : `À jour (${plural(applied, 'salle', 'salles')}).`;
  return h('section', { class: 'card', id: 'lumiere-section' },
    h('h3', {}, 'Lumière précalculée (rendu premium)'),
    h('p', {}, state),
    job?.running ? h('p', { class: 'muted' }, `Calcul en cours : ${jobProgress(job)}`) : null,
    job?.busy ? h('p', { class: 'muted' }, `Un calcul est déjà en cours pour le musée « ${job.busy} » : attendez qu’il se termine.`) : null,
    job?.installed === false
      ? h('p', { class: 'callout error' }, 'Blender n’est pas installé sur cet ordinateur. Dans le Terminal, dans le dossier du projet, lancez une seule fois : ', h('code', {}, 'npm run lumiere:installer'))
      : null,
    h('div', { class: 'row' }, lumiereButton(museum.lumiere ? 'Recalculer la lumière' : 'Calculer la lumière')),
    h('small', { class: 'muted' }, 'Blender calcule la lumière des salles modifiées, ou jamais calculées : un peu plus d’une minute par salle sur un Mac récent. Le calcul se fait sur cet ordinateur, tant que la commande « npm run dev » reste ouverte.'),
  );
}

function renderLumiere() {
  const box = $('lumiere-alert');
  fill(box, lumiereAlert());
  box.hidden = box.childElementCount === 0;
  box.dataset.kind = job?.running ? 'busy' : job?.ok === false && job.ended !== failureSeen ? 'error' : staleRooms().length ? 'warning' : 'ok';
  document.getElementById('lumiere-section')?.replaceWith(lumiereSection());
}

const pause = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Lance le calcul de la lumière des salles modifiées, puis suit son avancement. */
async function startJob() {
  if (!(await mayEdit())) return;
  // Le calcul lit le musée sur le disque : la dernière modification doit d'abord y être.
  if (saveTimer) void save();
  while (saveTimer || saving) await pause(200);
  try {
    job = await api.startLumiere(museum.id);
    jobWatched = true;
    renderLumiere();
    jobTimer = window.setTimeout(pollJob, 2000);
  } catch (error) {
    notify((error as Error).message);
    await pollJob();
  }
}

/** Relit l'état du calcul ; à la fin, l'aperçu se recharge avec la nouvelle lumière. */
async function pollJob() {
  clearTimeout(jobTimer);
  const id = museum.id;
  try {
    job = await api.lumiereStatus(id);
  } catch {
    return;
  }
  if (job.running) {
    jobWatched = true;
    jobTimer = window.setTimeout(pollJob, 3000);
  } else if (jobWatched) {
    jobWatched = false;
    if (job.ok) {
      const done = job.step?.startsWith('Toutes les salles')
        ? 'Toutes les salles étaient déjà à jour : il n’y avait rien à calculer.'
        : `${job.progress ? `${plural(job.progress.total, 'salle recalculée', 'salles recalculées')}` : 'Calcul terminé'} à ${new Date(job.ended ?? Date.now()).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}. L’aperçu montre la nouvelle lumière.`;
      lumiereDone = done;
      notify(done);
      // Le calcul a déclaré la lumière dans museum.json : l'éditeur le sait désormais.
      const fresh = await api.loadMuseum(id).catch(() => null);
      if (fresh?.lumiere) museum.lumiere = fresh.lumiere;
      // L'état des salles est relu dans l'aperçu rechargé : d'ici là, on ne montre plus l'ancien.
      lumiereState = null;
      reloadPreview();
    }
  }
  renderLumiere();
}

// --- Démonstration : la rétablir --------------------------------------------------------------------
function demoSection() {
  return h('section', { class: 'card' },
    h('h3', {}, 'Musée de démonstration'),
    h('p', {}, 'Il fait partie du projet. Après une modification malencontreuse, ce bouton le remet tel qu’il est dans le projet : salles, œuvres, décors et lumière.'),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'danger', id: 'restore-demo', onclick: () => void restoreDemo() }, 'Rétablir la démonstration d’origine')),
  );
}

async function restoreDemo() {
  const sure = await askConfirm('Rétablir la démonstration d’origine ?', `Toutes les modifications faites à « ${text(museum.name)} » sont abandonnées.`, 'Rétablir');
  if (!sure) return;
  clearTimeout(saveTimer);
  saveTimer = 0;
  while (saving) await pause(200);
  try {
    await api.restoreDemo();
    location.reload();
  } catch (error) {
    notify((error as Error).message);
  }
}

// --- Onglet Salles ----------------------------------------------------------------------
const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const copy = () => JSON.parse(JSON.stringify(museum)) as MuseumConfig;
const roomById = (id: string) => museum.rooms.find((r) => r.id === id);
/** Les murs dans l'ordre d'une boussole. */
const COMPASS: WallId[] = ['north', 'east', 'south', 'west'];
const SHAPES: Record<DoorShape, string> = { droite: 'Droite', arc: 'Arc marocain', haute: 'Jusqu’au plafond' };
type Plan = (draft: MuseumConfig) => PlanChange;

/** Ce qui empêche une modification du plan, ou null si elle est possible (essayée sur une copie du musée). */
function refusal(op: Plan): string | null {
  try {
    op(copy());
    return null;
  } catch (error) {
    if (error instanceof Refusal) return error.message;
    throw error;
  }
}

/**
 * Modifie le plan. L'opération travaille sur une copie du musée : les œuvres s'y raccrochent, puis le
 * plan est contrôlé (salles qui empiètent, porte sans issue, salle isolée…). Si quelque chose ne va pas,
 * rien ne change et l'éditeur dit pourquoi ; sinon la copie devient le musée.
 */
function commitPlan(op: Plan, said: (change: PlanChange, draft: MuseumConfig) => string = () => '') {
  const draft = copy();
  let change: PlanChange;
  try {
    change = op(draft);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return refusePlan(error.message);
  }
  const moved = rehang(draft);
  // Les œuvres parties en réserve quittent leurs parcours avant le contrôle : sinon il refuserait le changement,
  // un parcours passant alors par une œuvre décrochée.
  const left = tidyTours(draft);
  const problem = planProblem(museum, draft);
  if (problem) return refusePlan(problem);
  const tours = [...left, ...commit(() => (museum = draft), false)];
  const before = roomId;
  if (change.select) roomId = change.select;
  const parts = [said(change, draft), ...change.notes.map(capital)];
  if (moved.length) parts.push(`${plural(moved.length, 'œuvre ne tient plus', 'œuvres ne tiennent plus')} à sa place : ${moved.length > 1 ? 'elles sont rangées' : 'elle est rangée'} en réserve`);
  parts.push(...tours.map(capital));
  const message = parts.filter(Boolean).join('. ');
  if (message) notify(`${message}.`);
  // Une salle ajoutée ou retirée : on remonte au plan, où la salle désormais choisie a la main.
  redrawSoon(roomId !== before ? `plan-${roomId}` : '');
  focusPreview({ room: roomId });
}
function refusePlan(message: string) {
  notify(`Impossible : ${message}.`);
  // Les champs reprennent les valeurs du musée.
  redrawSoon();
}

/*
 * Une valeur tapée dans un champ est validée quand on quitte ce champ : d'un clic ailleurs, ou de la touche
 * Tab. Elle arrive avant que ce clic ou cette touche n'aient atteint leur cible : redessiner aussitôt
 * remplacerait cette cible, et le clic serait perdu. L'onglet se redessine donc juste après.
 */
let pressing = false;
document.addEventListener('pointerdown', () => (pressing = true), true);
document.addEventListener('pointerup', () => (pressing = false), true);
document.addEventListener('pointercancel', () => (pressing = false), true);
let redrawTimer = 0;
let redrawAfterClick: (() => void) | null = null;
/** `focus` : élément du plan à qui donner la main, en haut de l'onglet. */
function redrawSoon(focus = '') {
  clearTimeout(redrawTimer);
  if (redrawAfterClick) document.removeEventListener('click', redrawAfterClick);
  const redraw = () => {
    clearTimeout(redrawTimer);
    if (redrawAfterClick) document.removeEventListener('click', redrawAfterClick);
    redrawAfterClick = null;
    renderPane();
    const target = focus ? (document.getElementById(focus) as HTMLOrSVGElement | null) : null;
    if (!target) return;
    $('pane').scrollTop = 0;
    target.focus({ preventScroll: true });
  };
  if (pressing) {
    redrawAfterClick = redraw;
    document.addEventListener('click', redraw);
    redrawTimer = window.setTimeout(redraw, 700);
  } else redrawTimer = window.setTimeout(redraw);
}

function selectRoom(id: string) {
  if (id !== roomId) {
    roomId = id;
    renderPane();
  }
  focusPreview({ room: id });
}

/** Boutons « + » du plan, calculés avec l'onglet : le plan redessiné pendant une saisie les reprend. */
let planAdd: AddHandle[] = [];
function planSvg(m: MuseumConfig = museum) {
  return drawPlan(m, { selected: roomId, name: (r) => text(r.name) || r.id, onSelect: selectRoom, add: planAdd });
}
/** Redessine le plan seul, par exemple pendant qu'on fait glisser une porte (`m` : le musée tel qu'il serait). */
function refreshPlan(m?: MuseumConfig) {
  document.querySelector('#room-plan svg')?.replaceWith(planSvg(m));
}
function previewPlan(op: Plan) {
  const draft = copy();
  try {
    op(draft);
  } catch (error) {
    if (error instanceof Refusal) return;
    throw error;
  }
  refreshPlan(draft);
}

/** Murs de la salle contre lesquels une salle peut s'ajouter : où poser le « + » sur le plan, ou pourquoi c'est impossible. */
interface AddOption {
  wall: WallId;
  at?: [number, number];
  reason?: string;
}
function addOptions(id: string): AddOption[] {
  return COMPASS.map((wall) => {
    const draft = copy();
    try {
      addRoom(draft, id, wall);
    } catch (error) {
      if (error instanceof Refusal) return { wall, reason: error.message };
      throw error;
    }
    const added = draft.rooms.at(-1)!;
    const line = wallLine(draft.rooms.find((r) => r.id === id)!, wall);
    const across = wall === 'north' || wall === 'south';
    const reach = Math.min(1.5, (across ? added.size[2] : added.size[0]) / 2) * (wall === 'north' || wall === 'west' ? -1 : 1);
    return { wall, at: across ? [added.position[0], line.at + reach] : [line.at + reach, added.position[1]] };
  });
}

function addRoomAt(id: string, wall: WallId) {
  const from = roomById(id);
  if (!from) return;
  const name = nameOf(museum, from);
  commitPlan((m) => addRoom(m, id, wall), (change, m) => `${nameOf(m, m.rooms.find((r) => r.id === change.select)!)} est ajoutée ${TOWARD[wall]} de ${name}, avec une porte entre les deux`);
}

function roomsPane(): Child[] {
  const r = room();
  roomId = r.id;
  const editable = planEditable(museum);
  const adds = editable ? addOptions(r.id) : [];
  planAdd = adds.flatMap((o) => (o.at ? [{ wall: o.wall, at: o.at, label: `Ajouter une salle ${TOWARD[o.wall]}`, run: () => addRoomAt(r.id, o.wall) }] : []));
  // Ce qui empêche le musée de s'ouvrir, du côté des salles et des portes (une configuration modifiée à la main).
  const problems = issues.filter((i) => i.level === 'error' && /^(Salle|Porte|Départ)/.test(i.where));
  return [
    h('h2', {}, plural(museum.rooms.length, 'salle', 'salles')),
    problems.length
      ? h('section', { class: 'callout error', id: 'plan-problems' },
          h('strong', {}, `${plural(problems.length, 'problème empêche', 'problèmes empêchent')} le musée de s’ouvrir`),
          h('ul', {}, ...problems.map((i) => h('li', {}, describeIssue(museum, i)))),
        )
      : null,
    h('div', { class: 'room-plan', id: 'room-plan' },
      planSvg(),
      h('small', { class: 'hint' }, editable ? 'Cliquez sur une salle pour la régler. Un « + » ajoute une salle contre l’un de ses murs.' : 'Cliquez sur une salle pour la régler.'),
    ),
    roomCard(r),
    ...(editable
      ? [sizeCard(r), doorsCard(r), addCard(r, adds), removeRow(r)]
      : [h('p', { class: 'callout' }, 'Les dimensions et les portes de ce musée ont été réglées à la main, dans son fichier de configuration : l’éditeur les garde telles quelles. Le nom et le décor de chaque salle se changent ici.')]),
  ];
}

/** Nom, décor et œuvres de la salle choisie. Chaque réglage retrouve la salle par son identifiant au moment où il agit. */
function roomCard(r: RoomConfig) {
  const id = r.id;
  const preset = typeof r.decor === 'string' ? r.decor : (r.decor?.preset ?? '');
  const custom = typeof r.decor === 'object' && r.decor !== null;
  const summary = h('small', {}, preset && DECORS[preset] ? DECORS[preset].summary.fr : 'La salle suit le style du musée.');
  const [w, height, d] = r.size;
  return h('section', { class: 'card', id: 'room-card' },
    ...museum.langs.map((lang) => {
      const label = field(museum.langs.length > 1 ? `Nom de la salle (${LANG_NAMES[lang] ?? lang})` : 'Nom de la salle', r.name[lang] ?? '', (value) => {
        const target = roomById(id);
        if (!target) return;
        target.name[lang] = value;
        touched();
        refreshPlan();
      });
      label.querySelector('input')!.id = `room-name-${lang}`;
      return label;
    }),
    h('label', { class: 'field' },
      h('span', {}, 'Décor'),
      h('select', {
        id: 'room-decor',
        disabled: custom,
        onchange: (e: Event) =>
          commit(() => {
            const target = roomById(id);
            if (!target) return;
            const value = (e.target as HTMLSelectElement).value;
            if (value) target.decor = value;
            else delete target.decor;
          }),
      },
        h('option', { value: '', selected: !preset }, 'Style du musée'),
        ...Object.entries(DECORS).map(([key, decor]) => h('option', { value: key, selected: preset === key }, decor.name.fr)),
      ),
      custom ? h('small', {}, 'Cette salle a un décor réglé à la main dans sa configuration : l’éditeur le conserve tel quel.') : summary,
    ),
    planEditable(museum) ? null : h('p', { class: 'muted' }, `${num(w)} m d’ouest en est, ${num(d)} m du nord au sud, ${num(height)} m sous plafond.`),
    h('div', { class: 'row' },
      h('span', { class: 'muted' }, plural(r.artworks.length, 'œuvre', 'œuvres')),
      h('button', { type: 'button', id: 'room-see', onclick: () => focusPreview({ room: id }) }, 'Voir cette salle'),
      h('button', {
        type: 'button',
        id: 'room-works',
        onclick: () => {
          roomId = id;
          tab = 'oeuvres';
          renderTabs();
          renderPane();
          focusPreview({ room: id });
        },
      }, 'Ses œuvres'),
    ),
  );
}

/** Largeur, profondeur et hauteur de la salle choisie. */
function sizeCard(r: RoomConfig) {
  const id = r.id;
  const box = (key: string, value: number, step: number, [min, max]: readonly [number, number]) =>
    h('input', { type: 'number', id: `room-${key}`, min, max, step, value: String(value), inputmode: 'decimal', 'aria-describedby': 'room-size-hint' });
  const width = box('width', r.size[0], 0.5, LIMITS.side);
  const depth = box('depth', r.size[2], 0.5, LIMITS.side);
  const height = box('height', r.size[1], 0.1, LIMITS.height);
  const apply = () => {
    const wanted: [number, number, number] = [Number(width.value), Number(height.value), Number(depth.value)];
    const now = roomById(id)?.size;
    if (now && wanted.every((v, i) => Math.abs(v - now[i]) < 0.005)) return;
    commitPlan((m) => resizeRoom(m, id, wanted));
  };
  for (const input of [width, depth, height]) input.addEventListener('change', apply);
  return h('section', { class: 'card', id: 'room-size' },
    h('h3', {}, 'Dimensions'),
    h('div', { class: 'dims three' },
      h('label', { class: 'field' }, h('span', {}, 'Largeur (m)'), width),
      h('label', { class: 'field' }, h('span', {}, 'Profondeur (m)'), depth),
      h('label', { class: 'field' }, h('span', {}, 'Hauteur (m)'), height),
    ),
    h('small', { class: 'hint', id: 'room-size-hint' }, 'Largeur d’ouest en est, profondeur du nord au sud, hauteur sous plafond. Les salles voisines se décalent pour rester collées, et les œuvres se raccrochent seules.'),
  );
}

/** Les portes de la salle choisie, et celles qu'on peut ouvrir vers les salles collées à elle. */
function doorsCard(r: RoomConfig) {
  const id = r.id;
  const all = doorLinks(museum);
  const links = all.filter((l) => l.room.id === id || l.other.id === id);
  const linked = new Set(all.map((l) => l.index));
  const dead = museum.doors.flatMap((door, index) => (door.room === id && !linked.has(index) ? [{ door, index }] : []));
  const neighbours = new Map<string, RoomConfig>();
  for (const wall of COMPASS) for (const c of touching(museum, r, wall)) neighbours.set(c.room.id, c.room);
  const joined = new Set(links.map((l) => (l.room.id === id ? l.other.id : l.room.id)));
  const missing = [...neighbours.values()].filter((o) => !joined.has(o.id));
  const count = links.length + dead.length;
  const here = nameOf(museum, r);
  return h('section', { class: 'card', id: 'room-doors' },
    h('h3', {}, count ? plural(count, 'porte', 'portes') : 'Portes'),
    count === 0 ? h('p', { class: 'muted' }, 'Aucune porte : cette salle n’est reliée à aucune autre.') : null,
    ...links.map((l) => doorItem(l, id)),
    ...dead.map(({ door, index }) =>
      h('div', { class: 'door-item' },
        h('p', {}, h('strong', {}, 'Porte sans issue'), h('span', { class: 'muted' }, ` · mur ${WALL_LABELS[door.wall]}`)),
        h('p', { class: 'muted' }, 'Elle ne débouche sur aucune salle voisine : retirez-la.'),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'danger', id: `door-${index}-remove`, onclick: () => commitPlan((m) => removeDoor(m, index), () => 'La porte sans issue est retirée') }, 'Retirer cette porte'),
        ),
      ),
    ),
    missing.length
      ? h('div', { class: 'row' },
          ...missing.map((o) => {
            const there = nameOf(museum, o);
            const blocked = refusal((m) => addDoor(m, id, o.id));
            return h('button', {
              type: 'button',
              id: `door-to-${o.id}`,
              disabled: Boolean(blocked),
              title: blocked ? `${capital(blocked)}.` : undefined,
              onclick: () => commitPlan((m) => addDoor(m, id, o.id), () => `Une porte relie désormais ${here} et ${there}`),
            }, `Ajouter une porte vers ${there}`);
          }),
        )
      : null,
  );
}

/** Une porte : vers quelle salle, sa place sur le mur, sa largeur, sa forme. */
function doorItem(link: DoorLink, id: string) {
  const { index, door } = link;
  const other = link.room.id === id ? link.other : link.room;
  const wall = link.room.id === id ? door.wall : OPPOSITE[door.wall];
  const there = nameOf(museum, other);
  const place = doorRoom(museum, index)!;
  // Le curseur suit le mur de gauche à droite sur le plan : d'ouest en est, ou du nord au sud.
  const ends = wall === 'north' || wall === 'south' ? ['ouest', 'est'] : ['nord', 'sud'];
  const at = h('input', { type: 'range', id: `door-${index}-at`, min: place.min, max: place.max, step: 0.05, value: String(place.at), disabled: place.max - place.min < 0.05, 'aria-label': `Place de la porte vers ${there} sur le mur, ${ends[0]} à gauche` });
  at.addEventListener('input', () => previewPlan((m) => moveDoor(m, index, Number(at.value))));
  at.addEventListener('change', () => commitPlan((m) => moveDoor(m, index, Number(at.value))));
  const width = h('input', { type: 'number', id: `door-${index}-width`, min: 0.9, max: Math.floor(place.widest * 20) / 20, step: 0.1, value: String(door.width), inputmode: 'decimal' });
  width.addEventListener('change', () => {
    if (Math.abs(Number(width.value) - door.width) >= 0.005) commitPlan((m) => setDoorWidth(m, index, Number(width.value)));
  });
  const shape = h('select', { id: `door-${index}-shape`, onchange: () => commitPlan((m) => setDoorShape(m, index, shape.value as DoorShape)) },
    ...(Object.entries(SHAPES) as [DoorShape, string][]).map(([value, label]) => h('option', { value, selected: shapeOf(door) === value }, label)),
  );
  const blocked = refusal((m) => removeDoor(m, index));
  return h('div', { class: 'door-item' },
    h('p', {}, h('strong', {}, `Vers ${there}`), h('span', { class: 'muted' }, ` · mur ${WALL_LABELS[wall]}`)),
    h('div', { class: 'field' },
      h('span', { 'aria-hidden': 'true' }, 'Place sur le mur'),
      at,
      h('span', { class: 'range-ends', 'aria-hidden': 'true' }, h('span', {}, ends[0]), h('span', {}, ends[1])),
    ),
    h('div', { class: 'dims' },
      h('label', { class: 'field' }, h('span', {}, 'Largeur (m)'), width),
      h('label', { class: 'field' }, h('span', {}, 'Forme'), shape),
    ),
    h('div', { class: 'row' },
      h('button', { type: 'button', id: `door-${index}-remove`, disabled: Boolean(blocked), onclick: () => commitPlan((m) => removeDoor(m, index), () => `La porte vers ${there} est retirée`) }, 'Retirer cette porte'),
      blocked ? h('small', { class: 'muted' }, `Impossible de la retirer : ${blocked}.`) : null,
    ),
  );
}

/** Ajouter une salle collée à la salle choisie, d'un côté ou de l'autre. */
function addCard(r: RoomConfig, adds: AddOption[]) {
  return h('section', { class: 'card', id: 'room-add' },
    h('h3', {}, 'Ajouter une salle'),
    h('p', { class: 'hint' }, `La nouvelle salle se colle contre un mur de ${nameOf(museum, r)}, avec une porte entre les deux. Elle prend le même décor.`),
    h('div', { class: 'row' },
      ...adds.map((o) =>
        h('button', { type: 'button', id: `add-${o.wall}`, disabled: Boolean(o.reason), title: o.reason ? `${capital(o.reason)}.` : undefined, onclick: () => addRoomAt(r.id, o.wall) }, capital(TOWARD[o.wall])),
      ),
    ),
    adds.some((o) => o.reason) ? h('small', { class: 'muted' }, 'Un côté grisé touche déjà d’autres salles, ou n’a pas la place d’une salle de 4 m sur 4.') : null,
  );
}

/** Retirer la salle choisie : ses œuvres vont en réserve. */
function removeRow(r: RoomConfig) {
  const id = r.id;
  const name = nameOf(museum, r);
  const works = r.artworks.length;
  const blocked = refusal((m) => removeRoom(m, id));
  return h('div', { class: 'row end' },
    blocked ? h('small', { class: 'muted spacer' }, `Impossible de retirer cette salle : ${blocked}.`) : null,
    h('button', {
      type: 'button',
      class: 'danger',
      id: 'room-remove',
      disabled: Boolean(blocked),
      onclick: async () => {
        const details = `${works ? `${works > 1 ? `Ses ${works} œuvres seront rangées` : 'Son œuvre sera rangée'} en réserve. ` : ''}Ses portes disparaissent avec elle.`;
        if (await askConfirm(`Retirer ${name} ?`, details, 'Retirer la salle', true)) commitPlan((m) => removeRoom(m, id), () => `${name} est retirée`);
      },
    }, 'Retirer cette salle'),
  );
}

/** Petit plan du musée, nord en haut : la salle choisie y est mise en valeur. */
function planView() {
  const box = h('div', { class: 'plan' });
  const map = buildMap(box, museum, () => {}, true);
  map.setCurrent(roomId);
  return box;
}

// --- Onglet Parcours ----------------------------------------------------------------------------------
/** Une œuvre dans une liste de l'onglet Parcours : son titre la montre dans l'aperçu. Numérotée dans un parcours. */
function tourRow(art: ArtworkConfig, actions: Child[], number?: number) {
  const home = museum.rooms.find((r) => r.artworks.includes(art));
  return h('li', { class: number ? 'work stop' : 'work' },
    number ? h('span', { class: 'stop-number', 'aria-hidden': 'true' }, String(number)) : null,
    thumb(art),
    h('div', { class: 'work-text' },
      h('button', { type: 'button', class: 'work-title', title: 'Voir dans le musée', onclick: () => focusPreview({ art: art.id }) }, titleOf(art)),
      h('span', { class: 'muted' }, [text(art.artist).trim() || 'Artiste à préciser', home ? text(home.name) : ''].filter(Boolean).join(' · ')),
    ),
    h('div', { class: 'work-actions' }, ...actions),
  );
}

/** Les œuvres accrochées que `keep` retient, salle par salle, chacune avec son bouton. */
function worksByRoom(keep: (art: ArtworkConfig) => boolean, action: (art: ArtworkConfig) => Child, heading: 'h3' | 'h4' = 'h3'): Child[] {
  return museum.rooms.map((r) => {
    const works = r.artworks.filter(keep);
    if (!works.length) return null;
    return h('section', { class: heading === 'h3' ? 'wall' : 'room-group' },
      h(heading, {}, text(r.name), h('span', { class: 'muted' }, ` · ${plural(works.length, 'œuvre', 'œuvres')}`)),
      h('ul', { class: 'works' }, ...works.map((art) => tourRow(art, [action(art)]))),
    );
  });
}

function openTour(id: string) {
  tourEditing = id;
  choosing = false;
  renderPane();
  $('pane').scrollTop = 0;
  const first = (museum.tours ?? []).find((t) => t.id === id)?.stops[0];
  if (first) focusPreview({ art: first });
}

function toursPane(): Child[] {
  const open = (museum.tours ?? []).find((t) => t.id === tourEditing);
  if (open) return tourForm(open);
  tourEditing = null;
  if (choosing) return firstStopPane();
  const tours = museum.tours ?? [];
  const works = new Map(allWorks(museum).map((a) => [a.id, a]));
  return [
    h('h2', {}, 'Parcours'),
    h('p', { class: 'muted' }, 'Un parcours propose au visiteur une suite d’œuvres à voir dans l’ordre\u00a0: «\u00a0L’essentiel en dix œuvres\u00a0», «\u00a0Les paysages\u00a0»… Dans la visite, il les trouve sous le bouton «\u00a0Parcours\u00a0»\u00a0; la vue simplifiée les montre aussi.'),
    tours.length
      ? h('ul', { class: 'works', id: 'tours-list' },
          ...tours.map((t) => {
            const first = works.get(t.stops[0] ?? '');
            const about = text(t.description).trim();
            return h('li', { class: 'work' },
              first ? thumb(first) : h('span', { class: 'thumb empty' }, 'Parcours'),
              h('div', { class: 'work-text' },
                h('button', { type: 'button', class: 'work-title', onclick: () => openTour(t.id) }, text(t.name).trim() || 'Sans nom'),
                h('span', { class: 'muted one-line' }, `${plural(t.stops.length, 'œuvre', 'œuvres')} · ${about || 'présentation à écrire'}`),
              ),
              h('div', { class: 'work-actions' }, h('button', { type: 'button', onclick: () => openTour(t.id) }, 'Modifier')),
            );
          }),
        )
      : h('p', { class: 'muted empty-wall', id: 'tours-empty' }, 'Ce musée n’a pas encore de parcours.'),
    hungWorks(museum).length
      ? h('div', { class: 'row' },
          h('button', {
            type: 'button',
            class: 'primary',
            id: 'tour-new',
            onclick: () => {
              choosing = true;
              renderPane();
            },
          }, 'Nouveau parcours'),
        )
      : h('p', { class: 'callout', id: 'tours-no-works' }, 'Accrochez d’abord des œuvres dans les salles : un parcours ne montre que des œuvres accrochées.'),
  ];
}

/** Un nouveau parcours commence par une œuvre : il n'est jamais vide, ce qui empêcherait le musée de s'ouvrir. */
function firstStopPane(): Child[] {
  return [
    h('button', { type: 'button', class: 'back', onclick: () => ((choosing = false), renderPane()) }, '← Tous les parcours'),
    h('h2', {}, 'Nouveau parcours'),
    h('p', { class: 'muted' }, 'Choisissez l’œuvre par laquelle il commence. Vous ajouterez ensuite les suivantes, et vous lui donnerez un nom.'),
    ...worksByRoom(() => true, (art) =>
      h('button', {
        type: 'button',
        'aria-label': `Commencer le parcours par ${guillemets(titleOf(art))}`,
        onclick: () => {
          let id = '';
          commit(() => (id = addTour(museum, art.id).id), false);
          choosing = false;
          tourEditing = id;
          renderPane();
          $('pane').scrollTop = 0;
          // Le nom proposé est sélectionné : il suffit de taper le vrai.
          const name = $('pane').querySelector<HTMLInputElement>('input');
          name?.focus();
          name?.select();
          focusPreview({ art: art.id });
        },
      }, 'Commencer par celle-ci'),
    ),
  ];
}

function tourForm(tour: TourConfig): Child[] {
  const works = new Map(allWorks(museum).map((a) => [a.id, a]));
  const name = () => text(tour.name).trim() || 'Sans nom';
  const others = (art: ArtworkConfig) => !tour.stops.includes(art.id);
  const drop = async () => {
    tourEditing = null;
    commit(() => removeTour(museum, tour));
  };
  const remove = async (i: number) => {
    if (tour.stops.length > 1) return void commit(() => removeStop(tour, i));
    // Un parcours vide empêcherait le musée de s'ouvrir : retirer sa dernière œuvre le supprime.
    if (await askConfirm(`Retirer sa dernière œuvre supprime le parcours ${guillemets(name())}. Continuer\u00a0?`, 'Les œuvres restent dans le musée.', 'Supprimer le parcours', true)) await drop();
  };
  const href = `./?m=${encodeURIComponent(museum.id)}&accueil=non&presentation=${encodeURIComponent(tour.id)}`;
  return [
    h('button', { type: 'button', class: 'back', onclick: () => ((tourEditing = null), renderPane()) }, '← Tous les parcours'),
    h('h2', { id: 'tour-title' }, name()),
    ...l10nFields('Nom du parcours', tour.name, { placeholder: 'Les paysages, L’essentiel en dix œuvres…' }, () => {
      touched();
      $('tour-title').textContent = name();
    }),
    ...l10nFields('Présentation', tour.description, { multiline: true, rows: 3, placeholder: 'Une ou deux phrases\u00a0: ce que le visiteur va découvrir, et le temps qu’il lui faut.' }),
    h('section', { class: 'wall', id: 'tour-stops' },
      h('h3', {}, 'Les œuvres, dans l’ordre de la visite', h('span', { class: 'muted' }, ` · ${plural(tour.stops.length, 'œuvre', 'œuvres')}`)),
      h('ol', { class: 'works' },
        ...tour.stops.map((id, i) => {
          const art = works.get(id);
          if (!art) return null;
          const title = titleOf(art);
          return tourRow(art, [
            h('button', { type: 'button', id: `stop-up-${id}`, title: 'Plus tôt dans le parcours', 'aria-label': `Avancer ${guillemets(title)} d’un cran`, disabled: i === 0, onclick: () => commit(() => moveStop(tour, i, -1)) }, '↑'),
            h('button', { type: 'button', id: `stop-down-${id}`, title: 'Plus tard dans le parcours', 'aria-label': `Reculer ${guillemets(title)} d’un cran`, disabled: i === tour.stops.length - 1, onclick: () => commit(() => moveStop(tour, i, 1)) }, '↓'),
            h('button', { type: 'button', 'aria-label': `Retirer ${guillemets(title)} du parcours`, onclick: () => void remove(i) }, 'Retirer'),
          ], i + 1);
        }),
      ),
    ),
    h('section', { class: 'wall', id: 'tour-add' },
      h('h3', {}, 'Ajouter une œuvre'),
      h('p', { class: 'muted' }, 'Elle se place à la fin du parcours\u00a0; les flèches la font avancer.'),
      ...(hungWorks(museum).some(others)
        ? worksByRoom(others, (art) =>
            h('button', {
              type: 'button',
              'aria-label': `Ajouter ${guillemets(titleOf(art))} au parcours`,
              onclick: () => {
                commit(() => addStop(tour, art.id));
                focusPreview({ art: art.id });
              },
            }, 'Ajouter'), 'h4')
        : [h('p', { class: 'muted empty-wall' }, 'Toutes les œuvres accrochées sont déjà dans ce parcours.')]),
    ),
    h('div', { class: 'row end' },
      h('a', {
        class: 'ghost',
        id: 'tour-try',
        href,
        target: '_blank',
        rel: 'noopener',
        // Une modification attend encore d'être enregistrée : le musée s'ouvre une fois à jour.
        onclick: async (e: Event) => {
          if (!saveTimer && !saving) return;
          e.preventDefault();
          await save();
          window.open(href, '_blank', 'noopener');
        },
      }, 'Essayer le parcours ↗'),
      h('button', {
        type: 'button',
        class: 'danger',
        id: 'tour-remove',
        onclick: async () => {
          if (await askConfirm(`Supprimer le parcours ${guillemets(name())}\u00a0?`, 'Ses œuvres restent dans le musée.')) await drop();
        },
      }, 'Supprimer le parcours'),
    ),
  ];
}

// --- Onglet Œuvres : la liste -------------------------------------------------------------
function thumb(art: ArtworkConfig) {
  if (art.type === 'painting' && 'src' in art.image) return h('img', { class: 'thumb', alt: '', loading: 'lazy', src: imageUrl(art.image, base(), 640) });
  if (art.type === 'sculpture' && art.photo) return h('img', { class: 'thumb', alt: '', loading: 'lazy', src: new URL(art.photo, base()).href });
  return h('span', { class: 'thumb empty' }, art.type === 'sculpture' ? 'Sculpture' : 'Image');
}

function workRow(art: ArtworkConfig, actions: Child[]) {
  return h('li', { class: 'work' },
    thumb(art),
    h('div', { class: 'work-text' },
      h('button', { type: 'button', class: 'work-title', onclick: () => openWork(art.id) }, titleOf(art)),
      h('span', { class: 'muted' }, text(art.artist) || 'Artiste à préciser'),
    ),
    h('div', { class: 'work-actions' }, ...actions),
  );
}

function openWork(id: string) {
  editing = id;
  renderPane();
  $('pane').scrollTop = 0;
  focusPreview({ art: id });
}

function worksPane(): Child[] {
  const r = room();
  roomId = r.id;
  const style = resolveStyle(museum);
  const layout = buildLayout(museum, { wallThickness: style.wallThickness, doorHeight: style.doorHeight });
  const decor = resolveDecor(style, r);
  const paintings = r.artworks.filter((a): a is PaintingConfig => a.type === 'painting');
  const others = r.artworks.filter((a) => a.type !== 'painting');
  const reserve = museum.reserve ?? [];

  const picker = h('input', { type: 'file', accept: 'image/*,.heic,.heif', multiple: true, hidden: true, id: 'photos', onchange: (e: Event) => addPhotos([...((e.target as HTMLInputElement).files ?? [])]) });
  const drop = dropTarget(h('div', { class: 'drop', id: 'drop' },
    h('strong', {}, 'Déposez ici les photos des œuvres'),
    h('span', {}, 'ou'),
    h('button', { type: 'button', class: 'primary', onclick: () => picker.click() }, 'Choisir des photos'),
    h('small', {}, 'Chaque photo devient une œuvre, accrochée sur le mur le plus libre de cette salle.'),
    picker,
  ), received);

  const walls = WALLS.map((wall) => {
    const hung = paintings.filter((a) => a.wall === wall);
    const free = freeLength(r, wall, layout, decor);
    return h('section', { class: 'wall' },
      h('h3', {}, WALL_NAMES[wall], h('span', { class: 'muted' }, ` · ${plural(hung.length, 'œuvre', 'œuvres')} · ${free < 0.6 ? 'plein' : `${metres(free)} libres`}`)),
      hung.length === 0 ? h('p', { class: 'muted empty-wall' }, 'Aucune œuvre sur ce mur.') : null,
      h('ul', { class: 'works' },
        ...hung.map((art, i) =>
          workRow(art, [
            h('button', { type: 'button', title: 'Vers la gauche du mur', 'aria-label': `Déplacer « ${titleOf(art)} » vers la gauche`, disabled: i === 0, onclick: () => commit(() => shift(r, art, -1)) }, '←'),
            h('button', { type: 'button', title: 'Vers la droite du mur', 'aria-label': `Déplacer « ${titleOf(art)} » vers la droite`, disabled: i === hung.length - 1, onclick: () => commit(() => shift(r, art, 1)) }, '→'),
            h('select', {
              'aria-label': `Mur de « ${titleOf(art)} »`,
              onchange: (e: Event) => {
                const value = (e.target as HTMLSelectElement).value;
                if (value === 'reserve') return commit(() => toReserve(museum, art));
                let done = true;
                commit(() => (done = hangIn(museum, r, art, value as WallId)));
                if (!done) notify(`Le ${WALL_NAMES[value as WallId].toLowerCase()} est plein : l’œuvre reste où elle était.`);
              },
            },
              ...WALLS.map((w) => h('option', { value: w, selected: w === wall }, WALL_NAMES[w])),
              h('option', { value: 'reserve' }, 'Mettre en réserve'),
            ),
          ]),
        ),
      ),
    );
  });

  return [
    importReportBox(),
    h('div', { class: 'room-pick' },
      h('label', { class: 'field' },
        h('span', {}, 'Salle'),
        h('select', {
          id: 'room-select',
          onchange: (e: Event) => {
            roomId = (e.target as HTMLSelectElement).value;
            renderPane();
            focusPreview({ room: roomId });
          },
        }, ...museum.rooms.map((x) => h('option', { value: x.id, selected: x.id === r.id }, `${text(x.name)} (${x.artworks.length})`))),
      ),
      planView(),
    ),
    r.autoHang
      ? drop
      : h('div', { class: 'callout' },
          h('p', {}, 'Les œuvres de cette salle ont été placées à la main, une par une. L’éditeur conserve leur emplacement ; vous pouvez modifier leurs textes.'),
          h('button', {
            type: 'button',
            onclick: async () => {
              if (await askConfirm('Répartir automatiquement les œuvres de cette salle ?', 'Leur emplacement actuel sera remplacé.', 'Répartir')) commit(() => (r.autoHang = true));
            },
          }, 'Passer cette salle en accrochage automatique'),
        ),
    importCard(),
    ...(r.autoHang ? walls : [h('ul', { class: 'works' }, ...paintings.map((art) => workRow(art, [h('span', { class: 'muted' }, WALL_NAMES[art.wall])])))]),
    others.length ? h('section', { class: 'wall' }, h('h3', {}, 'Sculptures'), h('ul', { class: 'works' }, ...others.map((art) => workRow(art, [])))) : null,
    h('section', { class: 'wall reserve' },
      h('h3', {}, 'Réserve', h('span', { class: 'muted' }, ` · ${plural(reserve.length, 'œuvre non accrochée', 'œuvres non accrochées')}`)),
      reserve.length === 0 ? h('p', { class: 'muted empty-wall' }, 'Les œuvres retirées d’un mur, ou qui ne tiennent nulle part, attendent ici.') : null,
      h('ul', { class: 'works' },
        ...reserve.map((art) =>
          workRow(art, [
            art.type === 'painting' && r.autoHang
              ? h('button', {
                  type: 'button',
                  onclick: () => {
                    let done = true;
                    commit(() => (done = hangIn(museum, r, art)));
                    if (!done) notify('Cette salle est pleine, ou l’œuvre est trop haute pour son plafond.');
                  },
                }, 'Accrocher ici')
              : null,
            h('button', {
              type: 'button',
              class: 'danger',
              onclick: async () => {
                if (await askConfirm(`Supprimer définitivement « ${titleOf(art)} » ?`)) commit(() => removeWork(museum, art));
              },
            }, 'Supprimer'),
          ]),
        ),
      ),
    ),
  ];
}

/** Dépose des photos : chacune devient une œuvre de la salle affichée. */
async function addPhotos(files: File[]) {
  if (pending?.running) return notify('Un import est en cours : attendez qu’il soit fini pour déposer d’autres photos.');
  if (files.length === 0 || !(await mayEdit())) return;
  const r = room();
  let added = 0;
  let kept = 0;
  snapshot();
  for (const [i, file] of files.entries()) {
    status(`Dépôt des photos… ${i + 1} sur ${files.length}`, 'busy');
    try {
      const id = newWorkId(museum, file.name);
      const image = await api.uploadImage(museum.id, id, file);
      const art = newPainting(museum, file.name, image, id);
      // Le nom de la photo relie l'œuvre à sa ligne, si un tableau d'œuvres est importé ensuite.
      art.file = file.name;
      if (hangIn(museum, r, art)) added++;
      else {
        toReserve(museum, art);
        kept++;
      }
    } catch (error) {
      notify((error as Error).message);
    }
  }
  if (kept) notify(`La salle est pleine : ${plural(kept, 'œuvre est rangée', 'œuvres sont rangées')} en réserve. Choisissez une autre salle pour ${kept > 1 ? 'les' : 'l’'}accrocher.`);
  check();
  renderPane();
  if (added + kept) await save();
  else status('Enregistré');
  // L'aperçu se place devant la dernière œuvre accrochée, pour voir tout de suite le résultat.
  const last = r.artworks.at(-1);
  if (added && last) focusPreview({ art: last.id });
}

// --- Onglet Œuvres : importer d'un coup un dossier de photos et son tableau -------------------------------------
const TABLE_ACCEPT = '.xlsx,.xlsm,.xls,.csv,.tsv,.numbers,.ods';
/** Fichiers lus au plus dans un dossier déposé, et profondeur des sous-dossiers parcourus. */
const MAX_FILES = 2000;
const MAX_DEPTH = 4;

/** Import préparé : les fichiers choisis et ce que l'import en fera, montré avant d'importer. */
interface Pending {
  photos: File[];
  table: { name: string; sheets: Sheet[] } | null;
  /** Autres tableaux du dossier : seul le plus récent est lu. */
  skipped: string[];
  /** Salle des œuvres dont la ligne ne dit pas la salle ('' : la réserve). */
  fallbackRoom: string;
  /** Les photos qu'aucune ligne ne nomme deviennent aussi des œuvres. */
  withExtras: boolean;
  plan: ImportPlan | null;
  /** Le tableau n'a pas pu être lu, ou n'a pas de ligne de titres reconnue. */
  error: string | null;
  running: boolean;
}
let pending: Pending | null = null;
/** Bilan du dernier import, en haut de la liste des œuvres jusqu'à ce qu'on le ferme. */
let lastReport: (ImportReport & { uploads: string[] }) | null = null;
/** Chemin, dans le dossier déposé, de chaque fichier lu par droppedFiles. */
const paths = new WeakMap<File, string>();
const pathOf = (file: File) => paths.get(file) || file.webkitRelativePath || file.name;
/** Un nom entre guillemets, avec des espaces insécables : il ne se coupe jamais de son « en fin de ligne. */
const guillemets = (name: string) => `«\u00a0${name}\u00a0»`;
const quoted = (names: string[], max: number) =>
  names.slice(0, max).map(guillemets).join(', ') + (names.length > max ? ` et ${names.length - max} autres` : '');

/** Fait d'un bloc une zone où déposer des fichiers ou des dossiers. */
function dropTarget<T extends HTMLElement>(node: T, onFiles: (files: File[]) => void): T {
  node.addEventListener('dragover', (e) => {
    e.preventDefault();
    node.classList.add('over');
  });
  node.addEventListener('dragleave', (e) => {
    if (!node.contains(e.relatedTarget as Node | null)) node.classList.remove('over');
  });
  node.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    node.classList.remove('over');
    if (e.dataTransfer) void droppedFiles(e.dataTransfer).then(onFiles);
  });
  return node;
}

const readBatch = (reader: FileSystemDirectoryReader) => new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
const readFile = (entry: FileSystemFileEntry) => new Promise<File>((resolve, reject) => entry.file(resolve, reject));

/** Fichiers d'un dépôt, en descendant dans les dossiers déposés. */
async function droppedFiles(data: DataTransfer): Promise<File[]> {
  // Le contenu d'un dépôt se lit pendant l'événement même : après, le navigateur l'oublie.
  const entries = [...data.items].map((item) => (item.kind === 'file' ? item.webkitGetAsEntry() : null)).filter((e): e is FileSystemEntry => e !== null);
  const loose = [...data.files];
  if (!entries.some((e) => e.isDirectory)) return loose;
  const files: File[] = [];
  const visit = async (entry: FileSystemEntry, depth: number): Promise<void> => {
    if (files.length >= MAX_FILES) return;
    if (entry.isFile) {
      try {
        const file = await readFile(entry as FileSystemFileEntry);
        paths.set(file, entry.fullPath.replace(/^\/+/, ''));
        files.push(file);
      } catch {
        // Fichier illisible (droits, lien cassé) : on passe au suivant.
      }
    } else if (entry.isDirectory && depth < MAX_DEPTH) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      // Le contenu d'un dossier arrive par paquets : on lit jusqu'au paquet vide.
      for (let batch = await readBatch(reader).catch(() => []); batch.length; batch = await readBatch(reader).catch(() => [])) {
        for (const child of batch) await visit(child, depth + 1);
      }
    }
  };
  for (const entry of entries) await visit(entry, 0);
  if (files.length >= MAX_FILES) notify(`Ce dossier contient plus de ${MAX_FILES} fichiers : seuls les ${MAX_FILES} premiers sont lus.`);
  return files;
}

/** Dépôt sur le cadre des photos : avec un tableau, c'est un import ; sans tableau, les photos s'accrochent dans la salle. */
function received(files: File[]) {
  if (files.some((f) => isTable(pathOf(f)))) return void startImport(files);
  const photos = files.filter((f) => !baseName(pathOf(f)).startsWith('.') && (isPhoto(pathOf(f)) || f.type.startsWith('image/')));
  if (photos.length) return void addPhotos(photos);
  if (files.length) notify('Rien à ajouter : déposez des photos (JPEG, PNG, HEIC…), ou un dossier qui contient les photos et leur tableau.');
}

/** Salle des œuvres dont la ligne ne dit pas la salle : celle qui est affichée, si l'éditeur y accroche lui-même. */
function defaultImportRoom(): string {
  const shown = room();
  return shown?.autoHang ? shown.id : (museum.rooms.find((r) => r.autoHang)?.id ?? '');
}

/** Prépare un import : un nouveau tableau, ou de nouvelles photos, remplacent ceux choisis avant. */
async function startImport(files: File[]) {
  if (pending?.running) return notify('Un import est déjà en cours.');
  const tables = files.filter((f) => isTable(pathOf(f))).sort((a, b) => b.lastModified - a.lastModified);
  const photos = files.filter((f) => isPhoto(pathOf(f)));
  if (tables.length === 0 && photos.length === 0) {
    return notify('Ni photo ni tableau dans ce choix : choisissez le dossier qui contient les photos des œuvres et leur tableau (Excel ou CSV).');
  }
  const next: Pending = {
    photos: photos.length ? photos : (pending?.photos ?? []),
    table: tables.length ? null : (pending?.table ?? null),
    skipped: tables.length ? tables.slice(1).map((f) => baseName(pathOf(f))) : (pending?.skipped ?? []),
    fallbackRoom: pending?.fallbackRoom ?? defaultImportRoom(),
    withExtras: pending?.withExtras ?? false,
    plan: null,
    error: tables.length ? null : (pending?.error ?? null),
    running: false,
  };
  const table = tables[0];
  if (table) {
    try {
      next.table = { name: baseName(pathOf(table)), sheets: await readTable(table.name, new Uint8Array(await table.arrayBuffer())) };
    } catch (error) {
      next.error = error instanceof TableError ? error.message : `« ${table.name} » n’a pas pu être lu (${(error as Error).message}).`;
    }
  }
  pending = next;
  lastReport = null;
  tab = 'oeuvres';
  editing = null;
  renderTabs();
  renderPane();
  $('pane').scrollTop = 0;
  $('import-title')?.focus({ preventScroll: true });
}

/** Refait le plan de l'import avec le musée tel qu'il est : il a pu changer depuis le choix des fichiers. */
function replan() {
  const p = pending;
  if (!p?.table) return;
  try {
    p.plan = planImport(museum, { table: p.table.name, sheets: p.table.sheets, photos: p.photos.map(pathOf), fallbackRoom: p.fallbackRoom, withExtras: p.withExtras });
    p.error = null;
  } catch (error) {
    p.plan = null;
    p.error = (error as Error).message;
  }
}

/** Les boutons qui ouvrent le choix d'un dossier ou d'un tableau. */
function importPickers(suffix: string) {
  const pick = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length) void startImport(files);
  };
  const folder = h('input', { type: 'file', id: `import-folder-${suffix}`, hidden: true, multiple: true, webkitdirectory: true, onchange: pick });
  const table = h('input', { type: 'file', id: `import-table-${suffix}`, hidden: true, accept: TABLE_ACCEPT, onchange: pick });
  return { folder, table, inputs: [folder, table] };
}

/** La carte de l'onglet Œuvres qui mène à l'import. */
function importCard(): Child {
  const { folder, table, inputs } = importPickers('input');
  return dropTarget(h('section', { class: 'card import-card', id: 'import' },
    h('h3', {}, 'Importer d’un coup'),
    h('p', { class: 'muted' }, 'Un dossier avec les photos des œuvres et un tableau Excel : une ligne par œuvre, avec le nom de sa photo, son titre, son artiste, sa date, son commentaire et sa salle. Toutes les œuvres sont créées, remplies et accrochées en une fois.'),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'primary', id: 'import-folder', onclick: () => folder.click() }, 'Choisir le dossier'),
      h('button', { type: 'button', id: 'import-table', onclick: () => table.click() }, 'Choisir le tableau seul'),
      h('button', { type: 'button', id: 'import-model', onclick: downloadTable }, 'Télécharger le tableau à remplir'),
    ),
    h('small', { class: 'hint' }, 'Le tableau seul suffit pour compléter les œuvres déjà dans le musée. On peut aussi déposer le dossier sur cette carte.'),
    ...inputs,
  ), (files) => void startImport(files));
}

/** Télécharge le tableau à remplir : une ligne par œuvre déjà dans le musée, la liste des salles et le mode d'emploi. */
function downloadTable() {
  const name = `oeuvres-${museum.id}.xlsx`;
  const url = URL.createObjectURL(new Blob([writeWorkbook(tableFor(museum))], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = h('a', { href: url, download: name, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  notify(`« ${name} » est dans vos Téléchargements. Son mode d’emploi est dans sa troisième feuille.`);
}

/** Ce que l'import fera, à relire avant d'importer. */
function importPane(): Child[] {
  const p = pending!;
  if (!p.running) replan();
  const plan = p.plan;
  const { folder, table, inputs } = importPickers('again');
  const head: Child[] = [
    h('h2', { id: 'import-title', tabindex: -1 }, 'Importer d’un coup'),
    h('p', { class: 'muted', id: 'import-sources' },
      [
        p.table ? `Tableau : ${p.table.name}` : 'Aucun tableau',
        p.photos.length ? plural(p.photos.length, 'photo', 'photos') : 'aucune photo',
        p.skipped.length ? `${plural(p.skipped.length, 'autre tableau laissé', 'autres tableaux laissés')} de côté : ${quoted(p.skipped, 3)}` : '',
      ].filter(Boolean).join(' · '),
    ),
  ];
  const zone = (...children: Child[]) => dropTarget(h('div', { class: 'import-zone' }, ...head, ...children, ...inputs), (files) => void startImport(files));
  if (p.running) {
    return [zone(h('div', { class: 'callout', id: 'import-progress' }, h('strong', {}, 'Import en cours : gardez cette page ouverte.'), h('p', { id: 'import-step' }, 'Préparation…')))];
  }
  const cancel = h('button', { type: 'button', id: 'import-cancel', onclick: () => ((pending = null), renderPane()) }, 'Ne pas importer');
  const chooseTable = h('button', { type: 'button', id: 'import-choose-table', onclick: () => table.click() }, p.table ? 'Choisir un autre tableau' : 'Choisir le tableau');
  const chooseFolder = h('button', { type: 'button', id: 'import-choose-folder', onclick: () => folder.click() }, p.photos.length ? 'Choisir un autre dossier' : 'Choisir le dossier des photos');

  if (!plan) {
    // Pas de tableau lisible : on dit pourquoi ; des photos seules peuvent s'ajouter telles quelles.
    const target = museum.rooms.find((r) => r.id === defaultImportRoom());
    return [zone(
      h('div', { class: p.error ? 'callout error' : 'callout', id: 'import-error' },
        h('p', {}, p.error ?? `Le dossier ne contient pas de tableau (Excel ou CSV), seulement ${plural(p.photos.length, 'photo', 'photos')}.`),
        p.error ? null : h('p', {}, 'Choisissez le tableau qui les décrit. Ou ajoutez les photos telles quelles : chacune deviendra une œuvre à compléter.'),
      ),
      h('div', { class: 'row end' },
        cancel,
        chooseTable,
        !p.error && p.photos.length && target
          ? h('button', {
              type: 'button',
              id: 'import-photos-only',
              onclick: () => {
                const photos = p.photos;
                pending = null;
                roomId = target.id;
                renderPane();
                void addPhotos(photos);
              },
            }, `Ajouter les photos dans ${guillemets(text(target.name))}`)
          : null,
      ),
    )];
  }

  const created = plan.works.filter((w) => w.kind === 'new');
  const updated = plan.works.filter((w) => w.kind === 'update');
  const moving = updated.filter((w) => w.room).length;
  const where = new Map<string, number>();
  for (const w of created) {
    const target = museum.rooms.find((r) => r.id === w.room);
    const key = target ? `dans ${guillemets(text(target.name))}` : 'en réserve';
    where.set(key, (where.get(key) ?? 0) + 1);
  }
  const autoRooms = museum.rooms.filter((r) => r.autoHang);
  const shown = 40;
  return [zone(
    h('ul', { class: 'import-counts', id: 'import-counts' },
      created.length ? h('li', {}, h('strong', {}, plural(created.length, 'œuvre sera créée', 'œuvres seront créées')), ` : ${[...where].map(([key, n]) => `${n}\u00a0${key}`).join(', ')}.`) : null,
      updated.length ? h('li', {}, h('strong', {}, plural(updated.length, 'œuvre déjà dans le musée sera complétée', 'œuvres déjà dans le musée seront complétées')), moving ? ` (${plural(moving, 'change', 'changent')} de salle).` : '.') : null,
      plan.unchanged ? h('li', { class: 'muted' }, `${plural(plan.unchanged, 'ligne ne change rien : son œuvre est déjà à jour', 'lignes ne changent rien : leurs œuvres sont déjà à jour')}.`) : null,
      plan.works.length === 0 ? h('li', {}, 'Rien à importer : aucune ligne n’apporte d’œuvre nouvelle ni de changement.') : null,
    ),
    plan.works.length
      ? h('details', { class: 'import-detail', id: 'import-detail' },
          h('summary', {}, 'Voir le détail, œuvre par œuvre'),
          h('ul', { class: 'import-list' },
            ...plan.works.map((w) => {
              const target = museum.rooms.find((r) => r.id === w.room);
              const where = w.kind === 'new'
                ? (target ? `créée dans ${guillemets(text(target.name))}` : 'créée, en réserve')
                : target ? `complétée, et accrochée dans ${guillemets(text(target.name))}` : 'complétée';
              return h('li', {}, `${w.line ? `Ligne\u00a0${w.line}` : 'Photo sans ligne'} : ${guillemets(w.title)}, ${where}.`);
            }),
          ),
        )
      : null,
    plan.fallbackCount
      ? h('label', { class: 'field' },
          h('span', {}, `${plan.fallbackCount > 1 ? `Les ${plan.fallbackCount} œuvres` : 'L’œuvre'} sans salle dans le tableau ${plan.fallbackCount > 1 ? 'vont' : 'va'} :`),
          h('select', {
            id: 'import-room',
            onchange: (e: Event) => {
              p.fallbackRoom = (e.target as HTMLSelectElement).value;
              renderPane();
            },
          },
            ...autoRooms.map((r) => h('option', { value: r.id, selected: r.id === plan.fallbackRoom }, `dans « ${text(r.name)} »`)),
            h('option', { value: '', selected: plan.fallbackRoom === '' }, 'en réserve, à accrocher plus tard'),
          ),
        )
      : null,
    plan.problems.length
      ? h('section', { class: 'callout', id: 'import-problems' },
          h('h3', {}, `À vérifier : ${plural(plan.problems.length, 'remarque', 'remarques')}`),
          h('ul', { class: 'import-list' }, ...plan.problems.slice(0, shown).map((x) => h('li', {}, x.text))),
          plan.problems.length > shown ? h('p', { class: 'muted' }, `… et ${plan.problems.length - shown} autres.`) : null,
          h('p', { class: 'muted' }, 'Corrigez le tableau, enregistrez-le et choisissez-le de nouveau. Ou importez tel quel : l’import fera ce qui est indiqué.'),
        )
      : null,
    plan.extras.length
      ? h('section', { class: 'import-extras', id: 'import-extras' },
          h('p', {}, `${plural(plan.extras.length, 'photo du dossier n’est nommée', 'photos du dossier ne sont nommées')} dans aucune ligne : ${quoted(plan.extras.map(baseName), 8)}.`),
          h('label', { class: 'check' },
            h('input', {
              type: 'checkbox',
              id: 'import-extras-add',
              checked: p.withExtras,
              onchange: (e: Event) => {
                p.withExtras = (e.target as HTMLInputElement).checked;
                renderPane();
              },
            }),
            h('span', {}, plan.extras.length > 1 ? 'Les ajouter aussi, comme œuvres à compléter' : 'L’ajouter aussi, comme œuvre à compléter'),
          ),
        )
      : null,
    plan.ignored.length ? h('p', { class: 'muted', id: 'import-ignored' }, `Colonnes non lues : ${plan.ignored.join(', ')}.`) : null,
    h('div', { class: 'row end' },
      cancel,
      chooseTable,
      chooseFolder,
      h('button', { type: 'button', class: 'primary', id: 'import-run', disabled: plan.works.length === 0, onclick: () => void runImport() },
        plan.works.length ? `Importer ${plural(plan.works.length, 'œuvre', 'œuvres')}` : 'Rien à importer'),
    ),
  )];
}

/** Envoie les photos des œuvres nouvelles, puis fait d'un coup tout ce que le plan prévoit. */
async function runImport() {
  const p = pending;
  if (!p || p.running || !(await mayEdit())) return;
  replan();
  const plan = p.plan;
  if (!plan || pending !== p || plan.works.length === 0) return renderPane();
  const files = new Map(p.photos.map((f) => [pathOf(f), f]));
  const fresh = plan.works.filter((w) => w.kind === 'new');
  p.running = true;
  renderPane();
  const images = new Map<string, api.StoredImage>();
  const uploads: string[] = [];
  for (const [i, work] of fresh.entries()) {
    const step = `Envoi des photos : ${i + 1} sur ${fresh.length}`;
    status(`${step}…`, 'busy');
    const shownStep = document.getElementById('import-step');
    if (shownStep) shownStep.textContent = step;
    const file = files.get(work.photo ?? '');
    if (!file) continue;
    try {
      images.set(work.id, await api.uploadImage(museum.id, work.id, file));
    } catch (error) {
      const message = (error as Error).message;
      uploads.push(message.includes(file.name) ? message : `« ${file.name} » : ${message}`);
    }
  }
  let report: ImportReport = { created: [], updated: [], reserved: [], notes: [], failed: [] };
  commit(() => (report = applyImport(museum, plan, images)), false);
  pending = null;
  lastReport = { ...report, uploads };
  // La liste s'ouvre sur la salle de la dernière œuvre accrochée, et l'aperçu se place devant elle.
  const hung = fresh.filter((w) => images.has(w.id) && museum.rooms.some((r) => r.artworks.some((a) => a.id === w.id))).at(-1);
  const home = hung && museum.rooms.find((r) => r.artworks.some((a) => a.id === hung.id));
  if (home) roomId = home.id;
  renderPane();
  $('pane').scrollTop = 0;
  await save();
  if (hung) focusPreview({ art: hung.id });
}

/** Bilan du dernier import, en haut de la liste des œuvres. */
function importReportBox(): Child {
  const r = lastReport;
  if (!r) return null;
  const done = [
    r.created.length ? `${plural(r.created.length, 'œuvre créée', 'œuvres créées')}${r.reserved.length ? `, dont ${r.reserved.length} en réserve` : ''}` : '',
    r.updated.length ? plural(r.updated.length, 'œuvre complétée', 'œuvres complétées') : '',
  ].filter(Boolean);
  const notes = [...r.uploads.map((u) => `Photo non envoyée, l’œuvre n’est pas créée : ${u}`), ...r.notes];
  return h('section', { class: `callout ${r.uploads.length ? 'error' : 'ok'}`, id: 'import-report' },
    h('strong', {}, `Import terminé : ${done.join(' ; ') || 'rien n’a changé'}.`),
    r.reserved.length ? h('p', {}, `En réserve, en bas de la liste : ${quoted(r.reserved, 6)}. ${r.reserved.length > 1 ? 'Accrochez-les' : 'Accrochez-la'} depuis la réserve, dans la salle de votre choix.`) : null,
    notes.length ? h('ul', { class: 'import-list' }, ...notes.slice(0, 30).map((t) => h('li', {}, t))) : null,
    notes.length > 30 ? h('p', { class: 'muted' }, `… et ${notes.length - 30} autres remarques.`) : null,
    h('button', { type: 'button', id: 'import-report-close', onclick: () => ((lastReport = null), renderPane()) }, 'Fermer'),
  );
}

// --- Onglet Œuvres : la fiche d'une œuvre ------------------------------------------------------
function workForm(): Child[] {
  const art = allWorks(museum).find((a) => a.id === editing);
  if (!art) {
    editing = null;
    return worksPane();
  }
  const home = museum.rooms.find((r) => r.artworks.includes(art));
  const painting = art.type === 'painting' ? art : null;
  const managed = painting && 'src' in painting.image ? painting.image : null;
  const ratio = managed?.width && managed.height ? managed.width / managed.height : painting ? painting.width / painting.height : 1;

  const heightInput = h('input', { type: 'number', min: 5, max: 600, step: 1, value: String(Math.round(art.height * 100)) });
  const widthInput = painting ? h('input', { type: 'number', min: 5, max: 900, step: 1, value: String(Math.round(painting.width * 100)) }) : null;
  const resize = (from: 'height' | 'width') => {
    if (!painting || !widthInput) return;
    const cm = Number((from === 'height' ? heightInput : widthInput).value);
    if (!(cm >= 5)) return;
    // Les deux dimensions restent liées par les proportions de la photo.
    const height = from === 'height' ? cm / 100 : cm / 100 / ratio;
    commit(() => {
      painting.height = Math.round(height * 1000) / 1000;
      painting.width = Math.round(height * ratio * 1000) / 1000;
    }, false);
    if (from === 'height') widthInput.value = String(Math.round(painting.width * 100));
    else heightInput.value = String(Math.round(painting.height * 100));
    if (!allWorks(museum).some((a) => a === art && museum.rooms.some((r) => r.artworks.includes(a))) && home) renderPane();
    focusPreview({ art: art.id });
  };
  heightInput.addEventListener('change', () => (painting ? resize('height') : commit(() => (art.height = Number(heightInput.value) / 100), false)));
  widthInput?.addEventListener('change', () => resize('width'));

  // Verso d'un objet à deux faces (un billet) : sa photo se dépose comme celle du recto, sous le nom « <œuvre>-verso ».
  const backPicker = h('input', {
    type: 'file',
    accept: 'image/*,.heic,.heif',
    hidden: true,
    id: 'back-photo',
    onchange: async (e: Event) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file || !painting || !(await mayEdit())) return;
      try {
        status('Dépôt du verso…', 'busy');
        const stored = await api.uploadImage(museum.id, `${painting.id}-verso`, file);
        commit(() => (painting.back = { src: stored.src, width: stored.width, height: stored.height }));
      } catch (error) {
        notify((error as Error).message);
      }
    },
  });
  const backBlock = managed
    ? h('div', { class: 'picture verso', id: 'back-block' },
        h('strong', {}, 'Verso'),
        painting!.back ? h('img', { alt: 'Verso de l’œuvre', src: new URL(painting!.back.src, base()).href }) : null,
        h('small', { class: 'hint' }, painting!.back
          ? 'Le mur montre le recto ; le visiteur retourne l’œuvre dans son agrandissement.'
          : 'Pour un billet, une carte, une lettre : déposez la photo de l’autre face. Le visiteur retournera l’œuvre dans son agrandissement.'),
        h('div', { class: 'row' },
          h('button', { type: 'button', id: 'back-add', onclick: () => backPicker.click() }, painting!.back ? 'Changer le verso' : 'Ajouter un verso'),
          painting!.back
            ? h('button', { type: 'button', id: 'back-remove', onclick: async () => (await mayEdit()) && commit(() => delete painting!.back) }, 'Retirer le verso')
            : null,
        ),
        backPicker,
      )
    : null;

  const credit: L10n = { ...(art.credit ?? {}) };
  // « gilt » est l'ancien nom du cadre doré classique : les musées déjà créés le gardent.
  const frameValue = painting?.frameless ? 'none' : painting?.frame === 'gilt' ? GILT : painting?.frame && FRAMES[painting.frame] ? painting.frame : 'room';
  const frameOptions = (family: string) => Object.values(FRAMES).filter((f) => f.family === family).map((f) => h('option', { value: f.id, selected: frameValue === f.id }, f.name.fr));
  return [
    h('button', { type: 'button', class: 'back', onclick: () => ((editing = null), renderPane()) }, '← Toutes les œuvres de la salle'),
    h('h2', { id: 'work-title' }, titleOf(art)),
    h('p', { class: 'muted' }, home ? `${text(home.name)}${painting ? ` · ${WALL_NAMES[painting.wall].toLowerCase()}` : ''}` : 'En réserve : cette œuvre n’est accrochée nulle part.'),
    managed
      ? h('div', { class: 'picture' },
          h('img', { alt: '', src: imageUrl(managed, base(), 1024) }),
          h('div', { class: 'row' },
            h('button', { type: 'button', id: 'crop-open', onclick: () => openCrop(painting!) }, 'Recadrer la photo'),
            h('button', { type: 'button', onclick: () => focusPreview({ art: art.id }) }, 'Voir dans le musée'),
          ),
        )
      : h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => focusPreview({ art: art.id }) }, 'Voir dans le musée')),
    art.file ? h('p', { class: 'muted', id: 'work-file' }, `Photo déposée : ${art.file}. C’est ce nom qu’on écrit dans la colonne « Photo » d’un tableau d’œuvres.`) : null,
    backBlock,
    ...l10nFields('Titre', art.title, { placeholder: 'Titre de l’œuvre' }, () => {
      touched();
      $('work-title').textContent = titleOf(art);
    }),
    ...plainOrL10n('Artiste', art, 'artist', 'Nom de l’artiste, ou origine'),
    ...plainOrL10n('Date', art, 'year', '1924, ou « vers 1900 »'),
    ...l10nFields('Technique', (art.medium ??= {}), { placeholder: 'Huile sur toile' }),
    h('div', { class: 'dims' },
      h('label', { class: 'field' }, h('span', {}, 'Hauteur (cm)'), heightInput),
      widthInput ? h('label', { class: 'field' }, h('span', {}, 'Largeur (cm)'), widthInput) : null,
    ),
    painting ? h('small', { class: 'hint' }, 'Indiquez la vraie taille de l’œuvre : elle aura cette taille dans le musée. La largeur suit les proportions de la photo.') : null,
    painting
      ? h('label', { class: 'field' },
          h('span', {}, 'Cadre'),
          h('select', {
            onchange: (e: Event) =>
              commit(() => {
                const value = (e.target as HTMLSelectElement).value;
                delete painting.frame;
                delete painting.frameless;
                if (value === 'none') painting.frameless = true;
                else if (value !== 'room') painting.frame = value === GILT ? 'gilt' : value;
              }, false),
          },
            h('option', { value: 'room', selected: frameValue === 'room' }, 'Cadre de la salle'),
            h('optgroup', { label: 'Tableaux' }, ...frameOptions('tableau')),
            h('optgroup', { label: 'Baguettes (photographies, estampes, documents)' }, ...frameOptions('papier')),
            h('optgroup', { label: 'Caisses américaines (toiles modernes)' }, ...frameOptions('caisse')),
            h('option', { value: 'none', selected: frameValue === 'none' }, 'Sans cadre (objet, textile, panneau)'),
          ),
          h('small', {}, 'Le cadre de la salle dépend de son décor. Un grand tableau reçoit une moulure plus large.'),
        )
      : null,
    painting
      ? h('label', { class: 'check' },
          h('input', {
            type: 'checkbox',
            checked: Boolean(painting.mat),
            onchange: (e: Event) =>
              commit(() => {
                if ((e.target as HTMLInputElement).checked) painting.mat = 0.1;
                else delete painting.mat;
              }, false),
          }),
          h('span', {}, 'Passe-partout (pour une œuvre sur papier : dessin, estampe, photographie)'),
        )
      : null,
    ...l10nFields('Commentaire', (art.description ??= {}), { multiline: true, placeholder: 'Quelques phrases pour le visiteur. Ce texte est aussi lu par l’audioguide.' }),
    // La mention est facultative : vide, elle disparaît de la configuration au lieu d'y laisser un texte manquant.
    ...l10nFields('Mention', credit, { placeholder: 'Collection, crédit photographique' }, () => {
      if (Object.values(credit).some((v) => v.trim())) art.credit = credit;
      else delete art.credit;
      touched();
    }),
    field('Lien vers une notice', art.link ?? '', (value) => {
      if (value.trim()) art.link = value.trim();
      else delete art.link;
      touched();
    }, { placeholder: 'https://…', type: 'url' }),
    managed ? detailsBlock(painting!, managed) : null,
    painting && museum.rooms.length > 1
      ? h('label', { class: 'field' },
          h('span', {}, 'Salle'),
          h('select', {
            onchange: (e: Event) => {
              const target = museum.rooms.find((r) => r.id === (e.target as HTMLSelectElement).value)!;
              let done = true;
              commit(() => (done = hangIn(museum, target, painting)));
              if (done) {
                roomId = target.id;
                focusPreview({ art: art.id });
              } else notify(`« ${text(target.name)} » est pleine, ou son plafond est trop bas pour cette œuvre.`);
            },
          },
            home ? null : h('option', { value: '', selected: true, disabled: true }, 'En réserve'),
            ...museum.rooms.filter((r) => r.autoHang || r === home).map((r) => h('option', { value: r.id, selected: r === home }, text(r.name))),
          ),
        )
      : null,
    h('div', { class: 'row end' },
      home ? h('button', { type: 'button', onclick: () => commit(() => toReserve(museum, art)) }, 'Mettre en réserve') : null,
      h('button', {
        type: 'button',
        class: 'danger',
        onclick: async () => {
          if (!(await askConfirm(`Supprimer définitivement « ${titleOf(art)} » ?`))) return;
          editing = null;
          commit(() => removeWork(museum, art));
        },
      }, 'Supprimer l’œuvre'),
    ),
  ];
}

// --- Onglet Œuvres : les détails commentés d'une œuvre -----------------------------------------------
/**
 * Des points numérotés sur la photo de l'œuvre, chacun avec un titre et quelques lignes. Le visiteur les
 * retrouve au même endroit en agrandissant l'œuvre. Un clic sur la photo pose un détail ; un point se
 * déplace en le faisant glisser, ou avec les flèches du clavier.
 */
function detailsBlock(art: PaintingConfig, image: api.StoredImage): Child {
  const details = art.details ?? [];
  const img = h('img', { alt: `Photo de ${guillemets(titleOf(art))}`, src: imageUrl(image, base(), 1024) });
  img.draggable = false;
  const spot = (e: { clientX: number; clientY: number }) => {
    const rect = img.getBoundingClientRect();
    return [(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height] as const;
  };
  /** Mène au titre d'un détail, à remplir. */
  const toText = (n: number) => {
    const box = document.getElementById(`detail-${n}`);
    box?.scrollIntoView({ block: 'nearest' });
    box?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
  };
  const add = (x: number, y: number) => {
    commit(() => addDetail(museum, art, x, y));
    toText(art.details?.length ?? 0);
    focusPreview({ art: art.id });
  };
  const dots = details.map((d, i) => {
    const title = text(d.title).trim();
    const dot = h('button', {
      type: 'button',
      class: 'detail-dot',
      id: `detail-dot-${i + 1}`,
      style: `left: ${d.at[0] * 100}%; top: ${d.at[1] * 100}%`,
      'aria-label': `Détail ${i + 1}${title ? `\u00a0: ${title}` : ''}. Les flèches du clavier le déplacent.`,
      title: title || `Détail ${i + 1}`,
      // Au clavier : Entrée mène à son texte.
      onclick: (e: MouseEvent) => e.detail === 0 && toText(i + 1),
      onkeydown: (e: KeyboardEvent) => {
        const step = e.shiftKey ? 0.05 : 0.01;
        const delta = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key];
        if (!delta) return;
        e.preventDefault();
        commit(() => moveDetail(d, d.at[0] + delta[0], d.at[1] + delta[1]));
      },
    }, String(i + 1));
    dot.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      try {
        dot.setPointerCapture(e.pointerId);
      } catch {
        // Pointeur déjà relâché : le glisser s'arrête au premier mouvement.
      }
      const start = { x: e.clientX, y: e.clientY };
      let at: [number, number] | null = null;
      const move = (ev: PointerEvent) => {
        if (!at && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
        const [x, y] = spot(ev);
        at = [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
        dot.style.left = `${at[0] * 100}%`;
        dot.style.top = `${at[1] * 100}%`;
      };
      const end = () => {
        dot.removeEventListener('pointermove', move);
        dot.removeEventListener('pointerup', end);
        dot.removeEventListener('pointercancel', end);
        const to = at;
        if (to) commit(() => moveDetail(d, to[0], to[1]));
        else toText(i + 1);
      };
      dot.addEventListener('pointermove', move);
      dot.addEventListener('pointerup', end);
      dot.addEventListener('pointercancel', end);
    });
    return dot;
  });
  const stage = h('div', { class: 'detail-stage', id: 'detail-stage' }, img, ...dots);
  stage.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('.detail-dot')) return;
    const [x, y] = spot(e);
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) add(x, y);
  });
  return h('section', { class: 'wall details', id: 'details' },
    h('h3', {}, 'Détails à regarder de près', details.length ? h('span', { class: 'muted' }, ` · ${details.length}`) : null),
    h('p', { class: 'muted' }, 'Le visiteur les découvre en agrandissant l’œuvre\u00a0: un point numéroté sur la photo, un titre et quelques lignes. Cliquez sur la photo à l’endroit d’un détail\u00a0; faites glisser un point pour le déplacer.'),
    stage,
    h('div', { class: 'row' }, h('button', { type: 'button', id: 'detail-add', onclick: () => add(0.5, 0.5) }, 'Ajouter un détail au centre de la photo')),
    ...details.map((d, i) =>
      h('fieldset', { class: 'detail', id: `detail-${i + 1}` },
        h('legend', {}, `Détail ${i + 1}`),
        ...l10nFields('Titre', d.title, { placeholder: 'Ce que montre ce point, en quelques mots' }),
        ...l10nFields('Texte', d.text, { multiline: true, rows: 3, placeholder: 'Deux ou trois phrases pour le visiteur.' }),
        h('div', { class: 'row end' },
          h('button', { type: 'button', class: 'danger', id: `detail-remove-${i + 1}`, onclick: () => commit(() => removeDetail(art, d)) }, 'Retirer ce détail'),
        ),
      ),
    ),
  );
}

// --- Recadrage -------------------------------------------------------------------------------
let cropTarget: PaintingConfig | null = null;
const cropBox = { x: 0, y: 0, w: 1, h: 1 };

function drawCrop() {
  const box = $('crop-box');
  box.style.left = `${cropBox.x * 100}%`;
  box.style.top = `${cropBox.y * 100}%`;
  box.style.width = `${cropBox.w * 100}%`;
  box.style.height = `${cropBox.h * 100}%`;
}
function openCrop(art: PaintingConfig) {
  cropTarget = art;
  Object.assign(cropBox, { x: 0.04, y: 0.04, w: 0.92, h: 0.92 });
  const img = $<HTMLImageElement>('crop-img');
  img.onerror = () => {
    $('crop').hidden = true;
    notify('La photo d’origine de cette œuvre n’a pas été déposée par l’éditeur : elle ne peut pas y être recadrée.');
  };
  img.src = `${api.sourceUrl(museum.id, art.id)}?t=${Date.now()}`;
  drawCrop();
  $('crop').hidden = false;
  $('crop-apply').focus();
}
async function applyCrop(full: boolean) {
  const art = cropTarget;
  if (!art) return;
  $('crop').hidden = true;
  if (!(await mayEdit())) return;
  try {
    status('Recadrage…', 'busy');
    const after: Zone = full ? WHOLE : { ...cropBox };
    const { image, source } = await api.cropImage(museum.id, art.id, full ? null : after);
    if (!full) image.crop = [after.x, after.y, after.w, after.h].map((n) => Math.round(n * 10000) / 10000) as [number, number, number, number];
    // Où la photo d'avant se trouvait dans la photo d'origine : l'éditeur le retient depuis le 10 décembre 2026,
    // et une photo jamais recadrée a la taille de l'originale.
    const old = 'src' in art.image ? art.image : null;
    const before: Zone | null = old?.crop
      ? { x: old.crop[0], y: old.crop[1], w: old.crop[2], h: old.crop[3] }
      : old && old.width === source.width && old.height === source.height ? WHOLE : null;
    let note = '';
    commit(() => {
      if (art.details?.length) {
        if (!before) note = 'Vérifiez la place des détails\u00a0: cette photo avait déjà été recadrée, et l’éditeur ne sait pas où.';
        else {
          const outside = followCrop(art.details, before, after);
          note = outside
            ? `${plural(outside, 'détail sort', 'détails sortent')} du nouveau cadre\u00a0: ${outside > 1 ? 'ils sont posés' : 'il est posé'} près du bord, à replacer.`
            : 'Les détails ont suivi le recadrage.';
        }
      }
      art.image = image;
      // La hauteur de l'œuvre fait foi : sa largeur suit les nouvelles proportions.
      art.width = Math.round(((art.height * image.width!) / image.height!) * 1000) / 1000;
    });
    if (note) notify(note);
    focusPreview({ art: art.id });
  } catch (error) {
    notify((error as Error).message);
    status('Enregistré');
  }
}
$('crop-apply').addEventListener('click', () => applyCrop(false));
$('crop-full').addEventListener('click', () => applyCrop(true));
$('crop-cancel').addEventListener('click', () => ($('crop').hidden = true));
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('crop').hidden) $('crop').hidden = true;
});
{
  // Poignées : on tire un coin, ou le cadre entier.
  const stage = $('crop-stage');
  let drag: { handle: string; startX: number; startY: number; box: typeof cropBox } | null = null;
  stage.addEventListener('pointerdown', (e) => {
    const target = e.target as HTMLElement;
    const handle = target.dataset.h ?? (target.id === 'crop-box' ? 'move' : '');
    if (!handle) return;
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    drag = { handle, startX: e.clientX, startY: e.clientY, box: { ...cropBox } };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const rect = $('crop-img').getBoundingClientRect();
    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;
    const b = drag.box;
    const min = 0.05;
    let { x, y, w, h: height } = b;
    if (drag.handle === 'move') {
      x = Math.min(1 - w, Math.max(0, b.x + dx));
      y = Math.min(1 - height, Math.max(0, b.y + dy));
    } else {
      if (drag.handle.includes('w')) {
        x = Math.min(b.x + b.w - min, Math.max(0, b.x + dx));
        w = b.x + b.w - x;
      }
      if (drag.handle.includes('e')) w = Math.min(1 - b.x, Math.max(min, b.w + dx));
      if (drag.handle.includes('n')) {
        y = Math.min(b.y + b.h - min, Math.max(0, b.y + dy));
        height = b.y + b.h - y;
      }
      if (drag.handle.includes('s')) height = Math.min(1 - b.y, Math.max(min, b.h + dy));
    }
    Object.assign(cropBox, { x, y, w, h: height });
    drawCrop();
  });
  const end = () => (drag = null);
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
}

// --- Onglet Contrôle ---------------------------------------------------------------------------
/** Noms des champs dans les mots de l'éditeur : la description d'une œuvre est son commentaire, celle d'un parcours sa présentation. */
const fieldName = (where: string, field: string) => (field === 'description' ? (where.startsWith('Parcours') ? 'présentation' : 'commentaire') : field);

/**
 * Les points relevés par le contrôle, regroupés par salle ou par œuvre et dits simplement :
 * « à renseigner : artiste, technique » plutôt qu'une ligne par champ et par langue.
 */
function summarize(items: Issue[]) {
  const groups = new Map<string, { missing: string[]; other: string[] }>();
  for (const issue of items) {
    const group = groups.get(issue.where) ?? { missing: [], other: [] };
    groups.set(issue.where, group);
    const untranslated = /^(.+) : traduction manquante \((.+)\)$/.exec(issue.message);
    if (untranslated) {
      const name = fieldName(issue.where, untranslated[1]);
      const langs = untranslated[2].split(', ').map((l) => LANG_NAMES[l] ?? l);
      group.missing.push(museum.langs.length > 1 ? `${name} (${langs.join(', ')})` : name);
    } else if (issue.message === 'artiste manquant') group.missing.push('artiste');
    else group.other.push(issue.message);
  }
  return groups;
}

function checkPane(): Child[] {
  const names = new Map<string, string>();
  for (const art of allWorks(museum)) names.set(art.id, titleOf(art));
  for (const r of museum.rooms) names.set(r.id, text(r.name));
  for (const t of museum.tours ?? []) names.set(t.id, text(t.name).trim() || 'Sans nom');
  // « Œuvre "vase-2" » devient « Œuvre « Vase bleu » » : la personne ne connaît pas les identifiants.
  const readable = (where: string) => where.replace(/"([^"]+)"/g, (_, id: string) => `« ${names.get(id) ?? id} »`);
  const errors = issues.filter((i) => i.level === 'error');
  const warnings = summarize(issues.filter((i) => i.level === 'warning'));
  const list = (groups: ReturnType<typeof summarize>) =>
    h('ul', { class: 'issues' },
      ...[...groups].map(([where, group]) => {
        const artId = /^Œuvre "([^"]+)"/.exec(where)?.[1];
        const tourId = /^Parcours "([^"]+)"/.exec(where)?.[1];
        const parts = [group.missing.length ? `à renseigner : ${group.missing.join(', ')}` : '', ...group.other].filter(Boolean);
        return h('li', {},
          h('span', {}, h('strong', {}, readable(where)), ` · ${parts.join(' ; ')}`),
          artId && allWorks(museum).some((a) => a.id === artId)
            ? h('button', {
                type: 'button',
                onclick: () => {
                  tab = 'oeuvres';
                  renderTabs();
                  openWork(artId);
                },
              }, 'Compléter')
            : tourId && (museum.tours ?? []).some((t) => t.id === tourId)
              ? h('button', {
                  type: 'button',
                  onclick: () => {
                    tab = 'parcours';
                    renderTabs();
                    openTour(tourId);
                  },
                }, 'Compléter')
              : null,
        );
      }),
    );
  return [
    h('h2', {}, 'Contrôle du musée'),
    issues.length === 0 ? h('p', { class: 'callout ok' }, 'Tout est en ordre : le musée est complet.') : null,
    errors.length ? h('section', { class: 'callout error' }, h('h3', {}, plural(errors.length, 'erreur empêche', 'erreurs empêchent') + ' le musée de s’ouvrir'), list(summarize(errors))) : null,
    warnings.size ? h('section', {}, h('h3', {}, plural(warnings.size, 'fiche à compléter', 'fiches à compléter')), h('p', { class: 'hint' }, 'Le musée fonctionne déjà\u00a0: il ne manque que ces textes.'), list(warnings)) : null,
  ];
}

// --- Accueil de l'éditeur : mes musées, créer un musée ---------------------------------------------
/** `problem` : ce qui a empêché d'ouvrir le musée demandé, affiché en tête de la liste. */
async function showHome(problem: string | null = null) {
  $('workspace').hidden = true;
  const home = $('home');
  home.hidden = false;
  if (!(await api.available())) {
    home.replaceChildren(
      h('h1', {}, 'Éditeur de musée'),
      h('p', { class: 'callout error' }, 'L’éditeur fonctionne sur votre ordinateur. Lancez la commande « npm run dev » dans le dossier du projet, puis ouvrez http://localhost:5173/editeur.html'),
    );
    return;
  }
  const museums = await api.listMuseums();
  let plan = PLANS[0].id;
  const name = h('input', { type: 'text', id: 'new-name', placeholder: 'Nom du musée', required: true });
  const plans = h('div', { class: 'plans', role: 'radiogroup', 'aria-label': 'Plan du musée' },
    ...PLANS.map((p) => {
      const sketch = h('div', { class: 'plan' });
      buildMap(sketch, { ...p.build(), id: p.id, name: {}, langs: ['fr'], defaultLang: 'fr' }, () => {}, true);
      const card = h('button', { type: 'button', class: 'plan-card', role: 'radio', 'aria-checked': String(p.id === plan), 'data-plan': p.id },
        sketch,
        h('strong', {}, p.name),
        h('small', {}, p.summary),
      );
      card.addEventListener('click', () => {
        plan = p.id;
        for (const other of plans.children) other.setAttribute('aria-checked', String(other === card));
      });
      return card;
    }),
  );
  const form = h('form', { class: 'create', id: 'create' },
    h('h2', {}, 'Créer un musée'),
    h('label', { class: 'field' }, h('span', {}, 'Nom du musée'), name),
    h('p', { class: 'field-label' }, 'Plan'),
    plans,
    h('button', { type: 'submit', class: 'primary' }, 'Créer le musée'),
    h('p', { class: 'hint' }, 'Le plan se choisit à la création. Les salles pourront ensuite être renommées et changer de décor.'),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const created = createMuseum(name.value, plan, museums.map((m) => m.id));
    try {
      await api.saveMuseum(created);
      location.search = `?m=${created.id}`;
    } catch (error) {
      notify((error as Error).message);
    }
  });
  fill(home, [
    h('h1', {}, 'Mes musées'),
    problem ? h('p', { class: 'callout error' }, problem) : null,
    museums.length === 0 ? h('p', { class: 'muted' }, 'Aucun musée pour l’instant.') : null,
    h('ul', { class: 'museums' },
      ...museums.map((m) =>
        h('li', {},
          h('a', { href: `?m=${m.id}` },
            h('strong', {}, text(m.name, 'fr') || m.id),
            h('span', { class: 'muted' }, `${plural(m.rooms, 'salle', 'salles')} · ${plural(m.works, 'œuvre', 'œuvres')}`),
            m.shown ? h('span', { class: 'tag' }, 'Sur la page de choix') : null,
            h('span', { class: 'go' }, 'Modifier'),
          ),
          m.locked ? null : h('button', { type: 'button', class: 'remove', 'aria-label': `Supprimer « ${text(m.name, 'fr') || m.id} »`, onclick: () => removeMuseum(m) }, 'Supprimer'),
        ),
      ),
    ),
    form,
  ]);
}

/** Supprime un musée après confirmation. Rien n'est effacé : le dossier est rangé à part, récupérable. */
async function removeMuseum(m: api.MuseumSummary) {
  const title = text(m.name, 'fr') || m.id;
  const sure = await askConfirm(`Supprimer « ${title} » ?`, 'Il disparaît de l’éditeur et du site. Son dossier est gardé dans « musees-supprimes », dans le dossier du projet : on peut le récupérer en le remettant dans public/museums.');
  if (!sure) return;
  try {
    const kept = await api.deleteMuseum(m.id);
    await showHome();
    notify(`« ${title} » est supprimé. Son dossier est gardé dans ${kept}.`);
  } catch (error) {
    notify(`« ${title} » n’a pas été supprimé : ${(error as Error).message}.`);
  }
}

// --- Démarrage ----------------------------------------------------------------------------------
const MISSING = 'Ce musée est introuvable. Il a peut-être été renommé ou supprimé.';
const NOT_SERVED =
  'Ce musée est bien sur l’ordinateur, mais le serveur ne le donne pas encore. Rechargez la page dans un instant ; ' +
  'si rien ne change, arrêtez « npm run dev » dans le Terminal (Ctrl + C), puis relancez-le.';
/** Attentes successives, en millisecondes, d'un musée présent sur le disque mais pas encore servi : 9 secondes en tout. */
const PATIENCE = [250, 500, 750, 1000, 1500, 2000, 3000];

/**
 * Lit le musée à ouvrir, ou dit pourquoi c'est impossible. Un musée arrivé dans son dossier pendant que
 * le serveur tourne (copié, téléchargé, tout juste créé) peut n'être servi qu'au bout d'un instant :
 * s'il est bien sur le disque, on l'attend quelques secondes avant de conclure.
 */
async function openMuseum(id: string): Promise<MuseumConfig | string> {
  for (let tries = 0; ; tries++) {
    try {
      return await api.loadMuseum(id);
    } catch {
      // Pas encore servi, ou absent : seul le disque le dit.
    }
    if (tries === 0) {
      const onDisk = (await api.listMuseums().catch(() => [])).some((m) => m.id === id);
      if (!onDisk) return MISSING;
      const home = $('home');
      home.hidden = false;
      home.replaceChildren(h('h1', {}, 'Mes musées'), h('p', { class: 'muted' }, 'Ouverture du musée…'));
    }
    if (tries === PATIENCE.length) return NOT_SERVED;
    await new Promise((resolve) => setTimeout(resolve, PATIENCE[tries]));
  }
}

async function start() {
  const id = new URLSearchParams(location.search).get('m');
  if (!id) return showHome();
  const opened = await openMuseum(id);
  if (typeof opened === 'string') return showHome(opened);
  museum = opened;
  museum.id = id;
  roomId = museum.rooms[0]?.id ?? '';
  vitrine = await api.showcase(id).catch(() => null);
  $('home').hidden = true;
  $('workspace').hidden = false;
  renderHeader();
  check();
  renderPane();
  status('Enregistré');
  frame().addEventListener('load', () => {
    previewLoading = false;
    applyFocus();
    void readLumiere(previewRound);
  });
  reloadPreview();
  // Un calcul de lumière lancé avant (la page a pu être rechargée entre-temps) est suivi.
  void pollJob();
}
void start();
