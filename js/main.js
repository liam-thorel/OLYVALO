/**
 * OLYCITY · Main
 * Point d'entrée. Charge les données, orchestre les modules, expose window.OLYCITY.
 */

import { mergeLineups } from './lineup-utils.mjs?v=20260913-lineup-contrib';
import { valorantApi } from './api.js';
import { fetchJsonWithRetry, fetchJsonWithTimeout } from './request-utils.mjs?v=20260930-consistent-live';

const SITE_VERSION = '20260929-champions-comps';
const FIREBASE_URL = 'https://realtime-database-5bb9f-default-rtdb.europe-west1.firebasedatabase.app';
const BOOT_RETRY_KEY = 'olycity-boot-retry';
import { syncAccount as henrikSyncAccount, syncAllPlayers as henrikSyncAll, persistPlayerStats } from './henrik.js?v=20261031-acte';
import { rosterAccounts } from './roster-card-utils.mjs?v=20261006-proprietaire';
import { initRosterIdentitySync } from './roster-identity-sync.mjs?v=20261005-riot-rename';
import { statsKey, readStats, writeStats, selectedAccount, toggleSelection, needsSync,
  firebasePath, publishable, remoteStats, mergeStores } from './account-stats.mjs?v=20260922-partage';
import { setStoredKey, storedKey, forgetCachedKey } from './henrik-key.mjs';
import { rosterHTML, guestCardHTML, mapSectionHTML, agentPageHTML, navMapsHTML, compHTML, globalNotesHTML } from './render.js?v=20261006-proprietaire';
import { initTheme, initTilt, initParallax, initKeyboard, initHeroParticles, initWheelLogos, initLivePage, initHistoryPage } from './interactions.js?v=20261217-premades';
import { storage } from './storage.js';
import { avatarLayersHTML } from './avatars.mjs';
import { initAdminPage } from './admin.mjs?v=20261025-connexion';
import { initBettingPage } from './betting-page.mjs?v=20261025-connexion';
import { initRrCurvePage } from './rr-curve-page.mjs?v=20261006-proprietaire';
import { initSiteSwitcher } from './site-switcher.mjs?v=20261005-game-picker';
import { sharedProfileId, rememberSharedProfile } from './shared-profile.mjs';
import { loadAccount, saveAccount, refreshAccount, clearAccount, clearSharedLogin, startDiscordLogin, completeDiscordLogin, adoptSharedLogin, profileForAccount, recordAccount } from './discord-account.mjs?v=20261025-connexion';
import { getGameMode, initGameMode, setGameMode } from './game-mode.mjs?v=20261005-game-picker';
import { initLolHistoryPage, initLolLivePage } from './lol-pages.mjs?v=20261217-premades';
import { initLolRosterPages } from './lol-roster.mjs?v=20261006-puuid-lol';
import { state } from './state.mjs?v=20261005-sites-history';
import { memberId, mergeMemberProfiles, resolveMemberProfile } from './member-profiles.mjs?v=20260823-profile-picker';
import { initHomeDashboard } from './home-dashboard.mjs?v=20261005-tracker-home';
import { initHomeGroup } from './home-group.mjs?v=20261005-tracker-home';
import { initPwaInstall } from './pwa-install.mjs?v=20260901-deploy-updates';
import { initSiteTelemetry } from './site-telemetry.mjs?v=20260825-site-health';
import { liveDataStore, liveTimestamp } from './live-data-store.mjs?v=20261005-return-live';
import { initHubTransition } from './hub-transition.mjs?v=20261005-retour';
export { state };

initSiteTelemetry();
initSiteSwitcher(document.querySelector('.topbar-tools'));

function updateGameSwitchCounts(snapshot = liveDataStore.snapshot(), now = Date.now()) {
  const counts = {
    valorant:Object.values(snapshot.valorantClients || {}).filter(client => {
      const timestamp = liveTimestamp(client, now);
      return client?.online === true && timestamp > 0 && now - timestamp < 30_000;
    }).length,
    lol:Object.values(snapshot.lolClients || {}).filter(client => {
      const timestamp = liveTimestamp(client, now);
      return client?.connected !== false && timestamp > 0 && now - timestamp < 55_000;
    }).length,
  };
  Object.entries(counts).forEach(([game, count]) => {
    const badge = document.querySelector(`[data-game-count="${game}"]`);
    if (!badge) return;
    badge.textContent = String(count);
    badge.setAttribute('aria-label', `${count} script${count > 1 ? 's' : ''} connecté${count > 1 ? 's' : ''}`);
    badge.classList.toggle('is-online', count > 0);
  });
}

// ─── STATE ─────────────────────────────────────────

// ─── LOAD JSON DATA ───────────────────────────────
async function loadData() {
  const cacheKey = 'olycity-static-data-cache';
  let bundle;
  try {
    bundle = await Promise.all([
      fetchJsonWithRetry(`./data/comps.json?v=${SITE_VERSION}`, { timeoutMs:6_000, attempts:2 }),
      fetchJsonWithRetry(`./data/roster.json?v=${SITE_VERSION}`, { timeoutMs:6_000, attempts:2 }),
      fetchJsonWithRetry(`./data/members.json?v=${SITE_VERSION}`, { timeoutMs:6_000, attempts:2 }),
      fetchJsonWithRetry(`./data/roles.json?v=${SITE_VERSION}`, { timeoutMs:6_000, attempts:2 }),
      fetchJsonWithRetry('./data/agents-fr.json', { timeoutMs:6_000, attempts:2 }),
      fetchJsonWithRetry('./data/lineups.json', { timeoutMs:6_000, attempts:2 }),
      fetchJsonWithRetry(`./data/meta.json?v=${SITE_VERSION}`, { timeoutMs:6_000, attempts:2 }),
    ]);
    localStorage.setItem(cacheKey, JSON.stringify(bundle));
  } catch (error) {
    try { bundle = JSON.parse(localStorage.getItem(cacheKey) || 'null'); } catch {}
    if (!Array.isArray(bundle) || bundle.length !== 7) throw error;
    console.warn('[OLYCITY] Données statiques restaurées depuis le cache');
  }
  const [comps, roster, members, roles, agentsFr, lineups, meta] = bundle;
  const [memberOverlay, discordProfiles] = await Promise.all([
    fetchJsonWithTimeout(`${FIREBASE_URL}/rosterOverlay.json`, { timeoutMs:2_500 }).catch(() => null),
    // Photos Discord actuelles, publiées par le bot (discord-bot/discord-profiles.js).
    fetchJsonWithTimeout(`${FIREBASE_URL}/discordProfiles.json`, { timeoutMs:2_500 }).catch(() => null),
  ]);
  // Lineups ajoutés depuis le site, hors déploiement. Indisponibles = on
  // affiche ceux du dépôt, ce qui reste la situation d'avant.
  const addedLineups = await fetchJsonWithTimeout(`${FIREBASE_URL}/lineups.json`, { timeoutMs:2_500 }).catch(() => null);

  state.COMPS_DATA = comps;
  state.ROSTER = roster;
  state.ROSTER_OVERLAY = memberOverlay || null;
  state.MEMBERS = mergeMemberProfiles({ roster, members, overlay: memberOverlay || {}, profiles: discordProfiles });
  state.ROLES = roles.roles;
  state.ROLE_LABEL = { D: 'Duel', I: 'Init', S: 'Sent', C: 'Ctrl' };
  state.ROLE_FULL  = roles.labels;
  state.S_TIER = roles.sTier;
  state.GLOBAL_NOTES = roles.globalNotes;
  state.AGENT_FR = agentsFr;
  state.LINEUPS = mergeLineups(lineups, addedLineups || {});
  state.META = meta;
  // Load custom players added at runtime
  try {
    const custom = JSON.parse(localStorage.getItem('olycity-custom-players') || '[]');
    custom.forEach(p => { if (!state.ROSTER.find(r => r.name === p.name)) state.ROSTER.push(p); });
  } catch(e) {}
  state.PLAYER_STATS = storage.getPlayerStats();
  // Les stats vivaient dans le localStorage, propre à chaque navigateur : le
  // site et l'overlay en avaient deux copies qui ne se parlaient jamais. Elles
  // sont désormais publiées, et la plus fraîche gagne compte par compte.
  const partagees = await fetchJsonWithTimeout(`${FIREBASE_URL}/rosterStats.json`, { timeoutMs: 2_500 }).catch(() => null);
  state.ACCOUNT_STATS = mergeStores(storage.getAccountStats(), remoteStats(partagees));
  storage.setAccountStats(state.ACCOUNT_STATS);

  // Static mains from roster.json — not overridden by unreliable API topAgents
  state.ROSTER.forEach(p => {
    if (!Array.isArray(p.mains)) p.mains = [];
  });
}

