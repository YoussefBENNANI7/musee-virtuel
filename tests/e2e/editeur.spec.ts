import { expect, test, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTable, writeWorkbook } from '../../src/editeur/tableur';

const museums = fileURLToPath(new URL('../../public/museums/', import.meta.url));
const trash = fileURLToPath(new URL('../../musees-supprimes/', import.meta.url));
const photo = readFileSync(fileURLToPath(new URL('../fixtures/image.webp', import.meta.url)));
const file = (name: string) => ({ name, mimeType: 'image/webp', buffer: photo });
const onDisk = (id: string) => JSON.parse(readFileSync(`${museums}${id}/museum.json`, 'utf8'));

/**
 * La liste de la page de choix (public/museums/index.json) est propre à chaque ordinateur : les tests
 * qui la modifient la remettent ensuite exactement comme elle était, ou la retirent si elle n'existait pas.
 */
const indexFile = `${museums}index.json`;
const indexBefore = existsSync(indexFile) ? readFileSync(indexFile, 'utf8') : null;
const listed = (id: string) => (existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : []).find((e: { id: string }) => e.id === id);

/** Les musées créés par ces tests commencent par « essai- » : on les retire du disque après chaque test. */
function clean() {
  for (const id of readdirSync(museums)) if (id.startsWith('essai-')) rmSync(`${museums}${id}`, { recursive: true, force: true });
  for (const id of existsSync(trash) ? readdirSync(trash) : []) if (id.startsWith('essai-')) rmSync(`${trash}${id}`, { recursive: true, force: true });
  if (indexBefore === null) rmSync(indexFile, { force: true });
  else if (readFileSync(indexFile, 'utf8') !== indexBefore) writeFileSync(indexFile, indexBefore);
}
test.beforeAll(clean);
test.afterEach(clean);

const saved = (page: Page) => expect(page.locator('#status')).toHaveText('Enregistré', { timeout: 30_000 });

/**
 * Remplace l'aperçu en 3D par une page vide : à chaque chargement, ou seulement aux `times` premiers.
 *
 * L'aperçu est un cadre de la page de l'éditeur, de même origine : les deux partagent un seul fil
 * d'exécution. Sans carte graphique, chaque construction de l'aperçu gèle ainsi la page de l'éditeur
 * le temps que le processeur dessine la 3D : environ deux secondes, davantage quand d'autres tests
 * dessinent en même temps (de 15 à plus de 30 secondes avant le 24 novembre 2026, quand le canvas
 * floutait aussi les nuages des textures). Toute vérification du test attend la fin du gel. Les tests
 * qui ne vérifient que l'éditeur s'en passent.
 */
const withoutPreview = (page: Page, times?: number) =>
  page.route(/\/\?m=[^&]+&apercu=1/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Aperçu coupé</title>' }), { times });

/** Crée un musée depuis l'accueil de l'éditeur et renvoie son identifiant. */
async function create(page: Page, plan: string) {
  const name = `Essai automatique ${Date.now()}`;
  await page.goto('/editeur.html');
  await page.fill('#new-name', name);
  await page.click(`[data-plan="${plan}"]`);
  await page.click('#create button[type=submit]');
  await expect(page.locator('#drop')).toBeVisible();
  const id = new URL(page.url()).searchParams.get('m')!;
  expect(id).toMatch(/^essai-automatique-\d+$/);
  return { id, name };
}

test('créer un musée, y déposer des photos : elles s’accrochent seules et le musée s’ouvre', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // Le premier aperçu, celui du musée encore vide, ne sert pas au test : il est coupé, sinon les photos
  // déposées attendraient la fin de son gel (voir withoutPreview). Les suivants montrent le vrai musée.
  await withoutPreview(page, 1);
  await page.goto('/editeur.html');
  // L'accueil liste les musées du dossier, dont la démonstration.
  await expect(page.locator('.museums strong', { hasText: 'Musée des Horizons' })).toBeVisible();
  await expect(page.locator('.plan-card')).toHaveCount(4);

  const { id, name } = await create(page, 'enfilade');
  await expect(page.locator('#museum-title')).toHaveText(name);
  expect(onDisk(id)).toMatchObject({ id, name: { fr: name }, langs: ['fr'] });
  expect(onDisk(id).rooms).toHaveLength(3);

  // Trois photos déposées : trois œuvres, réparties sur les murs sans rien régler.
  await page.setInputFiles('#photos', [file('portrait de famille.webp'), file('IMG_2041.webp'), file('nature_morte.webp')]);
  // L'éditeur les enregistre, puis recharge l'aperçu : le vrai musée s'y ouvre, sans erreur de configuration.
  // L'aperçu se vérifie en premier : le nom du musée s'y inscrit dans la tâche même qui gèle la page, et
  // ne se lit qu'une fois ce gel fini. L'éditeur, vérifié ensuite, est alors libre.
  const preview = page.frameLocator('#preview');
  await expect(preview.locator('#museum-name')).toHaveText(name, { timeout: 60_000 });
  await expect(preview.locator('#config-errors')).toBeHidden();
  await expect(preview.locator('#welcome')).toHaveCount(0);
  await expect(page.locator('.work')).toHaveCount(3);
  await saved(page);
  // Les œuvres sont rangées par mur : l'ordre à l'écran n'est pas celui du dépôt.
  expect((await page.locator('.work-title').allInnerTexts()).sort()).toEqual(['Nature morte', 'Portrait de famille', 'Sans titre']);
  const works = onDisk(id).rooms[0].artworks;
  expect(works.map((a: any) => a.id)).toEqual(['portrait-de-famille', 'oeuvre', 'nature-morte']);
  for (const art of works) {
    expect(art).toMatchObject({ type: 'painting', height: 0.7, image: { width: 300, height: 450 } });
    // Proportions de la photo respectées : 300 × 450 pixels.
    expect(art.width).toBeCloseTo(0.467, 2);
    for (const path of [art.image.src, `images/sources/${art.id}.jpg`, art.image.src.replace('images/', 'images/web/').replace('.jpg', '-450.webp')]) {
      expect(existsSync(`${museums}${id}/${path}`), path).toBe(true);
    }
  }
  // Deux œuvres ne partagent jamais un mur au même endroit.
  const places = works.map((a: any) => `${a.wall}:${a.offset}`);
  expect(new Set(places).size).toBe(3);

  // Une modification enregistrée se voit dans l'aperçu dès que le champ est quitté (là aussi, l'aperçu d'abord).
  await page.locator('#tabs button', { hasText: 'Musée' }).click();
  await page.locator('label.field', { hasText: 'Nom du musée' }).locator('input').first().fill('Essai renommé');
  await page.locator('#tabs button', { hasText: 'Œuvres' }).click();
  await expect(preview.locator('#museum-name')).toHaveText('Essai renommé', { timeout: 60_000 });
  await saved(page);
  expect(onDisk(id).name.fr).toBe('Essai renommé');
  // Les cartels restent à remplir : l'éditeur le dit en clair, une ligne par œuvre.
  await page.locator('#tabs button', { hasText: 'À compléter (3)' }).click();
  await expect(page.locator('.issues li')).toHaveCount(3);
  await expect(page.locator('.issues li').first()).toContainText('Œuvre « Portrait de famille » · à renseigner : technique, commentaire, artiste');
  expect(errors).toEqual([]);
});

