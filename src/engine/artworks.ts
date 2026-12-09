import { glassMaterial } from './vitrines';
import * as THREE from 'three';
import { buildMat, buildMoulding, frameModel, frameScale, MAT_THICKNESS, shadowStrip, type FrameStyle } from './cadres';
import { clearHeight, objectLight, type Decor } from './decors';
import { COUNTER, groundShadow } from './furniture';
import { ART_CENTER_Y, type WallFrame } from './layout';
import { LECTERN, lecternPlace, lecternWedge, type LecternSight } from './pupitre';
import type { RoomLight } from './lighting';
import type { Quality } from './quality';
import { loadSculpture, sculptureMaterial, sculptureShape } from './sculptures';
import { artworkTexture, poolTexture } from './textures';
import type { ArtworkConfig, PaintingConfig, RoomConfig, SculptureConfig, WallId } from './types';

/** Une œuvre installée dans le musée. */
/** Calque à part : la sculpture qu'on examine y est placée, pour la montrer seule, sans la salle ni les autres œuvres. */
export const ALONE_LAYER = 1;

export interface PlacedArtwork {
  config: ArtworkConfig;
  room: RoomConfig;
  /** Point visé par le regard. */
  center: THREE.Vector3;
  /** Largeur à faire tenir à l'écran, et recul supplémentaire dû au volume de l'œuvre. */
  span: number;
  depth: number;
  /** Plus petite distance utile pour regarder l'œuvre : on s'approche davantage d'une petite estampe. */
  closest: number;
  /** Pour un tableau : direction du mur vers la salle. */
  normal?: THREE.Vector3;
  /** Cartel : son texte est redessiné à chaque changement de langue. */
  label: THREE.Mesh;
  /** Faux tant que l'image de l'œuvre n'a pas fini de charger. */
  ready: boolean;
  /** Pour une sculpture : rayon au sol que le visiteur doit contourner. */
  obstacle?: { x: number; z: number; r: number };
  /** Pour une sculpture : sa forme, une fois chargée. */
  shape?: THREE.Object3D;
  /** Pour un objet sur socle : la direction (horizontale) du côté de son cartel, d'où on vient le regarder. */
  approach?: THREE.Vector3;
  /** Pour un objet sur socle : ce qu'il faut cadrer pour voir ensemble l'objet et son cartel en pupitre. */
  sight?: LecternSight;
}

export interface ArtworkContext {
  quality: Quality;
  /** Adresse du dossier du musée, pour résoudre les images. */
  base: string;
  /** Environnement reflété par les sculptures. */
  env: THREE.Texture;
  /** Appelé quand une image finit de charger. */
  onLoad: () => void;
  /** Éclairage de chaque salle. */
  light(roomId: string): RoomLight;
  /** Décor de chaque salle. */
  decor(roomId: string): Decor;
  /** Aperçu d'un autre cadre (`?cadres=` dans l'adresse) : modèle à donner à ce tableau à la place du sien, s'il y en a un. */
  frameStyle?(cfg: PaintingConfig): FrameStyle | null;
}

/** Couleur d'une matière telle qu'elle paraît dans une salle : assombrie si la salle est tamisée. */
export function litColor(color: string, decor: Decor): THREE.Color {
  return new THREE.Color(color).multiplyScalar(objectLight(decor)).multiply(new THREE.Color(decor.light.tint));
}

/** Taille d'un cartel, en mètres. */
export const LABEL_W = 0.3;
export const LABEL_H = 0.15;
/** Sur la vitre d'un guichet, près de documents de quelques centimètres, le cartel est réduit d'autant. */
const GLASS_LABEL = 0.6;
/**
 * Socle d'un objet : à partir de `detailed` mètres de haut, il reçoit un pied en retrait de `inset`, haut de `toe`,
 * et un filet de `fillet` de haut, `filletDrop` sous son arête.
 */