const waitForBootRetry = delayMs => new Promise(resolve => window.setTimeout(resolve, delayMs));

async function loadDataWithRecovery({ attempts = 2 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await loadData();
      return;
    } catch (error) {
      lastError = error;
      if (attempt >= attempts) break;
      console.warn(`[OLYCITY] Chargement initial interrompu, nouvelle tentative ${attempt}/${attempts - 1}`, error);
      await waitForBootRetry(550 * attempt);
    }
  }
  throw lastError;
}

// ─── SYNC HELPERS ─────────────────────────────────
function setBtnState(playerName, cls, label) {
  const btn = document.querySelector(`.player-sync-btn[data-player="${playerName}"]`);
  if (!btn) return;
  btn.classList.remove('syncing', 'error', 'synced');
  if (cls) btn.classList.add(cls);
  const spin = cls === 'syncing' ? '<span class="sync-spin">↻</span>' : (cls === 'synced' ? '✓' : cls === 'error' ? '✕' : '↻');
  btn.innerHTML = `${spin} ${label}`;
}

function setSyncStatus(html, type = 'info') {
  const el = document.getElementById('sync-status');
  if (!el) return;
  if (!html) { el.innerHTML = ''; return; }
  const icon = type === 'error' ? 'Erreur' : type === 'success' ? 'OK' : 'Info';
  el.innerHTML = `<div class="sync-banner ${type}">
    <span class="sync-banner-icon">${icon}</span>
    ${html}
  </div>`;
}

