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
