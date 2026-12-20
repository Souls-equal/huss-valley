/* Maps : vote des joueurs et arène courante.
 *
 * Le shop "Map Vote" est visible pendant l'intermission : chaque clic
 * donne un vote pour la map de la PROCHAINE partie (un seul vote par
 * joueur, révocable). Le décompte a lieu à la fin de l'intermission,
 * juste avant le départ (voir `src/game/match.js`) : la map gagnante
 * devient l'arène de la partie qui commence, puis les votes sont oubliés.
 *
 * Égalité ou aucun vote : la map courante reste (égalité départagée au
 * hasard parmi les leaders).
 */

import { MAPS } from "../config.js";

/** Index de la map jouée en ce moment. */
let currentIndex = 0;
/** Votes en cours : playerId -> index de map. */
const votes = new Map();

export function currentMap() {
  return MAPS[currentIndex];
}

export function currentArena() {
  return MAPS[currentIndex].arena;
}

/** Vote du joueur pour `mapIndex` (remplace son vote précédent). */
export function vote(playerId, mapIndex) {
  if (mapIndex < 0 || mapIndex >= MAPS.length) return false;
  votes.set(playerId, mapIndex);
  return true;
}

export function clearVote(playerId) {
  votes.delete(playerId);
}

/** Nombre de votes par map (index -> count), votes des partis exclus. */
export function counts(onlinePlayers) {
  const out = MAPS.map(() => 0);
  for (const [playerId, mapIndex] of votes) {
    if (onlinePlayers.indexOf(playerId) === -1) continue;
    out[mapIndex] += 1;
  }
  return out;
}

/**
 * Départage : map au plus grand nombre de votes, égalité tirée au
 * hasard (`random()` injecté, testable), aucun vote -> map courante.
 * PUR — sans effet de bord ; l'appelant change `currentIndex` avec le
 * résultat.
 */
export function pickWinner(voteCounts, current, random) {
  let best = 0;
  for (const count of voteCounts) if (count > best) best = count;
  if (best === 0) return current;
  const leaders = [];
  for (let i = 0; i < voteCounts.length; i++) {
    if (voteCounts[i] === best) leaders.push(i);
  }
  if (leaders.length === 1) return leaders[0];
  return leaders[Math.floor(random() * leaders.length) % leaders.length];
}

/**
 * Fin d'intermission : applique le vote des joueurs, oublie les votes et
 * renvoie la map qui va se jouer.
 */
export function resolveNext(onlinePlayers, random) {
  const winner = pickWinner(counts(onlinePlayers), currentIndex, random);
  currentIndex = winner;
  votes.clear();
  return currentMap();
}

/** Oublie le vote d'un joueur parti. */
export function forget(playerId) {
  votes.delete(playerId);
}
