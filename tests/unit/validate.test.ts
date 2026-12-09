import { describe, expect, it } from 'vitest';
import { DECORS, withDecorOverrides } from '../../src/engine/decors';
import { resolveStyle, STYLES } from '../../src/engine/styles';
import type { MuseumConfig, PaintingConfig } from '../../src/engine/types';
import { validateMuseum } from '../../src/engine/validate';
import { counterPlan } from '../../src/engine/furniture';
import { classic, demo, fixture } from './helpers';

const errorsOf = (museum: MuseumConfig, style = classic) =>
  validateMuseum(museum, style)
    .filter((i) => i.level === 'error')
    .map((i) => `${i.where} : ${i.message}`);
const warningsOf = (museum: MuseumConfig, style = classic) =>
  validateMuseum(museum, style)
    .filter((i) => i.level === 'warning')
    .map((i) => `${i.where} : ${i.message}`);

const painting = (museum: MuseumConfig, id: string) =>
  museum.rooms.flatMap((r) => r.artworks).find((a) => a.id === id) as PaintingConfig;

describe('configurations livrées', () => {
  it('le musée de démonstration est valide, sans avertissement', () => {
    const museum = demo();
    expect(validateMuseum(museum, resolveStyle(museum))).toEqual([]);
  });

  it('le musée de démonstration reste valide dans chaque style', () => {
    for (const style of Object.values(STYLES)) {
      expect(errorsOf(demo(), style), style.id).toEqual([]);
    }
  });

  it('le musée de test est valide', () => {
    expect(validateMuseum(fixture(), classic)).toEqual([]);
  });

  it('chaque salle du musée de démonstration a son décor', () => {
    const decors = Object.fromEntries(demo().rooms.map((r) => [r.id, r.decor]));
    expect(decors).toEqual({ atrium: 'pierre-claire', horizons: 'argile-claire', cabinet: 'terre-cuite', galerie: 'nuit', cour: 'pierre-claire', riad: 'riad' });
  });

  it('les deux musées restent valides dans chaque décor de la bibliothèque', () => {
    for (const decor of Object.keys(DECORS)) {
      for (const style of Object.values(STYLES)) {
        expect(errorsOf(withDecorOverrides(demo(), decor), style), `démo, ${decor}, ${style.id}`).toEqual([]);
        expect(errorsOf(withDecorOverrides(fixture(), decor), style), `test, ${decor}, ${style.id}`).toEqual([]);
      }
    }
  });
});