const PLINTH = { detailed: 0.45, toe: 0.07, inset: 0.022, fillet: 0.009, filletDrop: 0.05 };

let contactMaterial: THREE.MeshBasicMaterial | null = null;
/** Ombre de contact d'un objet posé : une tache sombre aux bords fondus, à plat, de 1 m de côté avant mise à l'échelle. */
function contactShadow(): THREE.Mesh {
  if (!contactMaterial) {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d')!;
    const fade = g.createRadialGradient(size / 2, size / 2, size * 0.18, size / 2, size / 2, size / 2);
    fade.addColorStop(0, 'rgba(0, 0, 0, 0.42)');
    fade.addColorStop(0.55, 'rgba(0, 0, 0, 0.2)');
    fade.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.fillStyle = fade;
    g.fillRect(0, 0, size, size);
    contactMaterial = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, toneMapped: false });
  }
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), contactMaterial);
  mesh.rotation.x = -Math.PI / 2;
  mesh.raycast = () => {};
  return mesh;
}
const noRaycast = () => {};
let catcherMaterial: THREE.ShadowMaterial | null = null;
/**
 * Réglage d'une matière plaquée sur une autre (halo sur le mur, toile sur son cadre) : elle passe
 * toujours devant, même dans le reflet du sol, où la profondeur est mesurée moins finement.
 * `rank` : 1 pour la première couche, 2 pour celle qui la recouvre.
 */
const inFront = (rank: number) => ({ polygonOffset: true, polygonOffsetFactor: -rank, polygonOffsetUnits: -rank });

/** Un matériau de halo par couleur de mur et par force de projecteur. */
const poolMaterials = new Map<string, THREE.Material>();
function poolMaterial(wallColor: string, strength: number): THREE.Material {
  const key = `${wallColor}:${strength}`;
  let mat = poolMaterials.get(key);
  if (!mat) {
    // Lumière ajoutée à la couleur du mur : un mur coloré s'éclaircit dans sa propre teinte.
    const wall = new THREE.Color(wallColor);
    // Un mur clair est déjà proche du blanc : son halo doit rester discret.
    const brightness = wall.getHSL({ h: 0, s: 0, l: 0 }).l;
    // Un projecteur plus fort révèle surtout la couleur du mur : sa part de lumière blanche
    // n'augmente pas, sans quoi un mur sombre se couvrirait d'un voile gris.
    const own = strength <= 1 ? 0.75 * strength : 0.75 * strength ** 2.5;
    const white = strength <= 1 ? 0.25 * strength : 0.25 / strength;
    mat = new THREE.MeshBasicMaterial({
      map: poolTexture(),
      color: wall.clone().multiplyScalar(own).add(new THREE.Color('#fff4e2').multiplyScalar(white)),
      opacity: 0.5 - 0.3 * brightness,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      ...inFront(1),
    });
    poolMaterials.set(key, mat);
  }
  return mat;
}

/** Matières de l'éclairage d'accent des objets, par force : la lumière au sol et sur le socle, et le faisceau. */
const accentMaterials = new Map<string, { pool: THREE.Material; beam: THREE.Material }>();
function accentMaterial(strength: number, beamPart: number) {
  const key = `${strength}:${beamPart}`;
  let mats = accentMaterials.get(key);
  if (!mats) {
    const shared = { color: '#ffe2b4', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false };
    mats = {
      pool: new THREE.MeshBasicMaterial({ ...shared, map: poolTexture(), opacity: Math.min(0.9, 0.4 * strength), ...inFront(2) }),
      // Le faisceau se devine à peine : plus dense, une dizaine de faisceaux voisins font un brouillard.
      beam: new THREE.MeshBasicMaterial({ ...shared, opacity: Math.min(0.1, 0.018 * strength) * beamPart, side: THREE.DoubleSide }),
    };
    accentMaterials.set(key, mats);
  }
  return mats;
}

