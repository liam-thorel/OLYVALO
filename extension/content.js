/**
 * OLYCITY Livechat — une pastille sur chaque média de la page.
 *
 * Au survol d'une vidéo, d'une image ou d'un GIF assez grand, une pastille
 * « Livechat » à la roue OLYCITY apparaît en haut à droite. Un clic ouvre la
 * page livechat du site (olycity.fr/livechat/) avec ce média déjà prêt : la
 * connexion Discord, le texte, le format et l'envoi se font là, comme pour
 * un fichier déposé. L'extension ne se connecte à rien elle-même.
 *
 * Ce qui part :
 *   - une vidéo d'un site connu (YouTube, Twitch, X, Reddit…) : son LIEN,
 *     que chaque Live lit avec yt-dlp ; le moment où on en est devient le
 *     début de l'extrait ;
 *   - toute autre image ou vidéo dont la source est un vrai fichier : le
 *     fichier lui-même, récupéré par l'extension et remis à la page (le site
 *     ne peut pas le télécharger lui-même, le navigateur l'en empêche).
 * Le reste (flux protégés « blob: ») n'a pas de pastille.
 */
(() => {
  if (window.top !== window || window.__olyLivechat) return;
  window.__olyLivechat = true;

  const LIVECHAT_ORIGIN = 'https://olycity.fr';
  const LIVECHAT_PATH = '/livechat/';

  // La page livechat elle-même : on n'y pose pas de pastille, on y livre les
  // fichiers demandés (voir receiveOnLivechatPage).
  if (location.origin === LIVECHAT_ORIGIN && location.pathname.startsWith(LIVECHAT_PATH)) {
    receiveOnLivechatPage();
    return;
  }

  const links = self.OlyVideoLinks;
  const MIN_VIDEO = { w: 200, h: 112 };
  // Une image plus petite est une icône, un avatar, un bouton.
  const MIN_IMAGE = { w: 140, h: 100 };
  const HIDE_DELAY_MS = 900;

  // ─── Quel média, quelle source ─────────────────────────────────────────

  function bigEnough(element) {
    const r = element.getBoundingClientRect();
    const min = element.tagName === 'VIDEO' ? MIN_VIDEO : MIN_IMAGE;
    return r.width >= min.w && r.height >= min.h && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  }

  // Le cadre visible du lecteur : sur YouTube, le conteneur du lecteur (la
  // vidéo elle-même est parfois plus petite, avec des bandes noires).
  function frameRect(element) {
    const player = element.tagName === 'VIDEO' ? element.closest('#movie_player, .html5-video-player') : null;
    return (player || element).getBoundingClientRect();
  }

  const area = element => { const r = frameRect(element); return r.width * r.height; };

  /** Le média sous le pointeur, même recouvert par un calque transparent. */
  function mediaAt(x, y) {
    const candidates = [...document.querySelectorAll('video, img')].filter(element => {
      if (!bigEnough(element)) return false;
      const r = frameRect(element);
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    });
    // Une vidéo passe avant l'image d'aperçu posée dessus ; sinon le plus
    // petit média, celui qu'on vise vraiment dans un fil.
    return candidates.sort((a, b) => (b.tagName === 'VIDEO') - (a.tagName === 'VIDEO') || area(a) - area(b))[0] || null;
  }

  function pageLink(video) {
    const host = location.hostname.toLowerCase();
    if (!links.hostAllowed(host)) return null;
    // X : sur un fil, le lien du tweet qui contient la vidéo.
    if (/(^|\.)(x|twitter)\.com$/.test(host)) {
      const time = video.closest('article')?.querySelector('a[href*="/status/"] time');
      const href = time?.closest('a')?.href || (/\/status\//.test(location.pathname) ? location.href : null);
      return href ? links.normalizeVideoLink(href) : null;
    }
    // Reddit : le permalien du post.
    if (/(^|\.)reddit\.com$/.test(host)) {
      const permalink = video.closest('shreddit-post')?.getAttribute('permalink');
      return links.normalizeVideoLink(permalink ? new URL(permalink, location.origin).href : location.href);
    }
    // Twitch, Kick : un direct ne se termine jamais, seuls clips et rediffusions.
    if (/(^|\.)(twitch\.tv|kick\.com)$/.test(host)) {
      const clipOrVod = host.startsWith('clips.') || /\/clips?\/|\/videos?\//.test(location.pathname) || /[?&]clip=/.test(location.search);
      if (!clipOrVod) return null;
    }
    return links.normalizeVideoLink(location.href);
  }

  /** { link, startS } ou { fileUrl, name } ou null. */
  function sourceFor(element) {
    if (element.tagName === 'VIDEO') {
      const link = pageLink(element);
      if (link) {
        const current = Number(element.currentTime);
        const startS = Number.isFinite(current) && current > 1 ? Math.floor(current) : (link.startMs ? link.startMs / 1000 : 0);
        return { link: link.url, startS };
      }
    }
    const src = element.currentSrc || element.src || '';
    if (!/^https?:\/\//.test(src)) return null;
    const name = decodeURIComponent(new URL(src).pathname.split('/').pop() || '') || (element.tagName === 'VIDEO' ? 'video' : 'image');
    return { fileUrl: src, name: name.slice(0, 80) };
  }

  // ─── Pastille (Shadow DOM : le style de la page ne la touche pas) ────────

  const WHEEL = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="11" r="7.2" fill="none" stroke="#fff" stroke-width="2"/><path d="M12 3.8v14.4M4.8 11h14.4M6.9 5.9l10.2 10.2M17.1 5.9 6.9 16.1" stroke="#fff" stroke-opacity=".55" stroke-width="1.3"/><circle cx="12" cy="11" r="1.9" fill="#fff"/><path d="M10.6 17.8 8.6 22h6.8l-2-4.2" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;

  const shell = document.createElement('div');
  shell.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;';
  const root = shell.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host { all: initial; }
      .pill {
        position: fixed; display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px 0 6px;
        border: 0; border-radius: 999px; background: linear-gradient(135deg, #ff4655, #c2185b); color: #fff; cursor: pointer;
        font: 700 12px/1 'Segoe UI', system-ui, sans-serif; letter-spacing: .4px; text-transform: uppercase;
        box-shadow: 0 3px 14px rgba(0,0,0,.5), 0 0 0 1px rgba(255,255,255,.18) inset;
        opacity: 0; transform: translateY(-4px) scale(.94); transition: opacity .15s, transform .15s; pointer-events: none;
      }
      .pill.show { opacity: 1; transform: none; pointer-events: auto; }
      .pill:hover { filter: brightness(1.1); }
      .pill:disabled { cursor: wait; filter: grayscale(.4); }
      .pill svg { width: 20px; height: 20px; padding: 2px; border-radius: 50%; background: rgba(0,0,0,.22); }
      .toast {
        position: fixed; right: 16px; bottom: 16px; max-width: 320px; padding: 10px 14px; border-radius: 10px;
        background: #12151c; color: #e8e8ee; border: 1px solid rgba(255,70,85,.5); font: 13px 'Segoe UI', system-ui, sans-serif;
        box-shadow: 0 8px 30px rgba(0,0,0,.5); display: none;
      }
      .toast.show { display: block; }
    </style>
    <button class="pill" type="button" title="Envoyer sur le livechat OLYCITY">${WHEEL}<span>Livechat</span></button>
    <div class="toast" role="status"></div>`;
  document.documentElement.appendChild(shell);
  const pill = root.querySelector('.pill');
  const toast = root.querySelector('.toast');

  let target = null;
  let hideTimer = null;

  function place() {
    if (!target || !target.isConnected) { hide(); return; }
    const r = frameRect(target);
    pill.style.top = `${Math.max(8, r.top + 10)}px`;
    pill.style.left = `${Math.min(innerWidth - pill.offsetWidth - 8, r.right - pill.offsetWidth - 10)}px`;
  }

  function show(element) {
    clearTimeout(hideTimer);
    if (target !== element) {
      target = element;
      pill.classList.add('show');
    }
    place();
  }

  function hide() {
    target = null;
    pill.classList.remove('show');
  }

  document.addEventListener('mousemove', event => {
    if (event.composedPath().includes(shell)) { clearTimeout(hideTimer); return; }
    const element = mediaAt(event.clientX, event.clientY);
    if (element && sourceFor(element)) { show(element); return; }
    if (target) { clearTimeout(hideTimer); hideTimer = setTimeout(hide, HIDE_DELAY_MS); }
  }, { passive: true });
  addEventListener('scroll', () => target && place(), { passive: true, capture: true });
  addEventListener('resize', () => target && place(), { passive: true });

  function notify(message) {
    toast.textContent = message;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 4500);
  }

  // Le clic ne doit rien déclencher sur la page (pause, ouverture du post…).
  ['pointerdown', 'mousedown', 'mouseup'].forEach(type => pill.addEventListener(type, event => event.stopPropagation()));
  pill.addEventListener('click', async event => {
    event.preventDefault();
    event.stopPropagation();
    const source = target && sourceFor(target);
    if (!source) return;
    pill.disabled = true;
    try {
      const reply = await chrome.runtime.sendMessage(source.link
        ? { type: 'open-link', link: source.link, startS: source.startS }
        : { type: 'share-file', url: source.fileUrl, name: source.name });
      if (!reply?.ok) notify(reply?.error || 'Impossible d’ouvrir le livechat.');
    } catch {
      notify('Extension OLYCITY rechargée : actualise la page puis réessaie.');
    } finally {
      pill.disabled = false;
    }
  });

  // ─── Sur la page livechat : remettre le fichier demandé ─────────────────

  /**
   * La page demande un fichier par son numéro de partage ; l'extension le
   * récupère (service worker, qui n'est pas bridé par le navigateur) et le
   * remet à la page comme un fichier déposé. Les morceaux transitent en
   * base64 : la messagerie des extensions ne transporte que du JSON.
   */
  function receiveOnLivechatPage() {
    const delivered = new Set();
    const post = message => window.postMessage({ source: 'olycity-extension', ...message }, LIVECHAT_ORIGIN);

    function fetchShare(id) {
      if (!id || delivered.has(id)) return;
      delivered.add(id);
      const port = chrome.runtime.connect({ name: 'olycity-share' });
      let meta = null;
      const parts = [];
      port.onMessage.addListener(message => {
        if (message.error) { post({ type: 'error', id, error: message.error }); port.disconnect(); return; }
        if (message.meta) { meta = message.meta; post({ type: 'progress', id, received: 0, size: meta.size }); return; }
        if (message.chunk) {
          const binary = atob(message.chunk);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
          parts.push(bytes);
          post({ type: 'progress', id, received: message.received, size: meta?.size || 0 });
          return;
        }
        if (message.done && meta) {
          const file = new File(parts, meta.name, { type: meta.type });
          post({ type: 'media', id, file });
          port.disconnect();
        }
      });
      port.postMessage({ id });
    }

    window.addEventListener('message', event => {
      if (event.source !== window || event.origin !== LIVECHAT_ORIGIN) return;
      if (event.data?.source !== 'olycity-livechat-page' || event.data.type !== 'request') return;
      fetchShare(String(event.data.id || ''));
    });
    // La page a pu demander avant que ce script ne soit prêt : on le signale.
    post({ type: 'ready' });
  }
})();