test('remplir un cartel, changer la taille, le mur et la salle d’une œuvre', async ({ page }) => {
  await withoutPreview(page);
  const { id } = await create(page, 'enfilade');
  await page.setInputFiles('#photos', [file('marine.webp'), file('paysage.webp')]);
  await expect(page.locator('.work')).toHaveCount(2);
  await saved(page);

  await page.locator('.work-title', { hasText: 'Marine' }).click();
  const input = (label: string) => page.locator('label.field', { hasText: label }).locator('input, textarea, select').first();
  await input('Titre').fill('Marine au couchant');
  await expect(page.locator('#work-title')).toHaveText('Marine au couchant');
  await input('Artiste').fill('Anonyme');
  await input('Date').fill('vers 1900');
  await input('Technique').fill('Huile sur toile');
  await input('Commentaire').fill('Une mer calme, peu avant la nuit.');
  // La vraie taille de l'œuvre : la largeur suit les proportions de la photo.
  await input('Hauteur (cm)').fill('120');
  await input('Hauteur (cm)').blur();
  await expect(input('Largeur (cm)')).toHaveValue('80');
  await saved(page);
  const art = () => [...onDisk(id).rooms.flatMap((r: any) => r.artworks), ...onDisk(id).reserve].find((a: any) => a.id === 'marine');
  expect(art()).toMatchObject({ title: { fr: 'Marine au couchant' }, artist: 'Anonyme', year: 'vers 1900', medium: { fr: 'Huile sur toile' }, description: { fr: 'Une mer calme, peu avant la nuit.' }, height: 1.2, width: 0.8 });
  // Une mention laissée vide ne laisse aucune trace dans la configuration.
  expect(art().credit).toBeUndefined();

  // Cadre doré, puis changement de salle depuis la fiche.
  await input('Cadre').selectOption('dore-classique');
  await saved(page);
  expect(art().frame).toBe('gilt');
  await page.locator('label.field:has(> span:text-is("Salle")) select').selectOption('salle-2');
  await saved(page);
  expect(onDisk(id).rooms[1].artworks.map((a: any) => a.id)).toEqual(['marine']);

  // Retour à la liste : l'autre œuvre change de mur, puis part en réserve.
  await page.locator('.back').click();
  await page.locator('#room-select').selectOption('salle-1');
  const row = page.locator('.work', { hasText: 'Paysage' });
  const before = onDisk(id).rooms[0].artworks[0].wall;
  const other = before === 'north' ? 'south' : 'north';
  await row.locator('select').selectOption(other);
  await saved(page);
  expect(onDisk(id).rooms[0].artworks[0].wall).toBe(other);
  await page.locator('.work', { hasText: 'Paysage' }).locator('select').selectOption('reserve');
  await saved(page);
  expect(onDisk(id).rooms[0].artworks).toEqual([]);
  expect(onDisk(id).reserve.map((a: any) => a.id)).toEqual(['paysage']);
  await expect(page.locator('.reserve .work')).toHaveCount(1);

  // « Annuler » remet l'œuvre sur son mur.
  await page.locator('#undo').click();
  await saved(page);
  expect(onDisk(id).rooms[0].artworks.map((a: any) => a.id)).toEqual(['paysage']);
});

