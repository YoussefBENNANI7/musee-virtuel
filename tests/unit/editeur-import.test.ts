import { describe, expect, it } from 'vitest';
import { resolveStyle } from '../../src/engine/styles';
import type { ImageSource, MuseumConfig, PaintingConfig } from '../../src/engine/types';
import { validateMuseum } from '../../src/engine/validate';
import { applyImport, fillWork, parseDimensions, parseLength, planImport, recognize, tableFor, type ImportPlan } from '../../src/editeur/import';
import { allWorks, createMuseum } from '../../src/editeur/modele';
import { readTable, writeWorkbook, type Sheet } from '../../src/editeur/tableur';

type StoredImage = Extract<ImageSource, { src: string }>;

const HEADER = ['Photo', 'Titre', 'Artiste', 'Date', 'Hauteur (cm)', 'Largeur (cm)', 'Commentaire', 'Salle'];
const sheets = (...rows: string[][]): Sheet[] => [{ name: 'Œuvres', rows }];
const errorsOf = (museum: MuseumConfig) => validateMuseum(museum, resolveStyle(museum)).filter((i) => i.level === 'error').map((i) => `${i.where} : ${i.message}`);
const paintings = (museum: MuseumConfig) => allWorks(museum) as PaintingConfig[];
const byTitle = (museum: MuseumConfig, title: string) => paintings(museum).find((a) => a.title.fr === title)!;
const roomOf = (museum: MuseumConfig, id: string) => museum.rooms.find((r) => r.artworks.some((a) => a.id === id))?.id ?? 'réserve';

/** Images « envoyées » pour chaque œuvre nouvelle du plan : 1000 × 800 pixels, soit des proportions de 1,25. */
function images(plan: ImportPlan, width = 1000, height = 800): Map<string, StoredImage> {
  return new Map(plan.works.filter((w) => w.kind === 'new').map((w) => [w.id, { src: `images/${w.id}.jpg`, width, height }]));
}
/** Importe un tableau dans le musée, comme le ferait la page : plan, puis photos envoyées, puis import. */
function run(museum: MuseumConfig, rows: string[][], photos: string[], fallbackRoom = 'salle-1', withExtras = false) {
  const plan = planImport(museum, { table: 'oeuvres.xlsx', sheets: sheets(...rows), photos, fallbackRoom, withExtras });
  return { plan, report: applyImport(museum, plan, images(plan)) };
}

describe('colonnes reconnues', () => {
  it('lit les titres de colonnes en français ou en anglais, avec ou sans accents, et leur langue', () => {
    expect(recognize('Photo', 'fr')).toEqual({ field: 'photo', lang: 'fr' });
    expect(recognize('Nom du fichier', 'fr')?.field).toBe('photo');
    expect(recognize('Hauteur (cm)', 'fr')?.field).toBe('height');
    expect(recognize('Cartel', 'fr')?.field).toBe('description');
    expect(recognize('Référence (ne pas modifier)', 'fr')?.field).toBe('ref');
    expect(recognize('Titre de l’œuvre', 'fr')?.field).toBe('title');
    expect(recognize('Titre (anglais)', 'fr')).toEqual({ field: 'title', lang: 'en' });
    expect(recognize('Titre en anglais', 'fr')).toEqual({ field: 'title', lang: 'en' });
    expect(recognize('Commentaire EN', 'fr')).toEqual({ field: 'description', lang: 'en' });
    expect(recognize('English title', 'fr')).toEqual({ field: 'title', lang: 'en' });
    expect(recognize('Prix', 'fr')).toBeUndefined();
  });

  it('lit une longueur en centimètres, ou dans l’unité écrite, et des dimensions « hauteur × largeur »', () => {
    expect(['65', '65,5 cm', '1,2 m', '650 mm', 'grand'].map(parseLength)).toEqual([0.65, 0.655, 1.2, 0.65, undefined]);
    expect(parseDimensions('65 × 81 cm')).toEqual({ height: 0.65, width: 0.81 });
    expect(parseDimensions('H. 65 ; L. 81 cm')).toEqual({ height: 0.65, width: 0.81 });
    expect(parseDimensions('1,2 x 0,8 m')).toEqual({ height: 1.2, width: 0.8 });
    expect(parseDimensions('sans mesure')).toBeUndefined();
  });

  it('trouve la ligne des titres sous des lignes de présentation, et dit les colonnes qu’il laisse', () => {
    const museum = createMuseum('Essai', 'enfilade');
    const plan = planImport(museum, {
      table: 't.xlsx',
      sheets: sheets(['Inventaire'], [], ['Photo', 'Titre', 'Prix', 'Titre (arabe)', 'Titre'], ['iris.jpg', 'Les Iris', '12 €', 'السوسن', 'doublon']),
      photos: ['iris.jpg'],
      fallbackRoom: 'salle-1',
    });
    expect(plan.works.map((w) => [w.line, w.title])).toEqual([[4, 'Les Iris']]);
    expect(plan.ignored).toEqual(['« Prix »', '« Titre (arabe) » (le musée n’est pas en arabe)', '« Titre » (en double)']);
    expect(() => planImport(museum, { table: 't.csv', sheets: sheets(['iris.jpg', 'Les Iris']), photos: [], fallbackRoom: 'salle-1' })).toThrow(/ligne de titres/);
  });
});

