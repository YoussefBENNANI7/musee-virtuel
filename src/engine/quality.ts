/**
 * Niveaux de qualité du rendu. Chaque amélioration visuelle se paie en fluidité :
 * un ordinateur reçoit le rendu complet, un téléphone ou un casque un rendu allégé.
 */
export type Tier = 'high' | 'medium' | 'low';

export interface Quality {
  tier: Tier;
  /** Plafond de la définition de l'image (pixels calculés par pixel d'écran). */
  maxPixelRatio: number;
  /** Lissage des contours. */
  antialias: boolean;
  /** Largeur des textures générées, en pixels. */
  textureSize: number;
  /** Netteté des textures vues en biais (sols, tableaux vus de côté). */
  anisotropy: number;
  /** Taille des images des œuvres chargées dans la visite : grand côté, en pixels. */
  imageSize: number;
  /** Reflet du musée dans le sol. */
  reflections: boolean;
  /** Version légère des modèles 3D numérisés. */
  lightModels: boolean;
  /** Ombres portées des sculptures. */
  shadows: boolean;
}

export const TIERS: Record<Tier, Quality> = {
  high: { tier: 'high', maxPixelRatio: 2, antialias: true, textureSize: 1024, anisotropy: 8, imageSize: 1600, reflections: true, lightModels: false, shadows: true },
  medium: { tier: 'medium', maxPixelRatio: 1.5, antialias: true, textureSize: 1024, anisotropy: 4, imageSize: 1024, reflections: false, lightModels: false, shadows: true },
  low: { tier: 'low', maxPixelRatio: 1, antialias: false, textureSize: 512, anisotropy: 2, imageSize: 640, reflections: false, lightModels: true, shadows: false },
};

export interface Device {
  /** Écran tactile comme moyen principal : téléphone ou tablette. */
  touch: boolean;
  /** Mémoire vive en Go, quand le navigateur la communique. */
  memory?: number;
}

const isTier = (value: unknown): value is Tier => typeof value === 'string' && Object.hasOwn(TIERS, value);

/**
 * Choisit le niveau de départ. Ce n'est qu'une estimation : pendant la visite,
 * le moteur allège encore l'image si l'appareil n'arrive pas à suivre.
 */
export function chooseTier(device: Device, forced?: string | null): Tier {
  if (isTier(forced)) return forced;
  if (!device.touch) return 'high';
  return device.memory !== undefined && device.memory <= 2 ? 'low' : 'medium';
}

/** Niveau de qualité pour l'appareil courant. `?q=high|medium|low` dans l'adresse force un niveau. */
export function detectQuality(params: URLSearchParams): Quality {
  const device: Device = {
    touch: matchMedia('(pointer: coarse)').matches,
    memory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
  };
  return { ...TIERS[chooseTier(device, params.get('q'))] };
}

/** Un ordinateur sans carte graphique dessine la 3D avec son processeur : son nom le trahit. */
export function softwareRenderer(name: string): boolean {
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}

/**
 * Faut-il les finitions ? Oui sur un ordinateur doté d'une carte graphique, au niveau de qualité le plus élevé.
 * `demande` est la valeur de `?finitions=` dans l'adresse : « 0 » les coupe, « 1 » les force.
 */
export function wantsFinitions(tier: Tier, rendererName: string, demande: string | null): boolean {
  if (demande === '0') return false;
  if (demande === '1') return true;
  return tier === 'high' && !softwareRenderer(rendererName);
}

/**
 * Faut-il les ombres au bord lisse ? Elles sont floutées une fois dans leur image, à chaque fois qu'une sculpture
 * arrive : un instant sur une carte graphique, mais plus d'une seconde et demie sur un ordinateur qui dessine la 3D
 * avec son processeur (mesuré : 1,6 s, contre 0,13 s pour une image ordinaire). Même règle que les finitions, donc.
 * `demande` est la valeur de `?ombres=` dans l'adresse : « lisses » les force, « grain » garde les ombres d'avant.
 */
export function wantsSmoothShadows(tier: Tier, rendererName: string, demande: string | null): boolean {
  if (demande === 'grain') return false;
  if (demande === 'lisses') return true;
  return tier === 'high' && !softwareRenderer(rendererName);
}
