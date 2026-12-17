const assert = require('node:assert/strict');
const { loadBot, sentText } = require('./bot-harness.cjs');

/**
 * Le cas réel : Max et Nico dans la même partie LoL. Seul Nico est suivi dans
 * le salon (Max est arrivé après le dernier /track-lol-all). Le début de
 * partie les montrait tous les deux, le récap de fin seulement Nico — et Max
 * ne touchait pas ses points de participation.
 */
const { api, calls } = loadBot({ trackedPlayers: ['Nico'] });
const { notifyLolGameEnd, notifyValorantGameEnd } = api;

const lolEnd = (playerName, win, kills) => ({
  active: false, ts: Date.now(), playerName, matchId: 'lol-1', queueId: 420,
  result: { win, kills, deaths: 7, assists: 4, cs: 200, level: 16, durationLabel: '34:04', queueId: 420, queueDescription: 'Ranked Solo/Duo' },
});
const valoEnd = (playerName, kills) => ({
  active: false, ts: Date.now(), playerName, matchId: 'valo-1', mode: 'competitive', queueId: 'competitive',
  result: { result: 'loss', mode: 'competitive', map: 'Haven', kills, deaths: 15, assists: 3, rr: { delta: -18 } },
});

(async () => {
  await notifyLolGameEnd([lolEnd('Nico#OLY', false, 2), lolEnd('Max#EUW', false, 9)]);
  const lol = sentText(calls.sends);
  assert.match(lol, /Nico — Défaite/, 'Nico, suivi, a son récap');
  assert.match(lol, /Max — Défaite/, 'Max, présent dans la partie annoncée, aussi');
  assert.equal(calls.sends.length, 1, 'un seul message, dans le salon qui suit Nico');
  assert.deepEqual(calls.playRewards.map(r => r.id).sort(), ['d-Max', 'd-Nico'], 'les points ne dépendent pas du suivi');

  calls.sends.length = 0;
  calls.playRewards.length = 0;
  await notifyValorantGameEnd([valoEnd('Nico#OLY', 20), valoEnd('Max#EUW', 12)]);
  const valo = sentText(calls.sends);
  assert.match(valo, /Nico/);
  assert.match(valo, /Max/, 'même règle côté Valorant');
  assert.equal(calls.playRewards.length, 2);
  assert.equal(calls.rankGains.length, 2, 'le RR de chacun est compté');

  // Personne de suivi : rien n'est envoyé, mais les points restent crédités.
  const lonely = loadBot({ trackedPlayers: [] });
  await lonely.api.notifyLolGameEnd([lolEnd('Max#EUW', true, 9)]);
  assert.equal(lonely.calls.sends.length, 0, 'aucun salon ne suit la partie');
  assert.equal(lonely.calls.playRewards.length, 1, 'Max garde ses points');

  console.log('recap-untracked: le récap montre toute l’équipe annoncée au début, points compris');
})().catch(error => { console.error(error); process.exit(1); });
