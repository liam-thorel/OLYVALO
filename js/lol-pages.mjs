import { groupLolSessions, isTftSession, lolKda, lolMapLabel, normalizeLolHistory, summarizeLolDays } from './lol-utils.mjs?v=20261005-all-modes';
import { liveDataStore, liveTimestamp } from './live-data-store.mjs?v=20261005-return-live';
import { liveClientSummary } from './live-clients.mjs?v=20261005-return-live';
import { liveClientSummaryText, liveWaitingState, normalizeLolClientState } from './live-status.mjs?v=20261005-sites-history';
import { createHistoryPager } from './history-pager.mjs?v=20261005-sites-history';
import { createHistoryDisclosureState } from './history-disclosure-state.mjs';
import { lobbyHTML } from './lol-live-utils.mjs?v=20261217-premades';

const historyDisclosures = createHistoryDisclosureState('data-lol-history-id');

const FIREBASE_URL = 'https://realtime-database-5bb9f-default-rtdb.europe-west1.firebasedatabase.app';
const LOL_HISTORY_CACHE_KEY = 'olycity-lol-history-cache-v1';
let historyLoadSequence = 0;
let historyReady = false;
let lastHistoryState = null;
let lastHistorySavedAt = 0;
let historyLoadPromise = null;
let historyView = { player:'all', period:'all' };
const lolHistoryPager = createHistoryPager({
  firebaseUrl:FIREBASE_URL,
  indexPath:'historyIndex/lol',
  dataPath:'live/lolHistory',
  pageSize:30,
});
const esc = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[char]));
const image = value => typeof value === 'object' ? value?.image : value;
const name = value => typeof value === 'object' ? value?.name : value;

function readHistoryCache() {
  try {
    const cached = JSON.parse(localStorage.getItem(LOL_HISTORY_CACHE_KEY) || 'null');
    if (!cached || typeof cached.savedAt !== 'number' || !cached.state?.data || typeof cached.state.data !== 'object' || !Object.keys(cached.state.data).length) return null;
    return cached;
  } catch { return null; }
}

function rememberHistoryState(state) {
  lastHistoryState = state;
  lastHistorySavedAt = Date.now();
  try {
    localStorage.setItem(LOL_HISTORY_CACHE_KEY, JSON.stringify({ savedAt:lastHistorySavedAt, state }));
  } catch { /* Le stockage peut être désactivé ou plein sur mobile. */ }
}

function historyCacheLabel(savedAt) {
  const elapsed = Math.max(0, Date.now() - Number(savedAt || 0));
  if (elapsed < 60_000) return 'à l’instant';
  if (elapsed < 3_600_000) return `il y a ${Math.max(1, Math.round(elapsed / 60_000))} min`;
  if (elapsed < 86_400_000) return `il y a ${Math.round(elapsed / 3_600_000)} h`;
  return new Date(savedAt).toLocaleDateString('fr-FR', { day:'numeric', month:'short' });
}

function showHistorySyncNote(savedAt, state = 'syncing') {
  const el = document.getElementById('lol-history-content');
  if (!el) return;
  el.querySelector('.lol-history-cache-note')?.remove();
  const note = document.createElement('div');
  note.className = `lol-history-cache-note is-${state}`;
  note.setAttribute('role', 'status');
  note.innerHTML = state === 'syncing'
    ? `<span></span><strong>Historique enregistré affiché</strong><small>Actualisation en cours · ${esc(historyCacheLabel(savedAt))}</small>`
    : `<span></span><strong>Mode hors connexion</strong><small>Dernière copie ${esc(historyCacheLabel(savedAt))}</small>`;
  el.prepend(note);
}

function rankLabel(rank) {
  if (!rank) return 'Non classé';
  if (typeof rank === 'string') return rank;
  return rank.tier || rank.name || rank.rank || 'Non classé';
}

