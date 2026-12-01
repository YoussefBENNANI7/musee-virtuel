import { describe, expect, it } from 'vitest';
import { FLIGHT, SHOT_SECONDS, WELCOME_FOV, filmOf, fitFov, flightSeconds, lookAt, mix, nearestAngle, openingOf, openingPose, smooth, type Pose } from '../../src/engine/ouverture';
import type { MuseumConfig } from '../../src/engine/types';

const pose = (x: number, y: number, z: number, yaw = 0, pitch = 0, fov = 50): Pose => ({ x, y, z, yaw, pitch, fov });
/** Un musée réduit à ce dont l'ouverture a besoin : une salle décentrée, et le plan de sa caméra. */
const museum = (welcome: MuseumConfig['welcome']) => ({ welcome, rooms: [{ id: 'galerie', position: [10, 20] }] }) as unknown as MuseumConfig;

describe('allure de la caméra', () => {
  it('part doucement, file, puis se pose, sans jamais revenir en arrière', () => {
    expect(smooth(0)).toBe(0);
    expect(smooth(1)).toBe(1);
    expect(smooth(0.5)).toBeCloseTo(0.5, 10);
    expect(smooth(-1)).toBe(0);
    expect(smooth(2)).toBe(1);
    // Au départ et à l'arrivée, elle avance à peine.
    expect(smooth(0.05)).toBeLessThan(0.002);
    expect(1 - smooth(0.95)).toBeLessThan(0.002);
    for (let t = 0; t < 1; t += 0.05) expect(smooth(t + 0.05)).toBeGreaterThanOrEqual(smooth(t));
  });

  it('tourne par le plus court chemin', () => {
    expect(nearestAngle(0, 2 * Math.PI - 0.1)).toBeCloseTo(-0.1, 10);
    expect(nearestAngle(3, -3)).toBeCloseTo(2 * Math.PI - 3, 10);
    expect(nearestAngle(0.2, 0.5)).toBeCloseTo(0.5, 10);
  });

  it('regarde vers le point visé', () => {
    // Le regard de la caméra part vers -z quand ses angles sont nuls.
    const ahead = lookAt([0, 1.6, 0], [0, 1.6, -5], 50);
    expect(ahead.yaw).toBeCloseTo(0, 10);
    expect(ahead).toMatchObject({ pitch: 0, fov: 50 });
    expect(lookAt([0, 1.6, 0], [5, 1.6, 0], 50).yaw).toBeCloseTo(-Math.PI / 2, 10);
    expect(lookAt([0, 1.6, 0], [0, 6.6, -5], 50).pitch).toBeCloseTo(Math.PI / 4, 10);
  });

  it('va d’une pose à l’autre en ligne droite, sans faire de tour sur elle-même', () => {
    const a = pose(0, 2, 0, 3, 0.2, 40);
    const b = pose(4, 1.6, -2, -3, 0, 68);
    expect(mix(a, b, 0)).toEqual(a);
    const end = mix(a, b, 1);
    expect(end).toMatchObject({ x: 4, y: 1.6, z: -2, pitch: 0, fov: 68 });
    // -3 radians, vu depuis 3 : le plus court est de continuer jusqu'à 2π - 3.
    expect(end.yaw).toBeCloseTo(2 * Math.PI - 3, 10);
    expect(mix(a, b, 0.5)).toMatchObject({ x: 2, z: -1, fov: 54 });
  });
});

