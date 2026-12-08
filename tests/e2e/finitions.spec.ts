import { expect, test } from '@playwright/test';
import { clickArtwork, openMuseum } from './helpers';

const finitions = (page: import('@playwright/test').Page) => page.evaluate(() => (window as any).__museum.finitions() as boolean);

/** Couleur moyenne d'un carré de l'image, lue sur une capture. */
async function colour(page: import('@playwright/test').Page, x: number, y: number) {
  const shot = await page.locator('#scene').screenshot();
  return page.evaluate(
    async ([data, x, y]) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      const d = ctx.getImageData(x as number, y as number, 24, 24).data;
      const sum = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += d[i + c];
      return sum.map((v) => v / (d.length / 4));
    },
    [shot.toString('base64'), x, y] as const,
  );
}

test('sans carte graphique, ou hors du niveau le plus élevé, l’image n’a pas de finitions', async ({ page }) => {
  await openMuseum(page);
  expect(await finitions(page)).toBe(false);
  // Les tests tournent sans carte graphique : même au niveau le plus élevé, les finitions restent coupées.
  await openMuseum(page, { query: '&q=high' });
  expect(await finitions(page)).toBe(false);
  await openMuseum(page, { query: '&q=high&finitions=0' });
  expect(await finitions(page)).toBe(false);
});

test('les finitions gardent les couleurs du musée, et l’examen d’une sculpture fonctionne avec elles', async ({ page }) => {
  // Un mur nu, au milieu de l'image : sa couleur ne doit presque pas changer.
  await openMuseum(page, { query: '&q=high&finitions=0' });
  await page.waitForTimeout(1500);
  const sans = await colour(page, 628, 180);

  const errors = await openMuseum(page, { query: '&q=high&finitions=1' });
  expect(await finitions(page)).toBe(true);
  await page.waitForTimeout(1500);
  const avec = await colour(page, 628, 180);
  for (let c = 0; c < 3; c++) expect(Math.abs(avec[c] - sans[c])).toBeLessThan(8);

  await clickArtwork(page, 'noeud-sans-fin', 3);
  await page.locator('#p-zoom').click();
  await expect(page.locator('#inspect')).toBeVisible();
  await page.waitForTimeout(800);
  expect(errors).toEqual([]);
});
