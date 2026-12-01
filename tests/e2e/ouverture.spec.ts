import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openMuseum } from './helpers';

/** Le musée de test, avec un plan d'ouverture : la caméra descend et avance dans le hall, vers son mur du fond. */
const withOpening = () => {
  const museum = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/museum.json', import.meta.url)), 'utf8'));
  museum.welcome = {
    room: 'hall',
    camera: [
      { position: [0, 2.2, 3.6], look: [0, 1.8, -4], fov: 45 },
      { position: [0, 1.9, 0.5], look: [0, 1.7, -4], seconds: 6 },
    ],
  };
  return museum;
};
const camera = (page: Page) =>
  page.evaluate(() => {
    const m = (window as any).__museum;
    const c = m.camera;
    return { x: c.position.x as number, y: c.position.y as number, z: c.position.z as number, fov: c.fov as number, yaw: m.controls.yaw as number };
  });
const flying = (page: Page) => page.evaluate(() => (window as any).__museum.flying() as boolean);
/** Petit film de mire, servi pour le film d'ouverture du musée de test (ou une erreur 404, pour un film introuvable). */
const film = readFileSync(fileURLToPath(new URL('../fixtures/film.mp4', import.meta.url)));
const serveFilm = (page: Page, missing = false) =>
  page.route('**/museums/fixture/videos/**', (route) => (missing ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: 'video/mp4', body: film })));
const withFilm = () => {
  const museum = withOpening();
  museum.welcome.video = { src: 'videos/film.mp4' };
  return museum;
};

test('derrière l’accueil, la caméra suit le plan d’ouverture, puis rejoint le départ quand on entre', async ({ page }) => {
  const errors = await openMuseum(page, { welcome: true, museum: withOpening() });
  // Elle part du premier plan : plus haut que les yeux du visiteur, avec un champ resserré, comme au cinéma.
  const opening = await camera(page);
  expect(opening.y).toBeGreaterThan(1.9);
  expect(opening.fov).toBeLessThan(60);
  // Puis elle avance vers le second plan.
  await expect.poll(async () => (await camera(page)).z, { timeout: 20_000 }).toBeLessThan(3);
  await expect(page.locator('#bar')).toBeHidden();

  // En entrant, elle glisse jusqu'au point de départ ; l'interface attend son arrivée.
  await page.locator('.welcome-enter').click();
  expect(await flying(page)).toBe(true);
  await expect(page.locator('#bar')).toBeHidden();
  await expect(page.locator('#welcome')).toHaveCount(0);
  await expect.poll(() => flying(page), { timeout: 20_000 }).toBe(false);
  await expect(page.locator('#bar')).toBeVisible();
  const start = await camera(page);
  expect(start.x).toBeCloseTo(0, 5);
  expect(start.z).toBeCloseTo(2.5, 5);
  expect(start.y).toBeCloseTo(1.6, 5);
  expect(start.yaw).toBeCloseTo(0, 5);
  // La visite retrouve son propre champ.
  expect(start.fov).toBe(68);
  expect(errors).toEqual([]);
});

test('toucher la visite pendant le trajet d’entrée y fait arriver aussitôt', async ({ page }) => {
  const errors = await openMuseum(page, { welcome: true, museum: withOpening() });
  await page.locator('.welcome-enter').click();
  expect(await flying(page)).toBe(true);
  await page.keyboard.press('Shift');
  expect(await flying(page)).toBe(false);
  const start = await camera(page);
  expect(start.z).toBeCloseTo(2.5, 5);
  expect(start.y).toBeCloseTo(1.6, 5);
  await expect(page.locator('#bar')).toBeVisible();
  expect(errors).toEqual([]);
});

test('qui a demandé moins d’animations voit le dernier plan, immobile, et entre sans trajet', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openMuseum(page, { welcome: true, museum: withOpening() });
  const still = await camera(page);
  expect(still.z).toBeCloseTo(0.5, 5);
  expect(still.y).toBeCloseTo(1.9, 5);
  await page.waitForTimeout(1000);
  expect(await camera(page)).toEqual(still);
  await page.locator('.welcome-enter').click();
  expect(await flying(page)).toBe(false);
  const start = await camera(page);
  expect(start.z).toBeCloseTo(2.5, 5);
  expect(start.y).toBeCloseTo(1.6, 5);
});

