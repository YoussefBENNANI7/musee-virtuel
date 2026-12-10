/** Texte traduit : une valeur par code de langue ("fr", "en", ...). */
export type L10n = Record<string, string>;

export type WallId = 'north' | 'south' | 'east' | 'west';

/** Style d'architecture du musée : voir styles.ts. */
export type StyleId = 'contemporary' | 'classic';

/** Revêtement de sol : béton ciré, parquet à lames droites, parquet en chevrons (point de Hongrie), dalles de pierre, zellige. */
export type Flooring = 'concrete' | 'parquet' | 'chevron' | 'stone' | 'zellige';
/** Finition des murs : peinture unie, ou badigeon de chaux légèrement nuagé. */
export type WallFinish = 'paint' | 'limewash';
/** Bas des murs : plinthe rapportée, joint creux, ou rien. */
export type Baseboard = 'skirting' | 'shadow-gap' | 'none';
/** Cadre des tableaux : largeur du montant, épaisseur, et vide entre la toile et le cadre. */
/**
 * Modèles de cadres d'une salle (leur liste est dans cadres.ts) : celui d'une œuvre encadrée
 * telle quelle, et celui d'une œuvre sous passe-partout.
 */
export interface DecorFrames {
  plain: string;
  mat: string;
}

export type PaintingGenerator = 'geometric' | 'fields' | 'lines' | 'circles' | 'mosaic' | 'landscape';
export type SculptureGenerator = 'knot' | 'blob' | 'rings' | 'stack' | 'ribbon';
export type SculptureMaterial = 'bronze' | 'marble' | 'patina' | 'lacquer';

export type ModelSource =
  /**
   * Modèle 3D fourni par le musée, au format GLB. `npm run modeles` en prépare les versions
   * allégées (models/web/nom.glb et nom-leger.glb) et l'indique par `web`.
   */
  | { src: string; web?: boolean }
  /** Sculpture fictive dessinée par le moteur à partir d'une graine. */
  | { generator: SculptureGenerator; seed: number }
  /**
   * Pièce de monnaie : un disque de métal qui porte la photo de sa face (`coin`, image carrée
   * cadrée au ras de la pièce). Elle se présente dans une vitrine de la salle (voir `vitrine`).
   * `coinBack` : la photo de son autre face ; le visiteur retourne alors la pièce en l'examinant.
   */
  | { coin: string; coinBack?: string; metal: CoinMetal; /** Vrai pour une monnaie carrée, comme certains qirats. */ square?: boolean };

export type CoinMetal = 'gold' | 'silver' | 'bronze';

export type ImageSource =
  /**
   * Image fournie par le musée. `npm run images` complète les autres champs :
   * dimensions du fichier en pixels, et versions allégées disponibles (grand côté, en pixels).
   */
  | {
      src: string;
      width?: number;
      height?: number;
      variants?: number[];
      /**
       * Zone de la photo d'origine que l'éditeur a gardée en la recadrant : depuis la gauche, depuis le haut,
       * largeur, hauteur (de 0 à 1). Les détails commentés suivent ainsi un nouveau recadrage. Ignorée par le
       * moteur de visite.
       */
      crop?: [number, number, number, number];
    }
  /** Tableau fictif dessiné par le moteur à partir d'une graine. */
  | { generator: PaintingGenerator; seed: number; mono?: boolean };

interface ArtworkBase {
  id: string;
  title: L10n;
  /** Auteur, ou origine pour une œuvre anonyme. S'écrit une fois, ou dans chaque langue si le nom change. */
  artist: string | L10n;
  /** Date, telle qu'elle doit se lire : « 1889 », ou { "fr": "vers 1830", "en": "c. 1830" }. */
  year: string | L10n;
  medium: L10n;
  description: L10n;
  /** Commentaire enregistré, un fichier par langue. Sans fichier, le texte est lu par une voix de synthèse. */
  audio?: L10n;
  /**
   * Texte de l'audioguide, s'il diffère du texte affiché : écrit pour être dit, plus vivant qu'un cartel.
   * Sans lui, l'audioguide lit `description`.
   */
  narration?: L10n;
  /**
   * Témoignage enregistré, en plus du commentaire : par exemple la voix de la commissaire de
   * l'exposition. `label` est le texte du bouton (« Écouter la commissaire »).
   */
  testimony?: { audio: L10n; label: L10n };
  /** Photo de l'œuvre pour la vue simplifiée (utile surtout pour les sculptures). */
  photo?: string;
  /** Mention affichée sous la légende : lieu de conservation de l'œuvre et licence de son image. */
  credit?: L10n;
  /** Adresse de la notice de l'œuvre sur le site du musée qui la conserve. */
  link?: string;
  /**
   * Nom du fichier de la photo déposée dans l'éditeur (« IMG_1234.jpg »). Un tableau d'œuvres
   * importé reconnaît ainsi l'œuvre, et la complète au lieu d'en créer une seconde. Le moteur ne s'en sert pas.
   */
  file?: string;
}

