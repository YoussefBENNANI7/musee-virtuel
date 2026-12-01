import { describe, expect, it } from 'vitest';
import { PAGE, ceilingAbove, pageGeometry, pagePlaces } from '../../src/engine/pages';
import type { RoomConfig } from '../../src/engine/types';

describe('pages qui s’envolent', () => {
  it('montent en traînée en s’éloignant du livre, toujours au-dessus des têtes, et toujours de la même façon', () => {
    const places = pagePlaces(9);
    expect(places).toHaveLength(9);
    expect(pagePlaces(9)).toEqual(places);
    for (const p of places) expect(p.y).toBeGreaterThan(2);
    expect(places[8].y).toBeGreaterThan(places[0].y + 1.4);
    // Par défaut, le vent les emporte vers l'est (x croissant) ; vers le nord, z diminue.
    expect(places[8].x).toBeGreaterThan(places[0].x + 1.8);
    const north = pagePlaces(9, 0);
    expect(north[8].z).toBeLessThan(north[0].z - 1.8);
    expect(Math.abs(north[8].x)).toBeLessThan(1);
  });

  it('une feuille reste à plat d’un côté et se relève de l’autre, comme une page qu’on tourne', () => {
    const geometry = pageGeometry(0, Math.PI / 2);
    const pos = geometry.attributes.position;
    let left = 0;
    let right = 0;
    for (let k = 0; k < pos.count; k++) {
      if (pos.getX(k) < -0.2) left = Math.max(left, Math.abs(pos.getZ(k)));
      right = Math.max(right, pos.getZ(k));
    }
    expect(left).toBe(0);
    // La moitié relevée d'un quart de tour monte d'environ 2/π fois sa longueur.
    expect(right).toBeCloseTo((PAGE.width / 2) * (2 / Math.PI), 2);
    // Pliée de l'autre côté, c'est le bord gauche qui se relève.
    const mirrored = pageGeometry(0, Math.PI / 2, -1).attributes.position;
    let lifted = 0;
    for (let k = 0; k < mirrored.count; k++) if (mirrored.getX(k) < -0.05) lifted = Math.max(lifted, mirrored.getZ(k));
    expect(lifted).toBeGreaterThan(0.1);
  });

  it('le fil monte jusqu’au plafond, ou jusqu’à la coupole qui s’abaisse vers ses bords', () => {
    const flat = { position: [0, 0], size: [10, 5, 10] } as unknown as RoomConfig;
    expect(ceilingAbove(flat, { ceiling: { type: 'flat' } }, 1, 1)).toBe(5);
    const dome = { position: [0, 0], size: [14.6, 7.6, 14.6], rotunda: { wallHeight: 5 } } as unknown as RoomConfig;
    const centre = ceilingAbove(dome, { ceiling: { type: 'flat' } }, 0, 0);
    expect(centre).toBeGreaterThan(7);
    expect(ceilingAbove(dome, { ceiling: { type: 'flat' } }, 5, 0)).toBeLessThan(centre);
    expect(ceilingAbove(dome, { ceiling: { type: 'flat' } }, 5, 0)).toBeGreaterThan(5);
  });
});