// ─── WINDOW.OLYCITY — handlers inline HTML ─────────
window.OLYCITY = {

  closeMobileNavMenu() {
    const menu = document.getElementById('mobile-nav-more-menu');
    const trigger = document.getElementById('mobile-nav-more-trigger');
    if (menu) menu.hidden = true;
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('mobile-nav-menu-open');
  },

  toggleMobileNavMenu() {
    const menu = document.getElementById('mobile-nav-more-menu');
    const trigger = document.getElementById('mobile-nav-more-trigger');
    if (!menu || !trigger) return;
    const willOpen = menu.hidden;
    menu.hidden = !willOpen;
    trigger.setAttribute('aria-expanded', String(willOpen));
    document.body.classList.toggle('mobile-nav-menu-open', willOpen);
  },

  openUniverse(game, page) {
    if (game === 'valorant' || game === 'lol') setGameMode(game, { navigate:false });
    this.nav(page);
  },

  nav(page, pushHistory = true) {
    // Le catalogue coop et les soirées vivent désormais sur games.olycity.fr
    // (mêmes données Firebase). La page mémorisée est oubliée pour qu'un retour
    // arrière vers le tracker ne renvoie pas aussitôt vers les jeux.
    if (page === 'games') {
      sessionStorage.removeItem('olycity-page');
      window.location.assign('https://games.olycity.fr/#coop');
      return;
    }
    if (!['home', 'maps', 'roster', 'live', 'history', 'courbes', 'admin', 'betting', 'games'].includes(page)) page = 'home';
    if (getGameMode() === 'lol' && page === 'maps') page = 'home';
    this.closeMobileNavMenu();
    sessionStorage.setItem('olycity-page', page);
    // Dynamic title
    const titles = {
      home: 'OLYCITY',
      maps: 'OLYCITY — Maps & Comps',
      roster: 'OLYCITY — Roster',
      history: 'OLYCITY — Historique',
      courbes: 'OLYCITY — Courbes',
      admin: 'OLYCITY — Admin',
      betting: 'OLYCITY — Paris',
      games: 'OLYCITY — Jeux du Discord',
    };
    document.title = titles[page] || 'OLYCITY';
    // Close agent page if open
    const agentPage = document.getElementById('agent-page');
    if (agentPage && agentPage.classList.contains('active')) {
      agentPage.classList.remove('active');
      agentPage.innerHTML = '';
      document.body.classList.remove('agent-mode');
    }
    // Hide all pages
    document.querySelectorAll('.spa-page').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.page-nav-btn').forEach(b => {
      b.classList.remove('active');
      b.removeAttribute('aria-current');
    });

    // Show target page
    const pageEl = document.getElementById(`page-${page}`);
    if (pageEl) pageEl.classList.add('active');
    if (page === 'live') {
      if (!window._liveCleanup) {
        window._liveCleanup = initLivePage();
      }
      if (!window._lolLiveCleanup) window._lolLiveCleanup = initLolLivePage();
      // Une navigation SPA ne recrée pas la page comme un F5. Relire les
      // quatre canaux du Live (pas tout le nœud : il contient l'historique)
      // garantit un état frais même si le flux SSE du navigateur a été
      // suspendu en arrière-plan ou pendant un changement de page.
      void liveDataStore.refresh({ timeoutMs:3_500 });
    }
    if (page === 'history') {
      if (getGameMode() === 'lol') initLolHistoryPage();
      else initHistoryPage();
    }
    if (page === 'courbes') {
      initRrCurvePage();
    }
    if (page === 'admin') {
      initAdminPage();
    }
    if (page === 'betting') {
      initBettingPage();
    }
    const navBtn = document.querySelector(`.page-nav-btn[data-page="${page}"]`);
    if (navBtn) {
      navBtn.classList.add('active');
      navBtn.setAttribute('aria-current', 'page');
      const morePages = ['roster', 'courbes', 'games', 'betting'];
      const moreTrigger = document.getElementById('mobile-nav-more-trigger');
      if (morePages.includes(page) && moreTrigger) {
        moreTrigger.classList.add('active');
        moreTrigger.setAttribute('aria-current', 'page');
      }
    }

    // Show/hide map nav



    window.scrollTo({ top: 0, behavior: 'smooth' });
    state.currentPage = page;
    window.dispatchEvent(new CustomEvent('olycity:page-change', { detail: { page } }));

    // Push to browser history
    if (pushHistory) {
      const url = page === 'home' ? window.location.pathname : `${window.location.pathname}#${page}`;
      window.history.pushState({ page }, '', url);
    }

    // Re-init tilt on map page
    if (page === 'maps') {
      setTimeout(() => initTilt(), 100);
      const al = document.getElementById('map-arrow-left');
      const ar = document.getElementById('map-arrow-right');
      const total = state.COMPS_DATA.length;
      const mi = state.currentMapIdx || 0;
      if (al) { al.style.display = 'flex'; al.disabled = mi === 0; al.style.opacity = mi === 0 ? '0.3' : '1'; }
      if (ar) { ar.style.display = 'flex'; ar.disabled = mi === total-1; ar.style.opacity = mi === total-1 ? '0.3' : '1'; }
    }
    if (page === 'home') {
      setTimeout(() => initHeroParticles(), 50);
    }
  },


  showMap(idx, btn) {
    state.currentMapIdx = idx;
    document.querySelectorAll('.map-section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.nav-map-btn').forEach(b => b.classList.remove('active'));
    const section = document.getElementById(`map-${idx}`);
    if (section) section.classList.add('active');
    document.querySelectorAll(`.nav-map-btn[data-map-idx="${idx}"]`).forEach(b => b.classList.add('active'));
    if (window.matchMedia('(max-width: 768px)').matches) {
      const picker = document.getElementById('mobile-map-picker');
      const activeMap = picker?.querySelector(`[data-map-idx="${idx}"]`);
      if (picker && activeMap) {
        const left = activeMap.offsetLeft - (picker.clientWidth - activeMap.offsetWidth) / 2;
        picker.scrollTo({ left:Math.max(0, left), behavior:'smooth' });
      }
    }

    setTimeout(() => initTilt(), 50);
  },

  switchComp(mapIdx, compIdx, btn) {
    state.currentCompIdx[mapIdx] = compIdx;
    const _lp = document.getElementById(`maptab-${mapIdx}-lineups`);
    if (_lp?.classList.contains('active')) window.OLYCITY._refreshLineupTabs(mapIdx);
    document.querySelectorAll(`#map-${mapIdx} .comp-panel`).forEach(p => p.classList.remove('active'));
    document.querySelectorAll(`#map-${mapIdx} .comp-tab`).forEach(b => b.classList.remove('active'));
    const panel = document.getElementById(`panel-${mapIdx}-${compIdx}`);
    if (panel) panel.classList.add('active');
    if (btn) {
      btn.classList.add('active');
      if (window.matchMedia('(max-width: 768px)').matches) {
        const tabs = btn.closest('.comp-tabs');
        if (tabs) {
          const left = btn.offsetLeft - (tabs.clientWidth - btn.offsetWidth) / 2;
          tabs.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
        }
      }
    }
    setTimeout(() => initTilt(), 50);
  },

  switchProPreset(mapIdx, compIdx, presetIdx) {
    const comp = state.COMPS_DATA[mapIdx]?.comps[compIdx];
    const preset = comp?.teamPresets?.[presetIdx];
    if (!comp || !preset) return;
    comp.selectedPreset = presetIdx;
    const panel = document.getElementById(`panel-${mapIdx}-${compIdx}`);
    if (!panel) return;
    const wasActive = panel.classList.contains('active');
    panel.outerHTML = compHTML(comp, mapIdx, compIdx);
    const nextPanel = document.getElementById(`panel-${mapIdx}-${compIdx}`);
    if (wasActive) nextPanel?.classList.add('active');
    const lineupPanel = document.getElementById(`maptab-${mapIdx}-lineups`);
    if (lineupPanel?.classList.contains('active')) window.OLYCITY._refreshLineupTabs(mapIdx);
    setTimeout(() => initTilt(), 50);
  },

  showAgentPage(name) {
    // Push agent page to history so back button works
    window.history.pushState({ page: 'agent', agent: name }, '', `${window.location.pathname}#agent-${encodeURIComponent(name)}`);
    const page = document.getElementById('agent-page');
    if (!page) return;
    page.innerHTML = agentPageHTML(name);
    page.classList.add('active');
    document.body.classList.add('agent-mode');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => initTilt(), 100);
  },

  closeAgentPage() {
    const page = document.getElementById('agent-page');
    if (page) { page.classList.remove('active'); page.innerHTML = ''; }
    document.body.classList.remove('agent-mode');
    // Restore current SPA page visibility
    const curPage = state.currentPage || 'home';
    document.querySelectorAll('.spa-page').forEach(p => p.classList.remove('active'));
    const curEl = document.getElementById(`page-${curPage}`);
    if (curEl) curEl.classList.add('active');
    // Go back in history
    window.history.back();
  },

  goToComp(mapIdx, compIdx) {
    window.OLYCITY.closeAgentPage();
    setTimeout(() => {
      const mapBtn = document.querySelector(`[data-map-idx="${mapIdx}"]`);
      window.OLYCITY.showMap(mapIdx, mapBtn);
      const tabBtns = document.querySelectorAll(`#map-${mapIdx} .comp-tab`);
      if (tabBtns[compIdx]) window.OLYCITY.switchComp(mapIdx, compIdx, tabBtns[compIdx]);
      document.getElementById('roster')?.scrollIntoView({ behavior: 'smooth' });
    }, 100);
  },

  // ─── SHARE COMP ──────────────────────────────
  shareComp(mapIdx, compIdx, btn) {
    const comp = state.COMPS_DATA[mapIdx]?.comps[compIdx];
    const presetId = comp?.teamPresets?.[comp.selectedPreset || 0]?.id;
    const hash = `comp-${mapIdx}-${compIdx}${presetId ? `-${presetId}` : ''}`;
    const url = `${window.location.origin}${window.location.pathname}#${hash}`;
    navigator.clipboard.writeText(url).then(() => {
      if (btn) {
        btn.textContent = '✓ Copié !';
        btn.classList.add('copied');
        setTimeout(() => { btn.innerHTML = '↗ Partager'; btn.classList.remove('copied'); }, 2000);
      }
    }).catch(() => {
      prompt('Copie ce lien :', url);
    });
  },

  _refreshLineupTabs(mapIdx) {
    const mapName = state.COMPS_DATA[mapIdx]?.map;
    if (!mapName) return;
    const compIdx = state.currentCompIdx[mapIdx] ?? 0;
    const comp = state.COMPS_DATA[mapIdx]?.comps[compIdx];
    const compAgents = comp?.teamPresets?.[comp.selectedPreset || 0]?.agents || comp?.agents || [];
    const mapLineups = state.LINEUPS[mapName] || {};
    const lineupAgents = Object.keys(mapLineups);

    // Find agents that are both in current comp AND have lineups
    const relevantAgents = compAgents.filter(a => lineupAgents.includes(a));
    const showAgents = relevantAgents.length > 0 ? relevantAgents : lineupAgents;

    document.querySelectorAll(`.lineup-agent-tab[data-map="${mapName}"]`).forEach(tab => {
      const agent = tab.dataset.agent;
      tab.style.display = showAgents.includes(agent) ? '' : 'none';
    });

    // Auto-select first visible agent
    const firstVisible = showAgents.find(a => lineupAgents.includes(a));
    if (firstVisible) {
      const tabEl = document.querySelector(`.lineup-agent-tab[data-map="${mapName}"][data-agent="${firstVisible}"]`);
      window.OLYCITY.switchLineupAgent(mapName, firstVisible, tabEl);
    }
  },

  openLineupCard(el) {
    const vid   = el.dataset.vid;
    const start = parseInt(el.dataset.start) || 0;
    const name  = el.dataset.name;
    const type  = el.dataset.type;
    const diff  = el.dataset.diff;
    const desc  = el.dataset.desc;
    window.OLYCITY.openVideoModal(vid, start, name, type, diff, desc);
  },

  openVideoModal(videoId, start, name, type, diff, desc) {
    const modal = document.getElementById('video-modal');
    const frame = document.getElementById('video-modal-frame');
    const title = document.getElementById('video-modal-title');
    const descEl = document.getElementById('video-modal-desc');
    if (!modal || !frame) return;

    const src = 'https://www.youtube.com/embed/' + videoId
      + '?start=' + (start || 0)
      + '&autoplay=1&mute=0&rel=0&modestbranding=1&controls=1';

    title.innerHTML = `<span style="color:var(--text)">${name}</span>
      <span class="lineup-type-badge ${type}" style="font-size:9px">${type}</span>
      <span class="lineup-diff-badge" style="font-size:9px">${diff}</span>`;
    frame.innerHTML = `<iframe src="${src}" allow="autoplay; encrypted-media" style="position:absolute;inset:0;width:100%;height:100%;border:none" title="${name}"></iframe>`;
    descEl.textContent = desc;
    modal.style.display = 'block';
    document.body.style.overflow = 'hidden';
  },

  closeVideoModal(e) {
    if (e && e.target !== e.currentTarget) return;
    const modal = document.getElementById('video-modal');
    const frame = document.getElementById('video-modal-frame');
    if (modal) modal.style.display = 'none';
    if (frame) frame.innerHTML = '';
    document.body.style.overflow = '';
  },

  switchMapTab(mapIdx, tab, btn) {
    const prefix = `maptab-${mapIdx}-`;
    document.querySelectorAll(`[id^="${prefix}"]`).forEach(el => el.classList.remove('active'));
    document.querySelectorAll(`#map-${mapIdx} .map-section-tab`).forEach(b => b.classList.remove('active'));
    const panel = document.getElementById(`${prefix}${tab}`);
    if (panel) panel.classList.add('active');
    if (btn) btn.classList.add('active');
    if (tab === 'comps') setTimeout(() => initTilt(), 50);
    if (tab === 'lineups') setTimeout(() => window.OLYCITY._refreshLineupTabs(mapIdx), 50);
  },

  goToLineups(mapIdx, agentName) {
    window.OLYCITY.closeAgentPage();
    setTimeout(() => {
      window.OLYCITY.nav('maps');
      const mapBtn = document.querySelector(`[data-map-idx="${mapIdx}"]`);
      window.OLYCITY.showMap(mapIdx, mapBtn);
      // Switch to lineups tab
      const lineupsTabBtn = document.querySelector(`#map-${mapIdx} .map-section-tab:nth-child(3)`);
      window.OLYCITY.switchMapTab(mapIdx, 'lineups', lineupsTabBtn);
      // Switch to the right agent
      setTimeout(() => {
        const agentTab = document.querySelector(`[data-map="${state.COMPS_DATA[mapIdx]?.map}"][data-agent="${agentName}"]`);
        if (agentTab) {
          window.OLYCITY.switchLineupAgent(state.COMPS_DATA[mapIdx]?.map, agentName, agentTab);
        }
      }, 100);
    }, 50);
  },

  switchLineupAgent(mapName, agent, btn) {
    // Switch active tab
    document.querySelectorAll(`.lineup-agent-tab[data-map="${mapName}"]`)
      .forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    // Show/hide agent cards
    document.querySelectorAll(`[data-lineup-map="${mapName}"]`).forEach(el => {
      el.classList.toggle('hidden', el.dataset.lineupAgent !== agent);
    });
  },

  guestOpen(site, event) {
    const name = document.getElementById('guest-name')?.value.trim();
    const tag  = document.getElementById('guest-tag')?.value.trim();
    if (!name || !tag) { event?.preventDefault(); return false; }
    const encoded = encodeURIComponent(name);
    const url = site === 'tracker'
      ? `https://tracker.gg/valorant/profile/riot/${encoded}%23${tag}/overview`
      : `https://valorant.op.gg/profile/${encoded}-${encodeURIComponent(tag)}`;
    window.open(url, '_blank');
    event?.preventDefault();
    return false;
  },

  showAddPlayerForm() {
    document.getElementById('add-player-modal').classList.add('open');
    setTimeout(() => document.getElementById('ap-name')?.focus(), 50);
  },

  hideAddPlayerForm() {
    document.getElementById('add-player-modal').classList.remove('open');
    ['ap-name','ap-riot-name','ap-mains','ap-avatar'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
  },

  submitAddPlayer() {
    const name = document.getElementById('ap-name')?.value.trim();
    if (!name) { alert('Le nom est obligatoire.'); return; }

    const riotRaw = document.getElementById('ap-riot-name')?.value.trim();
    const riotParts = riotRaw?.split('#');
    const riot = riotParts?.length === 2
      ? { name: riotParts[0].trim(), tag: riotParts[1].trim(), region: 'eu' }
      : null;

    const role = document.getElementById('ap-role')?.value || 'Fill';
    const mainsRaw = document.getElementById('ap-mains')?.value || '';
    const mains = mainsRaw.split(',').map(s => s.trim()).filter(Boolean);
    const avatar = document.getElementById('ap-avatar')?.value.trim() || null;

    const player = { name, tag: name, role, mains, riot, avatar };
    state.ROSTER.push(player);
    state.MEMBERS.push({ ...player, id: memberId(player.name) });

    // Persist in localStorage
    const custom = JSON.parse(localStorage.getItem('olycity-custom-players') || '[]');
    custom.push(player);
    localStorage.setItem('olycity-custom-players', JSON.stringify(custom));

    window.OLYCITY.hideAddPlayerForm();
    document.getElementById('roster-grid').innerHTML = rosterHTML() + guestCardHTML();
    window.OLYCITY._showProfilePicker(); // refresh picker with new player
  },



  /**
   * Écran de connexion. Une seule façon d'être quelqu'un sur le site : son
   * compte Discord, relié au membre du roster par son identifiant Discord.
   * Choisir le profil d'un autre n'est plus possible ; sans compte, on
   * consulte en invité.
   */
  _showProfilePicker(problem = '') {
    const picker = document.getElementById('profile-picker');
    if (!picker) return;
    const account = loadAccount();
    const profile = profileForAccount(account, state.MEMBERS, memberId);
    const isGuest = !profile && localStorage.getItem('olycity-profile') === 'Guest';
    const selectionRequired = !profile && !isGuest;
    const canOpenAdmin = ['nico', 'liam'].includes(profile?.id);
    const escape = value => String(value ?? '')
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
    const discordIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20.3 4.4A19.6 19.6 0 0 0 15.4 3l-.6 1.3a18 18 0 0 0-5.6 0L8.6 3a19.5 19.5 0 0 0-4.9 1.4C.6 9 0 13.6.3 18.1a19.8 19.8 0 0 0 6 3l1.3-2a12.7 12.7 0 0 1-2-1l.5-.4a14 14 0 0 0 11.9 0l.5.4-2 1 1.3 2a19.7 19.7 0 0 0 6-3c.5-5.2-.8-9.7-3.5-13.7ZM8.7 15.3c-1.2 0-2.1-1.1-2.1-2.4s.9-2.4 2.1-2.4 2.2 1.1 2.1 2.4c0 1.3-.9 2.4-2.1 2.4Zm6.6 0c-1.2 0-2.1-1.1-2.1-2.4s.9-2.4 2.1-2.4 2.2 1.1 2.1 2.4c0 1.3-.9 2.4-2.1 2.4Z"/></svg>';

    const body = profile ? `
        <div class="account-card">
          <span class="profile-avatar">${avatarLayersHTML(profile.name, profile.avatar)}</span>
          <span class="account-card-text">
            <strong>${escape(profile.name)}</strong>
            <small>${account.username ? `@${escape(account.username)} · ` : ''}${profile.discordOnly ? 'compte Discord, hors roster' : 'membre du roster'}</small>
          </span>
        </div>
        <button class="profile-guest-btn" type="button" data-account-logout>Se déconnecter</button>` : `
        <button class="discord-login-btn" type="button" data-account-login>${discordIcon}Se connecter avec Discord</button>
        ${problem ? `<p class="account-problem" role="alert">${escape(problem)}</p>` : ''}
        <button class="profile-guest-btn${isGuest ? ' is-current' : ''}" type="button" data-profile-id="guest">
          Continuer sans compte
        </button>`;

    picker.innerHTML = `
      <div class="profile-picker-shell">
        ${selectionRequired ? '' : '<button class="profile-picker-close" type="button" aria-label="Fermer">×</button>'}
        <header class="profile-picker-header">
          <span>OLYCITY</span>
          <h1 id="profile-picker-title">${profile ? 'Ton compte' : 'Connexion'}</h1>
          <p>${profile ? 'Tu es connecté avec Discord, sur le site comme sur le bot.' : 'Un compte par personne : ton compte Discord, le même que sur le bot. Sans compte, le site reste consultable.'}</p>
        </header>
        ${body}
        ${canOpenAdmin ? '<button class="profile-admin-btn" type="button" data-profile-admin>⚙ Administration</button>' : ''}
      </div>`;

    picker.querySelector('[data-account-login]')?.addEventListener('click', () => startDiscordLogin());
    picker.querySelector('[data-account-logout]')?.addEventListener('click', () => window.OLYCITY._logout());
    picker.querySelector('[data-profile-id="guest"]')?.addEventListener('click', () => window.OLYCITY._selectProfile('guest'));
    picker.querySelector('.profile-picker-close')?.addEventListener('click', () => window.OLYCITY._hideProfilePicker());
    picker.querySelector('[data-profile-admin]')?.addEventListener('click', () => {
      window.OLYCITY._hideProfilePicker();
      window.OLYCITY.nav('admin');
    });
    picker.hidden = false;
    document.body.classList.add('profile-picker-open');
    picker.querySelector('[data-account-login], [data-account-logout], .profile-guest-btn')?.focus();
  },

  _refreshPickerDots() {
    const picker = document.getElementById('profile-picker');
    if (picker && !picker.hidden) {
      window.OLYCITY._showProfilePicker();
    }
  },

  _hideProfilePicker() {
    const picker = document.getElementById('profile-picker');
    if (!picker || !localStorage.getItem('olycity-profile')) return;
    picker.hidden = true;
    document.body.classList.remove('profile-picker-open');
  },

  /** Seul l'invité se choisit encore à la main ; un compte vient de Discord. */
  _selectProfile(profileId) {
    if (profileId !== 'guest') return;
    window.OLYCITY._useProfile({ id:'guest', name:'Guest', avatar:'' });
    window.OLYCITY._hideProfilePicker();
  },

  _useProfile(profile) {
    // La présence et les modules de page ont démarré avec le profil déjà
    // enregistré : on ne les relance que s'il change vraiment.
    const changed = localStorage.getItem('olycity-profile') !== profile.name;
    localStorage.setItem('olycity-member-id', profile.id);
    rememberSharedProfile(profile.discordOnly ? 'guest' : profile.id);
    localStorage.setItem('olycity-profile', profile.name);
    state.currentProfile = profile.name;
    state.currentAccountAvatar = profile.discordOnly ? profile.avatar : '';
    window.OLYCITY._applyProfileIndicator(profile.name);
    if (!changed) return;
    window._changePresence?.(profile.name);
    window.dispatchEvent(new CustomEvent('olycity:profile-change', { detail:profile }));
  },

  _logout() {
    clearAccount();
    // Connexion unique : la déconnexion vaut aussi pour le livechat et la musique.
    clearSharedLogin();
    localStorage.removeItem('olycity-member-id');
    localStorage.removeItem('olycity-profile');
    state.currentProfile = null;
    state.currentAccountAvatar = '';
    const el = document.getElementById('profile-indicator');
    if (el) el.innerHTML = '<span class="profile-indicator-name">Connexion</span>';
    window.dispatchEvent(new CustomEvent('olycity:profile-change', { detail:null }));
    window.OLYCITY._showProfilePicker();
  },

  _applyProfileIndicator(name) {
    const el = document.getElementById('profile-indicator');
    if (!el) return;
    const player = state.MEMBERS.find(p => p.name === name);
    const agentFallback = valorantApi.agentImg(player?.mains?.[0]);
    // Un compte hors roster n'a d'avatar que celui de Discord.
    const avatar = player?.avatar || state.currentAccountAvatar || '';
    const img = `<span class="profile-indicator-avatar">${avatarLayersHTML(name, avatar, agentFallback)}</span>`;
    el.innerHTML = `${img}<span class="profile-indicator-name">${name}</span>`;
  },

  // Le site est public : aucune clé ne peut y être cachée. Chacun renseigne
  // donc la sienne (gratuite), conservée dans son navigateur.
  // Reflète l'état de la clé sur le bouton, pour qu'on sache d'un coup d'œil
  // si le compte est configuré sans avoir à déclencher une synchro qui échoue.
  _refreshHenrikKeyBtn() {
    const btn = document.getElementById('henrik-key-btn');
    if (!btn) return;
    const has = Boolean(storedKey());
    btn.classList.toggle('is-set', has);
    btn.textContent = has ? '🔑 Clé enregistrée' : '🔑 Ma clé API';
    btn.title = has
      ? 'Clé API HenrikDev enregistrée dans ce navigateur — cliquer pour la changer'
      : 'Aucune clé API HenrikDev — cliquer pour en renseigner une';
  },

  /**
   * Copie un Riot ID dans le presse-papier.
   *
   * C'est le geste pour lequel on vient sur le roster : retrouver le compte de
   * quelqu'un pour l'add en jeu. Le retaper à la main depuis un écran, avec un
   * tag de quatre caractères, rate une fois sur deux.
   *
   * `navigator.clipboard` n'existe qu'en HTTPS et demande parfois une
   * permission : le repli par sélection marche partout, y compris sur les
   * navigateurs qui refusent l'API.
   */
  async copyRiotId(button) {
    const riotId = button?.dataset?.riotId || '';
    if (!riotId) return;
    let done = false;
    try {
      await navigator.clipboard.writeText(riotId);
      done = true;
    } catch {
      const field = document.createElement('textarea');
      field.value = riotId;
      field.setAttribute('readonly', '');
      field.style.cssText = 'position:fixed;top:-1000px;opacity:0';
      document.body.appendChild(field);
      field.select();
      try { done = document.execCommand('copy'); } catch { done = false; }
      field.remove();
    }
    button.classList.add(done ? 'is-copied' : 'is-copy-failed');
    window.setTimeout(() => button.classList.remove('is-copied', 'is-copy-failed'), 1400);
  },

  promptHenrikKey() {
    const value = prompt(
      'Colle ta clé API HenrikDev (gratuite sur api.henrikdev.xyz/dashboard).\n'
      + "Elle reste dans ton navigateur et n'est envoyée qu'à HenrikDev.",
      storedKey(),
    );
    if (value === null) return;
    setStoredKey(value);
    forgetCachedKey();
    window.OLYCITY._refreshHenrikKeyBtn();
    // Le verdict de chaque carte dépend de la présence de la clé : sans ce
    // rendu, elles continuent toutes d'afficher « clé API manquante ».
    window.OLYCITY._renderRoster();
    setSyncStatus(
      value.trim() ? 'Clé enregistrée — relance la synchronisation.' : 'Clé supprimée.',
      value.trim() ? 'success' : 'info',
    );
  },

  /**
   * Publie le résultat d'une synchro pour que tout le monde en profite.
   *
   * Les stats d'un compte ne sont pas une donnée de navigateur : elles
   * décrivent le roster. Les garder en local donnait deux copies muettes l'une
   * pour l'autre — l'overlay affichait des chiffres vieux de cinq jours, sans
   * pouvoir se rattraper faute de clé API.
   *
   * L'échec est silencieux et sans conséquence : le local a déjà été écrit,
   * l'écran est juste, et la prochaine synchro republiera.
   */
  async _publishStats(account, stats) {
    const record = publishable(account, stats);
    if (!record) return;
    try {
      await fetch(`${FIREBASE_URL}/rosterStats/${encodeURIComponent(firebasePath(record.key))}.json?print=silent`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record),
      });
    } catch { /* hors ligne : le local suffit jusqu'à la prochaine synchro */ }
  },

  /**
   * Comptes d'un joueur, dépôt et admin confondus, et celui affiché.
   *
   * Tout passe par le PUUID : c'est lui qui désigne un compte d'un bout à
   * l'autre — la clé de ses statistiques, la sélection de la carte, et
   * l'appel à l'API.
   */
  _accountsOf(playerName) {
    const player = state.ROSTER.find(p => p.name === playerName);
    if (!player) return { player: null, accounts: [], shown: null };
    const accounts = rosterAccounts(player, state.ROSTER_OVERLAY, state.ROSTER);
    return { player, accounts, shown: selectedAccount(accounts, state.SELECTED_ACCOUNT[playerName] || '') };
  },

  _renderRoster() {
    document.getElementById('roster-grid').innerHTML = rosterHTML() + guestCardHTML();
    // Guest card Enter key listener (re-attach after render)
    setTimeout(() => {
      const gn = document.getElementById('guest-name');
      const gt = document.getElementById('guest-tag');
      [gn, gt].forEach(el => el?.addEventListener('keydown', e => {
        if (e.key === 'Enter') window.OLYCITY.guestOpen('tracker', e);
      }));
    }, 50);
  },

  /**
   * Bascule la carte sur un autre compte du joueur.
   *
   * Recliquer la puce déjà active ramène au principal. Les chiffres du compte
   * choisi s'affichent aussitôt s'ils sont connus, et une synchro se déclenche
   * seulement s'ils manquent ou datent : la clé HenrikDev est limitée en
   * débit, et un aller-retour entre deux comptes ne doit pas la brûler.
   */
  async selectAccount(button) {
    const playerName = button?.dataset?.player || '';
    const clicked = button?.dataset?.accountKey || '';
    if (!playerName || !clicked) return;
    state.SELECTED_ACCOUNT[playerName] = toggleSelection(state.SELECTED_ACCOUNT[playerName] || '', clicked);
    window.OLYCITY._renderRoster();
    const { shown } = window.OLYCITY._accountsOf(playerName);
    if (!shown) return;
    if (needsSync(readStats(state.ACCOUNT_STATS, shown))) await window.OLYCITY.syncAccount(playerName);
  },

  async syncAccount(playerName) {
    const { player, shown } = window.OLYCITY._accountsOf(playerName);
    if (!player || !shown) return;
    state.SYNCING.add(playerName);
    // Redessiner tout de suite : le bandeau « clé API manquante » avait été
    // rendu AVANT que la clé ne soit saisie, et setBtnState ne touche que le
    // bouton. Sans ce rendu, il restait affiché pendant toute la synchro.
    window.OLYCITY._renderRoster();
    setBtnState(playerName, 'syncing', 'Sync en cours…');
    try {
      const [name, tag] = String(shown.riotId || '').split('#');
      const stats = await henrikSyncAccount({
        puuid: shown.puuid, name, tag, riotId: shown.riotId,
        region: player.riot?.region || 'eu',
      });
      // Rangées sous le PUUID observé quand l'API l'a révélé : un compte sans
      // PUUID déclaré cesse ainsi d'être indexé sur un pseudo qui peut changer.
      const stored = { ...shown, puuid: stats.puuid || shown.puuid };
      state.ACCOUNT_STATS = writeStats(state.ACCOUNT_STATS, stored, stats);
      if (shown.isMain) state.PLAYER_STATS[playerName] = stats;
      storage.setAccountStats(state.ACCOUNT_STATS);
      if (shown.isMain) persistPlayerStats(playerName, stats);
      void window.OLYCITY._publishStats(stored, stats);
      if (statsKey(stored) !== statsKey(shown)) state.SELECTED_ACCOUNT[playerName] = shown.isMain ? '' : statsKey(stored);

      state.SYNCING.delete(playerName);
      window.OLYCITY._renderRoster();
      setBtnState(playerName, 'synced', 'Synced ✓');
    } catch (e) {
      state.SYNCING.delete(playerName);
      window.OLYCITY._renderRoster();
      const msgs = {
        NO_API_KEY: 'Pas de clé API',
        AUTH_REQUIRED: 'Clé invalide',
        COMPTE_PRIVE: 'Compte privé Riot',
        RATE_LIMIT: 'Rate limit — attends 1min',
        NOT_FOUND: 'Compte privé ou introuvable',
        NETWORK: 'Pas de réseau',
        NO_RIOT_ID: 'Pas de Riot ID',
      };
      setBtnState(playerName, 'error', msgs[e.message] || ('Err: ' + e.message));
      if (e.message === 'NO_API_KEY') {
        setSyncStatus('Aucune clé API HenrikDev. <button class="sync-key-btn" onclick="window.OLYCITY.promptHenrikKey()">Renseigner ma clé</button>', 'error');
      }
      console.error('[OLYCITY] Sync error for', playerName, e.message);
    }
  },

  /** Compatibilité : l'ancien nom de l'action de synchronisation. */
  syncPlayer(playerName) { return window.OLYCITY.syncAccount(playerName); },

  async syncAllPlayers() {
    const btn = document.getElementById('sync-all-btn');
    if (!btn) return;
    btn.classList.add('syncing');
    btn.innerHTML = `<span class="sync-spin">↻</span> Analyse de l'acte…`;
    setSyncStatus('Synchronisation paginée de l’acte en cours… Plusieurs pages peuvent être nécessaires par joueur.', 'info');

    const result = await henrikSyncAll(state.ROSTER, {
      onPlayerSynced(playerName, stats) {
        state.PLAYER_STATS[playerName] = stats;
        persistPlayerStats(playerName, stats);
        // « Actualiser tout » ne touche que les comptes principaux, mais leurs
        // stats doivent atterrir dans le magasin par PUUID comme les autres :
        // sans cela, cliquer un smurf puis revenir au main resynchroniserait.
        // Le compte principal, et non celui affiché : l'utilisateur peut avoir
        // un smurf sélectionné pendant que « Actualiser tout » tourne.
        const { accounts } = window.OLYCITY._accountsOf(playerName);
        const main = accounts.find(account => account.isMain) || null;
        if (main) {
          const compte = { ...main, puuid: stats.puuid || main.puuid };
          state.ACCOUNT_STATS = writeStats(state.ACCOUNT_STATS, compte, stats);
          storage.setAccountStats(state.ACCOUNT_STATS);
          void window.OLYCITY._publishStats(compte, stats);
        }
        window.OLYCITY._renderRoster();
      },
      onPlayerError(playerName, msg) {
        setBtnState(playerName, 'error', msg === 'NOT_FOUND' ? 'Introuvable' : 'Erreur');
      },
    });

    btn.classList.remove('syncing');
    btn.innerHTML = `<span class="sync-spin">↻</span> Actualiser tout`;

    if (result.halted && result.haltReason === 'NO_API_KEY') {
      setSyncStatus('Aucune clé API HenrikDev. <button class="sync-key-btn" onclick="window.OLYCITY.promptHenrikKey()">Renseigner ma clé</button>', 'error');
    } else if (result.halted && result.haltReason === 'AUTH_REQUIRED') {
      setSyncStatus(`Clé API refusée. Régénère-en une sur <a href="https://api.henrikdev.xyz/dashboard" target="_blank">api.henrikdev.xyz</a>.`, 'error');
    } else if (result.halted && result.haltReason === 'RATE_LIMIT') {
      setSyncStatus(`Rate limit atteint après ${result.successCount} joueur(s). Attends 30s.`, 'error');
    } else if (result.successCount === state.ROSTER.filter(p => p.riot).length) {
      setSyncStatus(`<strong>${result.successCount}</strong> joueurs synchronisés — rank, statistiques de l’acte et vrai top 3 agents.`, 'success');
      setTimeout(() => setSyncStatus(''), 8000);
    } else {
      setSyncStatus(`${result.successCount} synchronisés, ${result.errors.length} erreurs.`, 'info');
    }
  },
};

