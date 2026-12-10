import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveStyle } from '../../src/engine/styles';
import type { MuseumConfig, PaintingConfig } from '../../src/engine/types';
import { validateMuseum } from '../../src/engine/validate';
import { createMuseum, hangIn, newPainting, rehang, removeWork, toReserve } from '../../src/editeur/modele';
import { planProblem, removeRoom } from '../../src/editeur/salles';
import { WHOLE, addDetail, addStop, addTour, followCrop, hungWorks, moveDetail, moveStop, newTourName, removeDetail, removeStop, removeTour, tidyTours } from '../../src/editeur/parcours';

const errorsOf = (museum: MuseumConfig) => validateMuseum(museum, resolveStyle(museum)).filter((i) => i.level === 'error').map((i) => `${i.where} : ${i.message}`);
const warningsOf = (museum: MuseumConfig) => validateMuseum(museum, resolveStyle(museum)).filter((i) => i.level === 'warning').map((i) => `${i.where} : ${i.message}`);

/** Un musée en enfilade (trois salles), avec une œuvre accrochée dans chacune. */
function museumWithWorks(langs = ['fr']) {
  const museum = createMuseum('Essai', 'enfilade');
  museum.langs = langs;
  const works = ['Iris', 'La vague', 'Les meules'].map((title, i) => {
    const art = newPainting(museum, `${title}.jpg`, { src: `images/${i}.jpg`, width: 1000, height: 800 });
    expect(hangIn(museum, museum.rooms[i]!, art)).toBe(true);
    return art;
  });
  return { museum, works };
}

describe('parcours', () => {
  it('un parcours commence par une œuvre accrochée ; son nom se propose et son identifiant ne change plus', () => {
    const { museum, works: [a, b] } = museumWithWorks();
    const first = addTour(museum, a!.id);
    expect(first).toEqual({ id: 'parcours-1', name: { fr: 'Parcours 1' }, description: { fr: '' }, stops: [a!.id] });
    expect(newTourName(museum)).toBe('Parcours 2');
    const second = addTour(museum, b!.id, 'Parcours 1');
    expect(second.id).toBe('parcours-1-2');
    // Renommer ne change pas l'identifiant : une adresse qui lance le parcours reste bonne.
    first.name.fr = 'Les fleurs';
    expect(first.id).toBe('parcours-1');
    expect(newTourName(museum)).toBe('Parcours 3');
    expect(errorsOf(museum)).toEqual([]);
    // La présentation reste à écrire : le contrôle le signale, sans empêcher le musée de s'ouvrir.
    expect(warningsOf(museum)).toContain('Parcours "parcours-1" : description : traduction manquante (fr)');
  });

  it('dans un musée en deux langues, le nom et la présentation ont une case par langue', () => {
    const { museum, works: [a] } = museumWithWorks(['fr', 'en']);
    expect(addTour(museum, a!.id)).toMatchObject({ name: { fr: 'Parcours 1', en: '' }, description: { fr: '', en: '' } });
  });

  it('une œuvre en réserve ne commence pas de parcours', () => {
    const { museum, works: [a] } = museumWithWorks();
    toReserve(museum, a!);
    expect(() => addTour(museum, a!.id)).toThrow();
    expect(museum.tours).toEqual([]);
    expect(hungWorks(museum).map((w) => w.id)).not.toContain(a!.id);
  });

  it('une salle retirée : ses œuvres quittent les parcours avant le contrôle du plan, qui accepte alors le changement', () => {
    const { museum, works: [a, , c] } = museumWithWorks();
    const tour = addTour(museum, a!.id);
    addStop(tour, c!.id);
    // L'éditeur travaille sur une copie : la salle du bout de l'enfilade est retirée, son œuvre part en réserve.
    const draft = structuredClone(museum);
    removeRoom(draft, museum.rooms[2]!.id);
    rehang(draft);
    // Sans rangement, le parcours passerait par une œuvre décrochée : le contrôle refuserait de retirer la salle.
    expect(planProblem(museum, draft)).not.toBeNull();
    expect(tidyTours(draft)).toEqual([expect.stringContaining('quitte le parcours')]);
    expect(planProblem(museum, draft)).toBeNull();
    expect(draft.tours![0]!.stops).toEqual([a!.id]);
    expect(errorsOf(draft)).toEqual([]);
  });

  it('les œuvres se mettent dans l’ordre, une seule fois chacune, et la dernière reste', () => {
    const { museum, works: [a, b, c] } = museumWithWorks();
    const tour = addTour(museum, a!.id);
    expect(addStop(tour, b!.id)).toBe(true);
    expect(addStop(tour, c!.id)).toBe(true);
    expect(addStop(tour, b!.id)).toBe(false);
    expect(tour.stops).toEqual([a!.id, b!.id, c!.id]);
    expect(moveStop(tour, 2, -1)).toBe(true);
    expect(tour.stops).toEqual([a!.id, c!.id, b!.id]);
    expect(moveStop(tour, 0, -1)).toBe(false);
    expect(moveStop(tour, 2, 1)).toBe(false);
    expect(removeStop(tour, 0)).toBe(true);
    expect(removeStop(tour, 0)).toBe(true);
    // Un parcours vide empêcherait le musée de s'ouvrir : sa dernière œuvre reste.
    expect(removeStop(tour, 0)).toBe(false);
    expect(tour.stops).toEqual([b!.id]);
    expect(errorsOf(museum)).toEqual([]);
    removeTour(museum, tour);
    expect(museum.tours).toEqual([]);
  });

  it('une œuvre mise en réserve quitte les parcours, et un parcours resté vide est retiré : le musée s’ouvre toujours', () => {
    const { museum, works: [a, b, c] } = museumWithWorks();
    const fleurs = addTour(museum, a!.id, 'Les fleurs');
    addStop(fleurs, b!.id);
    const vague = addTour(museum, b!.id, 'La mer');
    toReserve(museum, b!);
    // Sans rangement, la visite refuserait de s'ouvrir.
    expect(errorsOf(museum)).toEqual(expect.arrayContaining([expect.stringContaining('étape inconnue')]));
    expect(tidyTours(museum)).toEqual([
      'l’œuvre «\u00a0La vague\u00a0» n’est plus accrochée\u00a0: elle quitte le parcours «\u00a0Les fleurs\u00a0»',
      'le parcours «\u00a0La mer\u00a0», vide désormais, est retiré',
    ]);
    expect(museum.tours).toEqual([fleurs]);
    expect(fleurs.stops).toEqual([a!.id]);
    expect(museum.tours).not.toContain(vague);
    expect(errorsOf(museum)).toEqual([]);
    // Rien à ranger : rien ne bouge, rien n'est dit.
    expect(tidyTours(museum)).toEqual([]);

    // Plusieurs œuvres d'un coup.
    addStop(fleurs, c!.id);
    const tout = addTour(museum, c!.id, 'Tout');
    addStop(tout, a!.id);
    toReserve(museum, a!);
    toReserve(museum, c!);
    expect(tidyTours(museum)).toEqual(['2 parcours, vides désormais, sont retirés']);
    expect(museum.tours).toEqual([]);
    expect(errorsOf(museum)).toEqual([]);
  });

  it('plusieurs œuvres qui quittent un parcours sont comptées', () => {
    const { museum, works: [a, b, c] } = museumWithWorks();
    const tour = addTour(museum, a!.id);
    addStop(tour, b!.id);
    addStop(tour, c!.id);
    toReserve(museum, b!);
    toReserve(museum, c!);
    expect(tidyTours(museum)).toEqual(['2 œuvres qui ne sont plus accrochées quittent le parcours «\u00a0Parcours 1\u00a0»']);
    // Une œuvre supprimée quitte d'elle-même ses parcours : le rangement retire ceux qu'elle laisse vides.
    removeWork(museum, a!);
    expect(museum.tours?.[0]?.stops).toEqual([]);
    expect(tidyTours(museum)).toEqual(['le parcours «\u00a0Parcours 1\u00a0», vide désormais, est retiré']);
    expect(museum.tours).toEqual([]);
    expect(errorsOf(museum)).toEqual([]);
  });

  it('ne change rien aux parcours écrits à la main de la démonstration', () => {
    const demo = JSON.parse(readFileSync(new URL('../../public/museums/demo/museum.json', import.meta.url), 'utf8')) as MuseumConfig;
    const before = JSON.stringify(demo.tours);
    expect(demo.tours?.length).toBeGreaterThan(0);
    expect(tidyTours(demo)).toEqual([]);
    expect(JSON.stringify(demo.tours)).toBe(before);
  });
});

