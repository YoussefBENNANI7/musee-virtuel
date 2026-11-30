import { describe, expect, it } from 'vitest';
import { coinGeometry, metalTint, mirrorOutline, outlineFromAlpha, regularOutline, OUTLINE_POINTS } from '../../src/engine/monnaie';

/** Image carrée RVBA : opaque là où `inside` le dit, transparente ailleurs. Coordonnées de -1 à 1, l'axe vertical vers le haut. */
function photo(size: number, inside: (x: number, y: number) => boolean, color: [number, number, number] = [200, 160, 60]) {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const x = ((col + 0.5) / size) * 2 - 1;
      const y = 1 - ((row + 0.5) / size) * 2;
      if (inside(x, y)) pixels.set([...color, 255], (row * size + col) * 4);
    }
  }
  return pixels;
}
const at = (outline: Float32Array, degrees: number) => outline[Math.round((degrees / 360) * outline.length) % outline.length];

describe('forme d’une pièce, lue sur sa photo', () => {
  it('une photo sans transparence ne donne pas de contour', () => {
    expect(outlineFromAlpha(photo(64, () => true), 64)).toBeNull();
    // Une photo entièrement transparente non plus, ni une photo où le métal manque dans une direction.
    expect(outlineFromAlpha(photo(64, () => false), 64)).toBeNull();
    expect(outlineFromAlpha(photo(64, (x) => x > 0.2), 64)).toBeNull();
  });

  it('un disque détouré donne un contour rond, de son rayon', () => {
    const outline = outlineFromAlpha(photo(128, (x, y) => Math.hypot(x, y) <= 0.8), 128)!;
    expect(outline).toHaveLength(OUTLINE_POINTS);
    for (const r of outline) expect(r).toBeCloseTo(0.8, 1);
  });

  it('une pièce irrégulière garde ses écarts, du bon côté', () => {
    // Un flan large à droite, court en haut : la droite de l'image est la direction 0°, le haut 90°.
    const outline = outlineFromAlpha(photo(128, (x, y) => (x > 0 ? x <= 0.95 && Math.abs(y) <= 0.5 : Math.hypot(x, y) <= 0.5)), 128)!;
    expect(at(outline, 0)).toBeCloseTo(0.95, 1);
    expect(at(outline, 90)).toBeCloseTo(0.5, 1);
    expect(at(outline, 180)).toBeCloseTo(0.5, 1);
    // Vu de l'autre côté, la droite et la gauche s'échangent, pas le haut et le bas.
    const mirror = mirrorOutline(outline);
    expect(at(mirror, 180)).toBeCloseTo(0.95, 1);
    expect(at(mirror, 0)).toBeCloseTo(0.5, 1);
    expect(at(mirror, 90)).toBeCloseTo(at(outline, 90), 5);
    expect([...mirrorOutline(mirror)]).toEqual([...outline]);
  });

  it('le contour régulier est un disque, ou un carré de même largeur', () => {
    for (const r of regularOutline(false)) expect(r).toBe(1);
    const square = regularOutline(true);
    expect(at(square, 0)).toBeCloseTo(1, 5);
    expect(at(square, 90)).toBeCloseTo(1, 5);
    expect(at(square, 45)).toBeCloseTo(Math.SQRT2, 5);
  });

  it('la teinte du métal ne compte que les pixels opaques', () => {
    const pixels = photo(16, (x) => x > 0, [100, 50, 25]);
    const tint = metalTint(pixels, 16 * 16)!;
    expect(tint[0]).toBeCloseTo(100 / 255, 5);
    expect(tint[1]).toBeCloseTo(50 / 255, 5);
    expect(tint[2]).toBeCloseTo(25 / 255, 5);
    expect(metalTint(new Uint8ClampedArray(16), 4)).toBeNull();
  });
});

