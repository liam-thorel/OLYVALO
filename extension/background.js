/**
 * OLYCITY Livechat — service worker de l'extension.
 *
 * Deux rôles seulement :
 *   - ouvrir la page livechat du site (olycity.fr/livechat/) avec le média
 *     choisi : un lien vidéo passe dans l'adresse ;
 *   - pour un fichier (image, GIF, vidéo hors des sites connus), le
 *     récupérer et le remettre à cette page. Le service worker n'est pas
 *     bridé par le navigateur comme le site, qui ne pourrait pas le
 *     télécharger lui-même.
 *
 * La connexion Discord, le texte, le format et l'envoi se font sur la page,
 * avec la connexion du site : l'extension ne se connecte à rien.
 */
importScripts('video-links.js');

const LIVECHAT_URL = 'https://olycity.fr/livechat/';
const MAX_BYTES = 500 * 1024 * 1024; // même limite que l'envoi depuis le site
const SHARE_TTL_MS = 15 * 60 * 1000;
const CHUNK_BYTES = 1024 * 1024;
const MEDIA_TYPE = /^(image\/(png|jpeg|webp|gif|bmp)|video\/(mp4|webm|quicktime))$/;

// Fichiers en attente d'être remis à la page, par numéro de partage. En
// mémoire seulement : quinze minutes, le temps de se connecter s'il le faut.
const shares = new Map();

function livechatUrl(params = {}) {
  const url = new URL(LIVECHAT_URL);
  Object.entries(params).forEach(([key, value]) => { if (value !== null && value !== undefined && value !== '') url.searchParams.set(key, String(value)); });
  return url.toString();
}

function openLivechat(params) {
  return chrome.tabs.create({ url: livechatUrl(params) });
}

function forget() {
  const now = Date.now();
  shares.forEach((share, id) => { if (now - share.at > SHARE_TTL_MS) shares.delete(id); });
}

async function openLink({ link, startS }) {
  const normalized = self.OlyVideoLinks.normalizeVideoLink(link);
  if (!normalized) throw new Error('Ce lien vidéo n’est pas pris en charge.');
  const start = Number(startS);
  await openLivechat({ lien: normalized.url, debut: Number.isFinite(start) && start > 0 ? Math.floor(start) : null });
}

/**
 * Format du média, demandé au serveur sans le télécharger : un SVG ou un AVIF
 * est refusé tout de suite, plutôt qu'après avoir ouvert le livechat. Un
 * serveur qui ne répond pas à cette question n'empêche rien.
 */
async function precheck(url) {
  const res = await fetch(url, { method: 'HEAD', credentials: 'include' }).catch(() => null);
  if (!res?.ok) return;
  const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type && !MEDIA_TYPE.test(type) && type !== 'application/octet-stream') {
    throw new Error('Format non pris en charge par le livechat : PNG, JPEG, WebP, GIF, MP4, WebM ou MOV.');
  }
  if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) throw new Error('Média trop lourd (500 Mo maximum).');
}

async function shareFile({ url, name }) {
  if (!/^https?:\/\//.test(String(url || ''))) throw new Error('Ce média ne peut pas être récupéré.');
  await precheck(String(url));
  forget();
  const id = crypto.randomUUID();
  shares.set(id, { url: String(url), name: String(name || 'media').slice(0, 80), at: Date.now() });
  await openLivechat({ partage: id });
}

/** Encode un morceau en base64 sans dépasser la pile (pas de spread géant). */
function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };

function typeFromName(name) {
  const ext = String(name || '').toLowerCase().match(/\.([a-z0-9]{2,5})$/)?.[1];
  const byExt = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
  return byExt[ext] || '';
}

async function deliver(port, id) {
  const share = shares.get(id);
  if (!share) { port.postMessage({ error: 'Ce média n’est plus disponible : reclique sur la pastille.' }); return; }
  const res = await fetch(share.url, { credentials: 'include' }).catch(() => null);
  if (!res?.ok) { port.postMessage({ error: 'Média inaccessible depuis l’extension.' }); return; }
  let type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  // Certains serveurs ne disent pas le format : l'extension du nom le donne.
  if (!MEDIA_TYPE.test(type)) type = typeFromName(share.name) || type;
  if (!MEDIA_TYPE.test(type)) { port.postMessage({ error: 'Format non pris en charge : PNG, JPEG, WebP, GIF, MP4, WebM ou MOV.' }); return; }
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > MAX_BYTES) { port.postMessage({ error: 'Média trop lourd (500 Mo maximum).' }); return; }
  const base = share.name.replace(/\.[a-z0-9]{2,5}$/i, '') || 'media';
  port.postMessage({ meta: { name: `${base}.${EXTENSIONS[type]}`, type, size: declared } });

  const reader = res.body.getReader();
  let received = 0;
  let pending = new Uint8Array(0);
  const flush = bytes => port.postMessage({ chunk: toBase64(bytes), received });
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    received += value.length;
    if (received > MAX_BYTES) { port.postMessage({ error: 'Média trop lourd (500 Mo maximum).' }); return; }
    const merged = new Uint8Array(pending.length + value.length);
    merged.set(pending);
    merged.set(value, pending.length);
    pending = merged;
    while (pending.length >= CHUNK_BYTES) {
      flush(pending.subarray(0, CHUNK_BYTES));
      pending = pending.slice(CHUNK_BYTES);
    }
  }
  if (pending.length) flush(pending);
  port.postMessage({ done: true });
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'olycity-share') return;
  // Seule la page livechat du site peut réclamer un fichier.
  const origin = port.sender?.origin || (port.sender?.url ? new URL(port.sender.url).origin : '');
  if (origin !== new URL(LIVECHAT_URL).origin) { port.disconnect(); return; }
  port.onMessage.addListener(message => {
    deliver(port, String(message?.id || '')).catch(() => port.postMessage({ error: 'Récupération du média interrompue, réessaie.' }));
  });
});

const HANDLERS = {
  'open-link': openLink,
  'share-file': shareFile,
};

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  const handler = HANDLERS[message?.type];
  if (!handler) return false;
  Promise.resolve(handler(message))
    .then(() => reply({ ok: true }))
    .catch(error => reply({ ok: false, error: error.message }));
  return true;
});

// Le bouton de l'extension : la page livechat, avec la vidéo de l'onglet si
// c'est une page de site connu (YouTube, clip Twitch…).
chrome.action.onClicked.addListener(tab => {
  const link = self.OlyVideoLinks.normalizeVideoLink(tab?.url || '');
  openLivechat(link ? { lien: link.url, debut: link.startMs ? Math.floor(link.startMs / 1000) : null } : {});
});