// ─── RENDER ───────────────────────────────────────
function renderAll() {
  const mobileMapPicker = document.getElementById('mobile-map-picker');
  if (mobileMapPicker) mobileMapPicker.innerHTML = navMapsHTML();
  // Populate hover dropdown
  const mapsMenu = document.getElementById('nav-maps-menu');
  if (mapsMenu) {
    mapsMenu.innerHTML = state.COMPS_DATA.map((m, i) => {
      const icon = valorantApi.mapIcon(m.map);
      return `<button class="nav-maps-menu-item" data-map-idx="${i}">
        ${icon ? `<img src="${icon}" alt="${m.map}">` : ''}
        ${m.map}
      </button>`;
    }).join('');
    mapsMenu.querySelectorAll('.nav-maps-menu-item').forEach(btn => {
      btn.addEventListener('click', () => {
        const mi = +btn.dataset.mapIdx;
        document.querySelector('.nav-maps-dropdown')?.classList.remove('open');
        window.OLYCITY.nav('maps');
        setTimeout(() => {
          const mapBtn = document.querySelector(`[data-map-idx="${mi}"]`);
          window.OLYCITY.showMap(mi, mapBtn);
        }, 60);
      });
    });
  }
  // Map sections
  document.getElementById('main').innerHTML = state.COMPS_DATA.map((d, i) => mapSectionHTML(d, i)).join('');
  // Roster
  document.getElementById('roster-grid').innerHTML = rosterHTML() + guestCardHTML();
  // Global notes
  const gnGrid = document.getElementById('global-notes-grid');
  if (gnGrid) gnGrid.innerHTML = globalNotesHTML();
}

