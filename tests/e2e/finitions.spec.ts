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

test('un point très vif reflété par le sol n’y laisse pas de carré lumineux, même avec les finitions', async ({ page }) => {
  // L'image du reflet n'a pas de correction des tons : l'éclat d'une lumière sur une surface lisse peut y valoir
  // des centaines de fois le blanc. Le flou du sol en faisait un carré quadrillé, que les finitions rendaient éclatant.
  const errors = await openMuseum(page, { query: '&q=high&finitions=1' });
  expect(await finitions(page)).toBe(true);
  expect(await page.evaluate(() => (window as any).__museum.reflections())).toBe(true);
  // Un point de 2 cm, 3 m devant le visiteur et 50 cm au-dessus du sol ; on regarde vers le sol, où il se reflète.
  const look = (pitch: number) => page.evaluate((pitch) => ((window as any).__museum.controls.pitch = pitch), pitch);
  const place = () =>
    page.evaluate(() => {
      const m = (window as any).__museum;
      m.camera.updateMatrixWorld();
      const eye = m.camera.getWorldPosition(m.camera.position.clone());
      const ahead = m.camera.getWorldDirection(m.camera.position.clone()).setY(0).normalize();
      const point = eye.clone().addScaledVector(ahead, 3).setY(0.5);
      const mirror = point.clone().setY(-0.5 + 2 * 0.006).project(m.camera);
      const canvas = m.renderer.domElement;
      return { point: [point.x, point.y, point.z], x: ((mirror.x + 1) / 2) * canvas.clientWidth, y: ((1 - mirror.y) / 2) * canvas.clientHeight, w: canvas.clientWidth as number, h: canvas.clientHeight as number };
    });
  await look(-0.4);
  await page.waitForTimeout(500);
  const at = await place();
  // Le reflet du point tombe dans l'image, loin de ses bords.
  expect(at.x).toBeGreaterThan(40);
  expect(at.x).toBeLessThan(at.w - 40);
  expect(at.y).toBeGreaterThan(40);
  expect(at.y).toBeLessThan(at.h - 40);
  await page.waitForTimeout(1500);
  const before = await colour(page, Math.round(at.x) - 12, Math.round(at.y) - 12);
  await page.evaluate((p) => {
    const m = (window as any).__museum;
    const scene = m.world.group.parent;
    let box: any = null;
    let basic: any = null;
    scene.traverse((o: any) => {
      if (!box && o.isMesh && o.geometry.type === 'BoxGeometry') box = o;
      if (!basic && o.isMesh && o.material.type === 'MeshBasicMaterial') basic = o.material;
    });
    const material = new basic.constructor();
    material.color.setRGB(3000, 3000, 3000);
    const cube = new box.constructor(new box.geometry.constructor(0.02, 0.02, 0.02), material);
    cube.position.set(p[0], p[1], p[2]);
    scene.add(cube);
  }, at.point);
  // Le regard bouge d'un rien : la scène est redessinée, avec le point.
  await look(-0.4001);
  await page.waitForTimeout(500);
  const again = await place();
  expect(Math.abs(again.x - at.x)).toBeLessThan(1);
  expect(Math.abs(again.y - at.y)).toBeLessThan(1);
  await page.waitForTimeout(1500);
  const after = await colour(page, Math.round(at.x) - 12, Math.round(at.y) - 12);
  for (let c = 0; c < 3; c++) expect(Math.abs(after[c] - before[c])).toBeLessThan(12);
  expect(errors).toEqual([]);
});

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