function sessionCard(group) {
  const first = group.players[0] || {};
  const region = String(first.region || 'EUW').toUpperCase();
  const queue = first.queueDescription || first.queue || 'Partie en cours';
  return `<article class="lol-match-live">
    <header class="lol-match-live-header">
      <div><span>${esc(queue)}</span><strong>${esc(lolMapLabel(first) || 'Partie en cours')}</strong></div>
      <div class="lol-region-badge">${esc(region)}</div>
    </header>
    <div class="lol-live-players">${group.players.map(player => {
      if (isTftSession(player)) return `<div class="lol-live-player"><div class="lol-live-player-main"><small>Teamfight Tactics</small><strong>${esc(player.playerName || player.riotId || 'Joueur')}</strong><span>Partie TFT en cours</span></div></div>`;
      const champion = player.champion || {};
      const opponent = player.matchup || player.opponent || {};
      return `<div class="lol-live-player">
        <div class="lol-champion-frame">${image(champion) ? `<img src="${esc(image(champion))}" alt="${esc(name(champion))}">` : '<span>?</span>'}</div>
        <div class="lol-live-player-main"><small>${esc(player.position || player.role || 'Rôle inconnu')}</small><strong>${esc(player.playerName || player.riotId || 'Joueur')}</strong><span>${esc(name(champion) || 'Champion en chargement')}</span></div>
        <div class="lol-matchup">${image(opponent) ? `<img src="${esc(image(opponent))}" alt="">` : ''}<small>contre</small><strong>${esc(name(opponent) || '—')}</strong></div>
        <div class="lol-rank"><small>Rang</small><strong>${esc(rankLabel(player.rank))}</strong></div>
      </div>`;
    }).join('')}</div>
    ${lobbyHTML(group)}
    <footer><span class="lol-status-dot"></span> Données actualisées automatiquement</footer>
  </article>`;
}

function renderLolLive(raw, clients = {}, statuses = {}) {
  const el = document.getElementById('lol-live-content');
  if (!el) return;
  const groups = groupLolSessions(raw);
  if (document.documentElement.dataset.game === 'lol') {
    const dot = document.getElementById('live-dot');
    if (dot) dot.style.display = groups.length ? 'block' : 'none';
  }
  if (!groups.length) {
    const now = Date.now();
    const fresh = Object.values(clients).filter(client => client?.connected === true
      && liveTimestamp(client, now) > 0 && now - liveTimestamp(client, now) < 55_000).map(normalizeLolClientState);
    const summary = liveClientSummary(fresh);
    const channels = [statuses.lolSessions, statuses.lolClients].filter(Boolean);
    const reconnecting = channels.some(status => status.error);
    const loading = channels.some(status => !status.loaded);
    const waiting = reconnecting ? { title:'Reconnexion au Live LoL', detail:'Le suivi reprendra automatiquement quand la connexion sera rétablie.' }
      : summary.total ? liveWaitingState(summary)
      : loading ? { title:'Connexion au Live LoL', detail:'Vérification des scripts connectés.' }
      : { title:'Aucun script LoL connecté', detail:'Lance OLYCITY Live avec le client League pour activer le suivi.' };
    el.innerHTML = `<div class="lol-empty-state"><span class="lol-empty-rune">L</span><strong>${esc(waiting.title)}</strong><small>${esc(liveClientSummaryText(summary))}</small><small>${esc(waiting.detail)}</small></div>`;
    return;
  }
  bindChampionIconFallback(el);
  el.innerHTML = groups.map(sessionCard).join('');
}

// Icône de champion qui ne charge pas : on bascule sur celle de secours
// (par numéro de champion). Les erreurs d'image ne remontent pas : il faut
// les écouter en phase de capture.
function bindChampionIconFallback(container) {
  if (!container || container.dataset.iconFallback) return;
  container.dataset.iconFallback = '1';
  container.addEventListener('error', event => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.fallback) return;
    const fallback = img.dataset.fallback;
    delete img.dataset.fallback; // une seule tentative
    img.src = fallback;
  }, true);
}

export function initLolLivePage() {
  let sessions = {};
  let clients = {};
  let statuses = {};
  let timer = null;
  const render = () => renderLolLive(sessions, clients, statuses);
  const unsubscribeLiveData = liveDataStore.subscribe(snapshot => {
    const nextSessions = snapshot.lolSessions || {};
    sessions = nextSessions;
    clients = snapshot.lolClients || {};
    statuses = snapshot.status || {};
    render();
  });
  timer = setInterval(render, 10_000);
  const handleGameChange = event => { if (event.detail?.mode === 'lol') render(); };
  document.addEventListener('olycity:gamechange', handleGameChange);
  return () => { unsubscribeLiveData(); clearInterval(timer); document.removeEventListener('olycity:gamechange', handleGameChange); };
}

