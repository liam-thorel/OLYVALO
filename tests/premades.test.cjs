const test = require('node:test');
const assert = require('node:assert/strict');
const { lolPremades, lolTeamGames, valorantPartyIds, valorantPremades } = require('../live/premades.js');
const { collectLobby } = require('../live/lol-lobby.js');

// Historique LCU d'un AUTRE joueur : il n'y figure que lui, avec son équipe.
const history = entries => ({ games: { games: entries.map(([gameId, teamId]) => ({ gameId, queueId: 420, participants: [{ teamId, championId: 1 }] })) } });

test('LoL : parties récentes communes, dans la même équipe', () => {
  assert.deepEqual([...lolTeamGames(history([[1, 100], [2, 200]]), 'x')], ['1:100', '2:200']);
  const full = { games: { games: [{ gameId: 9, participantIdentities: [{ participantId: 3, player: { puuid: 'me' } }], participants: [{ participantId: 1, teamId: 100 }, { participantId: 3, teamId: 200 }] }] } };
  assert.deepEqual([...lolTeamGames(full, 'me')], ['9:200'], 'partie complète : la bonne ligne');
  assert.equal(lolTeamGames(null, 'x').size, 0);
});

test('LoL : duo, trio par transitivité, adversaires et coïncidences écartés', () => {
  const players = [
    { puuid: 'a', team: 'ORDER' }, { puuid: 'b', team: 'ORDER' }, { puuid: 'c', team: 'ORDER' },
    { puuid: 'd', team: 'ORDER' }, { puuid: 'e', team: 'CHAOS' }, { puuid: 'f', team: 'CHAOS' }, { puuid: 'g', team: 'CHAOS' },
  ];
  const teamGames = new Map([
    ['a', lolTeamGames(history([[1, 100], [2, 100], [3, 200], [50, 100]]))],
    ['b', lolTeamGames(history([[1, 100], [2, 100], [4, 100], [50, 100]]))], // a+b : 2 parties
    ['c', lolTeamGames(history([[4, 100], [5, 200], [6, 100]]))],
    ['d', lolTeamGames(history([[4, 100], [5, 200], [7, 100]]))],            // c+d : 2 parties (4, 5)
    ['e', lolTeamGames(history([[3, 100], [8, 100]]))],
    ['f', lolTeamGames(history([[8, 100], [9, 100]]))],                       // e+f : une seule → pas un groupe
    ['g', lolTeamGames(history([[1, 200], [2, 200]]))],                       // mêmes parties que a, autre équipe
  ]);
  const marked = lolPremades(players, { teamGames, currentGameId: 50 });
  const groupOf = id => marked.find(p => p.puuid === id).premade;
  assert.deepEqual(groupOf('a'), { group: 1, size: 2 });
  assert.deepEqual(groupOf('b'), { group: 1, size: 2 });
  assert.deepEqual(groupOf('c'), { group: 2, size: 2 });
  assert.equal(groupOf('e'), undefined, 'une partie commune peut être un hasard');
  assert.equal(groupOf('g'), undefined, 'adversaire de a dans ces parties, et d’une autre équipe ici');

  // La partie en cours ne compte pas : sans elle, a et b n'ont qu'une partie commune.
  const sansHistoire = new Map([['a', lolTeamGames(history([[1, 100], [50, 100]]))], ['b', lolTeamGames(history([[1, 100], [50, 100]]))]]);
  assert.equal(lolPremades(players.slice(0, 2), { teamGames: sansHistoire, currentGameId: 50 })[0].premade, undefined);

  // Trio : a–b et b–c suffisent.
  const trio = new Map([
    ['a', lolTeamGames(history([[1, 100], [2, 100]]))],
    ['b', lolTeamGames(history([[1, 100], [2, 100], [3, 100], [4, 100]]))],
    ['c', lolTeamGames(history([[3, 100], [4, 100]]))],
  ]);
  assert.deepEqual(lolPremades(players.slice(0, 3), { teamGames: trio }).map(p => p.premade?.size), [3, 3, 3]);

  // Le groupe du joueur local est connu par le lobby, même sans historique commun.
  const lobby = lolPremades(players, { teamGames: new Map(), party: ['c', 'd'] });
  assert.deepEqual(lobby.filter(p => p.premade).map(p => p.puuid), ['c', 'd']);
  assert.equal(players[0].premade, undefined, 'la liste d’origine n’est pas modifiée');
});

test('LoL : la collecte marque les groupes', async () => {
  const session = { gameData: { gameId: 50, teamOne: [{ puuid: 'a', championId: 1 }, { puuid: 'b', championId: 1 }], teamTwo: [{ puuid: 'me', championId: 1 }] } };
  const histories = {
    a: history([[1, 100], [2, 100]]),
    b: history([[1, 100], [2, 100]]),
    me: history([[1, 200]]),
  };
  const lcu = async endpoint => {
    const match = endpoint.match(/products\/lol\/([^/]+)\/matches/);
    return match ? { ok: true, data: histories[decodeURIComponent(match[1])] } : { ok: false };
  };
  const players = await collectLobby({ lcu, session, myPuuid: 'me' });
  assert.deepEqual(players.map(p => [p.puuid, p.premade?.size ?? null]), [['a', 2], ['b', 2], ['me', null]]);
});

test('Valorant : même partyId dans la présence', () => {
  const presence = (puuid, data, product = 'valorant') => ({ puuid, product, private: Buffer.from(JSON.stringify(data)).toString('base64') });
  const parties = valorantPartyIds([
    presence('a', { partyPresenceData: { partyId: 'P1' } }),
    presence('b', { partyId: 'P1' }), // ancien format
    presence('c', { partyPresenceData: { partyId: 'P2' } }),
    presence('d', { partyPresenceData: { partyId: 'P3' } }),
    presence('e', { partyPresenceData: { partyId: 'P3' } }),
    presence('x', { partyId: 'P1' }, 'league_of_legends'),
    { puuid: 'y', product: 'valorant', private: 'pas du base64 json' },
  ]);
  assert.deepEqual(Object.fromEntries(parties), { a: 'P1', b: 'P1', c: 'P2', d: 'P3', e: 'P3' });

  const players = [
    { puuid: 'a', team: 'ORDER' }, { puuid: 'b', team: 'ORDER' }, { puuid: 'c', team: 'ORDER' },
    { puuid: 'd', team: 'CHAOS' }, { puuid: 'e', team: 'CHAOS' }, { puuid: 'f', team: 'CHAOS' },
  ];
  assert.deepEqual(valorantPremades(players, parties).map(p => p.premade?.group ?? null), [1, 1, null, 2, 2, null]);
  assert.equal(valorantPremades(players, new Map()).some(p => p.premade), false, 'sans présence, aucun groupe inventé');
});