/**
 * Part visible du faisceau d'accent, de 0 à 1, selon le niveau de lumière de la salle : un faisceau ne se devine
 * que sur un fond sombre. Pleine dans une salle tamisée (niveau 0,5 ou moins), nulle dans une salle claire
 * (0,85 ou plus) : là, seules les flaques de lumière sur le socle et au sol restent.
 */
export function accentBeam(decor: Pick<Decor, 'light'>): number {
  return THREE.MathUtils.clamp((0.85 - decor.light.level) / 0.35, 0, 1);
}

/**
 * Éclairage d'accent d'un objet sur socle (décor `light.accents`) : une flaque de lumière au sol, une autre
 * sur le dessus du socle, et, dans une salle tamisée, le faisceau qui tombe du plafond. Peint, comme le halo
 * d'un tableau. `top` : hauteur du plafond ; `beam` : part visible du faisceau (voir `accentBeam`).
 * Renvoie de quoi le mettre à la mesure du socle.
 */
function accentLight(strength: number, plinth: number, top: number, beam: number) {
  const mats = accentMaterial(strength, beam);
  const flat = () => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mats.pool);
    mesh.rotation.x = -Math.PI / 2;
    mesh.raycast = noRaycast;
    return mesh;
  };
  const floor = flat();
  floor.position.y = 0.006;
  const table = flat();
  table.position.y = plinth + 0.002;
  const group = new THREE.Group();
  group.name = 'accent';
  group.add(floor, table);
  let cone: THREE.Mesh | null = null;
  if (beam > 0) {
    cone = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 1, Math.max(0.1, top - plinth), 24, 1, true), mats.beam);
    cone.name = 'faisceau';
    cone.position.y = (plinth + top) / 2;
    cone.raycast = noRaycast;
    group.add(cone);
  }
  return {
    group,
    /** `side` : côté du socle. */
    fit(side: number) {
      floor.scale.set(side * 3.2, side * 3.2, 1);
      table.scale.set(side * 1.35, side * 1.35, 1);
      cone?.scale.set(side * 0.55, 1, side * 0.55);
    },
  };
}

/** Cloche de verre d'un objet : presque invisible, on la devine à ses arêtes. `side` : côté ; `height` : hauteur. */
function glassHood(side: number, height: number, decor: Decor, env: THREE.Texture | null): THREE.Group {
  const box = new THREE.BoxGeometry(side, height, side);
  const pane = new THREE.Mesh(box, glassMaterial(env));
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: '#cfe3de', transparent: true, opacity: 0.3 * objectLight(decor) + 0.25 }));
  pane.raycast = noRaycast;
  edges.raycast = noRaycast;
  const hood = new THREE.Group();
  hood.name = 'cloche';
  hood.add(pane, edges);
  return hood;
}

/** Cartel : éclairé comme le reste de la salle, pour ne pas briller dans une salle tamisée. */
function label(decor: Decor): THREE.Mesh {
  const color = new THREE.Color('#ffffff').multiplyScalar(Math.min(1, 0.35 + 0.65 * objectLight(decor)));
  return new THREE.Mesh(new THREE.PlaneGeometry(LABEL_W, LABEL_H), new THREE.MeshBasicMaterial({ color, toneMapped: false }));
}

/** Distance de regard la plus courte : 1,20 m pour un tableau ou une sculpture, moins pour une œuvre de petit format. */
export const closestView = (size: number): number => THREE.MathUtils.clamp(size * 1.6, 0.55, 1.2);

/** Distance entre le mur et le rail des projecteurs. */
export const TRACK_DISTANCE = 1.5;
const fixtureMaterials = new Map<string, THREE.Material>();
/** Matière des rails et des projecteurs d'une salle. */
export function fixtureMaterial(decor: Decor): THREE.Material {
  const key = `${decor.colors.fixture}:${decor.light.level}:${decor.light.tint}`;
  let mat = fixtureMaterials.get(key);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ color: litColor(decor.colors.fixture, decor), roughness: 0.5 });
    fixtureMaterials.set(key, mat);
  }
  return mat;
}
const UP = new THREE.Vector3(0, 1, 0);