describe('volume d’une pièce', () => {
  const radius = 0.01;
  const thickness = 0.001;
  const box = (geometry: { computeBoundingBox(): void; boundingBox: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | null }) => {
    geometry.computeBoundingBox();
    return geometry.boundingBox!;
  };

  it('un disque tient dans son rayon et dans son épaisseur', () => {
    const round = regularOutline(false);
    const { face, back, rim } = coinGeometry(round, round, radius, thickness);
    const all = box(rim);
    expect(all.max.x).toBeCloseTo(radius, 5);
    expect(all.min.x).toBeCloseTo(-radius, 5);
    expect(all.max.z).toBeCloseTo(0, 6);
    expect(all.min.z).toBeCloseTo(-thickness, 6);
    // Les faces sont rentrées de l'arrondi de la tranche, l'une devant, l'autre derrière.
    expect(box(face).max.x).toBeLessThan(radius);
    expect(box(face).max.x).toBeGreaterThan(radius * 0.95);
    expect(box(face).min.z).toBe(0);
    expect(box(back).max.z).toBeCloseTo(-thickness, 6);
  });

  it('chaque face porte toute sa photo, et regarde de son côté', () => {
    const round = regularOutline(false);
    const { face, back } = coinGeometry(round, round, radius, thickness);
    for (const cap of [face, back]) {
      const uv = cap.getAttribute('uv');
      let min = 1;
      let max = 0;
      for (let i = 0; i < uv.count; i++) {
        min = Math.min(min, uv.getX(i), uv.getY(i));
        max = Math.max(max, uv.getX(i), uv.getY(i));
      }
      expect(min).toBeCloseTo(0, 5);
      expect(max).toBeCloseTo(1, 5);
    }
    expect(face.getAttribute('normal').getZ(1)).toBe(1);
    expect(back.getAttribute('normal').getZ(1)).toBe(-1);
    // Le point le plus à droite de l'avers montre la droite de sa photo ; au revers, lu de l'autre côté, sa gauche.
    expect(face.getAttribute('position').getX(1)).toBeGreaterThan(0);
    expect(face.getAttribute('uv').getX(1)).toBeCloseTo(1, 5);
    expect(back.getAttribute('position').getX(1)).toBeGreaterThan(0);
    expect(back.getAttribute('uv').getX(1)).toBeCloseTo(0, 5);
  });

  it('la tranche relie le contour de l’avers à celui du revers', () => {
    // L'avers déborde à droite ; la photo du revers, prise de l'autre côté, montre ce débord à gauche.
    const front = regularOutline(false);
    front[0] = 1.2;
    const { face, back, rim } = coinGeometry(front, mirrorOutline(front), radius, thickness);
    expect(box(face).max.x).toBeGreaterThan(radius * 1.1);
    expect(box(back).max.x).toBeCloseTo(box(face).max.x, 6);
    expect(box(rim).max.x).toBeCloseTo(radius * 1.2, 6);
    // Un revers un peu plus étroit que l'avers : la tranche va de l'un à l'autre, sans marche.
    const narrow = coinGeometry(regularOutline(false), regularOutline(false).fill(0.97), radius, thickness);
    expect(box(narrow.back).max.x).toBeCloseTo(box(narrow.face).max.x - radius * 0.03, 6);
    expect(box(narrow.rim).max.x).toBeCloseTo(radius, 6);
    // Beaucoup plus étroit (photos mal superposées) : la tranche ne penche pas de plus d'une demi-épaisseur.
    const apart = coinGeometry(regularOutline(false), regularOutline(false).fill(0.7), radius, thickness);
    expect(box(apart.back).max.x).toBeCloseTo(box(apart.face).max.x - thickness / 2, 6);
    // La tranche regarde vers l'extérieur.
    const normal = rim.getAttribute('normal');
    const position = rim.getAttribute('position');
    const middle = Math.floor(position.count / 2);
    expect(normal.getX(middle) * position.getX(middle) + normal.getY(middle) * position.getY(middle)).toBeGreaterThan(0);
  });
});