describe('erreurs détectées', () => {
  it('une porte qui ne mène nulle part', () => {
    const museum = fixture();
    museum.doors.push({ room: 'hall', wall: 'south', offset: 0, width: 2 });
    expect(errorsOf(museum)).toContain('Porte de "hall" (mur south) : ne débouche sur aucune salle voisine');
  });

  it('une porte trop étroite, trop large pour son mur, ou dans une salle inconnue', () => {
    const museum = fixture();
    museum.doors[0].width = 0.5;
    museum.doors[1].offset = 4;
    museum.doors.push({ room: 'grenier', wall: 'north', offset: 0, width: 2 });
    const errors = errorsOf(museum);
    expect(errors).toContain('Porte de "hall" (mur north) : trop étroite (minimum 0.9 m)');
    expect(errors).toContain('Porte de "hall" (mur east) : dépasse du mur');
    expect(errors).toContain('Porte de "grenier" (mur north) : salle inconnue');
  });

  it('une salle que plus aucune porte ne dessert', () => {
    const museum = fixture();
    museum.doors = museum.doors.filter((d) => d.wall !== 'west');
    expect(errorsOf(museum)).toContain(
      'Salle "rotonde" : inaccessible depuis la salle de départ : aucune porte n\'y mène',
    );
  });

  it('deux salles qui se chevauchent', () => {
    const museum = fixture();
    museum.rooms[1].position = [8, 0];
    expect(errorsOf(museum)).toContain('Salle "hall" : chevauche la salle "galerie"');
  });

  it('un tableau accroché en travers d’une porte, hors du mur, ou trop haut', () => {
    const museum = fixture();
    painting(museum, 'equilibre-no-7').offset = 3;
    painting(museum, 'petite-fugue').offset = -5.6;
    painting(museum, 'midi-plein').height = 5.5;
    const errors = errorsOf(museum);
    expect(errors).toContain('Œuvre "equilibre-no-7" : accrochée en travers d\'une porte');
    expect(errors).toContain('Œuvre "petite-fugue" : dépasse du mur');
    expect(errors).toContain('Œuvre "midi-plein" : trop haute pour le plafond de la salle');
  });

  it('un tableau gêné par la porte déclarée dans la salle voisine', () => {
    const museum = fixture();
    // Le mur sud du cabinet ne porte aucune déclaration de porte : l'ouverture vient du hall.
    const stray = { ...painting(museum, 'zellige-imaginaire'), id: 'intrus', wall: 'south' as const, offset: -3.5 };
    museum.rooms.find((r) => r.id === 'cabinet')!.artworks.push(stray);
    expect(errorsOf(museum)).toContain('Œuvre "intrus" : accrochée en travers d\'une porte');
  });

  it('un socle dont le côté est donné : une longueur plausible, en mètres', () => {
    const museum = fixture();
    const works = museum.rooms.flatMap((r) => r.artworks);
    const ruban = works.find((a) => a.id === 'ruban')!;
    const orbites = works.find((a) => a.id === 'orbites')!;
    if (ruban.type === 'sculpture') ruban.plinthSide = 12;
    if (orbites.type === 'sculpture') orbites.plinthSide = 0.65;
    const errors = errorsOf(museum);
    expect(errors).toContain('Œuvre "ruban" : côté du socle : indiquez une longueur en mètres, de 0,2 à 2 ("plinthSide")');
    expect(errors.filter((e) => e.includes('orbites'))).toEqual([]);
  });

  it('un cartel de socle tourné vers un mur inconnu, ou une photographie de l’objet sans fichier', () => {
    const museum = fixture();
    const works = museum.rooms.flatMap((r) => r.artworks);
    const ruban = works.find((a) => a.id === 'ruban')!;
    const orbites = works.find((a) => a.id === 'orbites')!;
    if (ruban.type === 'sculpture') ruban.cardSide = 'nord' as never;
    if (orbites.type === 'sculpture') {
      orbites.cardSide = 'north';
      orbites.sourcePhoto = ' ';
    }
    const errors = errorsOf(museum);
    expect(errors).toContain('Œuvre "ruban" : côté du cartel inconnu : "nord" (north, south, east ou west)');
    expect(errors).toContain('Œuvre "orbites" : photographie de l\'objet réel : indiquez son fichier dans "sourcePhoto"');
    // Un côté connu et une photographie nommée ne posent aucun problème.
    if (orbites.type === 'sculpture') orbites.sourcePhoto = 'images/orbites.webp';
    expect(errorsOf(museum).filter((e) => e.includes('"orbites"'))).toEqual([]);
  });

  it('une sculpture posée dans un mur', () => {
    const museum = fixture();
    const sculpture = museum.rooms.flatMap((r) => r.artworks).find((a) => a.id === 'ruban')!;
    if (sculpture.type === 'sculpture') sculpture.position = [4.4, 0];
    expect(errorsOf(museum)).toContain('Œuvre "ruban" : posée hors de la salle ou trop près d\'un mur');
  });

  it('un modèle 3D qui n’est pas un fichier GLB, ou une sculpture sans modèle', () => {
    const museum = fixture();
    const works = museum.rooms.flatMap((r) => r.artworks);
    const ruban = works.find((a) => a.id === 'ruban')!;
    const orbites = works.find((a) => a.id === 'orbites')!;
    const galet = works.find((a) => a.id === 'galet-qui-respire')!;
    if (ruban.type === 'sculpture') ruban.model = { src: 'models/ruban.obj' };
    if (orbites.type === 'sculpture') orbites.model = {} as never;
    // Un modèle numérisé porte sa propre matière : le matériau n'est plus exigé.
    if (galet.type === 'sculpture') {
      galet.model = { src: 'models/galet.glb' };
      delete galet.material;
    }
    const errors = errorsOf(museum);
    expect(errors).toContain('Œuvre "ruban" : modèle : le fichier doit être au format GLB');
    expect(errors).toContain('Œuvre "orbites" : modèle : indiquez "src" (fichier GLB) ou un "generator" connu');
    expect(errors.filter((e) => e.includes('galet-qui-respire'))).toEqual([]);
  });

  it('un arc inconnu ou trop étroit, une fontaine contre un mur, un objet sans cadre trop bas', () => {
    const museum = fixture();
    museum.doors[0].arch = 'ogive' as never;
    museum.doors[1].arch = 'horseshoe';
    museum.doors[1].width = 1.2;
    museum.rooms[0].fountain = { position: [4.5, 0] };
    museum.rooms[3].fountain = { position: [0, 0] };
    const door = painting(museum, 'maree-basse');
    door.frameless = true;
    door.height = 3;
    door.y = 1.4;
    const errors = errorsOf(museum);
    expect(errors).toContain('Porte de "hall" (mur north) : arc inconnu : "ogive"');
    expect(errors).toContain('Porte de "hall" (mur east) : trop étroite pour un arc outrepassé (minimum 1,6 m)');
    expect(errors).toContain('Salle "hall" : fontaine : posée hors de la salle ou trop près d\'un mur');
    expect(errors.filter((e) => e.includes('rotonde') && e.includes('fontaine'))).toEqual([]);
    expect(errors).toContain('Œuvre "maree-basse" : trop haute : elle toucherait le sol');
    // Relevée de quinze centimètres, la même pièce tient : un objet sans cadre peut frôler le sol.
    door.y = 1.55;
    expect(errorsOf(museum).filter((e) => e.includes('maree-basse'))).toEqual([]);
  });

  it('un banc posé dans un mur, ou un niveau d’éclairage hors limites', () => {
    const museum = fixture();
    const galerie = museum.rooms.find((r) => r.id === 'galerie')!;
    galerie.benches = [{ position: [0, 3.6], rotated: true }, { position: [3.6, 0], rotated: true }, { position: [3.2, 0] }];
    galerie.light = 3;
    const errors = errorsOf(museum);
    // Le premier banc est bien placé ; le deuxième touche le mur est ; le troisième, en long, dépasse.
    expect(errors.filter((e) => e.includes('banc'))).toEqual([
      'Salle "galerie" : banc n° 2 : posé hors de la salle ou trop près d\'un mur',
      'Salle "galerie" : banc n° 3 : posé hors de la salle ou trop près d\'un mur',
    ]);
    expect(errors).toContain('Salle "galerie" : niveau d\'éclairage invalide (entre 0 et 2)');
  });

  it('un décor inconnu, ou un décor dont un réglage est faux', () => {
    const museum = fixture();
    const [hall, galerie, cabinet, rotonde] = museum.rooms;
    hall.decor = 'rococo';
    galerie.decor = { preset: 'nuit', colors: { wall: 'bleu' }, floor: 'moquette' as never, light: { level: 5, tint: 'chaud' }, gloss: 2 };
    cabinet.decor = { walls: 'crépi' as never, ceiling: { type: 'skylight' } as never, labels: 'fluo' as never, frames: { plain: 'rococo', mat: 'baguette-chene' } };
    rotonde.wall = 'rouge';
    const errors = errorsOf(museum);
    expect(errors).toContain('Salle "hall" : décor inconnu : "rococo" (décors disponibles : pierre-claire, argile-claire, terre-cuite, riad, chambre-forte, guichets, nef, nuit)');
    expect(errors).toContain('Salle "galerie" : décor : couleur invalide pour "wall" : "bleu" (attendu : "#rrggbb")');
    expect(errors).toContain('Salle "galerie" : décor : sol inconnu : "moquette"');
    expect(errors).toContain('Salle "galerie" : décor : niveau d\'éclairage invalide (entre 0 et 2)');
    expect(errors).toContain('Salle "galerie" : décor : teinte de lumière invalide : "chaud" (attendu : "#rrggbb")');
    expect(errors).toContain('Salle "galerie" : décor : brillance du sol invalide (entre 0 et 1)');
    expect(errors).toContain('Salle "cabinet" : décor : finition de mur inconnue : "crépi"');
    expect(errors).toContain('Salle "cabinet" : décor : plafond inconnu : "skylight" (une verrière se déclare sur la salle)');
    expect(errors).toContain('Salle "cabinet" : décor : cartels inconnus : "fluo"');
    expect(errors.filter((e) => e.includes('cadre inconnu'))).toHaveLength(1);
    expect(errors.find((e) => e.includes('cadre inconnu'))).toMatch(/^Salle "cabinet" : décor : cadre inconnu pour "plain" : "rococo" \(cadres disponibles : dore-classique, /);
    expect(errors).toContain('Salle "rotonde" : couleur de mur invalide : "rouge" (attendu : "#rrggbb")');
  });

  it('un plafond flottant trop large ou trop bas pour la salle', () => {
    const museum = fixture();
    museum.rooms[0].ceiling = { type: 'cove', inset: 4.5 };
    museum.rooms[1].ceiling = { type: 'cove', drop: 2 };
    museum.rooms[2].ceiling = { type: 'voûte' } as never;
    const errors = errorsOf(museum);
    expect(errors).toContain('Salle "hall" : plafond flottant : gorge trop large pour la taille de la salle');
    expect(errors).toContain('Salle "galerie" : plafond flottant : trop bas (minimum 2,4 m sous le panneau)');
    expect(errors).toContain('Salle "cabinet" : plafond inconnu : "voûte"');
  });

  it('le cadre du décor compte dans la place qu’un tableau prend sur le mur', () => {
    const museum = fixture();
    const hall = museum.rooms[0];
    // Avec la baguette du style, deux tableaux se touchent presque ; un cadre large les fait se recouvrir.
    const a = painting(museum, 'le-pays-d-avant');
    const b = painting(museum, 'carreaux-de-l-atelier');
    b.offset = a.offset + a.width / 2 + b.width / 2 + 0.16;
    expect(warningsOf(museum).filter((w) => w.includes('recouvre'))).toEqual([]);
    hall.decor = { frames: { plain: 'dore-ancien' } };
    expect(warningsOf(museum).filter((w) => w.includes('recouvre'))).toEqual([
      'Œuvre "le-pays-d-avant" : recouvre l\'œuvre "carreaux-de-l-atelier" sur le mur south',
    ]);
  });

  it('un passe-partout hors limites, ou un lien qui n’est pas une adresse sûre', () => {
    const museum = fixture();
    painting(museum, 'portee').mat = 0.6;
    painting(museum, 'maree-basse').link = 'http://exemple.org/notice';
    painting(museum, 'petite-fugue').link = 'https://exemple.org/notice';
    const errors = errorsOf(museum);
    expect(errors).toContain('Œuvre "portee" : passe-partout invalide (entre 0 et 0,4 m)');
    expect(errors).toContain('Œuvre "maree-basse" : lien invalide : "http://exemple.org/notice" (attendu : une adresse en https://)');
    expect(errors.filter((e) => e.includes('petite-fugue'))).toEqual([]);
  });

  it('un cadre doré est plus large que celui de la salle, et un cadre inconnu est refusé', () => {
    const museum = fixture();
    const a = painting(museum, 'le-pays-d-avant');
    const b = painting(museum, 'carreaux-de-l-atelier');
    b.offset = a.offset + a.width / 2 + b.width / 2 + 0.16;
    expect(warningsOf(museum).filter((w) => w.includes('recouvre'))).toEqual([]);
    a.frame = 'gilt';
    b.frame = 'gilt';
    expect(warningsOf(museum).filter((w) => w.includes('recouvre'))).toHaveLength(1);
    painting(museum, 'portee').frame = 'rococo';
    expect(errorsOf(museum)).toContain('Œuvre "portee" : cadre inconnu : "rococo"');
    // Une œuvre peut aussi demander un modèle par son nom.
    painting(museum, 'portee').frame = 'noir-filet-or';
    expect(errorsOf(museum).filter((e) => e.includes('cadre'))).toEqual([]);
  });

  it('le passe-partout compte dans la place qu’une œuvre prend sur le mur', () => {
    const museum = fixture();
    const a = painting(museum, 'le-pays-d-avant');
    const b = painting(museum, 'carreaux-de-l-atelier');
    b.offset = a.offset + a.width / 2 + b.width / 2 + 0.2;
    expect(warningsOf(museum).filter((w) => w.includes('recouvre'))).toEqual([]);
    // Dix centimètres de carton de chaque côté : les deux œuvres se touchent désormais.
    a.mat = 0.1;
    b.mat = 0.1;
    expect(warningsOf(museum).filter((w) => w.includes('recouvre'))).toHaveLength(1);
  });

  it('des identifiants en double et une étape de parcours inconnue', () => {
    const museum = fixture();
    painting(museum, 'petite-fugue').id = 'equilibre-no-7';
    museum.tours![0].stops.push('fantome');
    const errors = errorsOf(museum);
    expect(errors).toContain('Œuvre "equilibre-no-7" : identifiant utilisé par plusieurs œuvres');
    expect(errors).toContain('Parcours "essentiels" : étape inconnue : "fantome"');
  });

  it('une image sans fichier ni générateur, un style et une salle de départ inconnus', () => {
    const museum = fixture();
    painting(museum, 'equilibre-no-7').image = {} as never;
    museum.style = 'baroque' as never;
    museum.start.room = 'jardin';
    const errors = errorsOf(museum);
    expect(errors).toContain('Œuvre "equilibre-no-7" : image : indiquez "src" (fichier) ou un "generator" connu');
    expect(errors).toContain('Musée : style inconnu : "baroque"');
    expect(errors).toContain('Départ : salle inconnue : "jardin"');
  });

  it('une configuration incomplète produit une erreur lisible plutôt qu’un plantage', () => {
    expect(errorsOf({} as MuseumConfig)).toContain('Musée : aucune salle');
    const museum = fixture();
    delete (museum.rooms[0] as Partial<(typeof museum.rooms)[0]>).size;
    expect(errorsOf(museum).some((e) => e.startsWith('Configuration : structure illisible'))).toBe(true);
  });
});

describe('avertissements', () => {
  it('une traduction manquante', () => {
    const museum = fixture();
    delete painting(museum, 'equilibre-no-7').title.en;
    expect(warningsOf(museum)).toEqual(['Œuvre "equilibre-no-7" : titre : traduction manquante (en)']);
    expect(errorsOf(museum)).toEqual([]);
  });

  it('un auteur, une date ou une mention qui manquent dans une langue', () => {
    const museum = fixture();
    const art = painting(museum, 'petite-fugue');
    art.artist = { fr: 'Hélène Varga' };
    art.year = { fr: 'vers 1958', en: 'c. 1958' };
    art.credit = { fr: 'Musée des Horizons' };
    const warnings = warningsOf(museum);
    expect(warnings).toContain('Œuvre "petite-fugue" : artiste : traduction manquante (en)');
    expect(warnings).toContain('Œuvre "petite-fugue" : mention : traduction manquante (en)');
    expect(warnings.filter((w) => w.includes('date'))).toEqual([]);
  });

  it('un tableau dont les proportions ne sont plus celles de son image', () => {
    const museum = fixture();
    // « Portée » est accrochée avec les proportions de son image (300 × 450) : aucun avertissement.
    expect(warningsOf(museum)).toEqual([]);
    painting(museum, 'portee').width = 1.5;
    expect(warningsOf(museum)).toEqual([
      'Œuvre "portee" : ses proportions ne sont pas celles de son image, qui sera déformée : relancez « npm run images »',
    ]);
  });

  it('deux tableaux qui se recouvrent', () => {
    const museum = fixture();
    painting(museum, 'petite-fugue').offset = -2.4;
    expect(warningsOf(museum)).toEqual(['Œuvre "equilibre-no-7" : recouvre l\'œuvre "petite-fugue" sur le mur north']);
  });
});

describe('verso d’un objet à deux faces', () => {
  it('accepte un verso donné en fichier, et refuse un verso sans fichier', () => {
    const museum = fixture();
    const portee = painting(museum, 'portee');
    portee.back = { src: 'images/portee-verso.webp' };
    expect(validateMuseum(museum, classic)).toEqual([]);
    (portee as { back?: unknown }).back = { src: '  ' };
    expect(errorsOf(museum)).toEqual(['Œuvre "portee" : le verso ("back") doit donner un fichier image : { "src": "images/….webp" }']);
    (portee as { back?: unknown }).back = 'images/portee-verso.webp';
    expect(errorsOf(museum)).toHaveLength(1);
  });

  it('signale un verso sur un tableau dessiné par le moteur : il ne se montrerait pas', () => {
    const museum = fixture();
    const fictif = museum.rooms.flatMap((r) => r.artworks).find((a) => a.type === 'painting' && 'generator' in a.image) as PaintingConfig;
    fictif.back = { src: 'images/verso.webp' };
    expect(warningsOf(museum)).toEqual([`Œuvre "${fictif.id}" : le verso ne se montre que pour une œuvre fournie en fichier image`]);
  });
});

describe('pièce de monnaie à deux faces', () => {
  /** Le musée de test, avec une vitrine et une pièce dans le hall. */
  const withCoin = (model: Record<string, unknown>) => {
    const museum = fixture();
    const hall = museum.rooms[0];
    hall.vitrines = [{ id: 'tresor', position: [3, 2] }];
    hall.artworks.push({ id: 'piece', type: 'sculpture', title: { fr: 'Pièce', en: 'Coin' }, artist: 'Atelier', year: '1900', medium: { fr: 'Argent', en: 'Silver' }, description: { fr: 'Une pièce.', en: 'A coin.' }, position: [0, 0], height: 0.03, plinth: 0.92, vitrine: { id: 'tresor', slot: 0 }, model } as never);
    return museum;
  };

  it('accepte une pièce avec ou sans revers', () => {
    expect(errorsOf(withCoin({ coin: 'images/piece.webp', metal: 'silver' }))).toEqual([]);
    expect(errorsOf(withCoin({ coin: 'images/piece.webp', coinBack: 'images/piece-revers.webp', metal: 'silver' }))).toEqual([]);
  });

  it('refuse un revers qui ne donne pas d’image', () => {
    expect(errorsOf(withCoin({ coin: 'images/piece.webp', coinBack: '', metal: 'silver' }))).toEqual(['Œuvre "piece" : pièce : "model.coinBack" doit donner l\'image de son autre face']);
    expect(errorsOf(withCoin({ coin: 'images/piece.webp', coinBack: 3, metal: 'silver' }))).toHaveLength(1);
  });
});

describe('scénographie : éclairage d’accent, cloche, zones au sol, lettrage mural', () => {
  /** Le musée de test, dont la rotonde (9 m sur 9, des sculptures sur socle) reçoit une scénographie. */
  const staged = (change: (room: MuseumConfig['rooms'][number]) => void) => {
    const museum = fixture();
    change(museum.rooms.find((r) => r.id === 'rotonde')!);
    return museum;
  };

  it('accepte une salle mise en scène', () => {
    const museum = staged((room) => {
      room.decor = { preset: 'nuit', light: { accents: 1 } };
      room.zones = [{ position: [0, 0], size: [3, 2], color: '#3a2618', border: '#b9944a' }];
      room.lettering = [
        { wall: 'north', offset: 0, text: { fr: 'Compter', en: 'Counting' } },
        { wall: 'east', offset: 1, kind: 'text', width: 1.4, text: { fr: 'Un court texte.', en: 'A short text.' } },
      ];
      const sculpture = room.artworks.find((a) => a.type === 'sculpture')!;
      if (sculpture.type === 'sculpture') sculpture.hood = true;
    });
    expect(errorsOf(museum)).toEqual([]);
    expect(warningsOf(museum)).toEqual([]);
  });

  it('dans une rotonde : coupole, coffres, frise, niches, lettrage par angle et titres de vitrine', () => {
    const rotunda = (change: (room: MuseumConfig['rooms'][number]) => void = () => {}) =>
      staged((room) => {
        room.rotunda = { dome: 0.3, safes: 0.4, frieze: { from: 1, to: 2.2, color: '#3a1418' }, niches: false };
        room.lettering = [{ angle: 90, y: 2, height: 0.16, text: { fr: 'Le franc', en: 'The franc' } }];
        room.vitrines = [{ id: 'origines', position: [0, 1.5], title: { fr: 'Les origines', en: 'The origins' } }];
        change(room);
      });
    const before = errorsOf(staged(() => {}));
    const fresh = (museum: MuseumConfig) => errorsOf(museum).filter((e) => !before.includes(e));
    expect(fresh(rotunda())).toEqual([]);
    expect(fresh(rotunda((room) => (room.rotunda!.dome = 2)))).toEqual(['Salle "rotonde" : rotonde : "dome" invalide (entre 0 et 1,5)']);
    // Une salle claire : coupole et coffres au-delà de 1, matières repeintes, cartels sous les œuvres.
    expect(fresh(rotunda((room) => Object.assign(room.rotunda!, { dome: 1.2, safes: 1.8, palette: { doors: '#b9bdc0', niche: '#1f3b5c' }, labelsBelow: true })))).toEqual([]);
    expect(fresh(rotunda((room) => (room.rotunda!.safes = 2.5)))).toEqual(['Salle "rotonde" : rotonde : "safes" invalide (entre 0 et 2)']);
    expect(fresh(rotunda((room) => (room.rotunda!.palette = { doors: 'acier' })))).toEqual(['Salle "rotonde" : rotonde : couleur invalide pour "doors" : "acier" (attendu : "#rrggbb")']);
    expect(fresh(rotunda((room) => (room.rotunda!.palette = { plafond: '#ffffff' } as never)))).toEqual([
      'Salle "rotonde" : rotonde : matière inconnue dans "palette" : "plafond" (doors, joints, panelling, base, niche, lattice)',
    ]);
    expect(fresh(rotunda((room) => (room.rotunda!.frieze = { from: 1, to: 4, color: '#3a1418' })))).toEqual(['Salle "rotonde" : rotonde : frise invalide (de 0,3 m à 3,3 m de haut, sur 20 cm au moins)']);
    expect(fresh(rotunda((room) => (room.rotunda!.frieze = { from: 1, to: 2, color: '#d8ccb2', spans: [[80, 110], [300, 330]] })))).toEqual([]);
    expect(fresh(rotunda((room) => (room.rotunda!.frieze = { from: 1, to: 2, color: '#d8ccb2', spans: [[110, 80]] })))).toEqual([
      'Salle "rotonde" : rotonde : panneaux de frise invalides (des paires d\'angles [début, fin], en degrés, début < fin)',
    ]);
    expect(fresh(rotunda((room) => (room.lettering = [{ wall: 'north', offset: 0, text: { fr: 'Le franc', en: 'The franc' } }])))).toEqual([
      'Salle "rotonde", lettrage n° 1 : dans une rotonde, placez le lettrage par son angle sur le mur courbe ("angle", en degrés, 0 = nord)',
    ]);
    expect(warningsOf(rotunda((room) => (room.vitrines![0].title = { fr: 'Les origines' })))).toContain('Salle "rotonde", vitrine "origines" : titre : traduction manquante (en)');
    // Hors d'une rotonde, un lettrage placé par son angle est refusé.
    const flat = staged((room) => (room.lettering = [{ angle: 90, text: { fr: 'Le franc', en: 'The franc' } }]));
    expect(errorsOf(flat)).toEqual(['Salle "rotonde", lettrage n° 1 : placé par un angle, mais la salle n\'est pas une rotonde']);
  });

  it('musique d’une salle : fichier, volume, boucle et mention', () => {
    expect(errorsOf(staged((room) => (room.music = { src: 'audio/musique.mp3', volume: 0.8, loop: [0.5, 96.5], credit: { fr: 'Domaine public', en: 'Public domain' } })))).toEqual([]);
    expect(errorsOf(staged((room) => (room.music = { src: '../musique.mp3' })))).toEqual(['Salle "rotonde" : musique : fichier invalide (attendu : un chemin dans le dossier du musée, par exemple "audio/musique-hall.mp3")']);
    expect(errorsOf(staged((room) => (room.music = { src: 'audio/musique.mp3', volume: 3 })))).toEqual(['Salle "rotonde" : musique : volume invalide (entre 0 et 2)']);
    expect(errorsOf(staged((room) => (room.music = { src: 'audio/musique.mp3', loop: [10, 5] })))).toEqual(['Salle "rotonde" : musique : boucle invalide (attendu : [début, fin] en secondes, la fin après le début)']);
  });

  it('accepte une verrière à traverses fines, et refuse un autre mot', () => {
    expect(errorsOf(staged((room) => (room.ceiling = { type: 'skylight', bars: 'fine' })))).toEqual([]);
    const museum = staged((room) => (room.ceiling = { type: 'skylight', bars: 'épaisses' as 'fine' }));
    expect(errorsOf(museum)).toEqual(['Salle "rotonde" : verrière : pour des traverses fines, indiquez "fine" dans "bars"']);
  });

  it('refuse un éclairage d’accent hors limites et une cloche mal écrite', () => {
    expect(errorsOf(staged((room) => (room.decor = { preset: 'nuit', light: { accents: 3 } })))).toEqual(['Salle "rotonde" : décor : force de l\'éclairage d\'accent des objets invalide (entre 0 et 2)']);
    const museum = staged((room) => {
      (room.artworks.find((a) => a.type === 'sculpture') as unknown as { hood: unknown }).hood = 'oui';
    });
    expect(errorsOf(museum)).toHaveLength(1);
    expect(errorsOf(museum)[0]).toContain('cloche de verre');
  });

  it('refuse une zone au sol qui dépasse de la salle ou dont la couleur est illisible', () => {
    expect(errorsOf(staged((room) => (room.zones = [{ position: [3.5, 0], size: [3, 2] }])))).toEqual(['Salle "rotonde", zone au sol n° 1 : elle dépasse de la salle']);
    expect(errorsOf(staged((room) => (room.zones = [{ position: [0, 0], size: [0, 2] }])))).toEqual(['Salle "rotonde", zone au sol n° 1 : dimensions invalides']);
    expect(errorsOf(staged((room) => (room.zones = [{ position: [0, 0], size: [2, 2], color: 'brun' }])))).toEqual(['Salle "rotonde", zone au sol n° 1 : couleur invalide : "brun" (attendu : "#rrggbb")']);
  });

  it('refuse un lettrage hors du mur, sur un mur inconnu ou d’un genre inconnu, et signale une traduction manquante', () => {
    const text = { fr: 'Compter', en: 'Counting' };
    expect(errorsOf(staged((room) => (room.lettering = [{ wall: 'north', offset: 6, text }])))).toEqual(['Salle "rotonde", lettrage n° 1 : placé hors du mur']);
    expect(errorsOf(staged((room) => (room.lettering = [{ wall: 'north', offset: 0, y: 9, text }])))).toEqual(['Salle "rotonde", lettrage n° 1 : placé hors du mur, en hauteur']);
    expect(errorsOf(staged((room) => (room.lettering = [{ wall: 'haut' as never, offset: 0, text }])))).toEqual(['Salle "rotonde", lettrage n° 1 : mur inconnu : "haut"']);
    expect(errorsOf(staged((room) => (room.lettering = [{ wall: 'north', offset: 0, kind: 'affiche' as never, text }])))).toEqual(['Salle "rotonde", lettrage n° 1 : genre inconnu : "affiche" (title ou text)']);
    expect(errorsOf(staged((room) => (room.lettering = [{ wall: 'north', offset: 0, height: 2, text }])))).toEqual(['Salle "rotonde", lettrage n° 1 : hauteur de ligne invalide (entre 2 cm et 1 m)']);
    expect(warningsOf(staged((room) => (room.lettering = [{ wall: 'north', offset: 0, text: { fr: 'Compter' } }])))).toEqual(['Salle "rotonde", lettrage n° 1 : texte : traduction manquante (en)']);
  });
});

describe('audioguide : textes, témoignages et présentations de salle', () => {
  it('accepte un musée qui les déclare, et signale un témoignage sans fichier', () => {
    const museum = demo();
    const room = museum.rooms[0];
    room.intro = { text: { fr: 'Bienvenue.', en: 'Welcome.' } };
    const art = room.artworks[0];
    art.narration = { fr: 'Texte dit.', en: 'Spoken text.' };
    art.testimony = { audio: { fr: 'audio/temoin.fr.mp3' }, label: { fr: 'Écouter', en: 'Listen' } };
    expect(errorsOf(museum)).toEqual([]);
    art.testimony = { audio: {}, label: { fr: 'Écouter', en: 'Listen' } };
    expect(errorsOf(museum)).toContain(`Œuvre "${art.id}" : témoignage : indiquez son fichier audio`);
  });
});

describe('faux plafond', () => {
  /** Le musée de test, avec un faux plafond dans sa galerie (8 m sur 12, haute de 4,2 m). */
  const withSoffit = (soffit: unknown, change: (museum: MuseumConfig) => void = () => {}) => {
    const museum = fixture();
    (museum.rooms.find((r) => r.id === 'galerie')! as { soffit?: unknown }).soffit = soffit;
    change(museum);
    return museum;
  };
  const before = errorsOf(fixture());
  const fresh = (museum: MuseumConfig) => errorsOf(museum).filter((e) => !before.includes(e));

  it('accepte un faux plafond au bord droit ou en courbe', () => {
    expect(fresh(withSoffit({ wall: 'east', depth: 2 }))).toEqual([]);
    expect(fresh(withSoffit({ wall: 'west', depth: [1.2, 3, 1.6], drop: 0.8, color: '#f7f5f0', spots: 0 }))).toEqual([]);
  });

  it('refuse un mur inconnu, une avancée ou une retombée impossibles', () => {
    expect(fresh(withSoffit({ wall: 'nord', depth: 2 }))).toEqual(['Salle "galerie" : faux plafond : mur inconnu (north, south, east ou west)']);
    expect(fresh(withSoffit({ wall: 'east', depth: [2, 0.1] }))).toEqual(['Salle "galerie" : faux plafond : avancée invalide (une à huit valeurs, de 0,4 m au moins)']);
    expect(fresh(withSoffit({ wall: 'east', depth: [] }))).toEqual(['Salle "galerie" : faux plafond : avancée invalide (une à huit valeurs, de 0,4 m au moins)']);
    expect(fresh(withSoffit({ wall: 'east', depth: 7 }))).toEqual(['Salle "galerie" : faux plafond : il couvrirait presque toute la salle (laissez au moins 1 m à découvert)']);
    expect(fresh(withSoffit({ wall: 'east', depth: 2, drop: 0.1 }))).toEqual(['Salle "galerie" : faux plafond : retombée trop faible (minimum 0,2 m)']);
    expect(fresh(withSoffit({ wall: 'east', depth: 2, drop: 2 }))).toContain('Salle "galerie" : faux plafond : trop bas (minimum 2,4 m sous sa sous-face)');
    expect(fresh(withSoffit({ wall: 'east', depth: 2, color: 'blanc', spots: 0.2 }))).toEqual([
      'Salle "galerie" : faux plafond : couleur invalide : "blanc" (attendu : "#rrggbb")',
      'Salle "galerie" : faux plafond : écart des spots invalide (0 pour aucun, sinon de 0,6 à 5 m)',
    ]);
  });

  it('ne passe ni sous une verrière, ni dans une rotonde', () => {
    const skylight = (depth: number) => withSoffit({ wall: 'east', depth }, (museum) => (museum.rooms.find((r) => r.id === 'galerie')!.ceiling = { type: 'skylight', margin: 1.8 }));
    expect(fresh(skylight(1.4))).toEqual([]);
    expect(fresh(skylight(2))).toEqual(['Salle "galerie" : faux plafond : il passerait sous la verrière (avancée à réduire, ou marge de la verrière à agrandir)']);
    const round = withSoffit({ wall: 'east', depth: 2 }, (museum) => {
      const room = museum.rooms.find((r) => r.id === 'galerie')!;
      room.rotunda = {};
      room.artworks = [];
      room.benches = [];
      for (const tour of museum.tours ?? []) tour.stops = tour.stops.filter((id) => museum.rooms.some((r) => r.artworks.some((a) => a.id === id)));
    });
    expect(fresh(round)).toContain('Salle "galerie" : faux plafond : une rotonde n\'en reçoit pas');
  });

  it('une œuvre ou une porte ne monte pas plus haut que le faux plafond qui la couvre', () => {
    // Sous une retombée de 1,6 m, la sous-face est à 2,6 m : une œuvre accrochée haut sur le mur est la dépasse.
    const low = (change: (museum: MuseumConfig) => void = () => {}) => withSoffit({ wall: 'east', depth: 2, drop: 1.6 }, change);
    expect(fresh(low())).toEqual([]);
    expect(fresh(low((museum) => (painting(museum, 'partition-pour-le-vent').y = 2.1)))).toEqual(['Œuvre "partition-pour-le-vent" : trop haute pour le faux plafond de la salle']);
    // Sur le mur d'en face, hors du faux plafond, la même hauteur convient.
    expect(fresh(low((museum) => (painting(museum, 'portee').y = 2.1)))).toEqual([]);
    // La porte du hall ouvre dans le mur ouest de la galerie : un faux plafond bas, de ce côté, lui barre le passage.
    expect(fresh(withSoffit({ wall: 'west', depth: 2, drop: 1.6 }))).toEqual(['Salle "galerie" : faux plafond : une porte monte plus haut que lui']);
  });
});

describe('pages qui s’envolent', () => {
  const withPages = (pages: unknown) => {
    const museum = fixture();
    (museum.rooms.find((r) => r.id === 'galerie')! as { flyingPages?: unknown }).flyingPages = pages;
    return museum;
  };
  const before = errorsOf(fixture());
  const fresh = (museum: MuseumConfig) => errorsOf(museum).filter((e) => !before.includes(e));

  it('accepte des pages au-dessus d’un point de la salle', () => {
    expect(fresh(withPages({ position: [0, 1] }))).toEqual([]);
    expect(fresh(withPages({ position: [0, 1], count: 12, images: ['images/a.webp'] }))).toEqual([]);
  });

  it('refuse un point hors de la salle, un nombre ou des images invalides', () => {
    expect(fresh(withPages({ position: [3.9, 0] }))).toEqual(['Salle "galerie" : pages volantes : point d\'envol hors de la salle ou trop près d\'un mur']);
    expect(fresh(withPages({ position: [0, 0], count: 40 }))).toEqual(['Salle "galerie" : pages volantes : nombre de feuilles invalide (de 3 à 16)']);
    expect(fresh(withPages({ position: [0, 0], images: 'a.webp' }))).toEqual(['Salle "galerie" : pages volantes : "images" doit être une liste de fichiers']);
  });
});

describe('ouverture de la visite', () => {
  const withWelcome = (welcome: unknown) => {
    const museum = fixture();
    (museum as { welcome?: unknown }).welcome = welcome;
    return museum;
  };
  const shot = (position: number[], look = [0, 1.8, -4], more = {}) => ({ position, look, ...more });

  it('accepte une caméra qui avance dans le musée', () => {
    expect(errorsOf(withWelcome({ room: 'hall', camera: [shot([0, 2.2, 3.5], [0, 1.8, -4], { fov: 45 }), shot([0, 1.9, 1], [0, 1.7, -4], { seconds: 6 })] }))).toEqual([]);
    // Un plan peut se tenir dans une autre salle que celle qui sert de repère.
    expect(errorsOf(withWelcome({ room: 'hall', camera: [shot([10, 2, 0], [10, 2, -5])] }))).toEqual([]);
  });

  it('refuse une salle inconnue, une caméra sans plan, ou des plans mal écrits', () => {
    expect(errorsOf(withWelcome({ room: 'nulle-part', camera: [shot([0, 2, 0])] }))).toEqual(['Accueil : salle inconnue : "nulle-part"']);
    expect(errorsOf(withWelcome({ room: 'hall', camera: [] }))).toEqual(["Accueil : la caméra de l'ouverture a besoin d'au moins un plan"]);
    expect(errorsOf(withWelcome({ room: 'hall', camera: [{ position: [0, 2], look: [0, 2, -4] }] }))).toEqual([
      'Accueil, plan 1 : la position de la caméra et le point regardé ont chacun trois nombres : x, hauteur, z',
    ]);
    expect(errorsOf(withWelcome({ room: 'hall', camera: [shot([0, 2, 0], [0, 2, 0])] }))).toEqual(['Accueil, plan 1 : le point regardé se confond avec la caméra']);
  });

  it('garde la caméra dans le musée, entre le sol et le plafond, avec un champ et une durée raisonnables', () => {
    expect(errorsOf(withWelcome({ room: 'hall', camera: [shot([0, 2, 30])] }))).toEqual(['Accueil, plan 1 : la caméra est hors du musée']);
    expect(errorsOf(withWelcome({ room: 'hall', camera: [shot([0, 4.1, 0])] }))).toEqual([
      'Accueil, plan 1 : la caméra se tient entre 0,3 m du sol et 0,2 m sous le plafond (4.2 m dans la salle "hall")',
    ]);
    expect(errorsOf(withWelcome({ room: 'hall', camera: [shot([0, 2, 0], [0, 2, -4], { fov: 120 })] }))).toEqual(['Accueil, plan 1 : le champ de la caméra va de 20 à 90 degrés']);
    expect(errorsOf(withWelcome({ room: 'hall', camera: [shot([0, 2, 0]), shot([0, 2, 1], [0, 2, -4], { seconds: 0 })] }))).toEqual([
      'Accueil, plan 2 : la durée du trajet va de plus de 0 à 300 secondes',
    ]);
  });
});

describe('film d’ouverture', () => {
  const withWelcome = (welcome: unknown) => {
    const museum = fixture();
    (museum as { welcome?: unknown }).welcome = welcome;
    return museum;
  };
  const refus = 'Accueil : film d\'ouverture : un fichier vidéo (.mp4 ou .webm) du dossier du musée, par exemple "videos/intro.mp4"';

  it('accepte un film, seul ou avec des plans de caméra', () => {
    expect(errorsOf(withWelcome({ video: { src: 'videos/intro.mp4', small: 'videos/intro-720.mp4' } }))).toEqual([]);
    expect(errorsOf(withWelcome({ video: { src: 'videos/intro.webm' }, room: 'hall', camera: [{ position: [0, 2, 3], look: [0, 2, -4] }] }))).toEqual([]);
  });

  it('refuse un film hors du dossier du musée, ou qui n’est pas une vidéo, et une ouverture vide', () => {
    expect(errorsOf(withWelcome({ video: { src: 'https://exemple.org/intro.mp4' } }))).toEqual([refus]);
    expect(errorsOf(withWelcome({ video: { src: 'videos/../../intro.mp4' } }))).toEqual([refus]);
    expect(errorsOf(withWelcome({ video: { src: 'videos/intro.mov' } }))).toEqual([refus]);
    expect(errorsOf(withWelcome({ video: { src: 'videos/intro.mp4', small: 42 } }))).toEqual([refus]);
    expect(errorsOf(withWelcome({}))).toEqual(["Accueil : l'ouverture n'a ni plan de caméra ni film"]);
  });
});

describe('dessous des cubes et coupole en couronnes', () => {
  it('accepte une image sous les cubes et une coupole rayonnante, refuse le reste', () => {
    const museum = fixture();
    const room = museum.rooms.find((r) => r.id === 'galerie')!;
    room.cubes = { position: [0, 0], images: ['images/a.webp'], bottom: 'images/logo.webp' };
    expect(errorsOf(museum)).toEqual([]);
    room.cubes.bottom = 'https://exemple.org/logo.webp';
    expect(errorsOf(museum)).toEqual(['Salle "galerie" : cubes : "bottom" doit être une image du dossier du musée, par exemple "images/logo.webp"']);
  });

  it('refuse un dessin de coupole inconnu', () => {
    const museum = fixture();
    const room = museum.rooms.find((r) => r.id === 'rotonde')!;
    room.rotunda = { ...(room.rotunda ?? {}), domePattern: 'radial' };
    const before = errorsOf(museum);
    expect(before).toEqual([]);
    (room.rotunda as { domePattern: string }).domePattern = 'spirale';
    expect(errorsOf(museum)).toEqual(['Salle "rotonde" : rotonde : dessin de coupole inconnu dans "domePattern" ("grid" ou "radial")']);
  });
});


describe('comptoir vitré : documents et lettres sur la vitre des guichets', () => {
  /** Le cabinet du musée de test, longé au nord par un comptoir vitré, avec un document sur la vitre du deuxième guichet. */
  function withGlass() {
    const museum = fixture();
    const room = museum.rooms.find((r) => r.id === 'cabinet')!;
    room.counters = [{ wall: 'north', glass: true }];
    const plan = counterPlan(room, 'north', classic.wallThickness);
    const doc = { ...painting(museum, 'crepuscule-interieur'), id: 'recu', offset: plan.posts[1] + plan.bay / 2, width: 0.2, height: 0.15, y: 1.6, counter: true };
    room.artworks.push(doc);
    room.lettering = [{ wall: 'north', counter: true, offset: plan.posts[1] + plan.bay / 2, y: 2.05, height: 0.09, text: { fr: 'Guichet', en: 'Counter' } }];
    return { museum, room, plan, doc: doc as PaintingConfig };
  }

  it('accepte un comptoir écrit par son mur ou en détail, et un document ou des lettres sur sa vitre', () => {
    const { museum, room } = withGlass();
    expect(errorsOf(museum)).toEqual([]);
    // Les tableaux du mur, derrière le comptoir, ne sont pas « recouverts » par les documents de la vitre.
    expect(warningsOf(museum)).toEqual([]);
    room.counters = ['south', { wall: 'north', glass: true }];
    expect(errorsOf(museum)).toEqual([]);
  });

  it('refuse un comptoir sur un mur inconnu, deux comptoirs sur un même mur, une vitre mal écrite', () => {
    const { museum, room } = withGlass();
    room.counters = ['nord' as never, { wall: 'north', glass: true }, 'north', { wall: 'east', glass: 'oui' as never }];
    expect(errorsOf(museum)).toEqual([
      'Salle "cabinet", comptoir n° 1 : mur inconnu : "nord" (north, south, east ou west)',
      'Salle "cabinet", comptoir n° 3 : le mur north a déjà son comptoir',
      'Salle "cabinet", comptoir n° 4 : vitre : indiquez true ou false dans "glass"',
    ]);
  });

  it('sans vitre le long de son mur, un document ou des lettres ne peuvent s’y poser', () => {
    const { museum, room } = withGlass();
    room.counters = ['north'];
    expect(errorsOf(museum)).toEqual([
      'Salle "cabinet", lettrage n° 1 : posé sur la vitre d\'un guichet, mais aucun comptoir vitré ne longe ce mur (dans "counters" : { "wall": …, "glass": true })',
      'Œuvre "recu" : posée sur la vitre d\'un guichet, mais aucun comptoir vitré ne longe ce mur (dans "counters" : { "wall": …, "glass": true })',
    ]);
  });

  it('un document tient dans la vitre, entre le plateau et la lisse, sans chevaucher un montant', () => {
    const { museum, room, plan, doc } = withGlass();
    doc.y = 1.1;
    expect(errorsOf(museum)).toEqual(['Œuvre "recu" : dépasse de la vitre en hauteur : elle va de 1,05 m à 2,22 m du sol']);
    doc.y = 1.6;
    doc.offset = plan.length / 2;
    expect(errorsOf(museum)).toContain('Œuvre "recu" : dépasse de la vitre du comptoir');
    doc.offset = plan.posts[2];
    expect(errorsOf(museum)).toEqual([]);
    expect(warningsOf(museum)).toEqual(['Œuvre "recu" : à cheval sur un montant de laiton : décalez-la pour qu\'elle tienne dans une seule vitre']);
    doc.offset = plan.posts[1] + plan.bay / 2;
    doc.frame = 'gilt';
    expect(warningsOf(museum)).toEqual(['Œuvre "recu" : sur la vitre d\'un guichet, une œuvre n\'a ni cadre, ni passe-partout, ni angle : "frame", "mat" et "turn" ne servent pas']);
    room.lettering![0].y = 2.3;
    expect(errorsOf(museum)).toEqual(['Salle "cabinet", lettrage n° 1 : déborde de la vitre en hauteur : elle va de 1,05 m à 2,22 m du sol']);
  });

  it('deux documents de la vitre ne se gênent que s’ils se recouvrent en largeur et en hauteur', () => {
    const { museum, room, doc } = withGlass();
    const above = { ...doc, id: 'recu-2', y: 1.85 };
    room.artworks.push(above);
    expect(warningsOf(museum)).toEqual([]);
    above.y = 1.7;
    expect(warningsOf(museum)).toEqual(['Œuvre "recu" : recouvre l\'œuvre "recu-2" sur la vitre du comptoir north']);
  });
});
