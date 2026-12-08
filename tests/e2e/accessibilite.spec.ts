import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { clickArtwork, openMuseum, panel } from './helpers';

/**
 * Contrôle automatique de l'accessibilité (règles WCAG 2.1, niveaux A et AA) : contrastes, noms des boutons,
 * structure des titres, textes de remplacement. Il ne remplace pas un essai avec un lecteur d'écran, mais il
 * empêche qu'un défaut connu revienne. Chaque écran doit en sortir sans aucun défaut.
 */
async function defauts(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return result.violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test('la vue simplifiée est sans défaut d’accessibilité, sur ordinateur comme sur téléphone', async ({ page }) => {
  await openMuseum(page, { query: '&vue=simple' });
  expect(await defauts(page)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await defauts(page)).toEqual([]);
});

test('l’écran d’accueil et la visite sont sans défaut d’accessibilité', async ({ page }) => {
  await openMuseum(page, { welcome: true });
  expect(await defauts(page)).toEqual([]);
  await openMuseum(page);
  expect(await defauts(page)).toEqual([]);
});

test('la fiche d’une œuvre, les parcours, le plan et le carnet sont sans défaut d’accessibilité', async ({ page }) => {
  await openMuseum(page);
  await clickArtwork(page, 'equilibre-no-7');
  await expect(panel(page)).toBeVisible();
  // La fiche finit de glisser à sa place avant le contrôle.
  await page.waitForTimeout(500);
  expect(await defauts(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();

  for (const button of ['#tours-open', '#map-open', '#carnet-open']) {
    await page.click(button);
    await page.waitForTimeout(300);
    expect(await defauts(page), button).toEqual([]);
    await page.keyboard.press('Escape');
  }
});
