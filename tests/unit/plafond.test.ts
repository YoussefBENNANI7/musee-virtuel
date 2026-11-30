import { describe, expect, it } from 'vitest';
import { discs, edgeDepth, soffitFascia, soffitOf, soffitSpots, soffitUnderside, underSoffit } from '../../src/engine/plafond';
import type { RoomConfig, SoffitConfig } from '../../src/engine/types';

/** Une salle de 8 m sur 12, haute de 4,2 m, centrée en (10, 0), aux murs épais de 40 cm. */
const THICKNESS = 0.4;
const room = (soffit?: SoffitConfig) => ({ id: 'galerie', position: [10, 0], size: [8, 4.2, 12], artworks: [], soffit }) as unknown as RoomConfig;
const built = (soffit: SoffitConfig) => soffitOf(room(soffit), 4.2, THICKNESS)!;

describe('bord d’un faux plafond', () => {
  it('une seule avancée donne un bord droit', () => {
    for (const t of [0, 0.3, 1]) expect(edgeDepth([2], t)).toBe(2);
  });

  it('plusieurs avancées : le bord passe par chacune, sans jamais dépasser celles qu’il relie', () => {
    const depths = [1.2, 3, 1.6];
    expect(edgeDepth(depths, 0)).toBe(1.2);
    expect(edgeDepth(depths, 0.5)).toBe(3);
    expect(edgeDepth(depths, 1)).toBe(1.6);
    for (let t = 0; t <= 1; t += 0.01) {
      const d = edgeDepth(depths, t);
      expect(d).toBeGreaterThanOrEqual(1.2 - 1e-9);
      expect(d).toBeLessThanOrEqual(3 + 1e-9);
    }
    // Il arrive à plat sur chaque avancée : pas de pointe.
    expect(edgeDepth(depths, 0.5) - edgeDepth(depths, 0.49)).toBeLessThan(0.005);
    expect(edgeDepth(depths, 0.01) - edgeDepth(depths, 0)).toBeLessThan(0.005);
    // Entre deux avancées, il monte franchement.
    expect(edgeDepth(depths, 0.26) - edgeDepth(depths, 0.25)).toBeGreaterThan(0.04);
    // Hors du mur, il garde l'avancée du bout.
    expect(edgeDepth(depths, -1)).toBe(1.2);
    expect(edgeDepth(depths, 2)).toBe(1.6);
  });
});

describe('faux plafond d’une salle', () => {
  it('une salle sans faux plafond n’en a pas', () => {
    expect(soffitOf(room(), 4.2, THICKNESS)).toBeNull();
  });

  it('il court sur toute la longueur visible du mur, et descend de sa retombée sous le plafond', () => {
    const east = built({ wall: 'east', depth: [1.2, 3, 1.6] });
    expect(east.length).toBeCloseTo(12 - THICKNESS, 6);
    expect(east.height).toBeCloseTo(4.2 - 0.6, 6);
    expect([east.min, east.max]).toEqual([1.2, 3]);
    expect(east.mean).toBeGreaterThan(1.2);
    expect(east.mean).toBeLessThan(3);
    // Une retombée donnée, sous un plafond flottant plus bas que la salle.
    expect(soffitOf(room({ wall: 'north', depth: 2, drop: 1 }), 3.9, THICKNESS)!.height).toBeCloseTo(2.9, 6);
    expect(built({ wall: 'north', depth: 2 }).length).toBeCloseTo(8 - THICKNESS, 6);
  });

  it('sait si un point de la salle est sous lui', () => {
    const r = room({ wall: 'east', depth: 2 });
    const s = soffitOf(r, 4.2, THICKNESS)!;
    // La surface du mur est se trouve à x = 10 + 4 - 0,2.
    expect(underSoffit(r, s, THICKNESS, 13.7, 0)).toBe(true);
    expect(underSoffit(r, s, THICKNESS, 11.9, 5)).toBe(true);
    expect(underSoffit(r, s, THICKNESS, 11.7, 0)).toBe(false);
    expect(underSoffit(r, s, THICKNESS, 7, 0)).toBe(false);
    // Derrière le mur, ou au-delà de ses bouts : non.
    expect(underSoffit(r, s, THICKNESS, 13.9, 0)).toBe(false);
    expect(underSoffit(r, s, THICKNESS, 13, 6.5)).toBe(false);
    expect(underSoffit(r, null, THICKNESS, 13.7, 0)).toBe(false);
  });

  it('les avancées se lisent de gauche à droite quand on regarde le mur', () => {
    // Face au mur nord, la droite est à l'est ; face au mur sud, elle est à l'ouest.
    const north = room({ wall: 'north', depth: [1, 3] });
    const sn = soffitOf(north, 4.2, THICKNESS)!;
    expect(underSoffit(north, sn, THICKNESS, 13, -6 + 0.2 + 2.5)).toBe(true);
    expect(underSoffit(north, sn, THICKNESS, 7, -6 + 0.2 + 2.5)).toBe(false);
    const south = room({ wall: 'south', depth: [1, 3] });
    const ss = soffitOf(south, 4.2, THICKNESS)!;
    expect(underSoffit(south, ss, THICKNESS, 7, 6 - 0.2 - 2.5)).toBe(true);
    expect(underSoffit(south, ss, THICKNESS, 13, 6 - 0.2 - 2.5)).toBe(false);
  });
});