/**
 * Ce que la purge de version NE DOIT PAS effacer.
 *
 * Chaque déploiement vide le localStorage pour éviter qu'un ancien format de
 * données ne fasse planter le nouveau code. Trois entrées n'y avaient rien à
 * faire, et disparaissaient donc à chaque mise en ligne :
 *
 * - `henrik-key` : la clé API que le joueur a collée lui-même. Elle repartait
 *   à chaque déploiement, et le roster se vidait sans que rien n'explique
 *   pourquoi — la carte affichait juste un trou.
 * - `custom-players` : les joueurs ajoutés depuis la carte « NOUVEAU ».
 * - `theme` : un réglage d'affichage, qui ne dépend d'aucun format de données.
 *
 * La règle : tout ce que l'UTILISATEUR a saisi ou choisi survit ; les caches,
 * eux, se reconstruisent.
 */
const KEEP_ACROSS_VERSIONS = new Set([
  // Saisi ou choisi par l'utilisateur — jamais reconstructible.
  'olycity-henrik-key', 'olycity-custom-players', 'olycity-theme',
  'olycity-profile', 'olycity-member-id', 'olycity-game', 'olycity-account', 'olycity-discord-state',
  // Coûteux à refaire (une synchro Henrik complète par joueur).
  'olycity-player-stats', 'olycity-account-stats',
  // Caches conservés parce qu'ils accélèrent le premier écran.
  'olycity-static-data-cache', 'olycity-valorant-visuals', 'olycity-home-activity-seen',
  'olycity-home-group-night-v2', 'olycity-home-coop-games', 'olycity-site-vitals-v1',
  'olycity-lol-history-cache-v1', 'olycity-valorant-history-cache-v1', 'olycity-coop-games-cache-v1',
]);

