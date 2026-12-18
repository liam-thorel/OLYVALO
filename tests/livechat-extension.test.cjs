const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/**
 * Le service worker de l'extension, chargé avec une API chrome simulée :
 * ouverture de la page livechat, et transmission d'un fichier à cette page.
 */
function loadWorker(fetchImpl) {
  const tabs = [];
  const listeners = {};
  const chrome = {
    tabs: { create: async ({ url }) => { tabs.push(url); return {}; } },
    runtime: {
      onConnect: { addListener: fn => { listeners.connect = fn; } },
      onMessage: { addListener: fn => { listeners.message = fn; } },
    },
    action: { onClicked: { addListener: fn => { listeners.click = fn; } } },
  };
  const context = {
    chrome, fetch: fetchImpl, URL, URLSearchParams, crypto: { randomUUID: () => '11111111-2222-4333-8444-555555555555' },
    btoa: value => Buffer.from(value, 'binary').toString('base64'), Uint8Array, Date, Math, Number, String, Promise, Error, console,
  };
  context.self = context;
  context.importScripts = file => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', file), 'utf8'), context);
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', 'background.js'), 'utf8'), context);
  // Objets nés dans le bac à sable : ramenés au monde du test pour les comparer.
  const plain = value => JSON.parse(JSON.stringify(value));
  const send = message => new Promise(resolve => listeners.message(message, {}, reply => resolve(plain(reply))));
  return { tabs, listeners, send };
}

test('un lien vidéo ouvre la page livechat avec le lien et le début', async () => {
  const worker = loadWorker(async () => ({ ok: false }));
  assert.deepEqual(await worker.send({ type: 'open-link', link: 'https://youtu.be/dQw4w9WgXcQ', startS: 83.7 }), { ok: true });
  assert.equal(worker.tabs[0], 'https://olycity.fr/livechat/?lien=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ&debut=83');
  assert.match((await worker.send({ type: 'open-link', link: 'https://exemple.fr/v' })).error, /pas pris en charge/);
  worker.listeners.click({ url: 'https://clips.twitch.tv/Clip-abc' });
  assert.equal(worker.tabs.at(-1), 'https://olycity.fr/livechat/?lien=https%3A%2F%2Fclips.twitch.tv%2FClip-abc');
  worker.listeners.click({ url: 'https://news.example/' });
  assert.equal(worker.tabs.at(-1), 'https://olycity.fr/livechat/', 'ailleurs : la page vide');
});

test('une image est récupérée par l’extension puis remise à la page livechat seulement', async () => {
  const bytes = Buffer.alloc(2_500_000, 7); // plus d'un morceau
  const fetchImpl = async (url, options = {}) => {
    const headers = { get: name => ({ 'content-type': 'image/png', 'content-length': String(bytes.length) })[name.toLowerCase()] ?? null };
    if (options.method === 'HEAD') return { ok: true, headers };
    let sent = false;
    return { ok: true, headers, body: { getReader: () => ({ read: async () => (sent ? { done: true } : (sent = true, { value: new Uint8Array(bytes), done: false })) }) } };
  };
  const worker = loadWorker(fetchImpl);
  assert.deepEqual(await worker.send({ type: 'share-file', url: 'https://cdn.exemple.fr/meme.png', name: 'meme.png' }), { ok: true });
  assert.equal(worker.tabs[0], 'https://olycity.fr/livechat/?partage=11111111-2222-4333-8444-555555555555');

  // Une autre page ne peut rien réclamer.
  let refused = false;
  worker.listeners.connect({ name: 'olycity-share', sender: { url: 'https://evil.example/' }, disconnect: () => { refused = true; }, onMessage: { addListener: () => {} } });
  assert.equal(refused, true);

  const messages = [];
  let onMessage = null;
  const port = { name: 'olycity-share', sender: { url: 'https://olycity.fr/livechat/' }, postMessage: m => messages.push(JSON.parse(JSON.stringify(m))), disconnect() {}, onMessage: { addListener: fn => { onMessage = fn; } } };
  worker.listeners.connect(port);
  onMessage({ id: '11111111-2222-4333-8444-555555555555' });
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(messages[0], { meta: { name: 'meme.png', type: 'image/png', size: bytes.length } });
  const chunks = messages.filter(m => m.chunk);
  assert.equal(chunks.length, 3, 'morceaux de 1 Mo');
  assert.deepEqual(Buffer.concat(chunks.map(m => Buffer.from(m.chunk, 'base64'))), bytes, 'fichier intact');
  assert.deepEqual(messages.at(-1), { done: true });
});

test('un format que le livechat ne lit pas est refusé avant d’ouvrir un onglet', async () => {
  const fetchImpl = async () => ({ ok: true, headers: { get: name => (name === 'content-type' ? 'image/svg+xml' : null) } });
  const worker = loadWorker(fetchImpl);
  assert.match((await worker.send({ type: 'share-file', url: 'https://cdn.exemple.fr/logo.svg', name: 'logo.svg' })).error, /Format non pris en charge/);
  assert.equal(worker.tabs.length, 0);
});
