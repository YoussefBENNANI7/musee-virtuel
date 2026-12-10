import { describe, expect, it } from 'vitest';
import { roomRect } from '../../src/engine/layout';
import { resolveStyle } from '../../src/engine/styles';
import type { MuseumConfig, RoomConfig } from '../../src/engine/types';
import { validateMuseum } from '../../src/engine/validate';
import { createMuseum, hangIn, newPainting, rehang } from '../../src/editeur/modele';
import {
  Refusal,
  addDoor,
  addRoom,
  doorCenter,
  doorLinks,
  doorRoom,
  moveDoor,
  planEditable,
  planProblem,
  removeDoor,
  removeRoom,
  resizeRoom,
  setDoorShape,
  setDoorWidth,
  type PlanChange,
} from '../../src/editeur/salles';

const errorsOf = (museum: MuseumConfig) => validateMuseum(museum, resolveStyle(museum)).filter((i) => i.level === 'error').map((i) => `${i.where} : ${i.message}`);
const room = (museum: MuseumConfig, id: string) => museum.rooms.find((r) => r.id === id)!;
const rect = (museum: MuseumConfig, id: string) => roomRect(room(museum, id));

/** Comme l'éditeur : l'opération sur un brouillon, le raccrochage, puis le contrôle du plan. Renvoie le refus, s'il y en a un. */
function attempt(museum: MuseumConfig, change: (draft: MuseumConfig) => PlanChange): { museum: MuseumConfig; change: PlanChange } | string {
  const draft = structuredClone(museum);
  let result: PlanChange;
  try {
    result = change(draft);
  } catch (error) {
    if (error instanceof Refusal) return error.message;
    throw error;
  }
  rehang(draft);
  return planProblem(museum, draft) ?? { museum: draft, change: result };
}
function done(outcome: ReturnType<typeof attempt>) {
  if (typeof outcome === 'string') throw new Error(`refusé : ${outcome}`);
  expect(errorsOf(outcome.museum)).toEqual([]);
  return outcome;
}
function hang(museum: MuseumConfig, target: RoomConfig, count: number) {
  for (let i = 0; i < count; i++) {
    const art = newPainting(museum, `toile ${target.id} ${i}.jpg`, { src: `images/${target.id}-${i}.jpg`, width: 1000, height: 700 });
    // Comme un dépôt de photo : sur le mur qui a le plus de place.
    if (!hangIn(museum, target, art)) museum.reserve = [...(museum.reserve ?? []), art];
  }
}

describe('plan modifiable dans l’éditeur', () => {
  it('seulement pour un musée dont toutes les salles viennent de l’éditeur', () => {
    const museum = createMuseum('Essai', 'enfilade');
    expect(planEditable(museum)).toBe(true);
    expect(planEditable({ ...museum, rooms: [{ ...museum.rooms[0], autoHang: false }, ...museum.rooms.slice(1)] })).toBe(false);
    expect(planEditable({ ...museum, rooms: [{ ...museum.rooms[0], counters: ['north'] }, ...museum.rooms.slice(1)] })).toBe(false);
    // Une sculpture est posée au sol à la main : la salle ne changerait pas de taille sans risque pour elle.
    const statue = { id: 'statue', type: 'sculpture', title: { fr: 'Statue' }, artist: '', year: '', height: 1.2, position: [0, 0], shape: 'box' };
    expect(planEditable({ ...museum, rooms: [{ ...museum.rooms[0], artworks: [statue as never] }, ...museum.rooms.slice(1)] })).toBe(false);
    // Une configuration écrite à la main sans liste de portes.
    expect(planEditable({ ...museum, doors: undefined as never })).toBe(false);
  });
});

