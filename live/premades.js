/**
 * Groupes (premades) d'une partie, pour LoL et Valorant.
 *
 * Valorant : la présence Riot de chaque joueur de la partie porte
 * l'identifiant de son groupe (partyId) — même partyId, même groupe. C'est
 * exact, pas une estimation.
 *
 * LoL : le client ne dit rien des groupes des autres. On fait comme les
 * sites de suivi : deux joueurs de la même équipe qui ont DÉJÀ joué ensemble,
 * dans la même équipe, plusieurs fois parmi leurs 20 dernières parties, sont
 * presque sûrement venus ensemble. Le groupe du joueur local, lui, est connu
 * exactement (le lobby d'avant la file).
 *
 * Chaque joueur groupé reçoit `premade: { group, size }`. Les groupes sont
 * numérotés dans l'ordre des joueurs : le premier groupe rencontré est le 1.
 */

// Parties communes, dans la même équipe, à partir desquelles on parle de
// groupe. Une seule peut être une coïncidence (même file, même soir).
const LOL_SHARED_GAMES = 2;

/** Ensembles disjoints, pour réunir A–B et B–C en un groupe de trois. */
function groupsOf(count, linked) {
  const parent = Array.from({ length: count }, (_, index) => index);
  const find = index => (parent[index] === index ? index : (parent[index] = find(parent[index])));
  for (let a = 0; a < count; a += 1) {
    for (let b = a + 1; b < count; b += 1) {
      if (linked(a, b)) parent[find(a)] = find(b);
    }
  }
  const groups = new Map();
  for (let index = 0; index < count; index += 1) {
    const root = find(index);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(index);
  }
  return [...groups.values()].filter(members => members.length > 1);
}

/** Pose `premade` sur les joueurs groupés ; renvoie une NOUVELLE liste. */
function withPremades(players, linked) {
  const list = Array.isArray(players) ? players : [];
  const groups = groupsOf(list.length, linked).sort((a, b) => a[0] - b[0]);
  const marks = new Map();
  groups.forEach((members, index) => members.forEach(member => marks.set(member, { group: index + 1, size: members.length })));
  return list.map((player, index) => {
    const { premade, ...rest } = player || {};
    return marks.has(index) ? { ...rest, premade: marks.get(index) } : rest;
  });
}

// ─── LoL ─────────────────────────────────────────────────────────────────────

function historyGames(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.games?.games)) return payload.games.games;
  if (Array.isArray(payload?.games)) return payload.games;
  return [];
}

/**
 * Parties récentes d'un joueur, avec son équipe : « gameId:teamId ». Deux
 * joueurs partagent une entrée s'ils étaient dans la même partie ET la même
 * équipe. L'historique d'un autre joueur ne contient que lui : son équipe
 * suffit, l'identifiant de partie fait le reste.
 */
function lolTeamGames(payload, puuid = '') {
  const keys = new Set();
  historyGames(payload).forEach(game => {
    const gameId = game?.gameId ?? game?.matchId;
    if (gameId === undefined || gameId === null || gameId === '') return;
    const participants = Array.isArray(game?.participants) ? game.participants : [];
    const identities = Array.isArray(game?.participantIdentities) ? game.participantIdentities : [];
    const identity = identities.find(item => puuid && String(item?.player?.puuid || '') === String(puuid));
    const participant = (identity && participants.find(p => p.participantId === identity.participantId))
      || participants.find(p => puuid && String(p?.puuid || '') === String(puuid))
      || (participants.length === 1 ? participants[0] : null);
    const teamId = participant?.teamId;
    if (teamId === undefined || teamId === null) return;
    keys.add(`${gameId}:${teamId}`);
  });
  return keys;
}

/**
 * Groupes LoL. `teamGames` : puuid → Set de lolTeamGames ; `party` : les
 * puuid du groupe du joueur local (lobby), connus exactement.
 */
function lolPremades(players, { teamGames = new Map(), party = [], currentGameId = null } = {}) {
  const partySet = new Set((party || []).map(String).filter(Boolean));
  const list = Array.isArray(players) ? players : [];
  const shared = (a, b) => {
    const left = teamGames.get(String(a?.puuid || ''));
    const right = teamGames.get(String(b?.puuid || ''));
    if (!left?.size || !right?.size) return 0;
    let count = 0;
    left.forEach(key => {
      // La partie en cours n'est pas une preuve : tout le monde la partage.
      if (currentGameId !== null && key.startsWith(`${currentGameId}:`)) return;
      if (right.has(key)) count += 1;
    });
    return count;
  };
  return withPremades(list, (a, b) => {
    const left = list[a];
    const right = list[b];
    if (!left?.puuid || !right?.puuid || left.team !== right.team) return false;
    if (partySet.has(String(left.puuid)) && partySet.has(String(right.puuid))) return true;
    return shared(left, right) >= LOL_SHARED_GAMES;
  });
}

// ─── Valorant ────────────────────────────────────────────────────────────────

/**
 * puuid → partyId, d'après les présences du chat Riot. Le client publie
 * celles des joueurs de la partie en cours, pas seulement des amis.
 */
function valorantPartyIds(presences = [], decode = record => record?.private) {
  const parties = new Map();
  (Array.isArray(presences) ? presences : []).forEach(record => {
    if (!record?.puuid || (record.product && record.product !== 'valorant')) return;
    let data = null;
    try {
      const raw = decode(record);
      data = typeof raw === 'string' ? JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) : raw;
    } catch { return; }
    const partyId = String(data?.partyPresenceData?.partyId || data?.partyId || '').trim();
    if (partyId) parties.set(String(record.puuid), partyId);
  });
  return parties;
}

/** Groupes Valorant : même partyId (et même équipe, par prudence). */
function valorantPremades(players, parties = new Map()) {
  const list = Array.isArray(players) ? players : [];
  return withPremades(list, (a, b) => {
    const left = list[a];
    const right = list[b];
    const partyA = parties.get(String(left?.puuid || ''));
    const partyB = parties.get(String(right?.puuid || ''));
    if (!partyA || partyA !== partyB) return false;
    return !left.team || !right.team || left.team === right.team || left.team === 'NEUTRAL';
  });
}

module.exports = { LOL_SHARED_GAMES, groupsOf, lolPremades, lolTeamGames, valorantPartyIds, valorantPremades, withPremades };