describe('plan d’ouverture', () => {
  it('n’existe que si le musée en donne un, dans une salle connue', () => {
    expect(openingOf(museum(undefined))).toBeNull();
    expect(openingOf(museum({ room: 'ailleurs', camera: [{ position: [0, 2, 0], look: [0, 2, -5] }] }))).toBeNull();
    expect(openingOf(museum({ room: 'galerie', camera: [] }))).toBeNull();
    // Un film seul, sans plans : la caméra n'a pas d'ouverture à suivre.
    expect(openingOf(museum({ video: { src: 'videos/intro.mp4' } }))).toBeNull();
  });

  it('se place depuis le centre de sa salle, et enchaîne les plans à leur durée', () => {
    const opening = openingOf(
      museum({
        room: 'galerie',
        camera: [
          { position: [0, 2, 3], look: [0, 2, -5], fov: 40 },
          { position: [0, 1.8, 0], look: [0, 1.8, -5], seconds: 10 },
          { position: [1, 1.8, -1], look: [1, 1.8, -5] },
        ],
      }),
    )!;
    expect(opening.poses[0]).toMatchObject({ x: 10, y: 2, z: 23, pitch: 0, fov: 40 });
    expect(opening.poses[0].yaw).toBeCloseTo(0, 10);
    expect(opening.poses[1]).toMatchObject({ x: 10, z: 20, fov: WELCOME_FOV });
    expect(opening.times).toEqual([0, 10, 10 + SHOT_SECONDS]);
    expect(opening.duration).toBe(10 + SHOT_SECONDS);
  });

  it('part du premier plan, avance sans à-coup, puis se tient sur le dernier', () => {
    const opening = openingOf(
      museum({
        room: 'galerie',
        camera: [
          { position: [0, 2, 3], look: [0, 2, -5] },
          { position: [0, 2, 1], look: [0, 2, -5], seconds: 10 },
          { position: [0, 2, -1], look: [0, 2, -5], seconds: 10 },
        ],
      }),
    )!;
    expect(openingPose(opening, 0)).toMatchObject({ x: 10, z: 23 });
    let last = 23;
    for (let t = 0.5; t <= 20; t += 0.5) {
      const z = openingPose(opening, t).z;
      expect(z).toBeLessThanOrEqual(last + 1e-9);
      // Jamais de bond : 4 m en 20 s, soit 0,1 m par demi-seconde en moyenne, et jamais le double.
      expect(last - z).toBeLessThan(0.2);
      last = z;
    }
    expect(openingPose(opening, 20).z).toBeCloseTo(19, 10);
    expect(openingPose(opening, 300)).toMatchObject({ x: 10, z: 19 });
  });

  it('avec un seul plan, la caméra reste immobile', () => {
    const opening = openingOf(museum({ room: 'galerie', camera: [{ position: [0, 2, 3], look: [0, 2, -5] }] }))!;
    expect(openingPose(opening, 0)).toEqual(openingPose(opening, 12));
  });

  it('ne fait jamais faire un tour complet à la caméra entre deux plans', () => {
    const opening = openingOf(
      museum({
        room: 'galerie',
        camera: [
          // Regard vers le sud-ouest (proche de -π), puis vers le sud-est (proche de +π) : un petit pas, pas un tour.
          { position: [0, 2, 0], look: [-0.2, 2, 5] },
          { position: [0, 2, 0], look: [0.2, 2, 5], seconds: 5 },
        ],
      }),
    )!;
    expect(Math.abs(opening.poses[1].yaw - opening.poses[0].yaw)).toBeLessThan(0.1);
  });
});

describe('entrée dans la visite', () => {
  it('le trajet vers le départ dure selon la distance, entre deux bornes', () => {
    expect(flightSeconds(pose(0, 1.6, 0), pose(0, 1.6, 0.5))).toBe(FLIGHT.min);
    expect(flightSeconds(pose(0, 1.6, 0), pose(0, 1.6, 9))).toBeCloseTo(9 / FLIGHT.speed, 10);
    expect(flightSeconds(pose(0, 1.6, 0), pose(0, 1.6, 40))).toBe(FLIGHT.max);
    // Un demi-tour sur place prend aussi son temps.
    expect(flightSeconds(pose(0, 1.6, 0, 0), pose(0, 1.6, 0, Math.PI))).toBeGreaterThan(4);
  });

  it('le champ d’un plan garde sa largeur d’un écran à l’autre, sans dépasser celui de la visite', () => {
    expect(fitFov(46, 1.6, 68)).toBeCloseTo(46, 10);
    // Sur un écran plus large, le champ vertical se resserre ; sur un téléphone, il s'élargit jusqu'à la limite.
    expect(fitFov(46, 16 / 9, 68)).toBeLessThan(46);
    expect(fitFov(46, 1.2, 68)).toBeGreaterThan(46);
    expect(fitFov(46, 390 / 844, 82)).toBe(82);
  });
});

describe('film d’ouverture', () => {
  const base = 'https://exemple.org/museums/test/';
  it('n’existe que si le musée en donne un', () => {
    expect(filmOf(museum(undefined), base, false)).toBeNull();
    expect(filmOf(museum({ room: 'galerie', camera: [{ position: [0, 2, 3], look: [0, 2, -5] }] }), base, false)).toBeNull();
  });

  it('se trouve dans le dossier du musée, en version légère sur un petit écran s’il en a une', () => {
    const film = museum({ video: { src: 'videos/intro.mp4', small: 'videos/intro-720.mp4' } });
    expect(filmOf(film, base, false)).toBe('https://exemple.org/museums/test/videos/intro.mp4');
    expect(filmOf(film, base, true)).toBe('https://exemple.org/museums/test/videos/intro-720.mp4');
    expect(filmOf(museum({ video: { src: 'videos/intro.mp4' } }), base, true)).toBe('https://exemple.org/museums/test/videos/intro.mp4');
  });
});