describe('dimensions d’une salle', () => {
  it('une salle grandit loin du mur par lequel on y entre, et les salles d’après la suivent', () => {
    const museum = createMuseum('Essai', 'enfilade');
    const { museum: wider } = done(attempt(museum, (m) => resizeRoom(m, 'salle-2', [12, 4.2, 8])));
    expect(rect(wider, 'salle-1')).toEqual(rect(museum, 'salle-1'));
    expect(rect(wider, 'salle-2')).toMatchObject({ minX: -4.5, maxX: 7.5 });
    expect(rect(wider, 'salle-3')).toMatchObject({ minX: 7.5, maxX: 16.5 });

    // Sur l'autre axe, elle grandit autant d'un côté que de l'autre ; les portes restent au milieu.
    const { museum: deeper } = done(attempt(museum, (m) => resizeRoom(m, 'salle-2', [9, 4.2, 10])));
    expect(rect(deeper, 'salle-2')).toMatchObject({ minZ: -5, maxZ: 5 });
    expect(deeper.doors.map((d) => d.offset)).toEqual([0, 0]);
  });

  it('la salle du départ grandit de part et d’autre ; tout ce qui est derrière un mur qui bouge suit', () => {
    const museum = createMuseum('Essai', 'atrium');
    const { museum: after } = done(attempt(museum, (m) => resizeRoom(m, 'atrium', [14, 5.5, 12])));
    expect(rect(after, 'atrium')).toEqual({ minX: -7, maxX: 7, minZ: -6, maxZ: 6 });
    expect(rect(after, 'salle-est').minX).toBe(7);
    expect(rect(after, 'salle-ouest').maxX).toBe(-7);
    expect(rect(after, 'salle-nord').maxZ).toBe(-6);
    expect(rect(after, 'salle-du-fond').maxZ).toBe(rect(after, 'salle-nord').minZ);
  });

  it('une salle s’allonge vers le fond : la salle du fond recule, l’atrium ne bouge pas', () => {
    const museum = createMuseum('Essai', 'atrium');
    const { museum: after } = done(attempt(museum, (m) => resizeRoom(m, 'salle-nord', [12, 4.2, 11])));
    expect(rect(after, 'atrium')).toEqual(rect(museum, 'atrium'));
    expect(rect(after, 'salle-nord')).toEqual({ minX: -6, maxX: 6, minZ: -16, maxZ: -5 });
    expect(rect(after, 'salle-du-fond')).toMatchObject({ minZ: -24, maxZ: -16 });
    // La salle de l'est, qui ne touche pas la salle du nord, reste où elle est.
    expect(rect(after, 'salle-est')).toEqual(rect(museum, 'salle-est'));
  });

  it('un cabinet élargi pousse le cabinet voisin ; chaque porte reste au milieu de la part de mur partagée', () => {
    const museum = createMuseum('Essai', 'galerie');
    const { museum: after } = done(attempt(museum, (m) => resizeRoom(m, 'cabinet-1', [11, 4, 7])));
    expect(rect(after, 'cabinet-1')).toMatchObject({ minX: -10, maxX: 1 });
    expect(rect(after, 'cabinet-2')).toMatchObject({ minX: 1, maxX: 10 });
    expect(rect(after, 'galerie')).toEqual(rect(museum, 'galerie'));
    const centers = after.doors.map((d) => doorCenter(room(after, d.room), d));
    expect(centers[0]).toBeCloseTo(-4, 5); // milieu de [-9 ; 1]
    expect(centers[1]).toBeCloseTo(5, 5); // milieu de [1 ; 9]
  });

  it('une salle qui rétrécit garde son banc, le départ et ses portes ; les œuvres en trop vont en réserve', () => {
    const museum = createMuseum('Essai', 'une-salle');
    hang(museum, museum.rooms[0], 12);
    expect(museum.reserve).toEqual([]);
    const { museum: after } = done(attempt(museum, (m) => resizeRoom(m, 'salle-1', [5, 3.2, 4])));
    expect(after.rooms[0].size).toEqual([5, 3.2, 4]);
    expect(after.rooms[0].benches).toHaveLength(1);
    expect(Math.abs(after.start.position[1])).toBeLessThan(2);
    expect(after.reserve!.length).toBeGreaterThan(0);
    expect(after.rooms[0].artworks.length + after.reserve!.length).toBe(12);
  });

  it('une porte trop large pour la part de mur qui lui reste se rétrécit, et le dit', () => {
    const museum = done(attempt(createMuseum('Essai', 'enfilade'), (m) => setDoorWidth(m, 1, 3))).museum;
    expect(museum.doors[1].width).toBe(3);
    // 3 m de mur partagé, moins le recul de la porte à chaque bout : 2,3 m.
    const outcome = done(attempt(museum, (m) => resizeRoom(m, 'salle-3', [9, 4.2, 3])));
    expect(outcome.museum.doors[1].width).toBe(2.3);
    expect(outcome.change.notes).toContain('la porte entre « Deuxième salle » et « Troisième salle » est rétrécie à 2,3 m');
  });

  it('des dimensions hors limites sont refusées', () => {
    const museum = createMuseum('Essai', 'une-salle');
    expect(attempt(museum, (m) => resizeRoom(m, 'salle-1', [2, 4, 9]))).toBe('la largeur et la profondeur d’une salle vont de 3 à 40 m');
    expect(attempt(museum, (m) => resizeRoom(m, 'salle-1', [12, 2.5, 9]))).toBe('la hauteur sous plafond va de 3 à 9 m');
    expect(attempt(museum, (m) => resizeRoom(m, 'salle-1', [Number.NaN, 4, 9]))).toContain('vont de 3 à 40 m');
  });
});

