import * as THREE from 'three';

/**
 * Forme d'une pièce de monnaie, déduite de sa photo.
 *
 * Une monnaie frappée au marteau n'est jamais un disque parfait : son flan déborde, son bord est entaillé.
 * Quand la photo d'une face est détourée (transparente autour du métal), on lit son contour sur cette
 * transparence, et la pièce prend sa vraie silhouette. Sa tranche relie alors le contour de l'avers à celui
 * du revers, avec un bord arrondi. Sans transparence, la pièce garde un contour régulier : disque ou carré.
 */

/** Nombre de points d'un contour : pair, et multiple de 8 pour qu'un carré garde ses quatre coins. */
export const OUTLINE_POINTS = 128;
/** Segments de l'arrondi de la tranche, de chaque côté. */
const BEVEL_STEPS = 3;
/** Écart toléré entre le contour de l'avers et celui du revers, en épaisseurs de pièce : la pente de la tranche. */
const LEAN = 0.5;

/**
 * Contour d'une pièce, lu sur la transparence de sa photo (pixels RVBA d'une image carrée de `size` points) :
 * pour chaque direction autour du centre, la distance du bord du métal, où 1 est le demi-côté de l'image.
 * Les directions tournent dans le sens inverse des aiguilles d'une montre, à partir de la droite.
 * Renvoie null pour une photo sans transparence, ou quand une direction ne rencontre aucun métal.
 */
export function outlineFromAlpha(pixels: ArrayLike<number>, size: number, count = OUTLINE_POINTS): Float32Array | null {
  let clear = 0;
  for (let i = 3; i < size * size * 4; i += 4) if (pixels[i] < 128) clear += 1;
  if (clear < size * size * 0.01) return null;

  const centre = (size - 1) / 2;
  const half = size / 2;
  const raw = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    const angle = (k / count) * Math.PI * 2;
    const dx = Math.cos(angle);
    const dy = -Math.sin(angle); // l'image a son axe vertical vers le bas
    // Du coin de l'image vers le centre : le premier point opaque est le bord du métal.
    for (let rho = half * Math.SQRT2; rho > 0; rho -= 0.5) {
      const x = Math.round(centre + rho * dx);
      const y = Math.round(centre + rho * dy);
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      if (pixels[(y * size + x) * 4 + 3] >= 128) {
        raw[k] = rho / half;
        break;
      }
    }
    if (raw[k] === 0) return null;
  }
  // Léger lissage en tournant : le contour ne garde pas l'escalier des pixels.
  const out = new Float32Array(count);
  for (let k = 0; k < count; k++) out[k] = (raw[(k + count - 1) % count] + 2 * raw[k] + raw[(k + 1) % count]) / 4;
  return out;
}

/** Contour régulier : un disque, ou un carré de même largeur. */
export function regularOutline(square: boolean, count = OUTLINE_POINTS): Float32Array {
  const out = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    const angle = (k / count) * Math.PI * 2;
    out[k] = square ? 1 / Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))) : 1;
  }
  return out;
}

/** Le même contour vu de l'autre côté de la pièce : la droite et la gauche échangées. */
export function mirrorOutline(outline: Float32Array): Float32Array {
  const count = outline.length;
  const out = new Float32Array(count);
  for (let k = 0; k < count; k++) out[k] = outline[(count / 2 - k + count) % count];
  return out;
}

/** Teinte moyenne du métal d'une photo détourée (ses pixels opaques), de 0 à 1 par composante ; null si rien n'est opaque. */
export function metalTint(pixels: ArrayLike<number>, count: number): [number, number, number] | null {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < count; i++) {
    if (pixels[i * 4 + 3] < 128) continue;
    r += pixels[i * 4];
    g += pixels[i * 4 + 1];
    b += pixels[i * 4 + 2];
    n += 1;
  }
  return n ? [r / n / 255, g / n / 255, b / n / 255] : null;
}

export interface CoinGeometry {
  /** La face exposée : elle regarde vers +z et porte toute la photo de l'avers. */
  face: THREE.BufferGeometry;
  /** L'autre face : elle regarde vers -z et porte toute la photo du revers, lisible quand on retourne la pièce. */
  back: THREE.BufferGeometry;
  /** La tranche, au bord arrondi des deux côtés. */
  rim: THREE.BufferGeometry;
}