describe('détails commentés', () => {
  it('un détail se pose sur la photo, se déplace et se retire ; le musée reste valide', () => {
    const { museum, works: [a] } = museumWithWorks(['fr', 'en']);
    const art = a as PaintingConfig;
    const first = addDetail(museum, art, 0.25, 0.4);
    expect(first).toEqual({ at: [0.25, 0.4], title: { fr: '', en: '' }, text: { fr: '', en: '' } });
    // Hors de la photo, il est ramené au bord ; la position garde trois décimales.
    const second = addDetail(museum, art, 1.2, -0.1);
    expect(second.at).toEqual([1, 0]);
    moveDetail(second, 1 / 3, 2 / 3);
    expect(second.at).toEqual([0.333, 0.667]);
    expect(art.details).toEqual([first, second]);
    expect(errorsOf(museum)).toEqual([]);
    expect(warningsOf(museum).filter((w) => /détail 2/.test(w))).toEqual([
      expect.stringContaining('détail 2 : titre : traduction manquante (fr, en)'),
      expect.stringContaining('détail 2 : texte : traduction manquante (fr, en)'),
    ]);
    removeDetail(art, first);
    expect(art.details).toEqual([second]);
    removeDetail(art, second);
    expect(art.details).toBeUndefined();
  });

  it('recadrer la photo : chaque détail suit l’endroit qu’il désigne', () => {
    const { museum, works: [a] } = museumWithWorks();
    const art = a as PaintingConfig;
    const centre = addDetail(museum, art, 0.5, 0.5);
    const gauche = addDetail(museum, art, 0.3, 0.2);
    const bord = addDetail(museum, art, 0.1, 0.5);
    // On garde la moitié du milieu de la photo entière.
    const milieu = { x: 0.25, y: 0, w: 0.5, h: 1 };
    expect(followCrop(art.details!, WHOLE, milieu)).toBe(1);
    expect(centre.at).toEqual([0.5, 0.5]);
    expect(gauche.at).toEqual([0.1, 0.2]);
    // Sorti du cadre : posé près du bord, pour qu'on le replace.
    expect(bord.at).toEqual([0.03, 0.5]);
    // Remettre la photo entière les ramène où ils étaient.
    expect(followCrop([centre, gauche], milieu, WHOLE)).toBe(0);
    expect(centre.at).toEqual([0.5, 0.5]);
    expect(gauche.at).toEqual([0.3, 0.2]);
    // D'un recadrage à l'autre, le compte se fait dans la photo d'origine.
    followCrop([gauche], WHOLE, { x: 0.2, y: 0.1, w: 0.6, h: 0.5 });
    expect(gauche.at).toEqual([0.167, 0.2]);
    expect(errorsOf(museum)).toEqual([]);
  });
});
