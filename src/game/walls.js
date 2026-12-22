/* Murs traversables : `setWalkThroughRect`, par joueur.
 *
 * Le propriétaire a posé des blocs "Invisible Solid" sur les deux murs de
 * l'arène : ils bloquent TOUT le monde, chasseurs comme survivants.
 * Les positions sont FIXES (`wallRects` dans `src/config.js`, données
 * par le propriétaire) : pas de détection, le décor ne bouge pas — une
 * seule map pour l'instant.
 *
 * Chaque survivant reçoit les deux murs traversables. Le chasseur ne
 * reçoit que le mur de la zone de départ de la manche courante
 * (`grantHunter` + la ligne de départ passée par l'appelant — ce mur
 * inverse à chaque manche) : il y entre une fois relâché pour
 * décourager ceux qui attendraient, le mur de l'arrivée reste solide
 * pour lui.
 *
 * Accordé à l'attribution des rôles, retiré à la fin de la partie.
 */

import { hasApi, reportError } from "../utils/safe.js";

/* `enum WalkThroughType` de la documentation Bloxd (api-reference/5) :
 * CAN_WALK_THROUGH = 1 (le rect devient traversable),
 * DEFAULT_WALK_THROUGH = 2 (le rect redevient ce qu'il serait par
 * défaut, c'est-à-dire solide). */
const CAN_WALK_THROUGH = 1;
const DEFAULT_WALK_THROUGH = 2;

function setRect(playerId, rect, type) {
  if (!hasApi("setWalkThroughRect")) return;
  try {
    api.setWalkThroughRect(playerId, rect.pos1, rect.pos2, type);
  } catch (error) {
    reportError("walls.setWalkThroughRect", error);
  }
}

/** Le joueur traverse les deux murs (survivant ou chasseur — chacun
 * reçoit ses propres rects, jamais ceux des autres). */
export function grant(playerId, arena) {
  if (!arena || !arena.wallRects) return;
  for (const rect of arena.wallRects) setRect(playerId, rect, CAN_WALK_THROUGH);
}

/** Les murs redeviennent solides pour ce joueur. */
export function revoke(playerId, arena) {
  if (!arena || !arena.wallRects) return;
  for (const rect of arena.wallRects) setRect(playerId, rect, DEFAULT_WALK_THROUGH);
}

/** Chasseur : seul le mur de la zone de départ de la manche courante
 * (celui qui touche `line` — la ligne de départ, passée par l'appelant
 * et qui inverse à chaque manche) est ouvert pour lui — il y entre une
 * fois relâché pour décourager ceux qui y attendraient ; le mur de
 * l'arrivée reste solide (les chasseurs n'entrent pas dans la zone
 * d'arrivée). */
export function grantHunter(playerId, arena, line) {
  if (!arena || !arena.wallRects) return;
  for (const rect of arena.wallRects) {
    const type = touchesLine(rect, line) ? CAN_WALK_THROUGH : DEFAULT_WALK_THROUGH;
    setRect(playerId, rect, type);
  }
}

/** Ce rect est-il celui d'un plan de ligne donné (ex. `lineA`) ? */
function touchesLine(rect, line) {
  if (line === undefined) return false;
  const z1 = Math.min(rect.pos1[2], rect.pos2[2]);
  const z2 = Math.max(rect.pos1[2], rect.pos2[2]);
  return z1 <= line && line <= z2;
}