describe('formes d’un faux plafond', () => {
  const soffit = built({ wall: 'east', depth: [1.2, 3, 1.6] });
  const box = (geometry: ReturnType<typeof soffitUnderside>) => {
    geometry.computeBoundingBox();
    return geometry.boundingBox!;
  };

  it('la sous-face couvre le mur d’un bout à l’autre, jusqu’au bord en courbe', () => {
    const under = soffitUnderside(soffit);
    const b = box(under);
    expect(b.min.x).toBeCloseTo(-soffit.length / 2, 6);
    expect(b.max.x).toBeCloseTo(soffit.length / 2, 6);
    expect(b.min.y).toBe(0);
    expect(b.max.y).toBeCloseTo(3, 2);
    expect([b.min.z, b.max.z]).toEqual([0, 0]);
    // Elle est tournée vers +Z, et prête à recevoir une couleur par sommet.
    expect(under.getAttribute('normal').getZ(0)).toBeCloseTo(1, 6);
    expect(under.getAttribute('color').count).toBe(under.getAttribute('position').count);
    // Au bout gauche du mur, elle ne dépasse pas la première avancée.
    const pos = under.getAttribute('position');
    let reach = 0;
    for (let i = 0; i < pos.count; i++) if (pos.getX(i) < -soffit.length / 2 + 0.01) reach = Math.max(reach, pos.getY(i));
    expect(reach).toBeCloseTo(1.2, 6);
  });

  it('la retombée suit le bord, tournée vers la salle', () => {
    const fascia = soffitFascia(soffit, 0.6);
    const pos = fascia.getAttribute('position');
    const normal = fascia.getAttribute('normal');
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getZ(i)).toBeCloseTo(soffit.depthAt(pos.getX(i)), 5);
      expect([0, 0.6]).toContain(Math.round(pos.getY(i) * 10) / 10);
      expect(normal.getZ(i)).toBeGreaterThan(0);
      expect(normal.getY(i)).toBe(0);
    }
    // Là où le bord avance vers la droite, la retombée regarde un peu vers la gauche.
    const rising = Array.from({ length: pos.count }, (_, i) => i).find((i) => pos.getX(i) > -3 && pos.getX(i) < -2)!;
    expect(normal.getX(rising)).toBeLessThan(0);
  });

  it('les spots encastrés restent sous le faux plafond, à l’écart du mur et du bord', () => {
    const spots = soffitSpots(soffit);
    expect(spots.length).toBeGreaterThan(8);
    for (const [x, distance] of spots) {
      expect(Math.abs(x)).toBeLessThan(soffit.length / 2);
      expect(distance).toBeGreaterThanOrEqual(0.45);
      expect(distance).toBeLessThanOrEqual(soffit.depthAt(x) - 0.45 + 1e-9);
    }
    // Plus serrés, ils sont plus nombreux ; à 0, il n'y en a pas ; une avancée trop étroite n'en reçoit pas.
    expect(soffitSpots(built({ wall: 'east', depth: [1.2, 3, 1.6], spots: 0.8 })).length).toBeGreaterThan(spots.length);
    expect(soffitSpots(built({ wall: 'east', depth: [1.2, 3, 1.6], spots: 0 }))).toEqual([]);
    expect(soffitSpots(built({ wall: 'east', depth: 0.6 }))).toEqual([]);
  });

  it('chaque spot est un disque à sa place', () => {
    const geometry = discs([[1, 2], [3, 4]], 0.05, 12);
    expect(geometry.getAttribute('position').count).toBe(2 * 13);
    expect(geometry.getIndex()!.count).toBe(2 * 12 * 3);
    const b = box(geometry);
    expect(b.min.x).toBeCloseTo(0.95, 6);
    expect(b.max.y).toBeCloseTo(4.05, 2);
  });
});
