// Captures d'un musée pour comparer avant et après un lot, sur ordinateur et sur téléphone.
// Le musée doit tourner (npm run dev). À lancer depuis la racine du projet :
//   node .claude/skills/lot-musee/captures.mjs --musee demo --sortie /tmp/captures/apres
// Options : --appareils ordi,portrait,paysage   --salles atrium,cabinet   --oeuvres id1,id2
//           --requete "&q=low"   --port 5173
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const require = createRequire(join(process.cwd(), 'package.json'));
const { chromium, devices } = require('playwright');
const sharp = require('sharp');

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
if (!args.musee || !args.sortie) {
  console.error('Usage : node .claude/skills/lot-musee/captures.mjs --musee <musée> --sortie <dossier> [--appareils ordi,portrait,paysage] [--salles …] [--oeuvres …] [--requete "&q=low"] [--port 5173]');
  process.exit(1);
}
const liste = (v) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : null);
const appareils = liste(args.appareils) ?? ['ordi', 'portrait', 'paysage'];
const sortie = resolve(args.sortie);
const base = `http://localhost:${args.port ?? 5173}`;
const requete = args.requete ?? '';

let museum;
try {
  museum = JSON.parse(readFileSync(join('public/museums', args.musee, 'museum.json'), 'utf8'));
} catch {
  console.error(`Musée introuvable : public/museums/${args.musee}/museum.json`);
  process.exit(1);
}
const salles = museum.rooms.filter((r) => !liste(args.salles) || liste(args.salles).includes(r.id));
const oeuvres = liste(args.oeuvres) ?? [];

const { defaultBrowserType: _a, ...iphone } = devices['iPhone 14'];
const { defaultBrowserType: _b, ...iphoneCouche } = devices['iPhone 14 landscape'];
const PROFILS = {
  ordi: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  portrait: iphone,
  paysage: iphoneCouche,
};

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const bilan = [];
try {
  for (const appareil of appareils) {
    if (!PROFILS[appareil]) throw new Error(`Appareil inconnu : ${appareil} (ordi, portrait ou paysage)`);
    const dossier = join(sortie, appareil);
    mkdirSync(dossier, { recursive: true });
    const page = await (await browser.newContext({ ...PROFILS[appareil], locale: 'fr-FR' })).newPage();
    const erreurs = [];
    page.on('pageerror', (e) => erreurs.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && erreurs.push(m.text()));

    const images = (n = 4) => page.evaluate((n) => new Promise((ok) => { let i = 0; const t = () => (++i >= n ? ok() : requestAnimationFrame(t)); requestAnimationFrame(t); }), n);
    const pret = async () => {
      await page.waitForSelector('body.ready, body.failed', { timeout: 180_000 });
      if (await page.evaluate(() => document.body.classList.contains('failed'))) throw new Error('le musée ne s’ouvre pas (body.failed)');
      await page.evaluate(() => window.__museum?.lumiere?.());
      await page.waitForFunction(() => window.__museum?.world.artworks.every((a) => a.ready), null, { timeout: 240_000 }).catch(() => erreurs.push('œuvres pas toutes prêtes après 4 min'));
    };
    // Attendre la fin des fondus : une capture prise pendant un fondu paraît plus claire.
    const capture = async (nom) => {
      await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished))).catch(() => {});
      await images();
      const fichier = join(dossier, `${nom}.png`);
      await page.screenshot({ path: fichier });
      return fichier;
    };

    const fichiers = [];
    await page.goto(`${base}/?m=${encodeURIComponent(args.musee)}${requete}`);
    await pret();
    fichiers.push(await capture('00-accueil'));
    await page.goto(`${base}/?m=${encodeURIComponent(args.musee)}&accueil=non${requete}`);
    await pret();
    if (!(await page.evaluate(() => Boolean(window.__museum)))) throw new Error('outils de test absents : lancer « npm run dev », pas la version publiée');
    fichiers.push(await capture('01-entree'));
    for (const [i, salle] of salles.entries()) {
      const [cx, cz] = salle.position;
      const [, , profondeur] = salle.size;
      // Depuis le côté sud de la salle, regard vers le nord : vue d'ensemble.
      await page.evaluate(([x, z]) => window.__museum.controls.teleport(x, z, 0), [cx, cz + Math.max(0, profondeur / 2 - 1.2)]);
      fichiers.push(await capture(`${String(10 + i).padStart(2, '0')}-${salle.id}`));
    }
    for (const id of oeuvres) {
      const existe = await page.evaluate((id) => window.__museum.ids().includes(id), id);
      if (!existe) { erreurs.push(`œuvre inconnue : ${id}`); continue; }
      await page.evaluate((id) => window.__museum.standBefore(id, 2.4), id);
      fichiers.push(await capture(`50-oeuvre-${id}`));
    }

    // Planche de contact : toutes les vues de cet appareil sur une seule image.
    const largeur = appareil === 'portrait' ? 260 : 480;
    const vignettes = await Promise.all(fichiers.map((f) => sharp(f).resize(largeur).toBuffer({ resolveWithObject: true })));
    const colonnes = appareil === 'portrait' ? 6 : 3;
    const hauteur = Math.max(...vignettes.map((v) => v.info.height));
    await sharp({ create: { width: colonnes * (largeur + 6), height: Math.ceil(vignettes.length / colonnes) * (hauteur + 6), channels: 3, background: '#555' } })
      .composite(vignettes.map((v, k) => ({ input: v.data, left: (k % colonnes) * (largeur + 6), top: Math.floor(k / colonnes) * (hauteur + 6) })))
      .jpeg({ quality: 80 })
      .toFile(join(dossier, 'planche.jpg'));

    bilan.push({ appareil, captures: fichiers.length, erreurs: [...new Set(erreurs)] });
    console.log(`✓ ${appareil} : ${fichiers.length} captures, ${new Set(erreurs).size} erreur(s) → ${dossier}`);
    await page.context().close();
  }
} finally {
  await browser.close();
}
writeFileSync(join(sortie, 'bilan.json'), JSON.stringify(bilan, null, 1));
for (const b of bilan) for (const e of b.erreurs) console.log(`  ! ${b.appareil} : ${e.slice(0, 200)}`);