describe('import d’un dossier et de son tableau', () => {
  it('crée, remplit et accroche chaque œuvre dans sa salle ; dit ce qui manque', () => {
    const museum = createMuseum('Essai', 'enfilade');
    const { plan, report } = run(
      museum,
      [
        HEADER,
        ['iris.jpg', 'Les Iris', 'Vincent van Gogh', '1889', '71', '', 'Peint à Saint-Rémy.', 'Deuxième salle'],
        ['Photos/La Grande Vague.JPG', 'La Grande Vague', 'Hokusai', 'vers 1831', '', '', '', ''],
        ['absente.jpg', 'Une œuvre sans photo', '', '', '', '', '', ''],
        ['cypres', 'Champ de blé', '', '', '', '', '', 'Salle 9'],
      ],
      ['dossier/iris.jpg', 'dossier/la-grande-vague.jpg', 'dossier/cypres.png', 'dossier/sans-ligne.jpg'],
    );
    expect(plan.works.map((w) => [w.line, w.kind, w.id, w.room])).toEqual([
      [2, 'new', 'les-iris', 'salle-2'],
      [3, 'new', 'la-grande-vague', 'salle-1'],
      [5, 'new', 'champ-de-ble', null],
    ]);
    expect(plan.problems.map((p) => p.text)).toEqual([
      'Ligne 4 : la photo « absente.jpg » n’est pas dans le dossier ; la ligne est laissée de côté.',
      'Ligne 5 : la salle « Salle 9 » n’existe pas ; « Champ de blé » ira en réserve.',
    ]);
    expect(plan.extras).toEqual(['dossier/sans-ligne.jpg']);
    expect(plan.fallbackCount).toBe(1);
    expect(report).toMatchObject({ created: ['Les Iris', 'La Grande Vague', 'Champ de blé'], reserved: ['Champ de blé'], failed: [] });

    const iris = byTitle(museum, 'Les Iris');
    expect(iris).toMatchObject({ id: 'les-iris', file: 'iris.jpg', artist: 'Vincent van Gogh', year: '1889', description: { fr: 'Peint à Saint-Rémy.' } });
    // La hauteur est celle du tableau ; la largeur suit la photo (1,25 fois plus large que haute).
    expect([iris.height, iris.width]).toEqual([0.71, 0.888]);
    expect(roomOf(museum, 'les-iris')).toBe('salle-2');
    expect(byTitle(museum, 'La Grande Vague').file).toBe('la-grande-vague.jpg');
    expect(roomOf(museum, 'la-grande-vague')).toBe('salle-1');
    expect(roomOf(museum, 'champ-de-ble')).toBe('réserve');
    expect(errorsOf(museum)).toEqual([]);
  });

  it('les photos sans ligne s’ajoutent si on le demande, dans la salle choisie', () => {
    const museum = createMuseum('Essai', 'enfilade');
    const { report } = run(museum, [HEADER, ['iris.jpg', 'Les Iris']], ['iris.jpg', 'IMG_2041.HEIC'], 'salle-3', true);
    expect(report.created).toEqual(['Les Iris', 'Sans titre']);
    const extra = paintings(museum).find((a) => a.file === 'IMG_2041.HEIC')!;
    expect(extra.id).toBe('img-2041');
    expect(roomOf(museum, extra.id)).toBe('salle-3');
  });

  it('importer deux fois le même tableau ne crée pas de doublon ; une ligne changée complète l’œuvre', () => {
    const museum = createMuseum('Essai', 'enfilade');
    const rows = [HEADER, ['iris.jpg', 'Les Iris', 'Vincent van Gogh', '1889', '71', '', '', ''], ['vague.jpg', 'La Vague', '', '', '', '', '', '']];
    run(museum, rows, ['iris.jpg', 'vague.jpg']);
    const again = planImport(museum, { table: 't', sheets: sheets(...rows), photos: ['iris.jpg', 'vague.jpg'], fallbackRoom: 'salle-1' });
    expect([again.works.length, again.unchanged, again.extras, again.problems]).toEqual([0, 2, [], []]);

    rows[1][6] = 'Un texte ajouté.';
    rows[2][7] = 'Troisième salle';
    const { plan, report } = run(museum, rows, []);
    expect(plan.works.map((w) => [w.kind, w.id, w.room])).toEqual([['update', 'les-iris', undefined], ['update', 'la-vague', 'salle-3']]);
    expect(report.updated).toEqual(['Les Iris', 'La Vague']);
    expect(byTitle(museum, 'Les Iris').description.fr).toBe('Un texte ajouté.');
    expect(roomOf(museum, 'la-vague')).toBe('salle-3');
    expect(paintings(museum)).toHaveLength(2);
  });

  it('le tableau téléchargé, réimporté tel quel, ne change rien ; modifié, il complète les œuvres par leur référence', async () => {
    const museum = createMuseum('Essai', 'enfilade');
    museum.langs = ['fr', 'en'];
    run(museum, [HEADER, ['iris.jpg', 'Les Iris', 'Van Gogh', '1889', '71', '', 'Texte.', 'Deuxième salle'], ['vague.jpg', 'La Vague', '', '', '', '', '', '']], ['iris.jpg', 'vague.jpg']);
    // Une œuvre réglée à la main, dont la taille ne suit pas sa photo, et un artiste écrit dans chaque langue.
    const vague = byTitle(museum, 'La Vague');
    Object.assign(vague, { width: 1.5, height: 0.6, artist: { fr: 'Hokusai', en: 'Hokusai' }, file: undefined });

    const sheetsOut = tableFor(museum);
    expect(sheetsOut.map((s) => s.name)).toEqual(['Œuvres', 'Salles', 'Mode d’emploi']);
    const [head, ...lines] = sheetsOut[0].rows;
    expect(head).toEqual(['Photo', 'Titre', 'Artiste', 'Date', 'Technique', 'Hauteur (cm)', 'Largeur (cm)', 'Commentaire', 'Mention', 'Lien', 'Salle', 'Titre (anglais)', 'Technique (anglais)', 'Commentaire (anglais)', 'Mention (anglais)', 'Référence (ne pas modifier)']);
    expect(lines.map((l) => [l[0], l[1], l[5], l[6], l[10], l[15]])).toEqual([
      ['', 'La Vague', 60, 150, 'Première salle', 'la-vague'],
      ['iris.jpg', 'Les Iris', 71, 88.8, 'Deuxième salle', 'les-iris'],
    ]);
    expect(sheetsOut[1].rows).toEqual([['Première salle'], ['Deuxième salle'], ['Troisième salle']]);

    // Écrit, relu, réimporté sans photos : rien ne change.
    const read = await readTable('oeuvres.xlsx', writeWorkbook(sheetsOut));
    const same = planImport(museum, { table: 'oeuvres.xlsx', sheets: read, photos: [], fallbackRoom: 'salle-1' });
    expect([same.works.length, same.unchanged, same.problems]).toEqual([0, 2, []]);

    // Le commissaire complète l'anglais et corrige une date dans le tableau.
    read[0].rows[1][11] = 'The Wave';
    read[0].rows[2][3] = 'mai 1889';
    const plan = planImport(museum, { table: 'oeuvres.xlsx', sheets: read, photos: [], fallbackRoom: 'salle-1' });
    applyImport(museum, plan, new Map());
    expect(plan.works.map((w) => w.id)).toEqual(['la-vague', 'les-iris']);
    expect(vague).toMatchObject({ title: { fr: 'La Vague', en: 'The Wave' }, width: 1.5, height: 0.6, artist: { fr: 'Hokusai', en: 'Hokusai' } });
    expect(byTitle(museum, 'Les Iris').year).toBe('mai 1889');
    expect([roomOf(museum, 'la-vague'), roomOf(museum, 'les-iris')]).toEqual(['salle-1', 'salle-2']);
    expect(errorsOf(museum)).toEqual([]);
  });

  it('refuse ce qui est douteux, ligne par ligne, avec la raison', () => {
    const museum = createMuseum('Essai', 'enfilade');
    museum.rooms[2].autoHang = false;
    const plan = planImport(museum, {
      table: 't',
      sheets: sheets(
        ['Photo', 'Titre', 'Hauteur', 'Lien', 'Salle', 'Référence'],
        ['iris.jpg', 'Les Iris', 'grand', 'www.musee.fr/iris', '', ''],
        ['iris.jpg', 'Encore les Iris', '', '', '', ''],
        ['vague', 'La Vague', '900', 'musee', '', ''],
        ['', 'Sans photo', '', '', '', ''],
        ['', 'Inconnue', '', '', '', 'pas-d-oeuvre'],
        ['cypres.jpg', 'Cyprès', '', '', 'Troisième salle', ''],
      ),
      photos: ['iris.jpg', 'vague.jpg', 'vague.png', 'cypres.jpg'],
      fallbackRoom: 'salle-1',
    });
    expect(plan.problems.map((p) => p.text)).toEqual([
      'Ligne 2 : hauteur « grand » illisible ; elle est laissée de côté (en centimètres : 65 ou 65,5).',
      'Ligne 3 : la photo « iris.jpg » sert déjà ligne 2 ; la ligne est laissée de côté.',
      'Ligne 4 : « vague » peut désigner plusieurs photos (vague.jpg, vague.png) ; écrivez le nom complet, avec l’extension.',
      'Ligne 5 : ni photo, ni référence ; la ligne est laissée de côté.',
      'Ligne 6 : la référence « pas-d-oeuvre » ne correspond à aucune œuvre du musée ; la ligne est laissée de côté.',
      'Ligne 7 : les œuvres de « Troisième salle » sont placées à la main ; « Cyprès » ira en réserve.',
    ]);
    expect(plan.works.map((w) => [w.line, w.room, w.values.link])).toEqual([
      [2, 'salle-1', 'https://www.musee.fr/iris'],
      [7, null, undefined],
    ]);
  });

  it('une salle se désigne par son nom, sans souci des accents, par son identifiant ou par son numéro', () => {
    const museum = createMuseum('Essai', 'enfilade');
    const plan = planImport(museum, {
      table: 't',
      sheets: sheets(['Photo', 'Salle'], ['a.jpg', 'troisieme SALLE'], ['b.jpg', 'salle-2'], ['c.jpg', '1'], ['d.jpg', 'Salle 3']),
      photos: ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'],
      fallbackRoom: 'salle-1',
    });
    expect(plan.works.map((w) => w.room)).toEqual(['salle-3', 'salle-2', 'salle-1', 'salle-3']);
  });

  it('les textes d’une autre langue du musée se remplissent, une date ou un artiste par langue restent tels quels', () => {
    const museum = createMuseum('Essai', 'une-salle');
    museum.langs = ['fr', 'en'];
    const { report } = run(museum, [['Photo', 'Titre', 'Titre (anglais)', 'Commentaire (anglais)', 'Dimensions'], ['iris.jpg', 'Les Iris', 'Irises', 'Painted in Saint-Rémy.', '71 × 93 cm']], ['iris.jpg']);
    const iris = byTitle(museum, 'Les Iris');
    expect(iris).toMatchObject({ title: { fr: 'Les Iris', en: 'Irises' }, description: { en: 'Painted in Saint-Rémy.' }, height: 0.71, width: 0.888 });
    expect(report.notes).toEqual([]);
    // Une largeur trop éloignée des proportions de la photo : la largeur suit la photo, et l'éditeur le dit.
    expect(fillWork(museum, iris, { texts: {}, height: 0.8, width: 1.2 })).toBe('80 × 120 cm ne suit pas les proportions de la photo ; la largeur suit la photo (100 cm).');
    expect([iris.height, iris.width]).toEqual([0.8, 1]);
    // Seule la largeur change : la hauteur la suit, sans remarque.
    expect(fillWork(museum, iris, { texts: {}, height: 0.8, width: 1.1 })).toBeNull();
    expect([iris.height, iris.width]).toEqual([0.88, 1.1]);
    iris.year = { fr: 'vers 1889', en: 'c. 1889' };
    fillWork(museum, iris, { texts: {}, year: 'vers 1889' });
    expect(iris.year).toEqual({ fr: 'vers 1889', en: 'c. 1889' });
  });
});