// ─── BOOT ─────────────────────────────────────────
async function boot() {
  const visualAssetsPromise = valorantApi.load().catch(error => {
    console.warn('[OLYCITY] Visuels distants ignorés', error);
    return false;
  });
  const savedPage = sessionStorage.getItem('olycity-page');
  // Auto-clear localStorage if version changed
  const storedVersion = localStorage.getItem('olycity-version');
  if (storedVersion !== SITE_VERSION) {
    const keys = Object.keys(localStorage).filter(k => k.startsWith('olycity-') && !KEEP_ACROSS_VERSIONS.has(k));
    keys.forEach(k => localStorage.removeItem(k));
    localStorage.setItem('olycity-version', SITE_VERSION);
    console.log('[OLYCITY] Cache cleared — new version', SITE_VERSION);
  }

  initHeroParticles();
  initWheelLogos();
  initHubTransition();
  initTheme();
  initGameMode();
  initParallax();
  initKeyboard(() => window.OLYCITY.closeAgentPage());
  initPwaInstall();

  if (!window._liveResumeBound) {
    window._liveResumeBound = true;
    let lastResumeAt = 0;
    window.addEventListener('pagehide', () => liveDataStore.pause());
    const resumePageData = (event) => {
      if (event?.type === 'pageshow' && event.persisted) {
        lastResumeAt = 0;
        void liveDataStore.resume();
      }
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastResumeAt < 750) return;
      lastResumeAt = Date.now();
      const activePage = document.querySelector('.spa-page.active')?.id?.replace('page-', '') || state.currentPage;
      const usefulPageVisible = ['page-home', 'page-live', 'page-admin']
        .some(id => document.getElementById(id)?.classList.contains('active'));
      if (usefulPageVisible) {
        void liveDataStore.recoverIfSilent();
        void liveDataStore.refresh({ timeoutMs:3_500 });
      }
      if (activePage === 'history') {
        if (getGameMode() === 'lol') void initLolHistoryPage();
        else void initHistoryPage();
      }
    };
    document.addEventListener('visibilitychange', resumePageData);
    window.addEventListener('pageshow', resumePageData);
    window.addEventListener('focus', resumePageData);
    window.addEventListener('online', resumePageData);
  }

  if (!window._gameSwitchCountsCleanup) {
    window._gameSwitchCountsCleanup = liveDataStore.subscribe(updateGameSwitchCounts);
    window.setInterval(() => updateGameSwitchCounts(), 10_000);
  }

  // Live presence is independent from the larger static data bundle. Starting
  // it immediately keeps the home status useful even when another asset is
  // slow or a browser is recovering from an old cached module graph.
  if (!window._homeDashboardCleanup) {
    window._homeDashboardCleanup = initHomeDashboard({
      members: [],
      navigate: window.OLYCITY.nav.bind(window.OLYCITY),
      openUniverse: window.OLYCITY.openUniverse.bind(window.OLYCITY),
    });
  }

  // Clear stale localStorage from old versions (different data format)
  try {
    const raw = localStorage.getItem('olycity-player-stats');
    if (raw) {
      const parsed = JSON.parse(raw);
      const firstVal = Object.values(parsed)[0];
      // If topAgents is not an array of strings, nuke it
      if (firstVal && !Array.isArray(firstVal.topAgents)) {
        localStorage.removeItem('olycity-player-stats');
        console.log('[OLYCITY] Cleared stale player stats from localStorage');
      }
    }
  } catch(e) {
    localStorage.removeItem('olycity-player-stats');
  }

  // Loading indicator
  document.getElementById('main').innerHTML = `<div class="loading">Chargement des données…</div>`;

  try {
    await loadDataWithRecovery();
  } catch (e) {
    console.error('[OLYCITY] Load error', e);
    document.getElementById('main').innerHTML = `<div class="loading" style="color:var(--D)">Connexion interrompue — nouvelle tentative en cours.</div>`;
    document.getElementById('loading-screen')?.classList.add('is-dismissed');
    // Laisser l'échec remonter vers showBootFailure : auparavant boot() faisait
    // un simple return et la SPA restait partiellement initialisée jusqu'au F5.
    throw e;
  }

  renderAll();
  document.getElementById('loading-screen')?.classList.add('is-dismissed');
  window._homeDashboardCleanup?.();
  window._homeDashboardCleanup = initHomeDashboard({
    members: state.MEMBERS,
    navigate: window.OLYCITY.nav.bind(window.OLYCITY),
    openUniverse: window.OLYCITY.openUniverse.bind(window.OLYCITY),
  });
  if (!window._homeGroupCleanup) window._homeGroupCleanup = initHomeGroup(state.MEMBERS);
  if (!window._pushNotificationsReady) {
    window._pushNotificationsReady = true;
    void import('./app-alerts.mjs?v=20260824-push-fix')
      .then(({ initPushNotifications }) => initPushNotifications())
      .catch(error => console.warn('[OLYCITY] Notifications indisponibles', error));
  }
  if (!window._lolRosterCleanup) window._lolRosterCleanup = initLolRosterPages();
  if (!window._rosterIdentityCleanup) window._rosterIdentityCleanup = initRosterIdentitySync({
    initial:state.ROSTER_OVERLAY?.accounts || {},
    onChange:accounts=>{
      state.ROSTER_OVERLAY = {...(state.ROSTER_OVERLAY || {}),accounts};
      window.OLYCITY._renderRoster();
      window.dispatchEvent(new CustomEvent('olycity:roster-identity-change'));
    },
  });

  // Guest card — Enter key support
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const active = document.activeElement;
      if (active?.id === 'guest-name' || active?.id === 'guest-tag') {
        window.OLYCITY.guestOpen('tracker', null);
      }
    }
  });

  setTimeout(() => initTilt(), 200);

  // URL hash — shared comp link
  if (window.location.hash) {
    const m = window.location.hash.replace('#','').match(/comp-(\d+)-(\d+)(?:-([a-z0-9]+))?/);
    if (m) {
      const mi = +m[1], ci = +m[2];
      window.OLYCITY.nav('maps');
      const mapBtn = document.querySelector(`[data-map-idx="${mi}"]`);
      window.OLYCITY.showMap(mi, mapBtn);
      const tabBtns = document.querySelectorAll(`#map-${mi} .comp-tab`);
      if (tabBtns[ci]) window.OLYCITY.switchComp(mi, ci, tabBtns[ci]);
      if (m[3]) {
        const presetIndex = state.COMPS_DATA[mi]?.comps[ci]?.teamPresets?.findIndex(preset => preset.id === m[3]);
        if (presetIndex >= 0) window.OLYCITY.switchProPreset(mi, ci, presetIndex);
      }
    }
  }
  // Browser back/forward button support
  window.addEventListener('popstate', (e) => {
    const state_data = e.state;
    // Close video modal if open
    window.OLYCITY.closeVideoModal();
    if (state_data?.page === 'agent') {
      // Re-open agent page
      if (state_data.agent) window.OLYCITY.showAgentPage(state_data.agent);
    } else if (state_data?.page) {
      window.OLYCITY.nav(state_data.page, false);
    } else {
      // No state = home or hash-based
      const hash = window.location.hash.replace('#', '');
      if (hash && ['maps','roster','live','history','courbes','admin','betting','games'].includes(hash)) {
        window.OLYCITY.nav(hash, false);
      } else if (!hash || hash === 'home') {
        window.OLYCITY.nav('home', false);
      }
    }
  });

  // Close overlays on Escape (the first profile choice remains mandatory).
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      window.OLYCITY.closeVideoModal();
      window.OLYCITY._hideProfilePicker();
    }
  });
  // Push initial history state
  const initHash = window.location.hash.replace('#','');
  const validPages = ['maps','roster','live','history','courbes','admin','betting','games'];
  const initPage = validPages.includes(initHash)
    ? initHash
    : !initHash && validPages.includes(savedPage) ? savedPage : 'home';
  if (initPage !== 'home') window.OLYCITY.nav(initPage, false);
  window.history.replaceState({ page: initPage }, '', window.location.href);
  // Hide loading screen
  const ls = document.getElementById('loading-screen');
  if (ls) {
    ls.style.opacity = '0';
    setTimeout(() => ls.remove(), 500);
  }
  // Lancer Firebase EN PREMIER et attendre qu'il soit prêt
  window._initPresence?.();
  await new Promise(resolve => {
    const t = Date.now();
    const check = () => (window._presenceReady || Date.now()-t > 2000) ? resolve() : setTimeout(check, 100);
    check();
  });

  // Compte : retour de Discord d'abord (le jeton est dans l'adresse), puis le
  // compte déjà connu de ce navigateur. Les anciens profils choisis à la main
  // ne valent plus rien : chacun se reconnecte une fois avec Discord.
  const loginReturn = await completeDiscordLogin(state.MEMBERS);
  // Connecté ailleurs (livechat, musique) : rien à refaire ici.
  const sharedLogin = loginReturn ? null : await adoptSharedLogin(state.MEMBERS);
  // Un compte relié au roster depuis (admin, /relier) est reconnu sans reconnexion.
  const storedAccount = loadAccount();
  const account = refreshAccount(storedAccount, state.MEMBERS);
  if (account !== storedAccount) saveAccount(account);
  const accountProfile = profileForAccount(account, state.MEMBERS, memberId);
  const savedGuest = !accountProfile && !loginReturn?.error && (sharedProfileId() === 'guest' || localStorage.getItem('olycity-profile') === 'Guest');
  if (accountProfile) {
    window.OLYCITY._useProfile(accountProfile);
    if (loginReturn?.account || sharedLogin?.account) void recordAccount(account, FIREBASE_URL);
  } else if (savedGuest) {
    window.OLYCITY._useProfile({ id:'guest', name:'Guest', avatar:'' });
  } else {
    localStorage.removeItem('olycity-profile');
    localStorage.removeItem('olycity-member-id');
    window.OLYCITY._showProfilePicker(loginReturn?.error || '');
  }
  window.OLYCITY._refreshHenrikKeyBtn();
  window.OLYCITY.showMap(0, null);
  void visualAssetsPromise.then(loaded => {
    if (!loaded) return;
    renderAll();
    window.OLYCITY.showMap(state.currentMapIdx || 0, document.querySelector(`[data-map-idx="${state.currentMapIdx || 0}"]`));
    if (state.currentProfile) window.OLYCITY._applyProfileIndicator(state.currentProfile);
  });
  try { sessionStorage.removeItem(BOOT_RETRY_KEY); } catch {}
  window.__OLYCITY_READY__ = true;
  console.log('[OLYCITY] Ready ✓');
}

function showBootFailure(error) {
  console.error('[OLYCITY] Startup failed', error);
  document.getElementById('loading-screen')?.classList.add('is-dismissed');
  const title = document.getElementById('home-now-title');
  const detail = document.getElementById('home-now-detail');
  const action = document.getElementById('home-now-action');
  const online = document.getElementById('home-online-label');
  const activity = document.getElementById('home-activity-list');
  if (title) title.textContent = 'Connexion interrompue';
  if (detail) detail.textContent = 'Le site va relancer le chargement.';
  if (action) action.textContent = 'Réessayer';
  if (online) online.textContent = 'Hors ligne';
  if (activity) activity.innerHTML = '<span class="home-activity-empty">Impossible de synchroniser le groupe.</span>';
  const card = document.getElementById('home-now-card');
  if (card) card.onclick = () => window.location.reload();

  try {
    const alreadyRetried = sessionStorage.getItem(BOOT_RETRY_KEY) === SITE_VERSION;
    if (!alreadyRetried) {
      sessionStorage.setItem(BOOT_RETRY_KEY, SITE_VERSION);
      window.setTimeout(() => window.location.reload(), 900);
    }
  } catch {}
}

boot().catch(showBootFailure);
