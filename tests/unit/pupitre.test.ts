import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LECTERN, lecternPlace, lecternReach, lecternSight, lecternWedge } from '../../src/engine/pupitre';

describe('cartel en pupitre', () => {
  it('se pose sous l’arête d’un socle haut, incliné vers le visiteur, sans dépasser du socle', () => {
    const place = lecternPlace(0.9, 0.6);
    expect(place.floor).toBe(false);
    expect(place.width).toBe(LECTERN.width);
    expect(place.top).toBeCloseTo(0.885, 5);
    // Le bord bas avance vers le visiteur et descend : la tablette fait face à un regard plongeant.
    expect(place.edgeOut).toBeCloseTo(LECTERN.length * Math.cos(LECTERN.slope), 5);
    expect(place.edgeY).toBeCloseTo(0.885 - LECTERN.length * Math.sin(LECTERN.slope), 5);
    expect(place.start).toBe(0);
    // Sur un socle étroit, elle rétrécit en gardant ses proportions.
    const narrow = lecternPlace(0.9, 0.4);
    expect(narrow.width).toBeCloseTo(0.34, 5);
    expect(narrow.length / narrow.width).toBeCloseTo(LECTERN.length / LECTERN.width, 5);
  });

  it('descend sous un objet qui déborde du socle, pour ne pas être cachée par lui', () => {
    expect(lecternPlace(0.9, 0.6, 0.1).top).toBeCloseTo(0.785, 5);
    // Jamais de plus de 20 cm ; un objet en retrait du bord ne change rien.
    expect(lecternPlace(0.9, 0.6, 0.5).top).toBeCloseTo(0.685, 5);
    expect(lecternPlace(0.9, 0.6, -0.1).top).toBeCloseTo(0.885, 5);
  });

  it('se pose au sol devant un socle bas, plus couchée, juste devant l’objet', () => {
    const place = lecternPlace(0.1, 1.3, 0.3);
    expect(place.floor).toBe(true);
    expect(place.top).toBeCloseTo(LECTERN.floorTop, 5);
    expect(place.slope).toBe(LECTERN.floorSlope);
    expect(place.start).toBeCloseTo(0.33, 5);
    expect(place.edgeY).toBeGreaterThan(0.1);
  });

  it('sa console est un volume fermé, aux faces tournées vers l’extérieur', () => {
    for (const place of [lecternPlace(0.9, 0.6), lecternPlace(0.1, 1.3, 0.3)]) {
      const position = lecternWedge(place).attributes.position;
      const centre = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) centre.add(new THREE.Vector3().fromBufferAttribute(position, i));
      centre.divideScalar(position.count);
      for (let i = 0; i < position.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, i + k));
        const normal = b.clone().sub(a).cross(c.clone().sub(a));
        const middle = a.clone().add(b).add(c).divideScalar(3);
        expect(normal.dot(middle.sub(centre))).toBeGreaterThan(0);
      }
    }
  });

  it('le regard vise entre le haut de l’objet et le bas du cartel', () => {
    const sight = { top: 1.06, bottom: 0.75, out: 0.43 };
    const { pitch, half } = lecternSight(sight, 0.9, 1.6);
    const up = Math.atan2(1.06 - 1.6, 0.9);
    const down = Math.atan2(0.75 - 1.6, 0.9 - 0.43);
    expect(pitch).toBeCloseTo((up + down) / 2, 10);
    expect(half).toBeCloseTo((up - down) / 2, 10);
    expect(pitch).toBeLessThan(up);
    expect(pitch).toBeGreaterThan(down);
  });

  it('le visiteur recule jusqu’à voir ensemble l’objet et son cartel', () => {
    const sight = { top: 1.06, bottom: 0.75, out: 0.43 };
    // Un écran généreux : pas besoin de reculer.
    expect(lecternReach(sight, 0.6, 0.75)).toBe(0.75);
    // Un écran étroit en hauteur : on recule, et de là les deux tiennent.
    const far = lecternReach(sight, 0.2, 0.75);
    expect(far).toBeGreaterThan(0.9);
    expect(Math.tan(lecternSight(sight, far).half)).toBeLessThanOrEqual(0.2);
    expect(Math.tan(lecternSight(sight, far - 0.05).half)).toBeGreaterThan(0.2);
  });
});
