import test from 'node:test';
import assert from 'node:assert/strict';
import { premadeBadge, premadeLabel, premadeOf, premadeRowClass, premadeTone } from '../js/premade-badges.mjs';
import { lobbyHTML } from '../js/lol-live-utils.mjs';

test('badge de groupe : libellé, couleur et partenaires', () => {
  assert.deepEqual([premadeLabel(2), premadeLabel(3), premadeLabel(4), premadeLabel(5)], ['Duo', 'Trio', 'Groupe de 4', 'Groupe de 5']);
  assert.equal(premadeTone(1), 'premade-g1');
  assert.equal(premadeTone(5), 'premade-g1', 'les teintes tournent');
  const players = [
    { name: 'Nico#XOOO', premade: { group: 1, size: 2 } },
    { name: 'Max#EUW', premade: { group: 1, size: 2 } },
    { name: 'Solo#EUW' },
  ];
  const badge = premadeBadge(players[0], players);
  assert.match(badge, /premade-badge premade-g1/);
  assert.match(badge, />Duo</);
  assert.match(badge, /title="En groupe avec Max"/);
  assert.equal(premadeBadge(players[2], players), '', 'joueur seul : rien');
  assert.equal(premadeRowClass(players[1]), ' has-premade premade-g1');
  assert.equal(premadeRowClass(players[2]), '');
});

test('les données de Firebase sont revérifiées', () => {
  assert.equal(premadeOf({ premade: { group: 1, size: 9 } }), null);
  assert.equal(premadeOf({ premade: { group: '<b>', size: 2 } }), null);
  assert.equal(premadeOf({ premade: 'duo' }), null);
  const hostile = [{ name: '<img onerror=x>#1', premade: { group: 1, size: 2 } }, { name: 'B#1', premade: { group: 1, size: 2 } }];
  assert.doesNotMatch(premadeBadge(hostile[1], hostile), /<img/, 'nom échappé');
});

test('page Live LoL : badge et liseré sur les joueurs groupés', () => {
  const html = lobbyHTML({ players: [{ puuid: 'me', lobby: { players: [
    { puuid: 'a', riotId: 'Duo1#EUW', team: 'ORDER', ally: true, premade: { group: 1, size: 2 } },
    { puuid: 'b', riotId: 'Duo2#EUW', team: 'ORDER', ally: true, premade: { group: 1, size: 2 } },
    { puuid: 'me', riotId: 'Moi#OLY', team: 'ORDER', ally: true, self: true },
    { puuid: 'c', riotId: 'Rouge#EUW', team: 'CHAOS', ally: false },
  ] } }] });
  assert.equal((html.match(/premade-badge/g) || []).length, 2);
  assert.match(html, /lol-lobby-player has-premade premade-g1/);
  assert.match(html, /En groupe avec Duo2/);
});
