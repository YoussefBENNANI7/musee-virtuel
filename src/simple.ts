import { imageSrcset, imageUrl } from './engine/images';
import { paintingCanvas } from './engine/textures';
import { loc, tr, type ArtworkConfig } from './engine/types';
import { $, metaLine, renderCredit, type App, type View } from './ui';

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const { class: cls, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  if (cls) node.className = cls;
  node.append(...children);
  return node;
}

/**
 * Vue simplifiée : le même musée sous forme de page à lire, sans 3D.
 * Pensée pour les lecteurs d'écran, la navigation au clavier, les téléphones
 * anciens et les connexions lentes.
 */
export function startSimple(app: App, fallback: boolean): View {
  const root = $('simple');
  root.hidden = false;
  const { museum, guide } = app;
  const all = new Map<string, ArtworkConfig>();
  for (const room of museum.rooms) for (const a of room.artworks) all.set(a.id, a);
  /** « Titre, artiste » : sans virgule qui traîne quand l'artiste reste à préciser. */
  const byline = (a: ArtworkConfig) => [tr(a.title, app.lang), loc(a.artist, app.lang).trim()].filter(Boolean).join(', ');

  // Les tableaux générés ne sont dessinés que lorsqu'ils approchent de l'écran.
  const lazy = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const img = entry.target as HTMLImageElement;
        const a = all.get(img.dataset.art!);
        if (a?.type === 'painting' && 'generator' in a.image) {
          img.src = paintingCanvas(a.image, a.width / a.height).toDataURL('image/jpeg', 0.85);
        }
        lazy.unobserve(img);
      }
    },
    { rootMargin: '400px' },
  );

  function picture(a: ArtworkConfig): HTMLElement | null {
    const alt = byline(a);
    if (a.type === 'painting') {
      const img = h('img', { alt });
      img.style.aspectRatio = `${a.width} / ${a.height}`;
      if ('src' in a.image) {
        // Le navigateur choisit la version la plus légère qui suffit à la taille affichée.
        img.loading = 'lazy';
        const srcset = imageSrcset(a.image, app.base);
        if (srcset) {
          img.srcset = srcset;
          img.sizes = '(max-width: 560px) 100vw, 260px';
        }
        img.src = imageUrl(a.image, app.base, 640);
        // Un objet à deux faces montre son verso sous son recto.
        if (a.back) {
          const verso = h('img', { alt: `${alt} : ${app.ui().verso}`, loading: 'lazy', src: new URL(a.back.src, app.base).href });
          img.alt = `${alt} : ${app.ui().recto}`;
          return h('figure', { class: 'two-faces' }, img, verso);
        }
      } else {
        img.dataset.art = a.id;
        lazy.observe(img);
      }
      return h('figure', {}, img);
    }
    if (a.photo) return h('figure', {}, h('img', { alt, loading: 'lazy', src: new URL(a.photo, app.base).href }));
    // Une pièce de monnaie montre sa face, et son revers quand il est photographié.
    if (!('coin' in a.model)) return null;
    const faces = [a.model.coin, a.model.coinBack].filter((file): file is string => Boolean(file));
    const names = [app.ui().coinFace, app.ui().coinOtherFace];
    return h('figure', { class: faces.length > 1 ? 'coin-faces two-faces' : 'coin-faces' }, ...faces.map((file, i) => h('img', { alt: faces.length > 1 ? `${alt} : ${names[i]}` : alt, loading: 'lazy', src: new URL(file, app.base).href })));
  }

  function audioLabel(id: string) {
    return guide.playingId === id ? app.ui().stopAudio : app.ui().listen;
  }

  function render() {
    lazy.disconnect();
    const ui = app.ui();
    root.replaceChildren();
    if (fallback) root.append(h('p', { class: 'notice' }, ui.noWebgl));
    root.append(h('p', { class: 'intro' }, ui.simpleIntro));

    if (museum.tours?.length) {
      const section = h('section', {}, h('h2', {}, ui.toursTitle));
      for (const tour of museum.tours) {
        const list = h('ol');
        for (const id of tour.stops) {
          const a = all.get(id);
          if (a) list.append(h('li', {}, h('a', { href: `#art-${id}` }, byline(a))));
        }
        section.append(h('h3', {}, tr(tour.name, app.lang)), h('p', {}, tr(tour.description, app.lang)), list);
      }
      root.append(section);
    }

    for (const room of museum.rooms) {
      const cards = h('div', { class: 'cards' });
      for (const a of room.artworks) {
        const body = h(
          'div',
          {},
          h('p', { class: 'artist' }, loc(a.artist, app.lang)),
          h('h3', {}, tr(a.title, app.lang)),
          h('p', { class: 'meta' }, metaLine(app, a)),
          h('p', { class: 'desc' }, tr(a.description, app.lang)),
        );
        if (a.type === 'painting' && a.details?.length) {
          // Les détails commentés de l'agrandissement se lisent ici, à la suite du commentaire.
          const list = h('ul', { class: 'details' });
          for (const d of a.details) list.append(h('li', {}, h('strong', {}, tr(d.title, app.lang)), ` : ${tr(d.text, app.lang)}`));
          body.append(h('p', { class: 'details-title' }, app.ui().detailsTitle), list);
        }
        const credit = h('p', { class: 'credit' });
        renderCredit(credit, app, a);
        body.append(credit);
        if (guide.available(a, app.lang)) {
          const btn = h('button', { class: 'btn', type: 'button' }, audioLabel(a.id));
          btn.dataset.audio = a.id;
          btn.addEventListener('click', () => guide.toggle(a, app.lang, app.base));
          body.append(btn);
        }
        const card = h('article', { id: `art-${a.id}`, class: 'card' });
        const fig = picture(a);
        if (fig) card.append(fig);
        card.append(body);
        cards.append(card);
      }
      root.append(h('section', {}, h('h2', {}, tr(room.name, app.lang)), cards));
    }
  }

  guide.onChange = () => {
    for (const btn of root.querySelectorAll<HTMLButtonElement>('button[data-audio]')) {
      btn.textContent = audioLabel(btn.dataset.audio!);
      btn.setAttribute('aria-pressed', String(guide.playingId === btn.dataset.audio));
    }
  };

  render();
  return {
    setLang() {
      guide.stop();
      render();
    },
  };
}