export interface PaintingConfig extends ArtworkBase {
  type: 'painting';
  wall: WallId;
  /** Décalage le long du mur, en mètres, depuis son centre (positif = vers la droite quand on fait face au mur). */
  offset: number;
  width: number;
  height: number;
  image: ImageSource;
  /**
   * Largeur du passe-partout, en mètres, pour une œuvre sur papier : estampe, dessin, photographie.
   * `width` et `height` restent les dimensions de l'œuvre elle-même.
   */
  mat?: number;
  /** Hauteur du centre de l'œuvre, en mètres. Par défaut 1,55 m ; à régler pour une porte ou un tapis. */
  y?: number;
  /** Vrai pour un objet accroché tel quel, sans cadre : porte, panneau de bois, tapis, tenture. */
  frameless?: boolean;
  /**
   * Pour un objet sans cadre : son épaisseur, en mètres. Un panneau épais (un totem d'exposition)
   * avance dans la salle ; il n'a alors pas de cartel à côté de lui. Par défaut : 3 cm.
   */
  thickness?: number;
  /**
   * Pour un panneau épais : angle, en degrés, dont il est tourné par rapport au mur (positif = sa face
   * regarde vers la droite, et sa tranche gauche se montre). Une rangée de totems tournés du même
   * angle dessine un escalier, comme un paravent.
   */
  turn?: number;
  /**
   * Cadre particulier à cette œuvre, à la place de celui de la salle : "gilt" pour le cadre doré
   * classique, ou le nom d'un modèle de cadres.ts ("noir-filet-or", "baguette-chene"…).
   */
  frame?: string;
  /** Détails commentés, montrés dans l'agrandissement de l'œuvre : trois ou quatre suffisent. */
  details?: DetailConfig[];
  /**
   * Verso d'un objet à deux faces accroché à plat : un billet de banque, une carte, une lettre.
   * Le mur montre le recto (`image`) ; le visiteur retourne l'objet dans son agrandissement.
   */
  back?: Extract<ImageSource, { src: string }>;
  /**
   * Dans une salle en rotonde : l'œuvre est présentée dans une niche du mur courbe, à cet angle
   * en degrés (0 = nord, puis dans le sens des aiguilles d'une montre vu de dessus).
   * `wall` et `offset` ne servent alors plus.
   */
  rotunda?: { angle: number };
  /**
   * Vrai pour un document posé contre la vitre d'un guichet, face à la salle : il faut un comptoir vitré
   * le long de son mur (`counters`). `offset` et `y` le placent sur la vitre, entre le plateau du comptoir
   * et sa lisse. Il se montre comme une feuille, sans cadre ni projecteur ; son cartel vient dessous.
   */
  counter?: boolean;
}

/** Un détail à regarder de près dans un tableau. */
export interface DetailConfig {
  /** Position dans l'image, de 0 à 1 : [depuis la gauche, depuis le haut]. */
  at: [number, number];
  title: L10n;
  text: L10n;
}