/** Projecteur suspendu au rail, braqué sur le centre de l'œuvre. Repère du mur. */
function spotFixture(offset: number, ceiling: number, fixtureMat: THREE.Material): THREE.Group {
  const fixture = new THREE.Group();
  fixture.position.set(offset, ceiling - 0.16, TRACK_DISTANCE);
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.055, 0.16, 16), fixtureMat);
  head.quaternion.setFromUnitVectors(UP, new THREE.Vector3(0, ceiling - 0.16 - ART_CENTER_Y, TRACK_DISTANCE).normalize());
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.12, 8), fixtureMat);
  stem.position.y = 0.09;
  fixture.add(head, stem);
  return fixture;
}

/**
 * Accroche un tableau sur un mur, dans le repère de ce mur. Un document posé sur la vitre d'un guichet (`counter`)
 * reçoit le repère de cette vitre : `holder` et `frame` sont alors ceux du mur, avancés jusqu'au verre.
 */
export function hangPainting(cfg: PaintingConfig, room: RoomConfig, holder: THREE.Group, frame: WallFrame, ctx: ArtworkContext): PlacedArtwork {
  const decor = ctx.decor(room.id);
  // Un document sur la vitre d'un guichet est une simple feuille : ni cadre, ni épaisseur, ni projecteur.
  const onGlass = cfg.counter === true;
  // Un objet accroché tel quel (porte, tapis, panneau) n'a ni cadre ni passe-partout : seulement son épaisseur.
  const bare = cfg.frameless === true || onGlass;
  // Son cadre : une moulure en relief (voir cadres.ts), l'œuvre en retrait au fond de la feuillure.
  const moulded = bare ? null : (ctx.frameStyle?.(cfg) ?? frameModel(cfg, decor.frames));
  const scale = moulded ? frameScale(moulded, Math.max(cfg.width, cfg.height)) : 1;
  const fw = moulded ? moulded.width * scale : 0;
  // Hauteur de l'œuvre au-dessus du mur.
  const depth = moulded ? moulded.rabbet * scale : onGlass ? 0 : (cfg.thickness ?? 0.03);
  // Sous passe-partout, le carton va jusqu'au montant. Une caisse américaine n'en reçoit pas : la toile y flotte dans un vide.
  const mat = !moulded || moulded.family === 'caisse' ? 0 : (cfg.mat ?? 0);
  const gap = moulded?.gap ?? 0;
  const centerY = cfg.y ?? ART_CENTER_Y;
  const art = new THREE.Group();
  art.position.set(cfg.offset, centerY, 0);
  if (bare && cfg.turn) {
    // Totem tourné : on l'avance juste assez pour que son arête arrière reste devant le mur.
    const angle = THREE.MathUtils.degToRad(cfg.turn);
    art.rotation.y = angle;
    art.position.z = Math.abs(Math.sin(angle)) * (cfg.width / 2) + 0.02;
  }
  holder.add(art);

  // Sous une verrière, la lumière du jour suffit. Ailleurs, chaque œuvre a son projecteur :
  // son faisceau est peint sur le mur, ce qui coûte bien moins cher qu'une vraie lampe.
  if (!onGlass && !ctx.light(room.id).daylight && decor.light.spots > 0) {
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(cfg.width + mat * 2 + 1.7, cfg.height + mat * 2 + 1.9), poolMaterial(decor.colors.wall, decor.light.spots));
    pool.position.set(0, 0.15, 0.006);
    pool.raycast = noRaycast;
    // Avec la lumière précalculée, le vrai faisceau est dans l'atlas : ce halo est alors retiré.
    pool.userData.halo = room.id;
    art.add(pool);
    holder.add(spotFixture(cfg.offset, clearHeight(room, decor), fixtureMaterial(decor)));
  }

  const border = mat + gap + fw;
  if (moulded) {
    const [openW, openH] = [cfg.width + (mat + gap) * 2, cfg.height + (mat + gap) * 2];
    art.add(buildMoulding(moulded, openW, openH, scale, { env: ctx.env, light: objectLight(decor), tint: decor.light.tint, anisotropy: ctx.quality.anisotropy }));
    const relief = (moulded.depth - moulded.rabbet) * scale;
    if (gap > 0) {
      // Caisse américaine : la toile flotte dans le cadre. On voit son chant, et le fond sombre de la caisse.
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(openW, openH), new THREE.MeshBasicMaterial({ color: 0x070605 }));
      floor.position.z = 0.008 * scale;
      const stretcher = new THREE.Mesh(new THREE.BoxGeometry(cfg.width, cfg.height, depth - 0.008 * scale), new THREE.MeshStandardMaterial({ color: litColor('#d9d2c2', decor), roughness: 0.9 }));
      stretcher.position.z = (depth + 0.008 * scale) / 2 - 0.0005;
      art.add(floor, stretcher);
    } else {
      // Fond du cadre : rien ne se voit du mur entre l'œuvre et la moulure.
      const back = new THREE.Mesh(new THREE.PlaneGeometry(openW, openH), new THREE.MeshBasicMaterial({ color: 0x0b0a09 }));
      back.position.z = depth - MAT_THICKNESS - 0.001;
      art.add(back);
    }
    if (mat > 0) {
      const board = buildMat(cfg.width, cfg.height, mat, relief, inFront);
      board.position.z = depth;
      art.add(board);
    } else if (gap === 0 && relief > 0.012) {
      // Sans passe-partout, le cadre porte son ombre sur le haut de la toile, et un peu sur ses côtés.
      for (const [side, reach, opacity] of [[2, relief * 0.7, 0.3], [1, relief * 0.3, 0.16], [3, relief * 0.3, 0.16]] as const) {
        const shadow = shadowStrip(side, cfg.width, cfg.height, Math.min(reach, cfg.height * 0.12), opacity, inFront(4));
        shadow.position.z = depth + 0.0005;
        art.add(shadow);
      }
    }
  } else if (!onGlass) {
    // Sans cadre : l'objet lui-même, avec son épaisseur.
    const body = new THREE.Mesh(new THREE.BoxGeometry(cfg.width, cfg.height, depth), new THREE.MeshStandardMaterial({ color: litColor('#2a2019', decor), roughness: 0.5 }));
    body.position.z = depth / 2;
    art.add(body);
  }
  // Une œuvre est toujours montrée dans ses couleurs exactes, comme sous un éclairage de musée.
  const surface = new THREE.MeshBasicMaterial({ toneMapped: false, ...inFront(3) });
  const canvas = new THREE.Mesh(new THREE.PlaneGeometry(cfg.width, cfg.height), surface);
  // Sous un passe-partout biseauté, l'œuvre est derrière le carton, au fond de sa fenêtre.
  canvas.position.z = moulded ? (mat > 0 ? depth - MAT_THICKNESS : depth) : depth + 0.002;

  const card = label(decor);
  // Le cartel reste à hauteur de lecture, même à côté d'une porte ou d'un tapis qui descend jusqu'au sol.
  card.position.set(cfg.width / 2 + border + 0.14 + LABEL_W / 2, THREE.MathUtils.clamp(-cfg.height / 2 + 0.12, 1.15 - centerY, 1.5 - centerY), 0.012);
  // Sur un mur courbe où les œuvres se suivent de près, le cartel passe sous l'œuvre : à droite, la suivante le recouvrirait.
  // Sous une œuvre qui descend bas, il serait illisible : il reste alors à sa droite.
  const below = -cfg.height / 2 - border - 0.035 - LABEL_H / 2;
  if (cfg.rotunda && room.rotunda?.labelsBelow && centerY + below - LABEL_H / 2 >= 0.95) card.position.set(0, below, 0.012);
  // Sur la vitre d'un guichet, les documents se suivent de près : leur cartel, plus petit, vient sous chacun d'eux,
  // s'il reste au-dessus du plateau.
  const under = -cfg.height / 2 - 0.03 - (LABEL_H * GLASS_LABEL) / 2;
  if (onGlass && centerY + under - (LABEL_H * GLASS_LABEL) / 2 >= COUNTER.height + 0.03) {
    card.scale.setScalar(GLASS_LABEL);
    card.position.set(0, under, 0.004);
  }
  // Un totem épais se passe de cartel : ses voisins le cacheraient.
  card.visible = !(bare && depth > 0.1);
  art.add(canvas, card);

  const placed: PlacedArtwork = {
    config: cfg,
    room,
    center: frame.center.clone().addScaledVector(frame.tangent, cfg.offset).setY(centerY),
    span: cfg.width,
    depth: 0,
    closest: closestView(Math.max(cfg.width, cfg.height)),
    normal: frame.normal,
    label: card,
    ready: !('src' in cfg.image),
  };
  if ('src' in cfg.image) {
    // Le fichier arrive après la construction : en attendant, la toile reste d'un gris neutre.
    surface.color.set('#d9d5cd');
    const texture = artworkTexture(cfg.image, cfg.width / cfg.height, ctx.base, ctx.quality, () => {
      surface.map = texture;
      surface.color.set('#ffffff');
      surface.needsUpdate = true;
      placed.ready = true;
      ctx.onLoad();
    });
  } else {
    surface.map = artworkTexture(cfg.image, cfg.width / cfg.height, ctx.base, ctx.quality);
  }
  art.userData.artwork = placed;
  // Une feuille posée sur la vitre est trop mince pour peser sur la lumière de la salle : son calcul l'ignore.
  if (onGlass) {
    art.traverse((o) => {
      o.userData.surVitre = true;
    });
  }
  return placed;
}