test('recadrer une photo change son image et ses proportions, sans perdre l’originale', async ({ page }) => {
  await withoutPreview(page);
  const { id } = await create(page, 'une-salle');
  await page.setInputFiles('#photos', [file('affiche.webp')]);
  await expect(page.locator('.work')).toHaveCount(1);
  await saved(page);
  const first = onDisk(id).rooms[0].artworks[0];

  await page.locator('.work-title').click();
  await page.locator('#crop-open').click();
  await expect(page.locator('#crop')).toBeVisible();
  await expect.poll(() => page.locator('#crop-img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(300);
  // On tire le coin bas-droit vers le centre : il ne reste que le quart haut-gauche, à peu près.
  const box = (await page.locator('#crop-box').boundingBox())!;
  const image = (await page.locator('#crop-img').boundingBox())!;
  await page.mouse.move(box.x + box.width, box.y + box.height);
  await page.mouse.down();
  await page.mouse.move(image.x + image.width / 2, image.y + image.height / 4, { steps: 6 });
  await page.mouse.up();
  await page.locator('#crop-apply').click();
  await expect(page.locator('#crop')).toBeHidden();
  await saved(page);

  const cropped = onDisk(id).rooms[0].artworks[0];
  expect(cropped.image.src).not.toBe(first.image.src);
  expect(cropped.image.width).toBeLessThan(160);
  expect(cropped.image.height).toBeLessThan(120);
  // La hauteur de l'œuvre est gardée, sa largeur suit le nouveau cadrage.
  expect(cropped.height).toBe(first.height);
  expect(cropped.width / cropped.height).toBeCloseTo(cropped.image.width / cropped.image.height, 2);
  expect(existsSync(`${museums}${id}/${cropped.image.src}`)).toBe(true);
  expect(existsSync(`${museums}${id}/images/sources/affiche.jpg`)).toBe(true);

  // « Garder toute la photo » revient à l'image entière.
  await page.locator('#crop-open').click();
  await page.locator('#crop-full').click();
  await saved(page);
  expect(onDisk(id).rooms[0].artworks[0].image).toMatchObject({ width: 300, height: 450 });
});

test('une salle pleine range le surplus en réserve, et les salles changent de nom et de décor', async ({ page }) => {
  const { id } = await create(page, 'une-salle');
  // Cinquante-cinq photos pour une seule salle : toutes ne tiennent pas.
  await page.setInputFiles('#photos', Array.from({ length: 55 }, (_, i) => file(`toile ${i + 1}.webp`)));
  await expect(page.locator('#notice')).toContainText('La salle est pleine', { timeout: 60_000 });
  await saved(page);
  const museum = onDisk(id);
  expect(museum.rooms[0].artworks.length).toBeGreaterThan(30);
  expect(museum.reserve.length).toBeGreaterThan(0);
  expect(museum.rooms[0].artworks.length + museum.reserve.length).toBe(55);
  await expect(page.locator('.reserve .work')).toHaveCount(museum.reserve.length);
  await expect(page.frameLocator('#preview').locator('#config-errors')).toBeHidden();

  // Une fiche ouverte depuis le bas d'une longue liste s'affiche en haut ; le retour retrouve la liste au même endroit.
  const scrolled = () => page.locator('#pane').evaluate((pane) => pane.scrollTop);
  const title = page.locator('.work-title', { hasText: 'Toile 20' }).first();
  await title.scrollIntoViewIfNeeded();
  const before = await scrolled();
  expect(before).toBeGreaterThan(200);
  await title.click();
  await expect(page.locator('.back')).toBeInViewport();
  expect(await scrolled()).toBe(0);
  await page.locator('.back').click();
  expect(await scrolled()).toBe(before);

  await page.locator('#tabs button', { hasText: 'Salles' }).click();
  await expect(page.locator('#pane h2').first()).toBeInViewport();
  await page.locator('.card label.field', { hasText: 'Nom de la salle' }).locator('input').fill('Salle des paysages');
  await page.locator('.card label.field', { hasText: 'Décor' }).locator('select').selectOption('nuit');
  await saved(page);
  expect(onDisk(id).rooms[0]).toMatchObject({ name: { fr: 'Salle des paysages' }, decor: 'nuit' });

  // L'anglais s'ajoute d'une case : chaque texte reçoit alors un second champ.
  await page.locator('#tabs button', { hasText: 'Musée' }).click();
  await page.locator('label.check', { hasText: 'en anglais' }).locator('input').check();
  await saved(page);
  expect(onDisk(id).langs).toEqual(['fr', 'en']);
  await expect(page.locator('label.field', { hasText: 'Nom du musée (anglais)' })).toBeVisible();
});

test('le plan se modifie : dimensions des salles, salles ajoutées ou retirées, portes', async ({ page }) => {
  await withoutPreview(page);
  const { id, name } = await create(page, 'enfilade');
  await page.locator('#tabs button', { hasText: 'Salles' }).click();
  await expect(page.locator('#room-plan .plan-room')).toHaveCount(3);
  const rooms = () => onDisk(id).rooms.map((r: any) => ({ id: r.id, position: r.position, size: r.size }));

  // La deuxième salle, choisie sur le plan, s'élargit vers l'est : la troisième se décale pour rester collée.
  await page.locator('#plan-salle-2').click();
  await expect(page.locator('#room-name-fr')).toHaveValue('Deuxième salle');
  await page.fill('#room-width', '12');
  await page.press('#room-width', 'Enter');
  await saved(page);
  expect(rooms().slice(0, 3)).toEqual([
    { id: 'salle-1', position: [-9, 0], size: [9, 4.2, 8] },
    { id: 'salle-2', position: [1.5, 0], size: [12, 4.2, 8] },
    { id: 'salle-3', position: [12, 0], size: [9, 4.2, 8] },
  ]);

  // Hors des limites : refusé, avec la raison, et le champ reprend sa valeur.
  await page.fill('#room-width', '50');
  await page.press('#room-width', 'Enter');
  await expect(page.locator('#notice')).toHaveText('Impossible : la largeur et la profondeur d’une salle vont de 3 à 40 m.');
  await expect(page.locator('#room-width')).toHaveValue('12');

  // Une salle au nord, avec sa porte : elle devient la salle choisie.
  await page.click('#add-north');
  await expect(page.locator('#notice')).toHaveText('« Salle 4 » est ajoutée au nord de « Deuxième salle », avec une porte entre les deux.');
  await saved(page);
  await expect(page.locator('#room-name-fr')).toHaveValue('Salle 4');
  await expect(page.locator('#plan-salle-4')).toHaveAttribute('aria-pressed', 'true');
  expect(rooms()[3]).toEqual({ id: 'salle-4', position: [1.5, -8], size: [9, 4.2, 8] });
  expect(onDisk(id).doors.at(-1)).toEqual({ room: 'salle-2', wall: 'north', offset: 0, width: 2.2 });

  // Sa porte devient un arc marocain, s'élargit, puis glisse vers l'ouest. C'est sa seule entrée : elle reste.
  await page.locator('#door-2-shape').selectOption('arc');
  await saved(page);
  await page.fill('#door-2-width', '3');
  await page.press('#door-2-width', 'Enter');
  await saved(page);
  await page.locator('#door-2-at').fill('-1');
  await saved(page);
  expect(onDisk(id).doors[2]).toEqual({ room: 'salle-2', wall: 'north', offset: -2.5, width: 3, arch: 'horseshoe' });
  await expect(page.locator('#door-2-remove')).toBeDisabled();
  await expect(page.locator('#room-doors')).toContainText('« Salle 4 » n’aurait plus d’entrée');

  // Elle s'élargit à 12 m des deux côtés ; une cinquième salle, au nord de la troisième, la touche alors :
  // une porte s'ouvre entre les deux.
  await page.fill('#room-width', '12');
  await page.press('#room-width', 'Enter');
  await saved(page);
  await page.locator('#plan-salle-3').click();
  await page.click('#add-north');
  await saved(page);
  await expect(page.locator('#room-name-fr')).toHaveValue('Salle 5');
  await page.click('#door-to-salle-4');
  await saved(page);
  expect(onDisk(id).doors).toHaveLength(5);
  await expect(page.locator('#room-doors h3')).toHaveText('2 portes');

  // La salle du milieu ne peut pas partir : elle seule relie les autres.
  await page.locator('#plan-salle-2').click();
  await expect(page.locator('#room-remove')).toBeDisabled();
  // La cinquième salle part, avec ses portes, après confirmation.
  await page.locator('#plan-salle-5').click();
  await page.click('#room-remove');
  await expect(page.locator('dialog.confirm')).toContainText('Retirer « Salle 5 » ?');
  await page.locator('dialog.confirm button.accept').click();
  await expect(page.locator('#notice')).toHaveText('« Salle 5 » est retirée.');
  await saved(page);
  expect(rooms().map((r: any) => r.id)).toEqual(['salle-1', 'salle-2', 'salle-3', 'salle-4']);
  expect(onDisk(id).doors).toHaveLength(3);
  await expect(page.locator('#room-plan .plan-room')).toHaveCount(4);

  // Le musée ainsi modifié s'ouvre, sans erreur de configuration.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.goto(`/?m=${id}`);
  await expect(page.locator('#museum-name')).toHaveText(name, { timeout: 60_000 });
  await expect(page.locator('#config-errors')).toBeHidden();
});

test('supprimer un musée le retire de la liste et range son dossier à part', async ({ page }) => {
  await withoutPreview(page);
  const { id, name } = await create(page, 'une-salle');
  await page.goto('/editeur.html');
  const row = page.locator('.museums li', { hasText: name });
  await expect(row).toBeVisible();
  // La démonstration n'a pas de bouton de suppression.
  await expect(page.locator('.museums li', { hasText: 'Musée des Horizons' }).locator('button')).toHaveCount(0);

  // On change d'avis : rien ne bouge.
  await row.locator('button', { hasText: 'Supprimer' }).click();
  await page.locator('dialog.confirm button.cancel').click();
  await expect(page.locator('dialog.confirm')).toHaveCount(0);
  await expect(row).toBeVisible();
  expect(existsSync(`${museums}${id}/museum.json`)).toBe(true);

  // On confirme : le musée quitte la liste et le site, son dossier est gardé à part.
  await row.locator('button', { hasText: 'Supprimer' }).click();
  await expect(page.locator('dialog.confirm')).toContainText(name);
  await page.locator('dialog.confirm button.accept').click();
  await expect(page.locator('#notice')).toContainText(`« ${name} » est supprimé`);
  await expect(page.locator('.museums li', { hasText: name })).toHaveCount(0);
  expect(existsSync(`${museums}${id}`)).toBe(false);
  expect(readdirSync(trash).filter((f) => f.startsWith(`${id}-`))).toHaveLength(1);
});

test('ouvrir le musée de démonstration dans l’éditeur ne le modifie pas', async ({ page }) => {
  const path = `${museums}demo/museum.json`;
  const before = readFileSync(path, 'utf8');
  await page.goto('/editeur.html?m=demo');
  await expect(page.locator('#museum-title')).toHaveText('Musée des Horizons');
  // Ses œuvres ont été placées à la main : l'éditeur le dit et garde leur emplacement.
  await expect(page.locator('.callout')).toContainText('placées à la main');
  await expect(page.locator('#drop')).toHaveCount(0);
  await expect(page.locator('.work').first()).toBeVisible();
  // On regarde une fiche, les salles, le contrôle : rien n'est écrit sur le disque.
  await page.locator('.work-title').first().click();
  await expect(page.locator('#work-title')).not.toBeEmpty();
  await page.locator('#tabs button', { hasText: 'Salles' }).click();
  await page.locator('#tabs button', { hasText: /Contrôle|compléter/ }).click();
  await page.waitForTimeout(1500);
  expect(readFileSync(path, 'utf8')).toBe(before);
});

test('le service de l’éditeur refuse ce qui ne vient pas de sa page', async ({ request }) => {
  // Sans l'en-tête de l'éditeur : refus. Un autre site ne peut donc rien écrire sur l'ordinateur.
  const bare = await request.put('/__editeur/museums/essai-refus', { data: { rooms: [] } });
  expect(bare.status()).toBe(403);
  expect(existsSync(`${museums}essai-refus`)).toBe(false);
  const headers = { 'X-Musee-Editeur': '1' };
  // Un identifiant qui chercherait à sortir du dossier des musées.
  for (const id of ['..%2Fpirate', 'Mauvais', 'a.b']) {
    expect((await request.put(`/__editeur/museums/${id}`, { headers, data: { rooms: [] } })).status(), id).toBe(400);
  }
  expect((await request.post('/__editeur/museums/essai-refus/images/..%2Fx', { headers, data: 'x' })).status()).toBe(400);
  expect((await request.post('/__editeur/museums/essai-refus/images/toile', { headers, data: 'pas une image' })).status()).toBe(415);
  expect((await request.put('/__editeur/museums/essai-refus', { headers, data: { sans: 'salles' } })).status()).toBe(400);
  // La démonstration ne se supprime pas, même avec l'en-tête de l'éditeur ; sans lui, rien ne se supprime.
  expect((await request.delete('/__editeur/museums/demo', { headers })).status()).toBe(403);
  expect((await request.delete('/__editeur/museums/demo')).status()).toBe(403);
  expect(existsSync(`${museums}demo/museum.json`)).toBe(true);
});

test('la page des musées mène au mode administrateur, et l’éditeur y ramène', async ({ page }) => {
  // La page de choix n'apparaît qu'à partir de deux musées proposés : le test fournit sa liste.
  const list = [
    { id: 'demo', name: { fr: 'Musée des Horizons' }, summary: { fr: 'La démonstration.' }, image: 'demo/couverture.webp' },
    { id: 'autre', name: { fr: 'Un autre musée' }, summary: {}, image: '' },
  ];
  await page.route('**/museums/index.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(list) }));
  await page.goto('/');
  await page.locator('.chooser-admin', { hasText: 'Mode administrateur' }).click();
  await expect(page).toHaveURL(/editeur\.html$/);
  await expect(page.locator('.museums strong', { hasText: 'Musée des Horizons' })).toBeVisible();
  // Depuis l'éditeur, un lien ramène à la page des musées, ouvert ou non sur un musée.
  await page.goto('/editeur.html?m=demo');
  await page.locator('#visits', { hasText: 'Page des musées' }).click();
  await expect(page.locator('.chooser-card')).toHaveCount(2);
  // Un musée sans couverture a un aplat de sa couleur à la place.
  await expect(page.locator('.chooser-card').nth(1).locator('i')).toBeVisible();
});

test('proposer un musée sur la page de choix, avec sa présentation et sa couverture, puis l’en retirer', async ({ page }) => {
  await withoutPreview(page);
  const { id, name } = await create(page, 'une-salle');
  await page.locator('#tabs button', { hasText: 'Musée' }).click();
  const shown = page.locator('#vitrine-shown');
  await expect(shown).not.toBeChecked();
  await expect(page.locator('#cover')).toHaveText('Pas encore de photo de couverture');
  await shown.check();
  await page.locator('#vitrine textarea').fill('Une salle, quelques photos.');
  await expect.poll(() => listed(id)?.summary?.fr).toBe('Une salle, quelques photos.');
  // Quand la liste n'existait pas, la démonstration y est inscrite aussi : la page de choix demande deux musées.
  if (indexBefore === null) expect(listed('demo')).toMatchObject({ image: 'demo/couverture.webp' });

  // Une photo choisie devient la couverture, au format des cartes.
  await page.setInputFiles('#vitrine input[type=file]', file('vue.webp'));
  await expect(page.locator('img#cover')).toBeVisible();
  const cover = listed(id).image;
  expect(cover).toMatch(new RegExp(`^${id}/couverture-[a-z0-9]+\\.webp$`));
  expect(existsSync(`${museums}${cover}`)).toBe(true);
  await expect.poll(() => page.locator('img#cover').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1600);

  // La page de choix le présente.
  await page.goto('/');
  const card = page.locator('.chooser-card', { hasText: name });
  await expect(card).toContainText('Une salle, quelques photos.');
  await expect(card.locator('img')).toHaveAttribute('src', new RegExp(`museums/${cover}$`));
  // L'accueil de l'éditeur le signale.
  await page.goto('/editeur.html');
  await expect(page.locator('.museums li', { hasText: name }).locator('.tag')).toHaveText('Sur la page de choix');

  // Retiré : il quitte la page de choix, et garde sa présentation pour le jour où il y revient.
  await page.goto(`/editeur.html?m=${id}`);
  await page.locator('#tabs button', { hasText: 'Musée' }).click();
  await expect(page.locator('#vitrine textarea')).toHaveValue('Une salle, quelques photos.');
  await shown.uncheck();
  await expect.poll(() => listed(id)?.hidden).toBe(true);
  expect(listed(id).summary.fr).toBe('Une salle, quelques photos.');
});

test('le musée de démonstration demande confirmation avant d’être modifié', async ({ page }) => {
  await withoutPreview(page);
  const path = `${museums}demo/museum.json`;
  const before = readFileSync(path, 'utf8');
  try {
    await page.goto('/editeur.html?m=demo');
    await expect(page.locator('#guard')).toHaveText('Démonstration protégée');
    await page.locator('#tabs button', { hasText: 'Salles' }).click();
    const decor = () => page.locator('.card select').first();
    await expect(decor()).toHaveValue('pierre-claire');

    // On renonce : l'atrium retrouve son décor, et rien n'est écrit.
    await decor().selectOption('nuit');
    const dialog = page.locator('dialog.confirm');
    await expect(dialog).toContainText('Modifier « Musée des Horizons » ?');
    await dialog.locator('button.cancel').click();
    await expect(page.locator('#status')).toHaveText('Rien n’a été modifié');
    await expect(decor()).toHaveValue('pierre-claire');
    await page.waitForTimeout(1500);
    expect(readFileSync(path, 'utf8')).toBe(before);

    // On confirme : la modification s'enregistre, et les suivantes ne redemandent rien.
    await decor().selectOption('nuit');
    await dialog.locator('button.accept', { hasText: 'Modifier quand même' }).click();
    await saved(page);
    expect(onDisk('demo').rooms[0].decor).toBe('nuit');
    await expect(page.locator('#guard')).toHaveText('Démonstration : modifications autorisées');
    await decor().selectOption('terre-cuite');
    await expect(dialog).toHaveCount(0);
    await saved(page);
    expect(onDisk('demo').rooms[0].decor).toBe('terre-cuite');

    // Un bouton rétablit la démonstration d'origine, après confirmation (ici, on renonce).
    await page.locator('#tabs button', { hasText: 'Musée' }).click();
    await page.locator('#restore-demo').click();
    await expect(dialog).toContainText('Rétablir la démonstration d’origine ?');
    await dialog.locator('button.cancel').click();
    await expect(dialog).toHaveCount(0);
  } finally {
    writeFileSync(path, before);
  }
});

test('une salle modifiée depuis le calcul de sa lumière est signalée, et le calcul se lance depuis l’éditeur', async ({ page }) => {
  // L'atrium de la démonstration est passé en décor « nuit » : sa lumière calculée ne lui correspond plus.
  const museum = onDisk('demo');
  museum.rooms.find((r: { id: string }) => r.id === 'atrium').decor = 'nuit';
  await page.route('**/museums/demo/museum.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(museum) }));
  // Le calcul lui-même (Blender, plusieurs minutes) est simulé : le test vérifie ce que l'éditeur en montre.
  const idle = { installed: true, running: false, busy: null, started: null, ended: null, ok: null, step: null, progress: null, lines: [] };
  let started = false;
  let polls = 0;
  await page.route('**/__editeur/museums/demo/lumiere', (route) => {
    if (route.request().method() === 'POST') {
      started = true;
      return route.fulfill({ json: { ...idle, running: true, started: Date.now() } });
    }
    if (!started) return route.fulfill({ json: idle });
    return route.fulfill({
      json: polls++ < 1
        ? { ...idle, running: true, started: Date.now() - 125_000, progress: { room: 'atrium', index: 1, total: 1 } }
        : { ...idle, ok: true, started: Date.now() - 200_000, ended: Date.now(), step: 'Terminé : 1 salle(s) calculée(s).', progress: { room: 'atrium', index: 1, total: 1 } },
    });
  });

  await page.goto('/editeur.html?m=demo');
  // L'aperçu se construit, puis dit quelle salle a perdu sa lumière calculée.
  const alert = page.locator('#lumiere-alert');
  await expect(alert).toContainText('Lumière à recalculer', { timeout: 90_000 });
  await expect(alert).toContainText('de la salle « Atrium » n’est plus à jour');
  await page.locator('#tabs button', { hasText: 'Musée' }).click();
  await expect(page.locator('#lumiere-section p').first()).toHaveText('À recalculer : « Atrium ». À jour : 5 salles.');

  await alert.locator('button', { hasText: 'Recalculer la lumière' }).click();
  // C'est la démonstration : on confirme d'abord.
  await page.locator('dialog.confirm button.accept').click();
  // Après le calcul, l'aperçu relira la démonstration telle qu'elle est sur le disque, à jour.
  await page.unroute('**/museums/demo/museum.json');
  await expect(alert).toContainText('Calcul de la lumière en cours');
  await expect(alert).toContainText('Salle « Atrium » (1 sur 1), depuis 2 min.');
  // À la fin, le bandeau en garde le compte rendu jusqu'à ce qu'on le ferme.
  await expect(alert).toContainText('Lumière calculée', { timeout: 20_000 });
  await expect(alert).toContainText('1 salle recalculée à');
  await expect(page.locator('#notice')).toContainText('1 salle recalculée');
  await expect(page.locator('#lumiere-section p').first()).toHaveText('À jour (6 salles).', { timeout: 90_000 });
  await expect(alert).toContainText('Lumière calculée');
  await alert.locator('button', { hasText: 'Fermer' }).click();
  await expect(alert).toBeHidden();
});

test('importer d’un coup un dossier de photos et son tableau, le reprendre sans rien changer, puis compléter par le tableau seul', async ({ page }) => {
  await withoutPreview(page);
  const { id } = await create(page, 'enfilade');

  // Le tableau à remplir se télécharge, avec les colonnes que l'import reconnaît et la liste des salles.
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#import-model')]);
  expect(download.suggestedFilename()).toBe(`oeuvres-${id}.xlsx`);
  const model = await readTable('modele.xlsx', new Uint8Array(readFileSync(await download.path())));
  expect(model.map((s) => s.name)).toEqual(['Œuvres', 'Salles', 'Mode d’emploi']);
  expect(model[0].rows[0].slice(0, 4)).toEqual(['Photo', 'Titre', 'Artiste', 'Date']);
  expect(model[1].rows.map((r) => r[0])).toEqual(['Première salle', 'Deuxième salle', 'Troisième salle']);

  // Le dossier : trois photos, dont une qu'aucune ligne ne nomme, et le tableau, dont une ligne nomme une photo absente.
  // Son nom reste sans accent : Playwright envoie mal les dossiers et les fichiers aux noms accentués.
  const dir = mkdtempSync(join(tmpdir(), 'import-'));
  const table = (rows: (string | number)[][]) => Buffer.from(writeWorkbook([{ name: 'Œuvres', rows }]));
  const works = () => Object.fromEntries(onDisk(id).rooms.map((r: any) => [r.id, r.artworks.map((a: any) => a.id)]));
  const art = (artId: string) => onDisk(id).rooms.flatMap((r: any) => r.artworks).find((a: any) => a.id === artId);
  try {
    for (const name of ['marine.webp', 'IMG_2041.webp', 'en-plus.webp']) writeFileSync(join(dir, name), photo);
    writeFileSync(join(dir, 'oeuvres.xlsx'), table([
      ['Photo', 'Titre', 'Artiste', 'Date', 'Hauteur (cm)', 'Commentaire', 'Salle', 'Prix'],
      ['marine.webp', 'Marine au couchant', 'Anonyme', 'vers 1900', 120, 'Une mer calme, peu avant la nuit.', 'Deuxième salle', '300'],
      ['IMG_2041.webp', 'Portrait de famille', 'Atelier inconnu', '1925', '', '', '', ''],
      ['absente.jpg', 'Œuvre absente', '', '', '', '', 'Troisième salle', ''],
    ]));
    await page.setInputFiles('#import-folder-input', dir);

    // Avant d'importer, le résumé : ce qui sera créé et où, ce qui ne va pas, la photo en plus, la colonne non lue.
    await expect(page.locator('#import-sources')).toHaveText('Tableau : oeuvres.xlsx · 3 photos');
    await expect(page.locator('#import-counts')).toHaveText('2 œuvres seront créées : 1 dans « Deuxième salle », 1 dans « Première salle ».');
    await expect(page.locator('#import-problems li')).toHaveText(['Ligne 4 : la photo « absente.jpg » n’est pas dans le dossier ; la ligne est laissée de côté.']);
    await expect(page.locator('#import-extras')).toContainText('1 photo du dossier n’est nommée dans aucune ligne : « en-plus.webp ».');
    await expect(page.locator('#import-ignored')).toHaveText('Colonnes non lues : « Prix ».');
    await page.locator('#import-detail summary').click();
    await expect(page.locator('#import-detail li')).toHaveText([
      'Ligne 2 : « Marine au couchant », créée dans « Deuxième salle ».',
      'Ligne 3 : « Portrait de famille », créée dans « Première salle ».',
    ]);
    await page.check('#import-extras-add');
    await expect(page.locator('#import-run')).toHaveText('Importer 3 œuvres');
    await page.click('#import-run');
    await expect(page.locator('#import-report')).toContainText('Import terminé : 3 œuvres créées.');
    await saved(page);
    // La ligne sans salle va dans la salle affichée ; la photo en plus aussi.
    expect(works()).toEqual({ 'salle-1': ['portrait-de-famille', 'en-plus'], 'salle-2': ['marine-au-couchant'], 'salle-3': [] });
    expect(art('marine-au-couchant')).toMatchObject({
      file: 'marine.webp',
      title: { fr: 'Marine au couchant' },
      artist: 'Anonyme',
      year: 'vers 1900',
      description: { fr: 'Une mer calme, peu avant la nuit.' },
      height: 1.2,
      width: 0.8,
    });
    expect(art('portrait-de-famille')).toMatchObject({ file: 'IMG_2041.webp', artist: 'Atelier inconnu', year: '1925' });
    // La fiche dit le nom de la photo, celui qu'on écrit dans le tableau.
    await page.locator('#import-report-close').click();
    await page.locator('.work-title', { hasText: 'Portrait de famille' }).click();
    await expect(page.locator('#work-file')).toContainText('Photo déposée : IMG_2041.webp');
    await page.locator('.back').click();

    // Le même dossier, choisi de nouveau, ne change rien : rien n'est créé deux fois.
    await page.setInputFiles('#import-folder-input', dir);
    await expect(page.locator('#import-counts')).toContainText('2 lignes ne changent rien : leurs œuvres sont déjà à jour.');
    await expect(page.locator('#import-run')).toBeDisabled();
    await page.click('#import-cancel');
    await expect(page.locator('#import')).toBeVisible();

    // Le tableau seul complète une œuvre déjà dans le musée, reconnue par sa photo, et la change de salle.
    await page.setInputFiles('#import-table-input', {
      name: 'oeuvres.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: table([['Photo', 'Titre', 'Salle'], ['IMG_2041.webp', 'Portrait de famille, 1925', 'Troisième salle']]),
    });
    await expect(page.locator('#import-sources')).toHaveText('Tableau : oeuvres.xlsx · aucune photo');
    await expect(page.locator('#import-counts')).toHaveText('1 œuvre déjà dans le musée sera complétée (1 change de salle).');
    await page.locator('#import-detail summary').click();
    await expect(page.locator('#import-detail li')).toHaveText(['Ligne 2 : « Portrait de famille, 1925 », complétée, et accrochée dans « Troisième salle ».']);
    await page.click('#import-run');
    await expect(page.locator('#import-report')).toContainText('Import terminé : 1 œuvre complétée.');
    await saved(page);
    expect(works()).toEqual({ 'salle-1': ['en-plus'], 'salle-2': ['marine-au-couchant'], 'salle-3': ['portrait-de-famille'] });
    expect(art('portrait-de-famille')).toMatchObject({ title: { fr: 'Portrait de famille, 1925' }, artist: 'Atelier inconnu' });

    // « Annuler » défait tout l'import d'un coup.
    await page.locator('#undo').click();
    await saved(page);
    expect(works()).toEqual({ 'salle-1': ['portrait-de-famille', 'en-plus'], 'salle-2': ['marine-au-couchant'], 'salle-3': [] });
    expect(art('portrait-de-famille').title).toEqual({ fr: 'Portrait de famille' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('composer un parcours : première œuvre, nom, présentation, ordre ; une œuvre en réserve le quitte', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await withoutPreview(page);
  const { id } = await create(page, 'enfilade');
  await page.setInputFiles('#photos', [file('marine.webp'), file('paysage.webp'), file('nature morte.webp')]);
  await expect(page.locator('.work')).toHaveCount(3);
  await saved(page);
  const tours = () => onDisk(id).tours;
  const tab = (name: string) => page.locator('#tabs button', { hasText: name }).click();
  const stops = page.locator('#tour-stops .work-title');

  // Un musée neuf n'a pas de parcours. Un parcours commence par une œuvre : il n'est jamais vide.
  await tab('Parcours');
  await expect(page.locator('#tours-empty')).toHaveText('Ce musée n’a pas encore de parcours.');
  await page.locator('#tour-new').click();
  await page.getByRole('button', { name: 'Commencer le parcours par « Marine »' }).click();
  await expect(page.locator('#tour-title')).toHaveText('Parcours 1');
  // Le nom proposé est sélectionné : il suffit de taper le vrai.
  await page.keyboard.type('Les marines');
  await expect(page.locator('#tour-title')).toHaveText('Les marines');
  await page.getByRole('button', { name: 'Ajouter « Paysage » au parcours' }).click();
  await page.getByRole('button', { name: 'Ajouter « Nature morte » au parcours' }).click();
  await expect(stops).toHaveText(['Marine', 'Paysage', 'Nature morte']);
  // La dernière avance d'un cran ; la première ne peut pas avancer.
  await expect(page.locator('#stop-up-marine')).toBeDisabled();
  await page.locator('#stop-up-nature-morte').click();
  await expect(stops).toHaveText(['Marine', 'Nature morte', 'Paysage']);
  await saved(page);
  expect(tours()).toEqual([{ id: 'parcours-1', name: { fr: 'Les marines' }, description: { fr: '' }, stops: ['marine', 'nature-morte', 'paysage'] }]);

  // Le contrôle signale la présentation à écrire, et y mène.
  await tab('À compléter');
  const line = page.locator('.issues li', { hasText: 'Parcours « Les marines »' });
  await expect(line).toContainText('Parcours « Les marines » · à renseigner : présentation');
  await line.getByRole('button', { name: 'Compléter' }).click();
  await expect(page.locator('#tour-title')).toHaveText('Les marines');
  await page.locator('label.field', { hasText: 'Présentation' }).locator('textarea').fill('La mer, puis la terre.');
  await saved(page);
  expect(tours()[0].description).toEqual({ fr: 'La mer, puis la terre.' });
  await page.locator('.back', { hasText: 'Tous les parcours' }).click();
  await expect(page.locator('#tours-list li')).toHaveCount(1);
  await expect(page.locator('#tours-list li')).toContainText('3 œuvres · La mer, puis la terre.');

  // Une œuvre mise en réserve quitte le parcours (la visite ne montre que les œuvres accrochées), et l'éditeur le dit.
  await tab('Œuvres');
  await page.locator('.work', { hasText: 'Paysage' }).locator('select').selectOption('reserve');
  await expect(page.locator('#notice')).toContainText('L’œuvre « Paysage » n’est plus accrochée : elle quitte le parcours « Les marines ».');
  await saved(page);
  expect(tours()[0].stops).toEqual(['marine', 'nature-morte']);
  // « Annuler » la raccroche, et la remet dans le parcours.
  await page.locator('#undo').click();
  await saved(page);
  expect(tours()[0].stops).toEqual(['marine', 'nature-morte', 'paysage']);

  // La visite le propose : la vue simplifiée le montre, ses œuvres dans l'ordre.
  await page.goto(`/?m=${id}&accueil=non&vue=simple`);
  await page.waitForSelector('body.ready');
  const section = page.locator('section', { has: page.locator('h2', { hasText: 'Parcours de visite' }) });
  await expect(section.locator('h3')).toHaveText('Les marines');
  await expect(section.locator('p')).toHaveText('La mer, puis la terre.');
  await expect(section.locator('li')).toHaveText(['Marine', 'Nature morte', 'Paysage']);

  // Retirer la salle de ses œuvres les range en réserve : elles quittent le parcours, qui, vide, est retiré.
  // « Annuler » remet la salle, ses œuvres et le parcours.
  await page.goto(`/editeur.html?m=${id}`);
  await tab('Salles');
  await page.locator('#room-remove').click();
  await page.locator('dialog.confirm button.accept').click();
  await expect(page.locator('#notice')).toContainText('Le parcours « Les marines », vide désormais, est retiré.');
  await saved(page);
  expect(onDisk(id).rooms).toHaveLength(2);
  expect(tours()).toEqual([]);
  await page.locator('#undo').click();
  await saved(page);
  expect(onDisk(id).rooms).toHaveLength(3);
  expect(tours()[0].stops).toEqual(['marine', 'nature-morte', 'paysage']);

  // Retirer ses œuvres une à une : la dernière emporte le parcours, après confirmation.
  await tab('Parcours');
  await page.locator('#tours-list .work-title').click();
  await page.getByRole('button', { name: 'Retirer « Marine » du parcours' }).click();
  await page.getByRole('button', { name: 'Retirer « Nature morte » du parcours' }).click();
  await expect(stops).toHaveText(['Paysage']);
  await page.getByRole('button', { name: 'Retirer « Paysage » du parcours' }).click();
  await expect(page.locator('dialog.confirm')).toContainText('Retirer sa dernière œuvre supprime le parcours « Les marines ». Continuer ?');
  await page.locator('dialog.confirm button.accept').click();
  await expect(page.locator('#tours-empty')).toBeVisible();
  await saved(page);
  expect(tours()).toEqual([]);
  expect(errors).toEqual([]);
});

test('poser des détails sur la photo d’une œuvre, les déplacer ; ils suivent le recadrage', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await withoutPreview(page);
  const { id } = await create(page, 'une-salle');
  await page.setInputFiles('#photos', [file('marine.webp')]);
  await expect(page.locator('.work')).toHaveCount(1);
  await saved(page);
  const art = () => onDisk(id).rooms[0].artworks[0];
  const details = () => art().details as { at: [number, number] }[];
  await page.locator('.work-title').click();

  // Un clic sur la photo pose un détail à cet endroit, et mène à son titre.
  const photo = page.locator('#detail-stage img');
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  const spot = async (x: number, y: number) => {
    const b = (await photo.boundingBox())!;
    return { x: b.x + b.width * x, y: b.y + b.height * y };
  };
  // La photo est plus bas dans la fiche : on la fait venir à l'écran avant de cliquer dessus.
  await photo.scrollIntoViewIfNeeded();
  let p = await spot(0.25, 0.2);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('#detail-1 input')).toBeFocused();
  await page.keyboard.type('Le phare');
  await page.locator('#detail-1 textarea').fill('Sa lumière guide les bateaux.');
  // Un deuxième, au centre de la photo, par le bouton.
  await page.locator('#detail-add').click();
  await expect(page.locator('.detail-dot')).toHaveCount(2);
  await expect(page.locator('#detail-2 input')).toBeFocused();
  await page.keyboard.type('La vague');
  await page.locator('#detail-2 textarea').fill('Elle se brise sur les rochers.');
  await saved(page);
  expect(art().details).toEqual([
    { at: [expect.closeTo(0.25, 1), expect.closeTo(0.2, 1)], title: { fr: 'Le phare' }, text: { fr: 'Sa lumière guide les bateaux.' } },
    { at: [0.5, 0.5], title: { fr: 'La vague' }, text: { fr: 'Elle se brise sur les rochers.' } },
  ]);

  // Au clavier, les flèches déplacent un point ; avec Maj., cinq fois plus loin.
  await page.locator('#detail-dot-2').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#detail-dot-2')).toBeFocused();
  // À la souris, on fait glisser un point.
  await photo.scrollIntoViewIfNeeded();
  const dot = (await page.locator('#detail-dot-1').boundingBox())!;
  p = await spot(0.7, 0.3);
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.down();
  await page.mouse.move(p.x, p.y, { steps: 6 });
  await page.mouse.up();
  await saved(page);
  expect(details().map((d) => d.at)).toEqual([
    [expect.closeTo(0.7, 1), expect.closeTo(0.3, 1)],
    [expect.closeTo(0.55, 3), expect.closeTo(0.51, 3)],
  ]);
  const before = details().map((d) => d.at);

  // Recadrée, la photo garde ses détails au même endroit de l'œuvre ; celui qui sort du cadre revient près du bord.
  await page.locator('#crop-open').click();
  await expect.poll(() => page.locator('#crop-img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(300);
  const box = (await page.locator('#crop-box').boundingBox())!;
  const image = (await page.locator('#crop-img').boundingBox())!;
  await page.mouse.move(box.x + box.width, box.y + box.height);
  await page.mouse.down();
  await page.mouse.move(image.x + image.width * 0.8, image.y + image.height * 0.45, { steps: 6 });
  await page.mouse.up();
  await page.locator('#crop-apply').click();
  await expect(page.locator('#notice')).toContainText('1 détail sort du nouveau cadre : il est posé près du bord, à replacer.');
  await saved(page);
  // L'éditeur retient la partie gardée de la photo d'origine : c'est ce qui lui permet de suivre les détails.
  const [cx, cy, cw, ch] = art().image.crop as number[];
  expect(cx).toBeCloseTo(0.04, 2);
  expect(cw).toBeCloseTo(0.76, 1);
  expect(details().map((d) => d.at)).toEqual([
    [expect.closeTo((before[0][0] - cx) / cw, 2), expect.closeTo((before[0][1] - cy) / ch, 2)],
    [expect.closeTo((before[1][0] - cx) / cw, 2), 0.97],
  ]);
  // Toute la photo de nouveau : le détail resté dans le cadre retrouve sa place d'origine.
  await page.locator('#crop-open').click();
  await page.locator('#crop-full').click();
  await expect(page.locator('#notice')).toContainText('Les détails ont suivi le recadrage.');
  await saved(page);
  expect(art().image.crop).toBeUndefined();
  expect(details()[0].at).toEqual([expect.closeTo(before[0][0], 2), expect.closeTo(before[0][1], 2)]);

  // Retirer les deux : l'œuvre n'en garde pas la liste vide. « Annuler » rend le dernier retiré.
  await page.locator('#detail-remove-2').click();
  await expect(page.locator('.detail-dot')).toHaveCount(1);
  await page.locator('#detail-remove-1').click();
  await expect(page.locator('.detail-dot')).toHaveCount(0);
  await saved(page);
  expect(art().details).toBeUndefined();
  await page.locator('#undo').click();
  await saved(page);
  expect(art().details).toHaveLength(1);

  // La visite le montre : la vue simplifiée le lit à la suite du commentaire.
  await page.goto(`/?m=${id}&accueil=non&vue=simple`);
  await page.waitForSelector('body.ready');
  await expect(page.locator('.details li')).toHaveText(['Le phare : Sa lumière guide les bateaux.']);
  expect(errors).toEqual([]);
});