function matchRow(match) {
  const champion = match.champion || {};
  const date = new Date(Number(match.ts || 0));
  const result = match.win ? 'Victoire' : 'Défaite';
  const items = (match.items || []).filter(Boolean);
  return `<details class="lol-history-match ${match.win ? 'win' : 'loss'}" data-lol-history-id="${esc(match.id || '')}">
    <summary>
      <span class="lol-result">${result}</span>
      <span class="lol-history-champion">${image(champion) ? `<img src="${esc(image(champion))}" alt="" loading="lazy" decoding="async">` : ''}<span><strong>${esc(name(champion) || 'Champion')}</strong><small>${esc(match.queueDescription || 'Partie')}</small></span></span>
      <span class="lol-history-kda"><strong>${Number(match.kills || 0)} / ${Number(match.deaths || 0)} / ${Number(match.assists || 0)}</strong><small>${lolKda(match)} KDA</small></span>
      <span class="lol-history-stat"><strong>${Number(match.cs || 0)}</strong><small>CS</small></span>
      <span class="lol-history-duration"><strong>${esc(match.durationLabel || '—')}</strong><small>${date.toLocaleTimeString('fr-FR', { hour:'2-digit', minute:'2-digit' })}</small></span>
      <span class="lol-history-chevron">⌄</span>
    </summary>
    <div class="lol-history-detail" data-lol-history-detail>
      <div><small>Joueur</small><strong>${esc(match.playerName || 'Inconnu')}</strong></div>
      <div><small>Participation</small><strong>${Number(match.killParticipation || 0)}%</strong></div>
      <div><small>Niveau</small><strong>${Number(match.level || 0)}</strong></div>
      <div><small>Build final</small><span class="lol-items">${items.length ? items.map(item => `<img src="${esc(image(item))}" title="${esc(name(item))}" alt="${esc(name(item))}" loading="lazy" decoding="async">`).join('') : '—'}</span></div>
    </div>
  </details>`;
}

function renderHistory(matches, player = 'all', period = 'all', pagerState = lolHistoryPager.snapshot()) {
  historyView = { player, period };
  const el = document.getElementById('lol-history-content');
  if (!el) return;
  const now = Date.now();
  const maxAge = period === 'today' ? 86_400_000 : period === '7d' ? 604_800_000 : Infinity;
  const filtered = matches.filter(match => (player === 'all' || match.playerName === player) && now - Number(match.ts || 0) <= maxAge);
  const players = [...new Set(matches.map(match => match.playerName).filter(Boolean))];
  const days = summarizeLolDays(filtered);
  const wins = filtered.filter(match => match.win).length;
  const totalSeconds = filtered.reduce((sum, match) => sum + Number(match.gameLengthSeconds || match.durationSeconds || 0), 0);
  const championCounts = filtered.reduce((counts, match) => {
    const champion = name(match.champion) || 'Inconnu';
    counts[champion] = (counts[champion] || 0) + 1;
    return counts;
  }, {});
  const favoriteChampion = Object.entries(championCounts).sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'))[0];
  const recap = filtered.length ? `<section class="history-group-recap lol" aria-label="Récapitulatif League of Legends">
    <div><small>Parties</small><strong>${filtered.length}</strong><span>${players.length} joueur${players.length > 1 ? 's' : ''} suivi${players.length > 1 ? 's' : ''}</span></div>
    <div><small>Victoires</small><strong>${Math.round(wins / filtered.length * 100)}%</strong><span>${wins}V · ${filtered.length - wins}D</span></div>
    <div><small>Temps joué</small><strong>${totalSeconds ? `${Math.floor(totalSeconds / 3600)}h${String(Math.round(totalSeconds / 60) % 60).padStart(2, '0')}` : '—'}</strong><span>sur la période</span></div>
    <div><small>Champion phare</small><strong>${esc(favoriteChampion?.[0] || '—')}</strong><span>${favoriteChampion ? `${favoriteChampion[1]} partie${favoriteChampion[1] > 1 ? 's' : ''}` : 'aucune donnée'}</span></div>
  </section>` : '';
  el.innerHTML = `<div class="lol-history-toolbar">
    <div class="lol-filter-group"><span>Joueur</span><select id="lol-history-player"><option value="all">Tous</option>${players.map(value => `<option value="${esc(value)}" ${value === player ? 'selected' : ''}>${esc(value)}</option>`).join('')}</select></div>
    <div class="lol-history-periods">${[['all','Tout'],['7d','7 jours'],['today','Aujourd’hui']].map(([value,label]) => `<button data-lol-period="${value}" class="${period === value ? 'active' : ''}">${label}</button>`).join('')}</div>
  </div>${recap}
  ${filtered.length ? `<details class="lol-history-recap"><summary><span>Résumé de la période</span><small>${filtered.length} partie${filtered.length > 1 ? 's' : ''}</small><i>⌄</i></summary><section class="lol-day-recap">${days.map(day => `<div><strong>${esc(day.date)}</strong><span>${day.games} game${day.games > 1 ? 's' : ''}</span><b>${day.wins}V · ${day.games-day.wins}D</b><small>${day.games ? Math.round(day.wins/day.games*100) : 0}% WR</small></div>`).join('')}</section></details><div class="lol-history-list">${filtered.map(matchRow).join('')}</div>` : '<div class="lol-empty-state"><span class="lol-empty-rune">L</span><strong>Aucune partie dans cette période</strong><small>L’historique LoL est indépendant de Valorant.</small></div>'}`;
  el.insertAdjacentHTML('beforeend', `<div class="history-load-more-wrap">${pagerState.hasMore ? `<button type="button" class="btn btn-primary" data-lol-history-load-more>Charger les anciennes · ${pagerState.loaded}/${pagerState.total}</button>` : `<span>${pagerState.loaded} partie${pagerState.loaded > 1 ? 's' : ''} chargée${pagerState.loaded > 1 ? 's' : ''}</span>`}</div>`);
  document.getElementById('lol-history-player')?.addEventListener('change', event => renderHistory(matches, event.target.value, period, pagerState));
  el.querySelectorAll('[data-lol-period]').forEach(button => button.addEventListener('click', () => renderHistory(matches, player, button.dataset.lolPeriod, pagerState)));
  el.querySelector('[data-lol-history-load-more]')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const next = await lolHistoryPager.loadNext();
      rememberHistoryState(next);
      renderHistory(normalizeLolHistory(next.data), player, period, next);
    } catch {
      button.disabled = false;
      button.textContent = 'Connexion interrompue · réessayer';
    }
  });
  el.querySelectorAll('details[data-lol-history-id]').forEach(details => details.addEventListener('toggle', async () => {
    if (!details.open || details.dataset.detailLoaded === '1') return;
    const match = matches.find(candidate => String(candidate.id) === details.dataset.lolHistoryId);
    const target = details.querySelector('[data-lol-history-detail]');
    if (!target || !match?.__summary) { details.dataset.detailLoaded = '1'; return; }
    target.innerHTML = '<div class="history-detail-loading is-loading"><span></span>Chargement des détails…</div>';
    try {
      const raw = await lolHistoryPager.loadDetail(match.id);
      const full = normalizeLolHistory({ [match.id]:raw })[0];
      if (!full) throw new Error('Détail indisponible');
      const temporary = document.createElement('div');
      temporary.innerHTML = matchRow(full);
      target.innerHTML = temporary.querySelector('[data-lol-history-detail]')?.innerHTML || '';
      details.dataset.detailLoaded = '1';
    } catch { target.innerHTML = '<span class="history-detail-loading error">Détails indisponibles</span>'; }
  }));
  historyDisclosures.restore(el);
}