export interface SculptureConfig extends ArtworkBase {
  type: 'sculpture';
  /** Position dans la salle, en mètres, depuis son centre : [x, z]. */
  position: [number, number];
  /** Hauteur de la sculpture seule. */
  height: number;
  /** Hauteur du socle. */
  plinth: number;
  /**
   * Part de lumière gardée par un modèle numérisé, entre 0 et 1 (1 par défaut). À baisser pour une
   * matière très claire, comme une porcelaine blanche, qui perdrait son relief en pleine lumière.
   */
  tone?: number;
  /** Rotation de la sculpture sur son socle, en degrés, vue de dessus dans le sens inverse des aiguilles d'une montre. */
  turn?: number;
  model: ModelSource;
  /**
   * Pour une pièce de monnaie : la vitrine de la salle qui la présente, et sa place dedans
   * (0 = au centre, sur le cube le plus haut ; 1 et 2 = devant ; 3 et 4 = derrière).
   * `position` et `plinth` ne servent alors plus ; `height` est le diamètre de la pièce.
   */
  vitrine?: { id: string; slot: number };
  /**
   * Côté du socle qui porte le cartel : celui qui regarde ce mur de la salle (« east » par défaut).
   * À choisir du côté d'où le visiteur arrive.
   */
  cardSide?: WallId;
  /**
   * Côté du socle, en mètres. Sans lui, le socle suit l'emprise de la sculpture (de 50 cm à 1,30 m).
   * À donner pour un objet posé à plat, qui ne doit pas dépasser de son socle.
   */
  plinthSide?: number;
  /**
   * Cloche de verre posée sur le socle, autour de l'objet : la présentation habituelle d'un petit objet
   * fragile. Le socle prend alors la mesure de l'objet, qui ne doit pas dépasser de sa cloche.
   */
  hood?: boolean;
  /**
   * Photographie de l'objet réel, pour un objet reconstitué en 3D : sa fiche la montre, et le
   * visiteur peut comparer le modèle à ce qui a servi à le construire.
   */
  sourcePhoto?: string;
  /** Matière d'une sculpture dessinée par le moteur. Un modèle numérisé porte la sienne. */
  material?: SculptureMaterial;
  color?: string;
}

export type ArtworkConfig = PaintingConfig | SculptureConfig;

export interface BenchConfig {
  /** Position dans la salle, en mètres, depuis son centre : [x, z]. */
  position: [number, number];
  /** Par défaut le banc est allongé d'est en ouest ; `rotated` le tourne d'un quart de tour. */
  rotated?: boolean;
}

export type CeilingConfig =
  | { type: 'flat' }
  /**
   * Verrière centrale. `margin` : distance entre la verrière et les murs, en mètres.
   * `bars: 'fine'` : traverses plus fines, claires comme le plafond, au lieu de se découper en sombre sur le ciel.
   */
  | { type: 'skylight'; margin?: number; bars?: 'fine' }
  /**
   * Plafond flottant : un panneau abaissé de `drop` mètres, détaché des murs par une gorge
   * lumineuse large de `inset` mètres. La lumière cachée dans la gorge lave le haut des murs.
   */
  | { type: 'cove'; inset?: number; drop?: number };

/**
 * Faux plafond : un plafond suspendu qui court le long d'un mur et ne couvre qu'une partie de la salle.
 * Son bord libre peut dessiner une courbe ; sa sous-face porte des spots encastrés, qui éclairent ce qu'il couvre.
 */
export interface SoffitConfig {
  /** Mur le long duquel il court, d'un bout à l'autre. */
  wall: WallId;
  /**
   * Avancée dans la salle, en mètres, comptée depuis le mur. Une valeur : un bord droit. Plusieurs : le bord passe
   * par ces avancées, réparties de gauche à droite quand on regarde le mur, et va de l'une à l'autre en courbe.
   */
  depth: number | number[];
  /** Retombée : hauteur dont il descend sous le plafond de la salle, en mètres (0,6 par défaut). */
  drop?: number;
  /** Couleur ("#rrggbb"). Par défaut, celle du plafond de la salle. */
  color?: string;
  /** Écart entre les spots encastrés, en mètres (1,2 par défaut) ; 0 pour un faux plafond sans spots. */
  spots?: number;
}

/**
 * Rotonde : la salle garde son plan rectangulaire, mais le visiteur évolue dans un cercle
 * bâti à l'intérieur (mur courbe, coupole ajourée, anneau de laiton au sol).
 */