describe('salles ajoutées ou retirées', () => {
  it('une salle s’ajoute contre le mur choisi, avec une porte, et devient la salle choisie', () => {
    const museum = createMuseum('Essai', 'une-salle');
    const { museum: after, change } = done(attempt(museum, (m) => addRoom(m, 'salle-1', 'north')));
    expect(change.select).toBe('salle-2');
    expect(room(after, 'salle-2')).toMatchObject({ name: { fr: 'Salle 2' }, autoHang: true, size: [9, 4.2, 8] });
    expect(rect(after, 'salle-2')).toEqual({ minX: -4.5, maxX: 4.5, minZ: -12.5, maxZ: -4.5 });
    expect(doorLinks(after).map((l) => [l.room.id, l.other.id])).toEqual([['salle-1', 'salle-2']]);
    // Une salle de plus à l'est de la nouvelle : un musée de trois salles, toujours valide.
    const { museum: third } = done(attempt(after, (m) => addRoom(m, 'salle-2', 'east')));
    expect(rect(third, 'salle-3')).toMatchObject({ minX: 4.5, maxX: 12.5 });
  });

  it('une salle ajoutée prend le décor de celle d’où l’on vient, ou suit comme elle le style du musée', () => {
    const museum = createMuseum('Essai', 'une-salle');
    room(museum, 'salle-1').decor = 'nuit';
    expect(room(done(attempt(museum, (m) => addRoom(m, 'salle-1', 'south'))).museum, 'salle-2').decor).toBe('nuit');
    delete room(museum, 'salle-1').decor;
    expect(room(done(attempt(museum, (m) => addRoom(m, 'salle-1', 'south'))).museum, 'salle-2')).not.toHaveProperty('decor');
  });

  it('pas de salle là où d’autres occupent déjà le mur, ni trop près d’une autre salle', () => {
    expect(attempt(createMuseum('Essai', 'enfilade'), (m) => addRoom(m, 'salle-1', 'east'))).toBe('pas de place à l’est de « Première salle » : d’autres salles occupent ce mur');
    expect(attempt(createMuseum('Essai', 'galerie'), (m) => addRoom(m, 'galerie', 'north'))).toContain('d’autres salles occupent ce mur');
    done(attempt(createMuseum('Essai', 'galerie'), (m) => addRoom(m, 'galerie', 'south')));

    // Une salle à 2 m à l'est : pas assez de profondeur pour une nouvelle salle entre les deux.
    const museum = createMuseum('Essai', 'une-salle');
    museum.rooms.push({ id: 'voisine', name: { fr: 'Voisine' }, position: [12, 0], size: [8, 4, 8], autoHang: true, artworks: [] });
    expect(attempt(museum, (m) => addRoom(m, 'salle-1', 'east'))).toBe('pas de place à l’est de « Salle d’exposition » : une autre salle est trop proche');
  });

  it('une salle retirée range ses œuvres en réserve et emporte ses portes', () => {
    const museum = createMuseum('Essai', 'enfilade');
    hang(museum, room(museum, 'salle-3'), 3);
    const { museum: after, change } = done(attempt(museum, (m) => removeRoom(m, 'salle-3')));
    expect(after.rooms.map((r) => r.id)).toEqual(['salle-1', 'salle-2']);
    expect(after.doors).toHaveLength(1);
    expect(after.reserve).toHaveLength(3);
    expect(change).toMatchObject({ select: 'salle-2', notes: ['ses 3 œuvres sont rangées en réserve'] });
  });

  it('la salle du départ peut partir : la visite commence alors dans sa voisine', () => {
    const museum = createMuseum('Essai', 'enfilade');
    const { museum: after, change } = done(attempt(museum, (m) => removeRoom(m, 'salle-1')));
    expect(after.start.room).toBe('salle-2');
    expect(change.notes).toContain('la visite commence désormais dans « Deuxième salle »');
  });

  it('une salle qui relie les autres, ou la dernière salle, ne se retire pas', () => {
    expect(attempt(createMuseum('Essai', 'enfilade'), (m) => removeRoom(m, 'salle-2'))).toBe('« Troisième salle » ne serait plus reliée au reste du musée');
    expect(attempt(createMuseum('Essai', 'galerie'), (m) => removeRoom(m, 'galerie'))).toBe('« Second cabinet » ne serait plus reliée au reste du musée');
    expect(attempt(createMuseum('Essai', 'une-salle'), (m) => removeRoom(m, 'salle-1'))).toBe('un musée garde au moins une salle');
  });
});

