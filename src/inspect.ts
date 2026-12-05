import * as THREE from 'three';
import { ALONE_LAYER } from './engine/artworks';
import type { PlacedArtwork } from './engine/world';
import { $ } from './ui';

/** Fond de l'examen : un fond de studio, plus clair derrière l'objet, pour qu'un objet sombre s'en détache. */
const BACKDROP = ['#40524a', '#243530', '#131c19'];
/** Plateau sur lequel l'objet est posé, et son rayon, en part de la plus grande demi-diagonale de l'objet. */
const PLATEAU = { centre: '#d8cebb', edge: '#b4a98f', spread: 1.12, least: 0.12 };
/** Lumières du studio : un appoint du côté du regard, et un contre-jour qui dessine le contour de l'objet. */
const STUDIO = { fill: 0.7, rim: 2.2 };
/**
 * Le plateau s'estompe quand le regard descend vers son plan : il est plein tant qu'on le voit de plus de `full`
 * radians au-dessus de ce plan (12°), et il a disparu à `gone` radians (2°). Vu d'en dessous, il n'existe plus.
 */
const FADE = { full: 0.21, gone: 0.035 };

/** Fond dégradé du studio, plaqué sur tout l'écran. */
function backdrop(): THREE.Texture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const light = g.createRadialGradient(size / 2, size * 0.46, 0, size / 2, size * 0.46, size * 0.72);
  light.addColorStop(0, BACKDROP[0]);
  light.addColorStop(0.5, BACKDROP[1]);
  light.addColorStop(1, BACKDROP[2]);
  g.fillStyle = light;
  g.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Dessus du plateau : un ivoire un peu plus sombre vers le bord, d'une clarté fixe (les lumières du studio ne le brûlent pas). */
function plateauTexture(): THREE.Texture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const tone = g.createRadialGradient(size / 2, size / 2, size * 0.1, size / 2, size / 2, size / 2);
  tone.addColorStop(0, PLATEAU.centre);
  tone.addColorStop(1, PLATEAU.edge);
  g.fillStyle = tone;
  g.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Ombre douce d'un objet sur son plateau : une tache aux bords fondus, de 1 m de côté avant mise à l'échelle. */
function softShadow(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const fade = g.createRadialGradient(size / 2, size / 2, size * 0.12, size / 2, size / 2, size / 2);
  fade.addColorStop(0, 'rgba(0, 0, 0, 0.5)');
  fade.addColorStop(0.5, 'rgba(0, 0, 0, 0.24)');
  fade.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = fade;
  g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}
const SPIN = 0.35; // rad/s, rotation automatique
const LOOK = 0.008; // rad par pixel de glissement
const FLIP = 5; // rad/s, quand on retourne une pièce : un demi-tour en un peu plus d'une demi-seconde
const RETURN = 7; // par seconde : le retour à la vue de départ se fait en une demi-seconde environ

/**
 * Distances de l'examen d'un objet, comptées depuis son centre : celle de départ, la plus proche, la plus lointaine.
 * `flat` cadre l'objet comme s'il était plat. Mais sa partie la plus proche de la caméra est en avant de son
 * centre, de `reach` (son rayon vu de dessus) : sans en tenir compte, un objet aussi profond que haut, comme un
 * coffre, déborde de l'écran, et l'on pourrait s'approcher jusqu'à entrer dedans.
 */
export function inspectRange(height: number, span: number, reach: number, tan: number, aspect: number): { start: number; min: number; max: number } {
  const flat = Math.max(height / (2 * tan), span / (2 * tan * aspect));
  const radius = Math.max(height, span) / 2;
  // Un très petit objet s'approche de plus près qu'une sculpture.
  const min = Math.max(Math.min(radius * 0.45 + 0.12, radius * 2.5 + 0.06), reach + 0.08);
  // Un très petit objet se regarde de près, mais jamais en deçà de ce que la caméra peut montrer.
  const start = Math.max(1.45 * flat, 1.2 * flat + reach, min * 1.2);
  return { start, min, max: start * 1.7 };
}