export interface RotundaConfig {
  /** Rayon du mur courbe, en mètres. Par défaut : le plus grand cercle qui tient dans la salle. */
  radius?: number;
  /** Hauteur du mur courbe, là où naît la coupole. Par défaut : les deux tiers de la hauteur de la salle. */
  wallHeight?: number;
  /** Angle, en degrés, d'une niche tendue de rouge. */
  niche?: number;
  /** Angle, en degrés, d'une porte ronde de chambre forte, ouverte vers l'intérieur. */
  vaultDoor?: number;
  /**
   * Vrai si l'on entre par cette porte : le mur courbe est alors percé à cet endroit. Il faut
   * déclarer, en face, une porte ordinaire sur le mur de la salle (au nord pour 0, à l'est pour 90, etc.).
   */
  passage?: boolean;
  /**
   * Éclat de la coupole étoilée, tel que l'œil le perçoit, de 0 à 1,5 : 1 par défaut ; moins, elle s'efface devant
   * les œuvres ; au-delà de 1, elle éclaire la salle comme un plafond lumineux.
   */
  dome?: number;
  /**
   * Dessin de la coupole : "grid", des étoiles en quadrillage régulier (par défaut) ; "radial", des couronnes
   * d'étoiles qui se resserrent vers le sommet, autour d'une rosace, comme les coupoles de bois doré andalouses.
   */
  domePattern?: 'grid' | 'radial';
  /** Clarté de la paroi de coffres, de 0 à 2 : 1 par défaut ; moins, elle recule dans l'ombre ; plus, pour une salle claire. */
  safes?: number;
  /**
   * Matières de la rotonde, pour une autre ambiance que la chambre forte de laiton patiné et de noyer.
   * Chaque couleur donnée remplace la matière d'origine ; les autres restent.
   */
  palette?: RotundaPalette;
  /**
   * Vrai pour poser le cartel sous chaque œuvre du mur courbe, plutôt qu'à sa droite : pour des œuvres serrées en
   * rangée, dont chacune recouvrirait le cartel de sa voisine.
   */
  labelsBelow?: boolean;
  /**
   * Frise d'étoffe tendue devant la paroi de coffres, de `from` à `to` mètres de haut : un fond calme pour les œuvres
   * accrochées au mur courbe. Bordée de laiton. Tout autour de la salle, ou seulement en panneaux : `spans`, des paires
   * d'angles [début, fin] en degrés (0 = nord, 90 = est), derrière chaque groupe d'œuvres.
   */
  frieze?: { from: number; to: number; color: string; spans?: [number, number][] };
  /** Faux pour accrocher les œuvres du mur courbe sans leur niche de laiton (avec un passe-partout, par exemple). */
  niches?: boolean;
}

/** Pages imprimées et pliées, suspendues à des fils, qui montent en traînée depuis un point de la salle. */
export interface FlyingPagesConfig {
  /** Point d'envol, depuis le centre de la salle : [x, z]. La plus basse passe à 2,1 m, au-dessus des têtes. */
  position: [number, number];
  /** Photographies imprimées sur les feuilles, reprises dans l'ordre. Sans elles, des feuilles de texte. */
  images?: string[];
  /** Nombre de feuilles, de 3 à 16 (9 par défaut). */
  count?: number;
  /** Direction où le vent les emporte, en degrés : 0 = nord, 90 = est (par défaut). */
  direction?: number;
}

/** Couleurs des matières d'une rotonde ("#rrggbb"), toutes facultatives. */
export interface RotundaPalette {
  /** Portes des coffres : un métal satiné de cette teinte (acier, laiton clair…). */
  doors?: string;
  /** Fond de la paroi, entre les portes. */
  joints?: string;
  /** Mur au-dessus des coffres : peint de cette couleur, à la place du lambris de noyer. */
  panelling?: string;
  /** Plinthe, au pied du mur. */
  base?: string;
  /** Tenture de la niche. */
  niche?: string;
  /** Résille de la coupole, entre les étoiles. */
  lattice?: string;
}

/** Musique de fond d'une salle. Le fichier est égalisé à -23 LUFS : le moteur le joue bas, sous les voix. */
export interface MusicConfig {
  /** Fichier, dans le dossier du musée (par exemple "audio/musique-hall.mp3"). */
  src: string;
  /** Volume, de 0 à 2 : 1 par défaut. */
  volume?: number;
  /**
   * Boucle sans couture : début et fin, en secondes, de la partie qui se répète (une ambiance composée).
   * Sans elle, tout le fichier se répète (une pièce de musique, qui reprend du début une fois finie).
   */
  loop?: [number, number];
  /** Mention de l'œuvre, de l'interprète et des droits, montrée au survol du bouton de son. */
  credit?: L10n;
}

