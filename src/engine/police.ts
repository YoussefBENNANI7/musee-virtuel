/**
 * Police à empattements du musée : titres et textes de l'interface, cartels, lettrage mural, fiche du casque.
 *
 * Elle est livrée avec le musée, au lieu d'être demandée à l'appareil du visiteur : chaque appareil n'a pas
 * les mêmes polices (Georgia manque sur la plupart des téléphones Android), et le musée changeait donc de
 * visage d'un écran à l'autre. Georgia reste la police de secours, le temps du chargement.
 *
 * `?police=newsreader|fraunces|cormorant|georgia` dans l'adresse montre le musée dans une autre police,
 * pour comparer. Toutes sont libres (licence OFL), servies par le musée lui-même.
 */
export interface Police {
  id: string;
  /** Nom montré au porteur du projet. */
  nom: string;
  /** Pile de polices, telle qu'on l'écrit dans une feuille de style ou sur un canvas. */
  famille: string;
  /** Nom de la police à charger avant de dessiner les textes de la 3D ; aucun pour une police de l'appareil. */
  charger?: string;
}

const SECOURS = `Georgia, 'Times New Roman', serif`;

export const POLICES: Record<string, Police> = {
  newsreader: { id: 'newsreader', nom: 'Newsreader', famille: `'Newsreader Variable', ${SECOURS}`, charger: 'Newsreader Variable' },
  fraunces: { id: 'fraunces', nom: 'Fraunces', famille: `'Fraunces Variable', ${SECOURS}`, charger: 'Fraunces Variable' },
  cormorant: { id: 'cormorant', nom: 'Cormorant Garamond', famille: `'Cormorant Garamond Variable', ${SECOURS}`, charger: 'Cormorant Garamond Variable' },
  georgia: { id: 'georgia', nom: 'Georgia (police de l’appareil)', famille: SECOURS },
};

export const POLICE_DU_MUSEE = 'newsreader';

/** La police demandée dans l'adresse si elle existe, sinon celle du musée. */
export function choosePolice(demande?: string | null): Police {
  return (demande && Object.hasOwn(POLICES, demande) ? POLICES[demande] : undefined) ?? POLICES[POLICE_DU_MUSEE];
}

let courante = POLICES[POLICE_DU_MUSEE];

/** Retient la police du musée pour tout ce qui se dessine ensuite. */
export function setPolice(police: Police) {
  courante = police;
}

/** Pile de polices à empattements, pour un texte dessiné sur un canvas : `600 40px ${serif()}`. */
export const serif = () => courante.famille;

/** Les graisses et styles que le musée emploie : à charger avant de dessiner cartels et lettrages. */
export const VARIANTES = ['400', '600', 'italic 400'];