/** Part de l'écran (de son plus petit côté) qu'une pièce de monnaie occupe au début de son examen. */
const COIN_FILL = 0.7;
/** Distance du centre d'une pièce au début de son examen, en mètres. */
const COIN_START = 0.16;

/**
 * Examen d'une pièce de monnaie : une loupe. Avec le champ de la visite, une pièce de 2 cm n'occuperait qu'un
 * dixième de l'écran, à moins d'approcher la caméra plus près qu'elle ne sait montrer. On resserre donc le champ
 * (`fov`, en degrés), d'autant plus que la pièce est petite : au départ, toute pièce occupe la même part de l'écran,
 * et de près on lit ses détails.
 */
export function coinLens(diameter: number, aspect: number): { fov: number; start: number; min: number; max: number } {
  // Sur un écran en hauteur, c'est la largeur qui limite.
  const tan = diameter / (2 * COIN_FILL * COIN_START * Math.min(1, aspect));
  const fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(tan)), 4, 60);
  // La caméra ne montre rien à moins de 5 cm : la pièce, même vue par la tranche, reste au-delà.
  const min = Math.max(0.07, diameter / 2 + 0.055);
  return { fov, start: COIN_START, min, max: COIN_START * 1.8 };
}

/**
 * Angle de départ de l'examen, en radians au-dessus de l'horizontale. Une statue se regarde presque de face.
 * Un objet plus large que haut, posé à plat sur son socle, se regarde de plus haut : de face, on n'en verrait
 * que la tranche.
 */
export function inspectPitch(height: number, span: number): number {
  const ratio = span > 0 ? height / span : 1;
  return Math.min(0.8, Math.max(0.12, 0.12 + (1 - ratio) * 0.75));
}

/**
 * Présence du plateau, de 0 (effacé) à 1 (plein), selon l'angle sous lequel le regard le voit, en radians :
 * positif quand la caméra est au-dessus de son plan. Vu de haut, il est plein ; quand le regard descend vers son
 * plan, il s'estompe en douceur au lieu de disparaître d'un coup ; au ras de ce plan et en dessous, il n'est plus là.
 */
export function plateauPresence(elevation: number): number {
  const t = THREE.MathUtils.clamp((elevation - FADE.gone) / (FADE.full - FADE.gone), 0, 1);
  return t * t * (3 - 2 * t);
}

export interface Inspect {
  open(art: PlacedArtwork): void;
  close(): void;
  /** À appeler à chaque image tant que l'examen est ouvert ; vrai si l'image doit être redessinée. */
  update(dt: number): boolean;
  readonly isOpen: boolean;
  /**
   * `staged` : vrai quand l'objet est posé sur le plateau du studio (une pièce de monnaie ne l'est pas) ;
   * `plateau` : présence de ce plateau à l'image, de 0 (effacé, quand on regarde l'objet d'en dessous) à 1 (plein).
   */
  readonly state: { yaw: number; pitch: number; distance: number; spinning: boolean; staged: boolean; plateau: number };
  /** Champ de vision (en degrés) que l'examen en cours impose à la caméra, pour un écran de ces proportions ; `null` s'il n'en impose pas. */
  lens(aspect: number): number | null;
}

/**
 * Examen d'une sculpture : elle apparaît seule, comme dans un studio (posée sur un plateau, éclairée à
 * contre-jour, devant un fond dégradé), et le visiteur tourne autour d'elle dans tous les sens, s'approche
 * et recule. Son cartel reste à l'écran, à côté d'elle. La caméra de la visite sert aussi à l'examen ; la
 * position du visiteur dans le musée est rendue à la fermeture.
 */