/** Vitrine sur socle : une cloche de verre sur des cubes noirs, pour une à cinq pièces de monnaie. */
export interface VitrineConfig {
  id: string;
  /** Position dans la salle, en mètres, depuis son centre : [x, z]. */
  position: [number, number];
  /** Titre lettré sur la face avant du socle, par exemple le nom d'une dynastie. */
  title?: L10n;
}

/**
 * Comptoir de banque à guichets, le long d'un mur. Écrire seulement le nom du mur ("west") revient à
 * `{ "wall": "west" }` : un comptoir aux guichets ouverts.
 */
export interface CounterConfig {
  wall: WallId;
  /**
   * Vrai pour fermer chaque guichet d'une vitre, du plateau jusqu'à la lisse. Des documents (`counter` d'un
   * tableau) et des lettres (`counter` d'un lettrage) peuvent alors y être posés, face à la salle.
   */
  glass?: boolean;
}

/**
 * Zone marquée au sol : un rectangle de couleur bordé d'un filet, comme un tapis ou une incrustation.
 * Elle réunit plusieurs objets en un îlot ; le visiteur marche dessus librement.
 */
export interface ZoneConfig {
  /** Centre de la zone dans la salle, en mètres : [x, z]. */
  position: [number, number];
  /** Largeur (x) et profondeur (z), en mètres. */
  size: [number, number];
  /** Couleur de la zone. Par défaut : le bois du décor. */
  color?: string;
  /** Couleur du filet qui la borde. Par défaut : celle des plinthes du décor. */
  border?: string;
}

/**
 * Lettrage posé sur un mur, comme des lettres adhésives : un titre de section, ou un court texte
 * d'introduction. Ce n'est pas une œuvre : on ne clique pas dessus.
 */
export interface LetteringConfig {
  /** Mur qui porte le lettrage. Dans une rotonde, on donne plutôt `angle`. */
  wall?: WallId;
  /** Dans une rotonde : angle, en degrés, du point du mur courbe où le lettrage est centré (0 = nord, 90 = est). */
  angle?: number;
  /** Décalage le long du mur, en mètres, depuis son centre (comme pour un tableau). Sans objet dans une rotonde. */
  offset?: number;
  /** Hauteur du centre du lettrage, en mètres. Par défaut : 2,3 m pour un titre, 1,5 m pour un texte. */
  y?: number;
  text: L10n;
  /** Un titre tient sur une ligne, en grandes lettres ; un texte est composé en paragraphe. */
  kind?: 'title' | 'text';
  /** Hauteur d'une ligne, en mètres. Par défaut : 0,22 m pour un titre, 0,055 m pour un texte. */
  height?: number;
  /** Pour un texte : largeur du paragraphe, en mètres. Par défaut : 1,6 m. */
  width?: number;
  /** Couleur des lettres. Par défaut : sombre dans une salle claire, claire dans une salle sombre. */
  color?: string;
  /** Vrai pour des lettres posées sur la vitre des guichets d'un comptoir vitré, le long de ce mur, comme une dorure sur verre. */
  counter?: boolean;
}

/** Couleurs d'une salle. Celles qui manquent sont celles du style du musée. */
export interface DecorColors {
  wall?: string;
  floor?: string;
  ceiling?: string;
  /** Plinthes, joints creux, piétement des bancs. */
  trim?: string;
  /** Socles des sculptures. */
  plinth?: string;
  /** Bois du mobilier. */
  wood?: string;
  /** Rails et projecteurs. */
  fixture?: string;
}

/**
 * Décor d'une salle : ce qui lui donne son ambiance, sans toucher à son plan ni à ses œuvres.
 * On part d'un décor de la bibliothèque (`preset`, voir decors.ts), puis on corrige au besoin
 * réglage par réglage. Tout est facultatif : sans décor, la salle suit le style du musée.
 */