/** Direction (x, z) vers laquelle regarde le cartel d'un socle, selon le mur de la salle qu'il a en face. */
const CARD_SIDES: Record<WallId, [number, number]> = { east: [1, 0], west: [-1, 0], south: [0, 1], north: [0, -1] };

/** Pose une sculpture sur son socle. */
export function placeSculpture(cfg: SculptureConfig, room: RoomConfig, parent: THREE.Group, ctx: ArtworkContext): PlacedArtwork {
  const x = room.position[0] + cfg.position[0];
  const z = room.position[1] + cfg.position[1];
  const art = new THREE.Group();
  art.position.set(x, 0, z);
  parent.add(art);

  const decor = ctx.decor(room.id);
  // Une sculpture reste mise en valeur par son éclairage, même dans une salle tamisée ; sous un faisceau
  // d'accent, elle est en pleine lumière.
  const light = Math.min(1, 0.4 + 0.6 * objectLight(decor) + 0.35 * (decor.light.accents ?? 0));
  // Le socle et l'ombre sont taillés à la mesure de la sculpture, une fois sa forme connue. Un socle assez haut se
  // détache du sol par un pied en retrait, dans l'ombre, et porte un filet de la couleur des finitions sous son arête.
  const toe = cfg.plinth >= PLINTH.detailed ? PLINTH.toe : 0;
  const plinthMaterial = new THREE.MeshStandardMaterial({ color: litColor(decor.colors.plinth, decor), roughness: 0.8 });
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(1, cfg.plinth - toe, 1), plinthMaterial);
  plinth.position.y = toe + (cfg.plinth - toe) / 2;
  // Le cartel : une tablette inclinée, du côté d'où vient le visiteur (l'est, sauf indication contraire).
  const [cardX, cardZ] = CARD_SIDES[cfg.cardSide ?? 'east'] ?? CARD_SIDES.east;
  const cardYaw = Math.atan2(cardX, cardZ);
  const card = label(decor);
  card.userData.pupitre = true;
  const trim = new THREE.MeshStandardMaterial({ color: litColor(decor.colors.trim, decor), roughness: 0.45, metalness: 0.35 });
  const tablet = new THREE.Mesh(new THREE.BoxGeometry(1, 1, LECTERN.thickness), trim);
  const wedge = new THREE.Mesh(new THREE.BufferGeometry(), plinthMaterial);
  const shadow = groundShadow(1, 1);
  art.add(plinth, card, shadow, tablet, wedge);
  let foot: THREE.Mesh | null = null;
  let fillet: THREE.Mesh | null = null;
  if (toe) {
    foot = new THREE.Mesh(new THREE.BoxGeometry(1, toe, 1), new THREE.MeshStandardMaterial({ color: litColor(decor.colors.plinth, decor).multiplyScalar(0.45), roughness: 0.9 }));
    foot.position.y = toe / 2;
    fillet = new THREE.Mesh(new THREE.BoxGeometry(1, PLINTH.fillet, 1), trim);
    fillet.position.y = cfg.plinth - PLINTH.filletDrop;
    art.add(foot, fillet);
  }
  // Ombre de contact : sous l'objet, le dessus du socle s'assombrit doucement, et l'objet s'y pose.
  const contact = contactShadow();
  contact.position.y = cfg.plinth + 0.0015;
  contact.visible = false;
  art.add(contact);
  for (const part of [tablet, wedge, foot, fillet]) {
    if (!part) continue;
    part.castShadow = ctx.quality.shadows;
    part.receiveShadow = ctx.quality.shadows;
  }
  // Éclairage d'accent, si le décor le demande : l'objet est le point le plus clair de la salle.
  const accent = (decor.light.accents ?? 0) > 0 ? accentLight(decor.light.accents!, cfg.plinth, clearHeight(room, decor), accentBeam(decor)) : null;
  if (accent) art.add(accent.group);
  let hood: THREE.Group | null = null;
  if (ctx.quality.shadows) {
    // Ombre portée : le socle la projette et la reçoit ; au sol, une surface invisible la recueille.
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    catcherMaterial ??= new THREE.ShadowMaterial({ opacity: 0.3, depthWrite: false });
    const catcher = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), catcherMaterial);
    catcher.rotation.x = -Math.PI / 2;
    catcher.position.y = 0.0045;
    catcher.receiveShadow = true;
    catcher.raycast = noRaycast;
    art.add(catcher);
  }

  const placed: PlacedArtwork = {
    config: cfg,
    room,
    center: new THREE.Vector3(x, cfg.plinth + cfg.height / 2, z),
    span: 0.8,
    depth: 0.4,
    closest: 1.2,
    label: card,
    ready: false,
    obstacle: { x, z, r: 0.8 },
    approach: new THREE.Vector3(cardX, 0, cardZ),
  };
  /** Met la forme à l'échelle de la hauteur demandée, la centre sur le socle, et ajuste celui-ci. */
  const fit = (shape: THREE.Object3D | null) => {
    let footprint = 0.8;
    /** Emprise de l'objet sur le socle, en mètres, selon x et z. */
    const extent = { x: 0.8, z: 0.8 };
    if (shape) {
      // Tournée avant d'être mesurée : le socle suit l'emprise de la sculpture telle qu'elle est posée.
      if (cfg.turn) shape.rotation.y = THREE.MathUtils.degToRad(cfg.turn);
      shape.traverse((node) => {
        node.castShadow = true;
        node.receiveShadow = true;
      });
      placed.shape = shape;
      const box = new THREE.Box3().setFromObject(shape);
      const size = box.getSize(new THREE.Vector3());
      const scale = cfg.height / size.y;
      shape.scale.multiplyScalar(scale);
      shape.position.set(-((box.min.x + box.max.x) / 2) * scale, cfg.plinth - box.min.y * scale, -((box.min.z + box.max.z) / 2) * scale);
      footprint = Math.max(size.x, size.z) * scale;
      extent.x = size.x * scale;
      extent.z = size.z * scale;
      art.add(shape);
    }
    // Une statue déborde volontiers de son socle ; un objet posé à plat reçoit un socle à sa mesure (`plinthSide`).
    // Sous cloche, l'objet tient tout entier sur son socle.
    const side = cfg.plinthSide ?? (cfg.hood ? THREE.MathUtils.clamp(footprint + 0.14, 0.5, 1.5) : THREE.MathUtils.clamp(footprint * 0.8, 0.5, 1.3));
    plinth.scale.set(side, 1, side);
    foot?.scale.set(side - PLINTH.inset * 2, 1, side - PLINTH.inset * 2);
    fillet?.scale.set(side + 0.003, 1, side + 0.003);
    shadow.scale.set(side, side, 1);
    if (shape) {
      // L'ombre de contact suit l'emprise de l'objet, sans déborder du socle.
      contact.scale.set(Math.min(side, extent.x * 1.25 + 0.04), Math.min(side, extent.z * 1.25 + 0.04), 1);
      contact.visible = true;
    }
    accent?.fit(side);
    if (cfg.hood) {
      if (hood) art.remove(hood);
      const tall = Math.max(cfg.height + 0.1, 0.24);
      hood = glassHood(side - 0.03, tall, decor, ctx.env);
      hood.position.y = cfg.plinth + tall / 2;
      art.add(hood);
    }
    // La tablette du cartel : contre la face du socle, écartée de ce dont l'objet en déborde de ce côté.
    const overhang = (cardX ? extent.x : extent.z) / 2 - side / 2;
    const place = lecternPlace(cfg.plinth, side, shape ? overhang : 0);
    const tilt = -(Math.PI / 2 - place.slope);
    // Un point de la tablette, à `out` mètres de la face du socle et à la hauteur `y`, décalé de `lift` le long de sa normale.
    const onLectern = (mesh: THREE.Mesh, out: number, y: number, lift: number) => {
      const reach = side / 2 + out + lift * Math.sin(place.slope);
      mesh.position.set(cardX * reach, y + lift * Math.cos(place.slope), cardZ * reach);
      mesh.rotation.set(tilt, cardYaw, 0, 'YXZ');
    };
    onLectern(tablet, place.out, place.y, -LECTERN.thickness / 2);
    tablet.scale.set(place.width, place.length, 1);
    onLectern(card, place.out, place.y, 0.0012);
    card.scale.set((place.width - LECTERN.border * 2) / LABEL_W, (place.length - LECTERN.border * 2) / LABEL_H, 1);
    wedge.geometry.dispose();
    wedge.geometry = lecternWedge(place);
    wedge.position.set((cardX * side) / 2, 0, (cardZ * side) / 2);
    wedge.rotation.y = cardYaw;
    placed.sight = { top: cfg.plinth + cfg.height, bottom: place.edgeY, out: side / 2 + place.edgeOut };
    placed.span = footprint;
    placed.depth = footprint / 2;
    // Un petit objet se regarde de plus près qu'une statue, comme un petit tableau.
    placed.closest = closestView(Math.max(cfg.height, footprint));
    placed.obstacle!.r = side * 0.71 + 0.25;
  };

  if ('src' in cfg.model) {
    // Le modèle arrive après la construction : en attendant, le socle est seul.
    fit(null);
    loadSculpture(cfg.model, ctx.base, ctx.quality, ctx.env, light * (cfg.tone ?? 1))
      .then((shape) => {
        fit(shape);
        placed.ready = true;
        ctx.onLoad();
      })
      .catch(() => console.error(`[musée] modèle 3D introuvable : ${(cfg.model as { src: string }).src}`));
  } else {
    fit(sculptureShape(cfg, sculptureMaterial(cfg, ctx.env, light)));
    placed.ready = true;
  }
  art.userData.artwork = placed;
  return placed;
}