export function initLolHistoryPage() {
  // Focus/pageshow/navigation must share a load, not invalidate each other's
  // completion and repeatedly replace a working page with a spinner.
  if (historyLoadPromise) return historyLoadPromise;
  historyLoadPromise = loadLolHistoryPage().finally(() => { historyLoadPromise = null; });
  return historyLoadPromise;
}

async function loadLolHistoryPage() {
  const el = document.getElementById('lol-history-content');
  if (!el) return;
  const loadSequence = ++historyLoadSequence;
  const cached = lastHistoryState && Object.keys(lastHistoryState.data || {}).length
    ? { savedAt:lastHistorySavedAt, state:lastHistoryState }
    : readHistoryCache();
  if (cached?.state) {
    lastHistoryState = cached.state;
    lastHistorySavedAt = cached.savedAt;
    renderHistory(normalizeLolHistory(cached.state.data), historyView.player, historyView.period, cached.state);
    showHistorySyncNote(cached.savedAt, 'syncing');
  } else {
    el.innerHTML = '<div class="data-state-card is-loading"><span class="data-state-pulse" aria-hidden="true"></span><div><strong>Chargement de l’historique</strong><small>Récupération des dernières parties League of Legends</small></div><span class="data-state-lines" aria-hidden="true"><i></i><i></i></span></div>';
  }
  try {
    const pagerState = historyReady ? await lolHistoryPager.refresh() : await lolHistoryPager.loadNext();
    if (loadSequence !== historyLoadSequence) return;
    historyReady = true;
    rememberHistoryState(pagerState);
    const matches = normalizeLolHistory(pagerState.data);
    renderHistory(matches, historyView.player, historyView.period, pagerState);
    el.insertAdjacentHTML('afterbegin', '<p class="lol-history-cache-note" role="status">Historique actualisé à l’instant</p>');
  } catch {
    if (loadSequence !== historyLoadSequence) return;
    if (cached?.state) {
      renderHistory(normalizeLolHistory(cached.state.data), historyView.player, historyView.period, cached.state);
      showHistorySyncNote(cached.savedAt, 'offline');
      return;
    }
    el.innerHTML = '<div class="data-state-card is-error"><span class="data-state-pulse" aria-hidden="true"></span><div><strong>Historique indisponible</strong><small>La connexion a pris trop de temps.</small></div><button type="button" data-lol-history-retry class="btn btn-primary">Réessayer</button></div>';
    el.querySelector('[data-lol-history-retry]')?.addEventListener('click', initLolHistoryPage);
  }
}