export interface DecorConfig {
  /** Nom d'un décor de la bibliothèque. */
  preset?: string;
  colors?: DecorColors;
  floor?: Flooring;
  walls?: WallFinish;
  /** Brillance du sol : 0 = mat, 1 = miroir. Visible au niveau de qualité le plus élevé. */
  gloss?: number;
  baseboard?: Baseboard;
  /** Hauteur, en mètres, d'un soubassement de zellige au bas des murs. */
  dado?: number;
  /** Hauteur, en mètres, d'une frise de plâtre sculpté en haut des murs. */
  frieze?: number;
  /** Plafond de cèdre peint, à solives et caissons. */
  cedar?: boolean;
  /** Plafond proposé par le décor. Celui que la salle déclare elle-même (`ceiling`) l'emporte. */
  ceiling?: Exclude<CeilingConfig, { type: 'skylight' }>;
  /** Modèles de cadres de la salle, à la place de ceux du décor ou du style. */
  frames?: Partial<DecorFrames>;
  light?: {
    /** Niveau général : 1 = galerie claire, moins pour une salle tamisée. */
    level?: number;
    /** Teinte de la lumière, par exemple "#fff1e0" pour une lumière chaude. */
    tint?: string;
    /** Force du faisceau des projecteurs sur les murs : 1 = normal, 0 = aucun. */
    spots?: number;
    /**
     * Éclairage d'accent des objets sur socle : un faisceau tombe du plafond sur chacun, son socle et le sol
     * autour de lui s'éclairent. 0 = aucun (par défaut), 1 = normal. Fait pour une salle tamisée.
     */
    accents?: number;
  };
  /** Cartels clairs (par défaut) ou sombres, pour une salle obscure. */
  labels?: 'light' | 'dark';
}

/**
 * Une salle est un rectangle du plan. Les salles voisines se touchent : l'épaisseur
 * des murs, définie par le style, est prise à parts égales de chaque côté de la limite.
 */
export interface RoomConfig {
  id: string;
  name: L10n;
  /** Centre de la salle dans le musée : [x, z]. Le nord est vers les z négatifs. */
  position: [number, number];
  /** Largeur (x), hauteur (y), profondeur (z), en mètres. */
  size: [number, number, number];
  /** Décor de la salle : le nom d'un décor de la bibliothèque, ou un décor détaillé. */
  decor?: string | DecorConfig;
  /** Couleur des murs, si différente de celle du décor. */
  wall?: string;
  /** Plafond plat par défaut. */
  ceiling?: CeilingConfig;
  /** Niveau d'éclairage de la salle : 1 = normal, moins pour une ambiance tamisée. Remplace celui du décor. */
  light?: number;
  /** Bancs, posés au sol. */
  benches?: BenchConfig[];
  /** Fontaine à bassin en étoile, posée au sol. Position depuis le centre de la salle : [x, z]. */
  fountain?: { position: [number, number] };
  /** Lanternes de laiton suspendues. Position de chacune depuis le centre de la salle : [x, z]. */
  lanterns?: [number, number][];
  /**
   * Murs longés par un comptoir de banque à guichets : bois, plateau de pierre, montants et lisse de laiton.
   * Pour chacun, le nom du mur, ou un comptoir détaillé (voir CounterConfig), par exemple vitré.
   */
  counters?: (WallId | CounterConfig)[];
  /** Cubes suspendus au plafond, dont les faces portent des photographies. */
  /** Cubes suspendus : leurs photographies sur les côtés, et, facultative, une image sous chacun (`bottom`), vue d'en bas. */
  cubes?: { position: [number, number]; images: string[]; bottom?: string };
  /** Pages qui s'envolent au-dessus d'un point de la salle (un grand livre ouvert) : voir FlyingPagesConfig. */
  flyingPages?: FlyingPagesConfig;
  /** Présentation de la salle, que le visiteur écoute en y entrant. `audio` : enregistrement par langue. */
  intro?: { text: L10n; audio?: L10n };
  /** Musique de fond de la salle : elle se fond dans celle de la salle suivante, et baisse sous les voix. */
  music?: MusicConfig;
  /** Faux plafond le long d'un mur : voir SoffitConfig. */
  soffit?: SoffitConfig;
  /** Salle en rotonde : voir RotundaConfig. */
  rotunda?: RotundaConfig;
  /** Vitrines à pièces de monnaie. */
  vitrines?: VitrineConfig[];
  /** Zones marquées au sol, pour réunir des objets en îlots. */
  zones?: ZoneConfig[];
  /** Lettrages muraux : titres de section, texte d'introduction. */
  lettering?: LetteringConfig[];
  /**
   * Accrochage automatique, tenu par l'éditeur : les tableaux de chaque mur sont répartis à intervalles
   * réguliers, dans l'ordre de la liste. Leur position (`offset`) est alors recalculée à chaque changement.
   */
  autoHang?: boolean;
  artworks: ArtworkConfig[];
}