const video = (page: Page) =>
  page.evaluate(() => {
    const v = document.querySelector<HTMLVideoElement>('#welcome-film video');
    return v ? { paused: v.paused, muted: v.muted, time: v.currentTime } : null;
  });
/** Un vrai fichier MP3 sert de musique de salle : celui de la fontaine. */
const mp3 = readFileSync(fileURLToPath(new URL('../../public/sons/fontaine.mp3', import.meta.url)));

test('un bouton lance le film d’ouverture, avec le son ; puis il se fond dans l’accueil, et la caméra part', async ({ page }) => {
  await serveFilm(page);
  const museum = withFilm();
  museum.rooms.find((r: { id: string }) => r.id === 'hall').music = { src: 'audio/musique.mp3' };
  await page.route('**/museums/fixture/audio/musique.mp3', (route) => route.fulfill({ contentType: 'audio/mpeg', body: mp3 }));
  const errors = await openMuseum(page, { welcome: true, museum });
  const music = () => page.evaluate(() => (window as any).__museum.ambiance.state.musicGain as number);
  // Avant le clic, le film attend, comme l'accueil et la caméra.
  await expect(page.locator('.welcome-film-go')).toBeFocused();
  await expect(page.locator('.welcome-card')).toBeHidden();
  expect(await video(page)).toMatchObject({ paused: true, time: 0 });
  expect((await camera(page)).z).toBeCloseTo(3.6, 5);

  // Le clic lance le film, avec le son ; la musique de la salle attend la fin du film.
  await page.locator('.welcome-film-go').click();
  await expect.poll(async () => (await video(page))?.time ?? 0).toBeGreaterThan(0);
  expect(await video(page)).toMatchObject({ paused: false, muted: false });
  expect(await music(page)).toBe(0);
  expect((await camera(page)).z).toBeCloseTo(3.6, 5);

  // Le film fini, il s'efface, l'accueil apparaît, la musique revient et la caméra avance.
  await expect(page.locator('#welcome-film')).toHaveCount(0);
  await expect(page.locator('.welcome-card')).toBeVisible();
  await expect(page.locator('.welcome-enter')).toBeFocused();
  expect(await music(page)).toBeGreaterThan(0);
  await expect.poll(async () => (await camera(page)).z, { timeout: 20_000 }).toBeLessThan(3.4);
  expect(errors).toEqual([]);
});

test('le film d’ouverture se passe, avant ou pendant, et cède la place s’il ne peut pas être lu', async ({ page }) => {
  await serveFilm(page);
  await openMuseum(page, { welcome: true, museum: withFilm() });
  // Avant le clic : « Passer l'introduction » mène à l'accueil.
  await page.locator('.welcome-skip').click();
  await expect(page.locator('#welcome-film')).toHaveCount(0);
  await expect(page.locator('.welcome-card')).toBeVisible();

  // Pendant le film : un clic sur l'image le passe.
  await openMuseum(page, { welcome: true, museum: withFilm() });
  await page.locator('.welcome-film-go').click();
  await expect.poll(async () => (await video(page))?.time ?? 0).toBeGreaterThan(0);
  await page.mouse.click(200, 200);
  await expect(page.locator('#welcome-film')).toHaveCount(0);
  await expect(page.locator('.welcome-card')).toBeVisible();

  // Film introuvable : l'accueil s'affiche quand même, sans bouton à cliquer.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await serveFilm(page, true);
  await openMuseum(page, { welcome: true, museum: withFilm() });
  await expect(page.locator('#welcome-film')).toHaveCount(0, { timeout: 6_000 });
  await expect(page.locator('.welcome-card')).toBeVisible();
});

test('qui a demandé moins d’animations n’a pas de film d’ouverture', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveFilm(page);
  await openMuseum(page, { welcome: true, museum: withFilm() });
  await expect(page.locator('.welcome-card')).toBeVisible();
  await expect(page.locator('#welcome-film')).toHaveCount(0);
});

