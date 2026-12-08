import { serif } from './engine/police';
import * as THREE from 'three';
import type { Controls } from './engine/controls';
import { EYE_HEIGHT } from './engine/layout';
import { advance, follow } from './engine/marche';
import { rotundaShape } from './engine/rotonde';
import { loc, tr, type RoomConfig, type TourConfig } from './engine/types';
import type { PlacedArtwork, World } from './engine/world';
import { metaLine, type App } from './ui';

const MOVE_SPEED = 1.8; // m/s, volontairement lent pour le confort
const SNAP_ANGLE = Math.PI / 6;
const PANEL_W = 1024;
const PANEL_H = 768;
/** Part basse de la fiche occupée par ses boutons : écoute et, pendant un parcours, étape suivante. */
const BUTTON_ZONE = 0.2;
const MENU_W = 1280;
const MENU_H = 800;
/** Couleurs de l'interface du musée (voir src/style.css) : le casque montre le même papier et le même vert. */
const PAPER = '#f8f4e9';
const PAPER_2 = '#efe8d6';
const INK = '#1c2b26';
const GREEN = '#1f5a48';
const LINE = '#d8d0bf';
const MUTED = '#5b5852';

/** Zone cliquable d'un panneau du casque, en points de son image. */
interface Zone {
  x: number;
  y: number;
  w: number;
  h: number;
  act(): void;
}

interface Options {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  /** Groupe qui porte la caméra : c'est lui qu'on déplace dans le musée. */
  rig: THREE.Group;
  camera: THREE.PerspectiveCamera;
  controls: Controls;
  world: World;
  app: App;
  button: HTMLElement;
  onStart(): void;
  onEnd(): void;
}

/**
 * Visite en casque de réalité virtuelle (WebXR).
 * - Manette gauche : le joystick fait avancer dans la direction du regard.
 * - Manette droite : le joystick fait pivoter par crans.
 * - Gâchette : viser le sol pour s'y téléporter, viser une œuvre pour ouvrir sa fiche.
 * - Prise latérale (le bouton sous le majeur) : ouvrir ou fermer le menu, avec le plan et les parcours.
 */
