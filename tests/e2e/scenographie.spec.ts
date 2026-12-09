import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { clickArtwork, openMuseum, panel, position } from './helpers';

const fixture = () => JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/museum.json', import.meta.url)), 'utf8'));

/** Le musée de test, dont la rotonde est mise en scène : éclairage d'accent, cloche, zone au sol, lettrage mural. */
function staged(decor: unknown = { preset: 'nuit', light: { accents: 1 } }) {
  const museum = fixture();
  const room = museum.rooms.find((r: any) => r.id === 'rotonde');
  room.decor = decor;
  room.zones = [{ position: [0, 0], size: [3, 2], color: '#3a2618', border: '#b9944a' }];
  room.lettering = [
    { wall: 'north', offset: 0, text: { fr: 'Formes en liberté', en: 'Shapes set free' } },
    { wall: 'east', offset: 1, kind: 'text', width: 1.4, text: { fr: 'Cinq sculptures, réunies ici pour la première fois : chacune se regarde de tous les côtés, sous son propre faisceau.', en: 'Five sculptures, shown together for the first time: each can be seen from every side, under its own beam.' } },
  ];
  room.artworks.find((a: any) => a.id === 'galet-qui-respire').hood = true;
  return museum;
}

/** Ce que la scène contient, par nom d'élément de scénographie. */
const staging = (page: any) =>
  page.evaluate(() => {
    const count: Record<string, number> = {};
    const titles: { width: number; height: number; drawn: boolean }[] = [];
    (window as any).__museum.world.group.traverse((o: any) => {
      if (['accent', 'faisceau', 'cloche', 'zone', 'lettrage'].includes(o.name)) count[o.name] = (count[o.name] ?? 0) + 1;
      if (o.name === 'lettrage') titles.push({ width: o.scale.x, height: o.scale.y, drawn: Boolean(o.material.map) });
    });
    return { count, titles };
  });