/**
 * Volume d'une pièce de rayon `radius` (le demi-côté de sa photo) et d'épaisseur `thickness`.
 * `front` et `back` : le contour de chaque face, tel que sa photo le montre (voir `outlineFromAlpha`).
 * Chaque photo garde ses proportions : là où le contour retenu la dépasse, elle laisse voir sa marge.
 * La pièce occupe l'épaisseur de z = -thickness à z = 0.
 */
export function coinGeometry(front: Float32Array, back: Float32Array, radius: number, thickness: number): CoinGeometry {
  const count = front.length;
  // Le contour du revers, vu du côté de l'avers. Les deux photos ne se superposent jamais tout à fait (prises à part,
  // rarement dans le même axe) : la tranche penche de l'une à l'autre, mais d'une demi-épaisseur au plus. Au-delà,
  // la face la plus courte garde une marge de métal nu, comme un flan plus large que son coin.
  const lean = (LEAN * thickness) / radius;
  const behind = mirrorOutline(back).map((r, k) => Math.min(front[k] + lean, Math.max(front[k] - lean, r)));
  const bevel = Math.min(thickness * 0.3, radius * 0.04);
  const cos = Float32Array.from({ length: count }, (_, k) => Math.cos((k / count) * Math.PI * 2));
  const sin = Float32Array.from({ length: count }, (_, k) => Math.sin((k / count) * Math.PI * 2));

  /** Une face : un éventail autour du centre. La photo entière tient dans le contour rentré de l'arrondi. */
  const cap = (outline: Float32Array, z: number, facing: 1 | -1) => {
    const positions = [0, 0, z];
    const uvs = [0.5, 0.5];
    const normals = [0, 0, facing];
    const indices: number[] = [];
    for (let k = 0; k < count; k++) {
      const reach = radius * outline[k] - bevel;
      positions.push(reach * cos[k], reach * sin[k], z);
      // Le revers se lit de l'autre côté : sa photo est posée en miroir.
      uvs.push(0.5 + (facing * outline[k] * cos[k]) / 2, 0.5 + (outline[k] * sin[k]) / 2);
      normals.push(0, 0, facing);
      const next = ((k + 1) % count) + 1;
      if (facing === 1) indices.push(0, k + 1, next);
      else indices.push(0, next, k + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setIndex(indices);
    return geometry;
  };

  // La tranche : des anneaux, du bord de l'avers à celui du revers, en passant par un quart de rond de chaque côté.
  const rings: { outline: Float32Array; inset: number; z: number }[] = [];
  for (let s = 0; s <= BEVEL_STEPS; s++) {
    const phi = (s / BEVEL_STEPS) * (Math.PI / 2);
    rings.push({ outline: front, inset: bevel * (1 - Math.sin(phi)), z: -bevel * (1 - Math.cos(phi)) });
  }
  for (let s = BEVEL_STEPS; s >= 0; s--) {
    const phi = (s / BEVEL_STEPS) * (Math.PI / 2);
    rings.push({ outline: behind, inset: bevel * (1 - Math.sin(phi)), z: -thickness + bevel * (1 - Math.cos(phi)) });
  }
  const positions: number[] = [];
  const indices: number[] = [];
  for (const ring of rings) {
    for (let k = 0; k < count; k++) {
      const reach = radius * ring.outline[k] - ring.inset;
      positions.push(reach * cos[k], reach * sin[k], ring.z);
    }
  }
  for (let r = 0; r < rings.length - 1; r++) {
    for (let k = 0; k < count; k++) {
      const a = r * count + k;
      const b = r * count + ((k + 1) % count);
      const c = a + count;
      const d = b + count;
      indices.push(a, c, b, b, c, d);
    }
  }
  const rim = new THREE.BufferGeometry();
  rim.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  rim.setIndex(indices);
  rim.computeVertexNormals();

  return { face: cap(front, 0, 1), back: cap(behind, -thickness, -1), rim };
}

/**
 * Lit la photo d'une face dans le navigateur : son contour et la teinte de son métal.
 * Les deux sont nuls pour une photo sans transparence.
 */
export function readCoinPhoto(image: CanvasImageSource, size = 256): { outline: Float32Array | null; tint: [number, number, number] | null } {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);
  const outline = outlineFromAlpha(data, size);
  return { outline, tint: outline ? metalTint(data, size * size) : null };
}