describe('portes', () => {
  it('une porte s’ajoute entre deux salles qui se touchent, puis glisse et s’élargit sans quitter son mur', () => {
    const museum = createMuseum('Essai', 'galerie');
    const { museum: linked } = done(attempt(museum, (m) => addDoor(m, 'cabinet-1', 'cabinet-2')));
    expect(linked.doors).toHaveLength(3);
    expect(linked.doors[2]).toMatchObject({ room: 'cabinet-1', wall: 'east', width: 2.2 });

    // Glissée très loin : elle s'arrête au bout de la part de mur qu'elle partage.
    const { museum: moved } = done(attempt(linked, (m) => moveDoor(m, 0, -100)));
    const place = doorRoom(moved, 0)!;
    expect(place.at).toBeCloseTo(place.min, 5);
    expect(place.at).toBeGreaterThan(-9);

    // Élargie au-delà de la place : elle s'arrête, et le dit.
    const wide = done(attempt(linked, (m) => setDoorWidth(m, 0, 30)));
    expect(wide.museum.doors[0].width).toBeLessThan(9);
    expect(wide.change.notes[0]).toContain('il n’y a pas plus de place');
    expect(attempt(linked, (m) => setDoorWidth(m, 0, 0.5))).toBe('une porte mesure au moins 0,9 m de large');
  });

  it('une porte devient arc marocain (élargie s’il le faut) ou grande ouverture', () => {
    const museum = createMuseum('Essai', 'enfilade');
    const narrow = done(attempt(museum, (m) => setDoorWidth(m, 0, 1))).museum;
    const arch = done(attempt(narrow, (m) => setDoorShape(m, 0, 'arc')));
    expect(arch.museum.doors[0]).toMatchObject({ arch: 'horseshoe', width: 1.6 });
    expect(arch.change.notes).toContain('la porte est élargie à 1,6 m pour recevoir son arc');
    const tall = done(attempt(arch.museum, (m) => setDoorShape(m, 0, 'haute'))).museum;
    expect(tall.doors[0].arch).toBeUndefined();
    expect(tall.doors[0].height).toBe('full');
    expect(attempt(arch.museum, (m) => setDoorWidth(m, 0, 1.2))).toBe('une porte en arc mesure au moins 1,6 m de large');
  });

  it('une porte se retire, sauf si elle est la seule entrée d’une salle', () => {
    const museum = createMuseum('Essai', 'enfilade');
    expect(attempt(museum, (m) => removeDoor(m, 0))).toBe('« Deuxième salle », « Troisième salle » n’auraient plus d’entrée');
    const galerie = done(attempt(createMuseum('Essai', 'galerie'), (m) => addDoor(m, 'cabinet-1', 'cabinet-2'))).museum;
    const { museum: after } = done(attempt(galerie, (m) => removeDoor(m, 1)));
    expect(after.doors).toHaveLength(2);
  });

  it('une porte qui ne mène nulle part (configuration modifiée à la main) peut se retirer', () => {
    const museum = createMuseum('Essai', 'une-salle');
    museum.doors.push({ room: 'salle-1', wall: 'north', offset: 0, width: 2 });
    expect(errorsOf(museum)).toContain('Porte de "salle-1" (mur north) : ne débouche sur aucune salle voisine');
    const { museum: after } = done(attempt(museum, (m) => removeDoor(m, 0)));
    expect(after.doors).toEqual([]);
  });
});

describe('contrôle du plan', () => {
  it('signale des salles qui empiètent l’une sur l’autre, puis toute nouvelle erreur du musée', () => {
    const museum = createMuseum('Essai', 'enfilade');
    const overlapping = structuredClone(museum);
    room(overlapping, 'salle-3').position = [7, 0];
    expect(planProblem(museum, overlapping)).toBe('« Deuxième salle » empiéterait sur « Troisième salle »');
    const lowered = structuredClone(museum);
    room(lowered, 'salle-2').size = [9, 2, 8];
    expect(planProblem(museum, lowered)).toContain('« Deuxième salle » : plafond trop bas');
  });
});
