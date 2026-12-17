/**
 * Badges de groupe (premade) sur les joueurs d'une partie en direct, LoL et
 * Valorant. Le script local pose `premade: { group, size }` sur chaque joueur
 * groupé (live/premades.js) ; ici, seulement l'affichage.
 *
 * Valorant : exact (identifiant de groupe de la présence Riot). LoL : déduit
 * des parties jouées ensemble récemment, sauf pour le groupe du joueur local.
 */

const esc = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[char]));

const LABELS = { 2:'Duo', 3:'Trio' };
// Quatre teintes suffisent : cinq joueurs par équipe font au plus deux groupes
// chacune, soit quatre dans une partie.
const GROUP_COUNT = 4;

/** Groupe d'un joueur, ou null (données de Firebase : tout est revérifié). */
export function premadeOf(player) {
  const group = Number(player?.premade?.group);
  const size = Number(player?.premade?.size);
  if (!Number.isInteger(group) || group < 1 || !Number.isInteger(size) || size < 2 || size > 5) return null;
  return { group, size };
}

export function premadeLabel(size) {
  return LABELS[size] || `Groupe de ${size}`;
}

/** Classe de couleur, la même pour tous les membres d'un groupe. */
export function premadeTone(group) {
  return `premade-g${((Number(group) - 1) % GROUP_COUNT) + 1}`;
}

/**
 * Badge d'un joueur. `players` sert à nommer ses partenaires dans
 * l'infobulle ; `nameOf` lit le nom d'un joueur (Riot ID sans le tag).
 */
export function premadeBadge(player, players = [], nameOf = other => other?.name) {
  const premade = premadeOf(player);
  if (!premade) return '';
  const mates = (players || [])
    .filter(other => other !== player && premadeOf(other)?.group === premade.group)
    .map(other => String(nameOf(other) || '').split('#')[0].trim())
    .filter(Boolean);
  const title = mates.length ? `En groupe avec ${mates.join(', ')}` : 'Joue en groupe';
  return `<span class="premade-badge ${premadeTone(premade.group)}" title="${esc(title)}"><i aria-hidden="true"></i>${esc(premadeLabel(premade.size))}</span>`;
}

/** Classes à poser sur la ligne du joueur (liseré de la couleur du groupe). */
export function premadeRowClass(player) {
  const premade = premadeOf(player);
  return premade ? ` has-premade ${premadeTone(premade.group)}` : '';
}