test('une salle mise en scène : faisceaux sur les objets, cloche, zone au sol et lettrage mural', async ({ page }) => {
  const errors = await openMuseum(page, { museum: staged() });
  await expect(page.locator('#config-errors')).toBeHidden();
  const { count, titles } = await staging(page);
  // Cinq sculptures dans la rotonde : chacune a son éclairage d'accent ; une seule est sous cloche.
  expect(count).toEqual({ accent: 5, faisceau: 5, cloche: 1, zone: 1, lettrage: 2 });
  // Le titre tient sur une ligne, bien plus large que haute ; le texte est composé en paragraphe, sur 1,40 m au plus.
  const [title, text] = titles;
  expect(title.drawn && text.drawn).toBe(true);
  expect(title.width).toBeGreaterThan(title.height * 4);
  expect(text.width).toBeLessThanOrEqual(1.45);
  // Trop long pour une ligne : il passe sur plusieurs.
  expect(text.height).toBeGreaterThan(0.12);

  // Le lettrage suit la langue du visiteur.
  await page.selectOption('#lang', 'en');
  await expect.poll(async () => (await staging(page)).titles[0].width).not.toBeCloseTo(title.width, 2);

  // Sous sa cloche, l'objet s'ouvre toujours d'un clic.
  await clickArtwork(page, 'galet-qui-respire');
  await expect(panel(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test('dans une salle claire, les objets gardent leur lumière d’accent, sans faisceau visible', async ({ page }) => {
  const errors = await openMuseum(page, { museum: staged({ preset: 'pierre-claire', light: { accents: 0.7 } }) });
  const { count } = await staging(page);
  expect(count.accent).toBe(5);
  expect(count.faisceau).toBeUndefined();
  expect(errors).toEqual([]);
});

test('sans mise en scène, rien de tout cela n’apparaît', async ({ page }) => {
  await openMuseum(page);
  expect((await staging(page)).count).toEqual({});
});

test('dans une rotonde : frise en panneaux, lettrage cintré sur le mur courbe, titre de vitrine', async ({ page }) => {
  const museum = fixture();
  const room = museum.rooms.find((r: any) => r.id === 'rotonde');
  room.rotunda = { dome: 0.3, safes: 0.6, niches: false, frieze: { from: 0.9, to: 2, color: '#d6c9ad', spans: [[70, 110], [250, 290]] } };
  room.lettering = [{ angle: 90, y: 2.2, height: 0.16, text: { fr: 'Le franc', en: 'The franc' } }];
  room.vitrines = [{ id: 'essai', position: [0, -2.2], title: { fr: 'Les origines', en: 'The origins' } }];
  // La rotonde ne laisse pas de place aux sculptures du milieu de la salle : on les retire pour l'essai.
  const gone = new Set(room.artworks.filter((a: any) => a.type === 'sculpture').map((a: any) => a.id));
  room.artworks = room.artworks.filter((a: any) => !gone.has(a.id));
  for (const tour of museum.tours ?? []) tour.stops = tour.stops.filter((id: string) => !gone.has(id));
  const errors = await openMuseum(page, { museum });
  const scene = await page.evaluate(() => {
    const found: Record<string, number> = {};
    const bends: number[] = [];
    (window as any).__museum.world.group.traverse((o: any) => {
      if (['frise', 'lettrage'].includes(o.name)) found[o.name] = (found[o.name] ?? 0) + 1;
      if (o.name === 'lettrage') {
        const p = o.geometry.attributes.position;
        let z = 0;
        for (let i = 0; i < p.count; i++) z = Math.max(z, p.getZ(i));
        bends.push(z);
      }
    });
    return { found, bends };
  });
  // Deux panneaux de frise ; un lettrage sur le mur courbe et un sur la vitrine.
  expect(scene.found).toEqual({ frise: 2, lettrage: 2 });
  // Le lettrage du mur courbe est cintré : ses bouts avancent vers la salle ; celui de la vitrine reste plan.
  expect(Math.max(...scene.bends)).toBeGreaterThan(0.001);
  expect(Math.min(...scene.bends)).toBe(0);
  expect(errors).toEqual([]);
});

test('une rotonde claire : matières repeintes, et cartels sous les œuvres du mur courbe', async ({ page }) => {
  /** Place du cartel de chaque œuvre du mur courbe, dans le repère de l'œuvre, et teinte de la plinthe du mur. */
  const scene = () =>
    page.evaluate(() => {
      const m = (window as any).__museum;
      const cards = Object.fromEntries(m.world.artworks.filter((a: any) => a.config.rotunda).map((a: any) => [a.config.id, { x: a.label.position.x, y: a.label.position.y, half: a.config.height / 2 }]));
      let brightest = 0;
      m.world.group.traverse((o: any) => {
        const c = o.material?.color;
        if (o.geometry?.type === 'CylinderGeometry' && o.material?.side === 1 && !o.material.map && c) brightest = Math.max(brightest, c.r + c.g + c.b);
      });
      return { cards, brightest };
    });
  const museum = fixture();
  const room = museum.rooms.find((r: any) => r.id === 'rotonde');
  const gone = new Set(room.artworks.filter((a: any) => a.type === 'sculpture').map((a: any) => a.id));
  room.artworks = room.artworks.filter((a: any) => !gone.has(a.id));
  for (const tour of museum.tours ?? []) tour.stops = tour.stops.filter((id: string) => !gone.has(id));
  // Deux œuvres sur le mur courbe : un grand tableau, et un petit, à hauteur d'yeux, comme un billet.
  const large = room.artworks.find((a: any) => a.id === 'nocturne-en-quatre-temps');
  large.rotunda = { angle: 270 };
  room.artworks.push({ ...large, id: 'petit', width: 0.3, height: 0.2, y: 1.45, rotunda: { angle: 90 } });
  room.rotunda = { niche: 0 };
  let errors = await openMuseum(page, { museum });
  const before = await scene();
  // Sans réglage : chaque cartel est à droite de son œuvre, et la plinthe du mur est sombre.
  expect(before.cards.petit.x).toBeGreaterThan(0);
  expect(before.cards['nocturne-en-quatre-temps'].x).toBeGreaterThan(0);
  expect(errors).toEqual([]);

  room.rotunda = { niche: 0, dome: 1.2, safes: 1.8, labelsBelow: true, palette: { doors: '#b9bdc0', joints: '#5e6367', panelling: '#e3ded3', base: '#c8ccd0', niche: '#27466e', lattice: '#c3c8cc' } };
  errors = await openMuseum(page, { museum });
  const after = await scene();
  // Avec lui : le cartel du petit est centré sous lui, et la plinthe a pris la teinte demandée.
  expect(after.cards.petit.x).toBe(0);
  expect(after.cards.petit.y).toBeLessThan(-after.cards.petit.half);
  // Sous le grand tableau, il serait trop bas pour être lu : il reste à sa droite.
  expect(after.cards['nocturne-en-quatre-temps'].x).toBeGreaterThan(0);
  expect(after.brightest).toBeGreaterThan(before.brightest * 3);
  expect(errors).toEqual([]);
});

test('un faux plafond : sous-face, retombée et spots encastrés, comptés dans le calcul de la lumière', async ({ page }) => {
  /** Ce que la salle montre de son faux plafond, et la scène qu'elle donne au calcul de la lumière. */
  const scene = () =>
    page.evaluate(() => {
      const m = (window as any).__museum;
      const parts: Record<string, { y: number; target: boolean }> = {};
      m.world.group.traverse((o: any) => {
        if (!['faux-plafond', 'retombée', 'spots-encastrés'].includes(o.name)) return;
        o.updateWorldMatrix(true, false);
        parts[o.name] = { y: o.matrixWorld.elements[13], target: o.userData.lumiere === 'galerie' };
      });
      const bake = JSON.parse(m.lumiereExport('galerie'));
      // Triangles à calculer qui se trouvent au-dessus de 3,7 m, à moins d'un mètre du mur est (sa surface est à
      // x = 13,75 dans le musée). Le plafond se prolonge dans l'épaisseur des murs : cette bande-là ne compte pas.
      let hidden = 0;
      for (const mesh of bake.meshes.filter((x: any) => x.role === 'bake')) {
        for (let k = 0; k < mesh.indices.length; k += 3) {
          const at = [0, 1, 2].map((axis) => (mesh.positions[mesh.indices[k] * 3 + axis] + mesh.positions[mesh.indices[k + 1] * 3 + axis] + mesh.positions[mesh.indices[k + 2] * 3 + axis]) / 3);
          if (at[1] > 3.7 && at[0] > 12.8 && at[0] < 13.7 && Math.abs(at[2]) < 5.7) hidden += 1;
        }
      }
      return { parts, hidden, downlights: bake.downlights ?? null, area: bake.areas[0], fingerprint: bake.fingerprint };
    });
  const museum = fixture();
  let errors = await openMuseum(page, { museum });
  const before = await scene();
  // Sans faux plafond : rien de tout cela, et le plafond se calcule jusqu'au mur.
  expect(before.parts).toEqual({});
  expect(before.downlights).toBeNull();
  expect(before.hidden).toBeGreaterThan(0);
  expect(errors).toEqual([]);

  museum.rooms.find((r: any) => r.id === 'galerie').soffit = { wall: 'east', depth: [1.2, 3, 1.6] };
  errors = await openMuseum(page, { museum });
  const after = await scene();
  // La sous-face est à 60 cm sous le plafond de la salle (4,2 m), et reçoit la lumière précalculée ; la retombée, non.
  expect(after.parts['faux-plafond'].y).toBeCloseTo(3.6, 2);
  expect(after.parts['faux-plafond'].target).toBe(true);
  expect(after.parts['retombée'].target).toBe(false);
  expect(after.parts['spots-encastrés'].y).toBeLessThan(3.6);
  // Le calcul : un spot par lampe, juste sous la sous-face ; l'ambiance du plafond haut recule ; ce que le faux
  // plafond cache n'est plus calculé ; et l'empreinte de la salle a changé.
  expect(after.downlights.length).toBeGreaterThan(8);
  for (const spot of after.downlights) expect(spot.position[1]).toBeCloseTo(3.57, 2);
  expect(after.area.size[0]).toBeLessThan(before.area.size[0] - 1);
  expect(after.area.position[0]).toBeLessThan(before.area.position[0]);
  expect(after.hidden).toBe(0);
  expect(after.fingerprint).not.toBe(before.fingerprint);
  expect(errors).toEqual([]);
});

test('des pages qui s’envolent au-dessus d’un point de la salle, imprimées des deux côtés et pendues à des fils', async ({ page }) => {
  const count = () =>
    page.evaluate(() => {
      let group: any = null;
      (window as any).__museum.world.group.traverse((o: any) => {
        if (o.name === 'pages-volantes') group = o;
      });
      if (!group) return null;
      let sheets = 0;
      let lowest = Infinity;
      group.updateWorldMatrix(true, true);
      for (const child of group.children) {
        if (child.isGroup) {
          sheets += 1;
          lowest = Math.min(lowest, child.matrixWorld.elements[13]);
          // Recto et verso : deux faces, chacune imprimée.
          if (child.children.length !== 2 || !child.children.every((m: any) => m.material.map)) return 'face non imprimée';
        }
      }
      return { sheets, lowest };
    });
  const museum = fixture();
  let errors = await openMuseum(page, { museum });
  expect(await count()).toBeNull();
  museum.rooms.find((r: any) => r.id === 'galerie').flyingPages = { position: [0, 1], count: 6 };
  errors = await openMuseum(page, { museum });
  const result = await count();
  expect(result).toMatchObject({ sheets: 6 });
  expect((result as { lowest: number }).lowest).toBeGreaterThan(2);
  expect(errors).toEqual([]);
});

/** Le musée de test, dont le cabinet est longé au nord par un comptoir vitré : « Portée » y est posée sur une vitre, sous un titre doré. */
function glazed() {
  const museum = fixture();
  const cabinet = museum.rooms.find((r: any) => r.id === 'cabinet');
  cabinet.counters = [{ wall: 'north', glass: true }];
  const galerie = museum.rooms.find((r: any) => r.id === 'galerie');
  const portee = galerie.artworks.find((a: any) => a.id === 'portee');
  galerie.artworks = galerie.artworks.filter((a: any) => a !== portee);
  // Au centre du deuxième guichet, à la taille d'un document.
  const k = 0.32 / portee.width;
  Object.assign(portee, { wall: 'north', offset: -1.1, y: 1.6, width: 0.32, height: Math.round(portee.height * k * 1000) / 1000, counter: true });
  cabinet.artworks.push(portee);
  cabinet.lettering = [{ wall: 'north', counter: true, offset: -1.1, y: 2.05, height: 0.08, color: '#b9944a', text: { fr: 'Au guichet', en: 'At the counter' } }];
  return museum;
}

test('un comptoir vitré : un document posé sur la vitre d’un guichet, sous un titre doré, s’ouvre et s’agrandit', async ({ page }) => {
  const errors = await openMuseum(page, { museum: glazed() });
  await expect(page.locator('#config-errors')).toBeHidden();
  const scene = await page.evaluate(() => {
    const m = (window as any).__museum;
    let panes = 0;
    const letters: { order: number; z: number }[] = [];
    m.world.group.traverse((o: any) => {
      if (o.name === 'vitre-de-guichet') panes++;
      if (o.name === 'lettrage' && o.parent.position.z > 0.1) letters.push({ order: o.renderOrder, z: o.parent.position.z });
    });
    const doc = m.world.artworks.find((a: any) => a.config.id === 'portee');
    const wall = m.world.artworks.find((a: any) => a.config.id === 'crepuscule-interieur');
    return { panes, letters, gap: doc.center.z - wall.center.z, wallZ: wall.center.z, card: doc.label.position.toArray(), cardScale: doc.label.scale.x, wallCard: wall.label.visible };
  });
  // Une vitre par guichet ; le titre est posé dessus, dessiné après le verre.
  expect(scene.panes).toBe(4);
  expect(scene.letters).toEqual([{ order: 1, z: expect.closeTo(0.495, 3) }]);
  // Le document est posé devant la vitre, à une cinquantaine de centimètres du mur ; son cartel, réduit, vient dessous.
  expect(scene.gap).toBeCloseTo(0.495, 2);
  expect(scene.card[0]).toBe(0);
  expect(scene.card[1]).toBeLessThan(-0.1);
  expect(scene.cardScale).toBeCloseTo(0.6, 5);
  // Le cartel d'un tableau du mur, qui tomberait derrière le comptoir, n'est pas posé.
  expect(scene.wallCard).toBe(false);

  // Un clic l'ouvre : sa fiche, puis son agrandissement. Le visiteur reste devant le comptoir.
  await clickArtwork(page, 'portee', 1.2);
  await expect(panel(page)).toBeVisible();
  expect((await position(page)).z - scene.wallZ).toBeGreaterThan(0.85);
  await page.locator('#p-zoom').click();
  await expect(page.locator('#zoom')).toBeVisible();
  expect(errors).toEqual([]);
});
