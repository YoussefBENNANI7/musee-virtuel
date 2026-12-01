import { tr } from './engine/types';
import type { App } from './ui';

/**
 * Écran d'accueil de la visite 3D : le nom du musée, ce qu'il contient, les gestes à connaître,
 * puis le bouton d'entrée. Le musée occupe tout l'écran, comme le premier plan d'un film : le titre
 * se pose sur l'image, dont seul le bas s'assombrit. Derrière, la caméra suit le plan d'ouverture du
 * musée (`welcome`), ou tourne lentement autour du point de départ.
 * Si le musée a un film d'ouverture (`film`), un bouton « Commencer la visite » l'annonce : ce clic permet
 * au navigateur de jouer le film avec son son. Il passe en plein écran ; vers sa fin, il se fond dans le
 * musée, et l'accueil apparaît. Le visiteur peut le passer à tout moment.
 * `?accueil=non` dans l'adresse ouvre directement la visite.
 */
export function showWelcome(
  app: App,
  actions: {
    setLang(lang: string): void;
    simpleView(): void;
    progress(): number;
    onEnter(): void;
    /** Film d'ouverture, s'il y en a un, déjà en chargement (voir `loadFilm`). */
    film?: HTMLVideoElement | null;
    /** Le film s'efface : la caméra peut partir. */
    onFilmEnd?(): void;
  },
) {
  const touch = matchMedia('(pointer: coarse)').matches;
  const box = document.createElement('div');
  box.id = 'welcome';
  box.className = 'welcome';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', 'welcome-title');
  document.body.append(box);
  document.body.classList.add('welcoming');

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.textContent = text;
    return node;
  };
  const button = (cls: string, text: string, action: () => void) => {
    const node = el('button', cls, text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  };

  function render() {
    const t = app.ui();
    const { museum } = app;
    const count = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
    const works = museum.rooms.reduce((n, r) => n + r.artworks.length, 0);
    const tours = museum.tours?.length ?? 0;
    const stats = [count(museum.rooms.length, t.room, t.rooms), count(works, t.work, t.works)];
    if (tours) stats.push(count(tours, t.tourCount, t.toursCount));

    const title = el('h2', 'welcome-title', tr(museum.name, app.lang));
    title.id = 'welcome-title';
    const enter = button('welcome-enter', t.enter, close);
    const how = el('ul', 'welcome-how');
    for (const line of [t.welcomeLook, touch ? t.welcomeMoveTouch : t.welcomeMove, touch ? t.welcomeOpenTouch : t.welcomeOpen]) how.append(el('li', '', line));
    const langs = el('span', 'welcome-langs');
    for (const code of museum.langs) {
      const b = button('', code.toUpperCase(), () => {
        actions.setLang(code);
        render();
      });
      b.setAttribute('aria-pressed', String(code === app.lang));
      langs.append(b);
    }
    const foot = el('div', 'welcome-foot');
    foot.append(button('welcome-simple', t.welcomeSimple, actions.simpleView), langs);
    const card = el('div', 'welcome-card');
    const emblem = el('div', 'welcome-emblem');
    emblem.setAttribute('aria-hidden', 'true');
    // Avancée du chargement des œuvres : une ligne discrète, qui s'efface une fois tout arrivé.
    const loading = el('p', 'welcome-loading', t.loading);
    loading.id = 'welcome-loading';
    loading.setAttribute('role', 'status');
    loading.append(el('span', 'track'));
    card.append(emblem, el('p', 'welcome-kicker', t.welcomeKicker), title, el('p', 'welcome-stats', stats.join(' · ')), enter, loading, how, foot);
    box.replaceChildren(card);
    showProgress();
    if (!filming) enter.focus();
  }
  function showProgress() {
    const loading = box.querySelector<HTMLElement>('.welcome-loading');
    if (!loading) return;
    const part = actions.progress();
    loading.style.setProperty('--part', String(part));
    loading.classList.toggle('done', part >= 1);
    if (part >= 1) window.clearInterval(watch);
  }
  const watch = window.setInterval(showProgress, 200);

  function close() {
    window.clearInterval(watch);
    actions.onEnter();
    window.removeEventListener('keydown', onKey, true);
    box.classList.add('leaving');
    document.body.classList.remove('welcoming');
    setTimeout(() => box.remove(), 800);
    // Le clavier revient à la visite : les flèches déplacent le visiteur.
    (document.activeElement as HTMLElement | null)?.blur();
  }
  // Tant que l'accueil est affiché, Échap fait entrer, et aucune touche n'atteint la visite.
  // Devant le film, Échap le passe (Entrée et Espace actionnent le bouton choisi) ; pendant le film,
  // Échap, Entrée ou Espace le passent.
  function onKey(e: KeyboardEvent) {
    if (filming) {
      if (e.key === 'Escape' || (rolling && (e.key === 'Enter' || e.key === ' '))) {
        e.preventDefault();
        endFilm();
      }
    } else if (e.key === 'Escape') close();
    e.stopPropagation();
  }

  // --- Film d'ouverture ---------------------------------------------------------------
  /** Vrai tant que le film (ou son bouton « Commencer ») est à l'écran ; `rolling` : une fois lancé. */
  let filming = false;
  let rolling = false;
  /** Le film s'efface ; `instant` : d'un coup, quand il n'a pas pu passer. */
  let endFilm = (_instant = false) => {};
  if (actions.film) showFilm(actions.film);

  function showFilm(video: HTMLVideoElement) {
    filming = true;
    box.classList.add('filming');
    const t = app.ui();
    const film = el('div', 'welcome-film waiting');
    film.id = 'welcome-film';
    // Le bouton qui lance le film : ce clic permet au navigateur de le jouer avec son son.
    const start = el('div', 'welcome-film-start');
    const go = button('welcome-film-go', t.filmStart, () => roll());
    start.append(go, el('p', 'welcome-film-sound', t.filmSound));
    film.append(video, start, button('welcome-skip', t.welcomeSkip, () => endFilm()));
    // Une fois le film lancé, un clic n'importe où le passe aussi.
    film.addEventListener('click', (e) => {
      if (rolling && !(e.target as HTMLElement).closest('button')) endFilm();
    });
    document.body.append(film);
    go.focus();
    let late = 0;
    let fading = 0;

    function roll() {
      if (rolling || !filming) return;
      rolling = true;
      film.classList.remove('waiting');
      video.muted = false;
      // Un film que le réseau n'apporte pas cède la place à l'accueil. La patience se compte en secondes où la
      // page a la main : un musée qui s'installe peut l'occuper un moment, sans que le film soit en cause.
      let patience = FILM_WAIT;
      late = window.setInterval(() => {
        if (video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA || video.currentTime > 0) window.clearInterval(late);
        else if (--patience <= 0) endFilm(true);
      }, 1000);
      // Lancé par le clic, le film a droit au son. Si le navigateur le refuse tout de même, il passe sans le son ;
      // et s'il refuse tout (mode économie d'énergie, par exemple), l'accueil vient sans attendre.
      video.play().catch((e: unknown) => {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        video.muted = true;
        video.play().catch(() => endFilm(true));
      });
    }

    endFilm = (instant = false) => {
      if (!filming) return;
      filming = false;
      window.clearInterval(late);
      box.classList.remove('filming');
      film.classList.add('leaving');
      if (instant) film.classList.add('instant');
      // Le son s'éteint avec l'image (là où le navigateur laisse régler le volume).
      const from = video.volume;
      const begin = performance.now();
      fading = window.setInterval(() => {
        const k = Math.min(1, (performance.now() - begin) / (FILM_FADE * 1000));
        video.volume = from * (1 - k);
        if (k >= 1) window.clearInterval(fading);
      }, 50);
      setTimeout(() => {
        window.clearInterval(fading);
        video.pause();
        film.remove();
      }, instant ? 0 : FILM_FADE * 1000);
      actions.onFilmEnd?.();
      box.querySelector<HTMLElement>('.welcome-enter')?.focus();
    };
    // Le film se fond dans le musée un peu avant sa fin.
    video.addEventListener('timeupdate', () => {
      if (rolling && video.duration > 0 && video.currentTime >= video.duration - FILM_FADE_LEAD) endFilm();
    });
    video.addEventListener('ended', () => endFilm());
    video.addEventListener('error', () => endFilm(true));
    if (video.error) endFilm(true);
  }

  window.addEventListener('keydown', onKey, true);
  render();
}

/** Le film se fond dans le musée en `FILM_FADE` secondes, à partir de `FILM_FADE_LEAD` secondes avant sa fin. */
const FILM_FADE = 1.6;
const FILM_FADE_LEAD = 1.2;
/** Un film qui n'a pas de quoi démarrer au bout de ce temps (secondes où la page a la main) est abandonné. */
const FILM_WAIT = 8;

/**
 * Commence à charger le film d'ouverture, lu dans la page (et non en plein écran du téléphone), sans le son
 * jusqu'au clic qui le lance. À appeler avant que le musée ne demande ses images.
 */
export function loadFilm(src: string): HTMLVideoElement {
  const video = document.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.preload = 'auto';
  video.src = src;
  video.load();
  return video;
}