export function setupInspect(options: {
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  labels(): { close: string; zoomIn: string; zoomOut: string; inspectHint: string; inspectSpin: string; inspectHome: string; flip: string; zoomHintFlip: string };
  /** Texte du cartel de l'œuvre examinée. */
  card(): { title: string; artist: string; meta: string };
  onOpen(): void;
  onClose(): void;
}): Inspect {
  const { camera, scene } = options;
  const box = $('inspect');
  const stillMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // --- Studio : plateau, ombre et lumières, vus seulement pendant l'examen ---------------------
  const studioBackdrop = backdrop();
  const studio = new THREE.Group();
  // Des disques sans épaisseur, tournés vers le haut : vus d'en dessous, ils laissent voir l'objet. Ils s'estompent
  // à mesure que le regard descend vers eux (voir `plateauPresence`), pour ne pas disparaître d'un coup.
  const plateau = new THREE.Mesh(new THREE.CircleGeometry(1, 96), new THREE.MeshBasicMaterial({ map: plateauTexture(), toneMapped: false }));
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.945, 0.962, 128), new THREE.MeshBasicMaterial({ color: '#b9944a', toneMapped: false }));
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: softShadow(), transparent: true, depthWrite: false, toneMapped: false }));
  ring.position.z = 0.0006;
  shade.position.z = 0.0012;
  // Quand ils s'estompent, ils se dessinent dans cet ordre, avant ce que l'objet a lui-même de transparent.
  plateau.renderOrder = -3;
  ring.renderOrder = -2;
  shade.renderOrder = -1;
  studio.add(plateau, ring, shade);
  studio.rotation.x = -Math.PI / 2;
  studio.visible = false;
  const fill = new THREE.DirectionalLight(0xffffff, STUDIO.fill);
  const rim = new THREE.DirectionalLight(0xfff3df, STUDIO.rim);
  scene.add(studio, fill, fill.target, rim, rim.target);
  // Rien de tout cela n'appartient à la visite : le studio n'existe que sur le calque de l'examen.
  for (const node of [plateau, ring, shade, fill, rim]) {
    node.layers.set(ALONE_LAYER);
    (node as THREE.Mesh).raycast = () => {};
  }
  fill.visible = rim.visible = false;

  let art: PlacedArtwork | null = null;
  let yaw = 0;
  let pitch = 0;
  let distance = 2;
  let wanted = 2; // distance visée : l'approche se fait en douceur
  let min = 0.5;
  let max = 6;
  let spinning = false;
  /** Angle qu'il reste à parcourir pour montrer l'autre face d'une pièce que l'on retourne. */
  let flipLeft = 0;
  /** Ce dont le regard monte ou descend par radian parcouru pendant ce demi-tour : on finit bien en face de l'autre face. */
  let flipSlope = 0;
  /** Diamètre de la pièce de monnaie examinée, ou 0 pour un autre objet. */
  let coin = 0;
  /** Champ de vision de la visite, à rendre en fermant l'examen d'une pièce. */
  let fovBefore = 0;
  /** Vrai quand l'objet examiné a deux faces à montrer (une pièce de monnaie dont le revers est photographié). */
  let twoFaced = false;
  let dirty = false;
  /** Vrai quand l'objet examiné est posé sur le plateau du studio. */
  let staged = false;
  /** Présence du plateau à l'image, de 0 à 1 (voir `plateauPresence`). */
  let presence = 1;
  /** Vue de départ de l'examen en cours, et vrai pendant qu'on y revient. */
  const start = { yaw: 0, pitch: 0, distance: 2 };
  let returning = false;
  let opener: HTMLElement | null = null;
  const home = new THREE.Vector3();
  let background: THREE.Scene['background'] = null;

  const zoomBy = (factor: number) => {
    wanted = THREE.MathUtils.clamp(wanted * factor, min, max);
    dirty = true;
  };
  const turn = (dx: number, dy: number) => {
    returning = false;
    yaw -= dx;
    // On peut la voir du dessus comme d'en dessous, sans passer de l'autre côté.
    pitch = THREE.MathUtils.clamp(pitch + dy, -1.2, 1.45);
    dirty = true;
  };
  const setSpin = (on: boolean) => {
    spinning = on;
    if (on) returning = false;
    $('inspect-spin').setAttribute('aria-pressed', String(on));
  };
  /** Dose la présence du plateau, de son liseré et de l'ombre de l'objet. */
  const fadeStudio = (value: number) => {
    presence = value;
    for (const mesh of [plateau, ring, shade]) mesh.material.opacity = value;
    // Plein, le plateau reste une surface opaque, dessinée comme telle ; il ne devient transparent que le temps de s'estomper.
    for (const mesh of [plateau, ring]) {
      if (mesh.material.transparent !== value < 1) {
        mesh.material.transparent = value < 1;
        mesh.material.needsUpdate = true;
      }
    }
    studio.visible = staged && value > 0;
  };
  /** Revient à la vue de départ : en douceur, par le plus court chemin autour de l'objet. */
  const goHome = () => {
    if (!art) return;
    setSpin(false);
    flipLeft = 0;
    wanted = start.distance;
    if (stillMotion) {
      yaw = start.yaw;
      pitch = start.pitch;
      distance = wanted;
    }
    returning = !stillMotion;
    dirty = true;
  };

  // Un doigt ou la souris fait tourner ; deux doigts ou la molette approchent.
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  box.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    box.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch = 0;
    setSpin(false);
  });
  box.addEventListener('pointermove', (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    if (pointers.size === 1) turn((e.clientX - last.x) * LOOK, (e.clientY - last.y) * LOOK);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const spread = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoomBy(pinch / spread);
      pinch = spread;
    }
  });
  const release = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    pinch = 0;
  };
  box.addEventListener('pointerup', release);
  box.addEventListener('pointercancel', release);
  box.addEventListener('wheel', (e) => {
    e.preventDefault();
    setSpin(false);
    zoomBy(e.deltaY < 0 ? 1 / 1.15 : 1.15);
  }, { passive: false });

  /**
   * Retourne la pièce : un demi-tour autour d'elle, pour voir son autre face. La pièce est penchée sur son cube :
   * le regard passe en même temps du dessus au dessous (ou l'inverse), pour retrouver l'autre face aussi droite.
   */
  const flip = () => {
    if (!twoFaced) return;
    setSpin(false);
    returning = false;
    const goal = flipLeft > 0 ? pitch + flipSlope * flipLeft : pitch; // l'angle où menait le demi-tour en cours
    flipLeft += Math.PI;
    flipSlope = (-goal - pitch) / flipLeft;
    dirty = true;
  };
  $('inspect-flip').addEventListener('click', flip);
  $('inspect-in').addEventListener('click', () => zoomBy(1 / 1.3));
  $('inspect-out').addEventListener('click', () => zoomBy(1.3));
  $('inspect-spin').addEventListener('click', () => setSpin(!spinning));
  $('inspect-home').addEventListener('click', goHome);
  $('inspect-close').addEventListener('click', () => api.close());
  box.addEventListener('keydown', (e) => {
    // Tant que l'examen est ouvert, les touches ne déplacent pas le visiteur derrière lui.
    if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation();
    const step = 0.12;
    if (e.key === 'ArrowLeft') turn(step, 0);
    else if (e.key === 'ArrowRight') turn(-step, 0);
    else if (e.key === 'ArrowUp') turn(0, step);
    else if (e.key === 'ArrowDown') turn(0, -step);
    else if (e.key === '+' || e.key === '=') zoomBy(1 / 1.3);
    else if (e.key === '-') zoomBy(1.3);
    else if ((e.key === 'r' || e.key === 'R') && twoFaced) flip();
    else if (e.key === 'Home' || e.key === '0') goHome();
    else return;
    setSpin(false);
    e.preventDefault();
  });

  const api: Inspect = {
    get isOpen() {
      return art !== null;
    },
    get state() {
      return { yaw, pitch, distance, spinning, staged, plateau: staged ? presence : 0 };
    },
    lens(aspect) {
      return coin ? coinLens(coin, aspect).fov : null;
    },
    open(target) {
      if (art) return;
      opener = document.activeElement as HTMLElement | null;
      art = target;
      options.onOpen();
      const t = options.labels();
      $('inspect-close').setAttribute('aria-label', t.close);
      $('inspect-in').setAttribute('aria-label', t.zoomIn);
      $('inspect-out').setAttribute('aria-label', t.zoomOut);
      $('inspect-spin').setAttribute('aria-label', t.inspectSpin);
      $('inspect-home').setAttribute('aria-label', t.inspectHome);
      $('inspect-home').title = t.inspectHome;
      const model = target.config.type === 'sculpture' ? (target.config.model as { coinBack?: string }) : null;
      twoFaced = Boolean(model?.coinBack);
      flipLeft = 0;
      coin = 0;
      $('inspect-flip').hidden = !twoFaced;
      $('inspect-flip').setAttribute('aria-label', t.flip);
      $('inspect-flip').title = t.flip;
      $('inspect-hint').textContent = twoFaced ? `${t.zoomHintFlip} · ${t.inspectHint}` : t.inspectHint;

      // Recul pour que la sculpture entière tienne à l'écran, en hauteur comme en largeur, d'où qu'on la regarde.
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      target.shape?.updateWorldMatrix(true, true);
      const size = target.shape ? new THREE.Box3().setFromObject(target.shape).getSize(new THREE.Vector3()) : null;
      // Une pièce de monnaie est plate : elle n'avance pas vers la caméra.
      const flatCoin = target.config.type === 'sculpture' && target.config.vitrine !== undefined;
      const reach = flatCoin ? 0 : size ? Math.hypot(size.x, size.z) / 2 : target.span / 2;
      const range = flatCoin ? coinLens(target.config.height, camera.aspect) : inspectRange(target.config.height, target.span, reach, tan, camera.aspect);
      min = range.min;
      max = range.max;
      distance = wanted = range.start;
      home.copy(camera.position);
      if (flatCoin && target.shape) {
        // Une pièce se regarde à la loupe, bien en face : sa face avant regarde le long de l'axe z de sa forme.
        coin = target.config.height;
        fovBefore = camera.fov;
        camera.fov = coinLens(coin, camera.aspect).fov;
        camera.updateProjectionMatrix();
        const facing = target.shape.getWorldDirection(new THREE.Vector3());
        yaw = Math.atan2(facing.x, facing.z);
        pitch = Math.asin(THREE.MathUtils.clamp(facing.y, -1, 1));
      } else {
        // On part du côté où se tenait le visiteur.
        yaw = Math.atan2(home.x - target.center.x, home.z - target.center.z);
        pitch = !size ? 0.12 : inspectPitch(size.y, Math.max(size.x, size.z));
      }
      start.yaw = yaw;
      start.pitch = pitch;
      start.distance = range.start;
      returning = false;
      setSpin(!stillMotion);

      // Le cartel de l'œuvre, à l'écran.
      const card = options.card();
      $('inspect-title').textContent = card.title;
      $('inspect-artist').textContent = card.artist;
      $('inspect-meta').textContent = card.meta;
      $('inspect-card').hidden = !card.title;

      background = scene.background;
      scene.background = studioBackdrop;
      // Un objet se pose sur le plateau du studio ; une pièce de monnaie, tenue face au regard, n'en a pas besoin.
      staged = !flatCoin && target.shape !== undefined && size !== null;
      fill.visible = rim.visible = staged;
      fadeStudio(1);
      if (staged) {
        const bounds = new THREE.Box3().setFromObject(target.shape!);
        const radius = Math.max(PLATEAU.least, (Math.hypot(size!.x, size!.z) / 2) * PLATEAU.spread);
        studio.position.set((bounds.min.x + bounds.max.x) / 2, bounds.min.y - 0.001, (bounds.min.z + bounds.max.z) / 2);
        plateau.scale.set(radius, radius, 1);
        ring.scale.set(radius, radius, 1);
        shade.scale.set(Math.min(radius * 1.9, size!.x * 1.45 + 0.05), Math.min(radius * 1.9, size!.z * 1.45 + 0.05), 1);
        ring.material.color.set(getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#b9944a');
        fill.target.position.copy(target.center);
        rim.target.position.copy(target.center);
      }
      // Seule cette sculpture passe sur le calque que regarde la caméra : ni la salle, ni les autres œuvres.
      target.shape?.traverse((node) => node.layers.enable(ALONE_LAYER));
      camera.layers.set(ALONE_LAYER);
      document.body.classList.add('inspecting');
      box.hidden = false;
      dirty = true;
      $('inspect-close').focus();
    },
    close() {
      if (!art) return;
      art.shape?.traverse((node) => node.layers.disable(ALONE_LAYER));
      art = null;
      pointers.clear();
      box.hidden = true;
      document.body.classList.remove('inspecting');
      camera.layers.set(0);
      scene.background = background;
      staged = returning = false;
      studio.visible = fill.visible = rim.visible = false;
      if (coin) {
        coin = 0;
        camera.fov = fovBefore;
        camera.updateProjectionMatrix();
      }
      camera.position.copy(home);
      options.onClose();
      opener?.focus?.();
    },
    update(dt) {
      if (!art) return false;
      if (spinning) {
        yaw += SPIN * dt;
        dirty = true;
      }
      if (flipLeft > 0) {
        const step = Math.min(flipLeft, FLIP * dt);
        yaw += step;
        pitch = THREE.MathUtils.clamp(pitch + flipSlope * step, -1.2, 1.45);
        flipLeft -= step;
        dirty = true;
      }
      if (returning) {
        // Le plus court chemin autour de l'objet : jamais plus d'un demi-tour.
        const left = Math.atan2(Math.sin(start.yaw - yaw), Math.cos(start.yaw - yaw));
        const up = start.pitch - pitch;
        const arrived = Math.abs(left) < 0.002 && Math.abs(up) < 0.002;
        const ease = arrived ? 1 : 1 - Math.exp(-dt * RETURN);
        yaw += left * ease;
        pitch += up * ease;
        returning = !arrived;
        dirty = true;
      }
      if (Math.abs(wanted - distance) > 0.001) {
        distance += (wanted - distance) * (1 - Math.exp(-dt * 8));
        dirty = true;
      }
      const c = art.center;
      const flat = Math.cos(pitch) * distance;
      camera.position.set(c.x + Math.sin(yaw) * flat, c.y + Math.sin(pitch) * distance, c.z + Math.cos(yaw) * flat);
      camera.lookAt(c);
      if (staged) {
        // L'angle sous lequel le regard voit le plateau, depuis le centre de celui-ci.
        const rise = camera.position.y - studio.position.y;
        const away = Math.hypot(camera.position.x - studio.position.x, camera.position.z - studio.position.z);
        const seen = plateauPresence(Math.atan2(rise, away));
        if (seen !== presence) fadeStudio(seen);
      }
      if (rim.visible) {
        // Les lumières du studio suivent le regard : l'appoint vient d'un peu à gauche et d'en haut, le contre-jour
        // de derrière l'objet, haut placé. D'où qu'on regarde, l'objet garde son contour.
        fill.position.set(c.x + Math.sin(yaw - 0.7) * distance, c.y + distance * 0.7, c.z + Math.cos(yaw - 0.7) * distance);
        rim.position.set(c.x - Math.sin(yaw + 0.35) * distance, c.y + distance * 0.9, c.z - Math.cos(yaw + 0.35) * distance);
      }
      const changed = dirty;
      dirty = false;
      return changed;
    },
  };
  return api;
}