/** Une porte se déclare d'un seul côté ; l'ouverture dans la salle voisine est déduite. */
export interface DoorConfig {
  room: string;
  wall: WallId;
  offset: number;
  width: number;
  /** Hauteur en mètres, ou "full" pour une ouverture jusqu'au plafond. Par défaut : celle du style. */
  height?: number | 'full';
  /** Porte en arc outrepassé (en fer à cheval), à la manière marocaine. */
  arch?: 'horseshoe';
}

/** Parcours thématique : une suite d'œuvres à voir dans l'ordre. */
export interface TourConfig {
  id: string;
  name: L10n;
  description: L10n;
  /** Identifiants des œuvres, dans l'ordre de visite. */
  stops: string[];
}

/** Couleurs que le musée peut imposer par-dessus celles de son style. */
export interface ThemeConfig {
  wall?: string;
  floor?: string;
  ceiling?: string;
  trim?: string;
  frame?: string;
  plinth?: string;
  wood?: string;
  fixture?: string;
  /** Couleur de l'identité du musée : boutons, liens, repères. */
  accent?: string;
}

/** Un plan de la caméra d'ouverture, dans le repère de la salle de l'accueil (depuis son centre). */
export interface WelcomeShot {
  /** Position de la caméra : x, hauteur au-dessus du sol, z (mètres). */
  position: [number, number, number];
  /** Point qu'elle regarde, dans le même repère. */
  look: [number, number, number];
  /** Champ vertical, en degrés, pour un écran 16:10 ; il s'adapte aux autres écrans. Par défaut : 50. */
  fov?: number;
  /** Durée du trajet depuis le plan précédent, en secondes. Par défaut : 30. Sans effet sur le premier plan. */
  seconds?: number;
}

/** Film d'ouverture : il passe en plein écran, sans le son, avant l'écran d'accueil, puis se fond dans le musée. */
export interface WelcomeVideo {
  /** Fichier vidéo (MP4 ou WebM), depuis le dossier du musée. */
  src: string;
  /** Version plus légère, pour les petits écrans. */
  small?: string;
}

/**
 * Ouverture de la visite. Un film peut passer d'abord (`video`). Puis, derrière l'écran d'accueil, la caméra
 * part du premier plan (`camera`), passe par les suivants et se pose sur le dernier ; quand le visiteur entre,
 * elle le rejoint en douceur à son point de départ. Sans plans, le regard tourne lentement autour du départ.
 */
export interface WelcomeConfig {
  /** Salle qui sert de repère aux plans (obligatoire avec des plans). */
  room?: string;
  /** Plans successifs de la caméra : au moins un, s'il y en a. */
  camera?: WelcomeShot[];
  /** Film d'ouverture. */
  video?: WelcomeVideo;
}

export interface MuseumConfig {
  id: string;
  name: L10n;
  langs: string[];
  defaultLang: string;
  /** Style d'architecture. Par défaut : "contemporary". */
  style?: StyleId;
  theme?: ThemeConfig;
  start: { room: string; position: [number, number]; yaw: number };
  /** Ouverture de la visite, derrière l'écran d'accueil. */
  welcome?: WelcomeConfig;
  rooms: RoomConfig[];
  doors: DoorConfig[];
  tours?: TourConfig[];
  /** Réserve de l'éditeur : œuvres du musée qui ne sont accrochées dans aucune salle. Le moteur les ignore. */
  reserve?: ArtworkConfig[];
  /** Lumière précalculée (`npm run lumiere`) : chemin de son fichier, depuis le dossier du musée. */
  lumiere?: string;
}

export function tr(text: L10n, lang: string): string {
  return text[lang] ?? Object.values(text)[0] ?? '';
}

/** Texte qui s'écrit soit une fois pour toutes les langues, soit dans chaque langue. */
export function loc(text: string | L10n, lang: string): string {
  return typeof text === 'string' ? text : tr(text, lang);
}