export function setupVR(o: Options) {
  const { renderer, scene, rig, camera, controls, world, app } = o;
  const idle = {
    update(_dt: number) {},
    refresh() {},
    panel: new THREE.Object3D(),
    menu: new THREE.Object3D(),
    support: () => ({ x: camera.position.x, z: camera.position.z }),
    tour: () => null as { id: string; index: number } | null,
    press(_target: 'panel' | 'menu', _u: number, _v: number) {},
    zones: () => [] as { u: number; v: number }[],
  };
  const xr = navigator.xr;
  if (!xr) return idle;

  void xr.isSessionSupported('immersive-vr').then((ok) => (o.button.hidden = !ok)).catch(() => {});
  o.button.addEventListener('click', async () => {
    try {
      const session = await xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
      renderer.xr.setReferenceSpaceType('local-floor');
      await renderer.xr.setSession(session);
    } catch (err) {
      console.warn('VR indisponible', err);
    }
  });

  const head = new THREE.Vector3();
  const headPosition = () => camera.getWorldPosition(head);
  /**
   * Point d'appui du visiteur : l'endroit du musée où il est tenu pour debout, et d'où part la règle de marche.
   * C'est sa tête tant qu'elle est en zone praticable. Quand elle passe la limite de marche (il se penche vers
   * une œuvre, il fait un pas de côté), le point d'appui reste en zone praticable, au plus près d'elle.
   * Voir `follow`, dans engine/marche.ts.
   */
  let support = { x: 0, z: 0 };
  /** Le point d'appui suit la tête : à chaque image, et avant de s'en servir. */
  const followHead = () => {
    headPosition();
    support = follow(world.walkable, support.x, support.z, head.x, head.z);
  };

  renderer.xr.addEventListener('sessionstart', () => {
    // Un déplacement en douceur encore en cours s'achève d'un coup : il traverse les murs et le mobilier,
    // et le visiteur pris en chemin démarrerait à un endroit d'où le joystick ne le sortirait pas.
    controls.finishGlide();
    // Le visiteur démarre en VR là où il se trouvait, tourné dans la même direction.
    rig.position.set(camera.position.x, 0, camera.position.z);
    rig.rotation.set(0, controls.yaw, 0);
    o.onStart();
    // Tant que le casque n'a pas donné sa première position, la tête est à la verticale de cet endroit.
    // Sans cela, la première image la verrait ailleurs dans le musée, et le point d'appui avec elle.
    camera.position.set(0, EYE_HEIGHT, 0);
    camera.rotation.set(0, 0, 0);
    support = { x: rig.position.x, z: rig.position.z };
  });
  renderer.xr.addEventListener('sessionend', () => {
    // Le visiteur retrouve la visite à l'écran à son point d'appui : là où était sa tête ou, si elle avait
    // passé la limite de marche, là où il s'appuyait, en zone praticable. Il peut ainsi repartir à pied.
    followHead();
    const p = support;
    const yaw = rig.rotation.y;
    rig.position.set(0, 0, 0);
    rig.rotation.set(0, 0, 0);
    controls.teleport(p.x, p.z, yaw);
    tour = null;
    hidePanel();
    hideMenu();
    o.onEnd();
  });

  // --- Fiche d'œuvre flottante ----------------------------------------------
  const canvas = document.createElement('canvas');
  canvas.width = PANEL_W;
  canvas.height = PANEL_H;
  const g = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const panel = new THREE.Mesh(
    new THREE.PlaneGeometry(0.92, 0.69),
    new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }),
  );
  panel.visible = false;
  scene.add(panel);
  let current: PlacedArtwork | null = null;

  function wrap(text: string, x: number, y: number, maxWidth: number, lineHeight: number, maxY: number) {
    let line = '';
    for (const word of text.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (g.measureText(next).width > maxWidth && line) {
        if (y + lineHeight > maxY) {
          g.fillText(`${line}…`, x, y);
          return;
        }
        g.fillText(line, x, y);
        line = word;
        y += lineHeight;
      } else {
        line = next;
      }
    }
    g.fillText(line, x, y);
  }

  /** Parcours suivi dans le casque : la fiche de chaque étape porte le bouton qui mène à la suivante. */
  let tour: { cfg: TourConfig; index: number } | null = null;
  const byId = new Map(world.artworks.map((a) => [a.config.id, a]));

  /** Bouton plein, vert : le geste principal d'un panneau. */
  function button(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, label: string, filled = true) {
    c.fillStyle = filled ? GREEN : PAPER;
    c.fillRect(x, y, w, h);
    c.strokeStyle = GREEN;
    c.lineWidth = 3;
    c.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    c.fillStyle = filled ? PAPER : GREEN;
    c.font = '600 30px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label.toUpperCase(), x + w / 2, y + h / 2 + 2, w - 32);
    c.textAlign = 'left';
    c.textBaseline = 'top';
  }

  /** Fiche d'une œuvre, comme une page de catalogue : la même que sur un écran. */
  function drawPanel() {
    if (!current) return;
    const a = current.config;
    const accent = app.style.palette.accent;
    const buttonTop = PANEL_H * (1 - BUTTON_ZONE);
    const ui = app.ui();
    g.fillStyle = PAPER;
    g.fillRect(0, 0, PANEL_W, PANEL_H);
    g.textBaseline = 'top';
    g.textAlign = 'left';
    let top = 52;
    if (tour) {
      // Pendant un parcours : son nom et l'étape en cours, en tête de fiche.
      g.fillStyle = GREEN;
      g.font = '600 24px system-ui, sans-serif';
      const step = ui.step.replace('{i}', String(tour.index + 1)).replace('{n}', String(tour.cfg.stops.length));
      g.fillText(`${tr(tour.cfg.name, app.lang)} · ${step}`.toUpperCase(), 56, 36, PANEL_W - 112);
      top = 84;
    }
    g.fillStyle = accent;
    g.font = '600 26px system-ui, sans-serif';
    g.fillText(loc(a.artist, app.lang).toUpperCase(), 56, top, PANEL_W - 112);
    g.fillStyle = INK;
    g.font = `italic 58px ${serif()}`;
    g.fillText(tr(a.title, app.lang), 56, top + 42, PANEL_W - 112);
    // Filets fins autour de la ligne technique, comme sur la fiche à l'écran.
    g.fillStyle = LINE;
    g.fillRect(56, top + 122, PANEL_W - 112, 2);
    g.fillRect(56, top + 178, PANEL_W - 112, 2);
    g.fillStyle = MUTED;
    g.font = '26px system-ui, sans-serif';
    g.fillText(metaLine(app, a), 56, top + 138, PANEL_W - 112);
    g.fillStyle = INK;
    g.font = `34px ${serif()}`;
    const credit = a.credit ? tr(a.credit, app.lang) : '';
    wrap(tr(a.description, app.lang), 56, top + 206, PANEL_W - 112, 50, buttonTop - (credit ? 96 : 50));
    if (credit) {
      g.fillStyle = MUTED;
      g.font = '24px system-ui, sans-serif';
      g.fillText(credit, 56, buttonTop - 44, PANEL_W - 112);
    }

    const h = PANEL_H * BUTTON_ZONE - 56;
    const listen = app.guide.available(a, app.lang);
    const label = app.guide.playingId === a.id ? ui.stopAudio : ui.listen;
    if (tour) {
      const half = (PANEL_W - 112 - 24) / 2;
      if (listen) button(g, 56, buttonTop + 12, half, h, label, false);
      button(g, 56 + half + 24, buttonTop + 12, half, h, tour.index === tour.cfg.stops.length - 1 ? ui.finish : ui.next);
    } else if (listen) {
      button(g, 56, buttonTop + 12, PANEL_W - 112, h, label);
    }
    g.fillStyle = MUTED;
    g.font = '20px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(ui.vrMenuHint, PANEL_W / 2, PANEL_H - 34, PANEL_W - 112);
    g.textAlign = 'left';
    texture.needsUpdate = true;
  }

  function showPanel(art: PlacedArtwork) {
    app.guide.stop();
    current = art;
    drawPanel();
    // La fiche apparaît devant le visiteur, un peu sur sa droite, tournée vers lui.
    const dir = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
    dir.applyAxisAngle(THREE.Object3D.DEFAULT_UP, -0.45);
    headPosition();
    panel.position.copy(head).addScaledVector(dir, 1.25);
    panel.position.y = head.y - 0.1;
    panel.lookAt(head);
    panel.visible = true;
  }
  function hidePanel() {
    if (current) app.guide.stop();
    current = null;
    panel.visible = false;
  }

  // --- Déplacements décidés par le menu ou par un parcours --------------------
  /** Amène la tête du visiteur à cet endroit du musée, qui doit être praticable. */
  function goTo(x: number, z: number) {
    headPosition();
    rig.position.x += x - head.x;
    rig.position.z += z - head.z;
    support = { x, z };
  }
  /** Tourne le visiteur, autour de sa tête, pour qu'il regarde dans cette direction. */
  function face(yaw: number) {
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const angle = yaw - Math.atan2(-dir.x, -dir.z);
    headPosition();
    rig.position.sub(head).applyAxisAngle(THREE.Object3D.DEFAULT_UP, angle).add(head);
    rig.position.y = 0;
    rig.rotation.y += angle;
  }
  function enterRoom(room: RoomConfig) {
    hideMenu();
    hidePanel();
    const s = world.spawn(room.id);
    goTo(s.x, s.z);
    face(s.yaw);
  }
  /** Conduit le visiteur devant l'étape en cours du parcours, et ouvre sa fiche. */
  function showStop() {
    if (!tour) return;
    const art = byId.get(tour.cfg.stops[tour.index]);
    if (!art) return;
    headPosition();
    const view = world.viewpoint(art, head, art.depth + Math.max(art.closest, 1.9));
    goTo(view.pos.x, view.pos.z);
    face(view.yaw);
    showPanel(art);
  }
  function startTour(cfg: TourConfig) {
    hideMenu();
    tour = { cfg, index: 0 };
    showStop();
  }
  function nextStop() {
    if (!tour) return;
    if (tour.index >= tour.cfg.stops.length - 1) {
      tour = null;
      return hidePanel();
    }
    tour.index++;
    showStop();
  }

  // --- Menu : plan du musée et parcours ---------------------------------------
  const menuCanvas = document.createElement('canvas');
  menuCanvas.width = MENU_W;
  menuCanvas.height = MENU_H;
  const mg = menuCanvas.getContext('2d')!;
  const menuTexture = new THREE.CanvasTexture(menuCanvas);
  menuTexture.colorSpace = THREE.SRGBColorSpace;
  const menu = new THREE.Mesh(new THREE.PlaneGeometry(1.12, 0.7), new THREE.MeshBasicMaterial({ map: menuTexture, toneMapped: false }));
  menu.visible = false;
  scene.add(menu);
  let zones: Zone[] = [];

  function drawMenu() {
    const ui = app.ui();
    const rooms = app.museum.rooms;
    zones = [];
    mg.fillStyle = PAPER;
    mg.fillRect(0, 0, MENU_W, MENU_H);
    mg.strokeStyle = LINE;
    mg.lineWidth = 2;
    mg.strokeRect(1, 1, MENU_W - 2, MENU_H - 2);
    mg.textBaseline = 'top';
    mg.textAlign = 'left';
    const heading = (text: string, x: number, w: number) => {
      mg.fillStyle = GREEN;
      mg.font = '600 26px system-ui, sans-serif';
      mg.fillText(text.toUpperCase(), x, 44, w);
      mg.fillStyle = LINE;
      mg.fillRect(x, 86, w, 2);
    };

    // Le plan, à gauche : chaque salle se choisit à la gâchette.
    const tours = app.museum.tours ?? [];
    const hasTours = tours.length > 0;
    const mapW = hasTours ? 700 : MENU_W - 96;
    heading(ui.mapTitle, 48, mapW);
    const box = { x: 48, y: 112, w: mapW, h: MENU_H - 112 - 84 };
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const r of rooms) {
      minX = Math.min(minX, r.position[0] - r.size[0] / 2);
      maxX = Math.max(maxX, r.position[0] + r.size[0] / 2);
      minZ = Math.min(minZ, r.position[1] - r.size[2] / 2);
      maxZ = Math.max(maxZ, r.position[1] + r.size[2] / 2);
    }
    const scale = Math.min(box.w / (maxX - minX), box.h / (maxZ - minZ));
    const ox = box.x + (box.w - (maxX - minX) * scale) / 2 - minX * scale;
    const oz = box.y + (box.h - (maxZ - minZ) * scale) / 2 - minZ * scale;
    headPosition();
    const here = world.roomAt(support.x, support.z);
    for (const r of rooms) {
      const x = ox + (r.position[0] - r.size[0] / 2) * scale;
      const y = oz + (r.position[1] - r.size[2] / 2) * scale;
      const w = r.size[0] * scale;
      const h = r.size[2] * scale;
      const round = rotundaShape(r);
      mg.beginPath();
      if (round) mg.arc(ox + round.cx * scale, oz + round.cz * scale, round.radius * scale, 0, Math.PI * 2);
      else mg.rect(x + 3, y + 3, w - 6, h - 6);
      mg.fillStyle = r === here ? GREEN : PAPER_2;
      mg.fill();
      mg.strokeStyle = r === here ? GREEN : INK;
      mg.lineWidth = 2.5;
      mg.stroke();
      mg.fillStyle = r === here ? PAPER : INK;
      mg.font = `600 24px ${serif()}`;
      mg.textAlign = 'center';
      mg.textBaseline = 'middle';
      mg.fillText(tr(r.name, app.lang), x + w / 2, y + h / 2, w - 20);
      mg.textAlign = 'left';
      mg.textBaseline = 'top';
      zones.push({ x, y, w, h, act: () => enterRoom(r) });
    }
    // Le visiteur sur le plan.
    mg.beginPath();
    mg.arc(ox + support.x * scale, oz + support.z * scale, 9, 0, Math.PI * 2);
    mg.fillStyle = app.style.palette.accent;
    mg.fill();
    mg.strokeStyle = PAPER;
    mg.lineWidth = 3;
    mg.stroke();

    // Les parcours, à droite.
    if (hasTours) {
      const x = 48 + mapW + 48;
      const w = MENU_W - x - 48;
      heading(ui.toursTitle, x, w);
      tours.slice(0, 5).forEach((cfg, i) => {
        const y = 112 + i * 118;
        mg.fillStyle = tour?.cfg === cfg ? PAPER_2 : PAPER;
        mg.fillRect(x, y, w, 104);
        mg.strokeStyle = LINE;
        mg.lineWidth = 2;
        mg.strokeRect(x + 1, y + 1, w - 2, 102);
        mg.fillStyle = INK;
        mg.font = `600 32px ${serif()}`;
        mg.fillText(tr(cfg.name, app.lang), x + 22, y + 18, w - 44);
        mg.fillStyle = MUTED;
        mg.font = '22px system-ui, sans-serif';
        mg.fillText(`${cfg.stops.length} ${ui.stops} · ${ui.startTour}`, x + 22, y + 64, w - 44);
        zones.push({ x, y, w, h: 104, act: () => startTour(cfg) });
      });
    }

    mg.fillStyle = MUTED;
    mg.font = '22px system-ui, sans-serif';
    mg.textAlign = 'center';
    mg.fillText(ui.vrMenuUse, MENU_W / 2, MENU_H - 52, MENU_W - 96);
    mg.textAlign = 'left';
    menuTexture.needsUpdate = true;
  }

  function showMenu() {
    hidePanel();
    drawMenu();
    // Le menu apparaît droit devant le visiteur, un peu sous son regard, tourné vers lui.
    const dir = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
    headPosition();
    menu.position.copy(head).addScaledVector(dir, 1.3);
    menu.position.y = head.y - 0.12;
    menu.lookAt(head);
    menu.visible = true;
  }
  function hideMenu() {
    menu.visible = false;
  }
  const toggleMenu = () => (menu.visible ? hideMenu() : showMenu());

  /** Gâchette sur le menu, au point (u, v) de son image : la salle ou le parcours visé, sinon le menu se ferme. */
  function pressMenu(u: number, v: number) {
    const x = u * MENU_W;
    const y = (1 - v) * MENU_H;
    const zone = zones.find((z) => x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h);
    if (zone) zone.act();
    else hideMenu();
  }
  /** Gâchette sur la fiche : ses boutons, en bas ; partout ailleurs, elle se ferme. */
  function pressPanel(u: number, v: number) {
    if (!current) return;
    if (v < BUTTON_ZONE) {
      if (tour && u > 0.5) return nextStop();
      if (app.guide.available(current.config, app.lang) && (!tour || u <= 0.5)) return void app.guide.toggle(current.config, app.lang, app.base);
      return;
    }
    // Refermer la fiche d'une étape, c'est quitter le parcours.
    tour = null;
    hidePanel();
  }

  // --- Manettes -------------------------------------------------------------
  const raycaster = new THREE.Raycaster();
  const rotation = new THREE.Matrix4();
  const rayLine = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
  const reticleGeo = new THREE.RingGeometry(0.16, 0.22, 40).rotateX(-Math.PI / 2);
  const reticleMat = new THREE.MeshBasicMaterial({ color: app.style.palette.accent, toneMapped: false });

  function cast(controller: THREE.Object3D) {
    rotation.identity().extractRotation(controller.matrixWorld);
    raycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
    raycaster.ray.direction.set(0, 0, -1).applyMatrix4(rotation);
    const targets: THREE.Object3D[] = [world.group];
    if (panel.visible) targets.unshift(panel);
    if (menu.visible) targets.unshift(menu);
    return raycaster.intersectObjects(targets, true)[0] ?? null;
  }
  const isFloor = (hit: THREE.Intersection) => Boolean(hit.object.userData.floor) && world.walkable(hit.point.x, hit.point.z);

  function onSelect(controller: THREE.Object3D) {
    const hit = cast(controller);
    if (!hit) return hidePanel();
    if (hit.object === menu) return hit.uv ? pressMenu(hit.uv.x, hit.uv.y) : hideMenu();
    if (hit.object === panel) return hit.uv ? pressPanel(hit.uv.x, hit.uv.y) : hidePanel();
    let node: THREE.Object3D | null = hit.object;
    while (node && !node.userData.artwork) node = node.parent;
    if (node) {
      // Une œuvre choisie à la main met fin au parcours en cours.
      tour = null;
      hideMenu();
      return showPanel(node.userData.artwork);
    }
    if (isFloor(hit)) {
      headPosition();
      rig.position.x += hit.point.x - head.x;
      rig.position.z += hit.point.z - head.z;
      // Le visiteur s'appuie maintenant au point visé, qui est praticable.
      support = { x: hit.point.x, z: hit.point.z };
    } else {
      hidePanel();
    }
  }

  const hands = [0, 1].map((i) => {
    const controller = renderer.xr.getController(i);
    const line = new THREE.Line(rayLine, new THREE.LineBasicMaterial({ color: 0xffffff, toneMapped: false }));
    controller.add(line);
    controller.visible = false;
    controller.addEventListener('connected', () => (controller.visible = true));
    controller.addEventListener('disconnected', () => (controller.visible = false));
    controller.addEventListener('selectstart', () => onSelect(controller));
    controller.addEventListener('squeezestart', toggleMenu);
    rig.add(controller);
    const reticle = new THREE.Mesh(reticleGeo, reticleMat);
    reticle.visible = false;
    scene.add(reticle);
    return { controller, line, reticle };
  });

  let turned = false;
  const forward = new THREE.Vector3();

  return {
    /** À appeler à chaque image pendant la session VR. */
    update(dt: number) {
      // Joystick au repos compris : c'est ainsi que le point d'appui retient où la tête a quitté la zone praticable.
      followHead();
      for (const { controller, line, reticle } of hands) {
        const hit = controller.visible ? cast(controller) : null;
        line.scale.z = hit ? hit.distance : 6;
        reticle.visible = Boolean(hit && hit.object !== panel && hit.object !== menu && isFloor(hit));
        if (reticle.visible) reticle.position.copy(hit!.point).setY(0.02);
      }

      for (const source of renderer.xr.getSession()?.inputSources ?? []) {
        const axes = source.gamepad?.axes;
        if (!axes) continue;
        const x = axes[2] ?? axes[0] ?? 0;
        const y = axes[3] ?? axes[1] ?? 0;
        if (source.handedness === 'left') {
          if (Math.hypot(x, y) < 0.15) continue;
          camera.getWorldDirection(forward).setY(0).normalize();
          const dx = (forward.x * -y + -forward.z * x) * MOVE_SPEED * dt;
          const dz = (forward.z * -y + forward.x * x) * MOVE_SPEED * dt;
          // Même règle de marche qu'au clavier, arrêt au ras des obstacles compris, mais elle part du point d'appui
          // et non de la tête : le joystick répond encore quand la tête a passé la limite de marche. Le visiteur se
          // déplace d'autant que son point d'appui ; sa tête garde donc son écart, sans s'enfoncer davantage.
          const to = advance(world.walkable, support.x, support.z, dx, dz);
          rig.position.x += to.x - support.x;
          rig.position.z += to.z - support.z;
          support = to;
        } else if (source.handedness === 'right') {
          if (Math.abs(x) > 0.6 && !turned) {
            // On pivote autour de la tête, pas autour du centre de la pièce réelle. La tête ne change pas
            // de place dans le musée : le point d'appui non plus.
            turned = true;
            const angle = -Math.sign(x) * SNAP_ANGLE;
            headPosition();
            rig.position.sub(head).applyAxisAngle(THREE.Object3D.DEFAULT_UP, angle).add(head);
            rig.position.y = 0;
            rig.rotation.y += angle;
          } else if (Math.abs(x) < 0.3) {
            turned = false;
          }
        }
      }
    },
    /** Redessine la fiche (changement de langue, lecture audio démarrée ou terminée). */
    refresh() {
      drawPanel();
      if (menu.visible) drawMenu();
    },
    /** La fiche flottante, exposée pour les tests. */
    panel: panel as THREE.Object3D,
    /** Le menu (plan et parcours), exposé pour les tests. */
    menu: menu as THREE.Object3D,
    /** Le parcours suivi dans le casque et son étape, exposés pour les tests. */
    tour: () => (tour ? { id: tour.cfg.id, index: tour.index } : null),
    /** Centre de chaque zone du menu (les salles, puis les parcours), en coordonnées de son image : pour les tests. */
    zones: () => zones.map((z) => ({ u: (z.x + z.w / 2) / MENU_W, v: 1 - (z.y + z.h / 2) / MENU_H })),
    /** Gâchette sur la fiche ou sur le menu, au point (u, v) de son image : pour les tests. */
    press(target: 'panel' | 'menu', u: number, v: number) {
      if (target === 'menu') pressMenu(u, v);
      else pressPanel(u, v);
    },
    /** Le point d'appui du visiteur, exposé pour les tests. */
    support: () => ({ ...support }),
  };
}
