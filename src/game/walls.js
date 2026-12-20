/* Murs traversables : `setWalkThroughRect`, par joueur.
 *
 * Le propriétaire a posé des blocs "Invisible Solid" sur les deux murs de
 * l'arène : ils bloquent TOUT le monde, chasseurs comme survivants.
 * Chaque survivant reçoit un rect traversable sur chaque mur (deux appels
 * par joueur) — les chasseurs, eux, ne reçoivent jamais rien et restent
 * bloqués par le décor.
 *
 * Accordé au départ de la partie (survivants), retiré à chaque conversion
 * et à la fin de la partie. L'arène vient du match (`game.arena`), figée
 * au départ : les bornes vivent dans `src/config.js` (`wallRects`).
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

/** Le joueur traverse les deux murs (lui seul, jamais les autres). */
export function grant(playerId, arena) {
  if (!arena || !arena.wallRects) return;
  for (const rect of arena.wallRects) setRect(playerId, rect, CAN_WALK_THROUGH);
}

/** Les murs redeviennent solides pour ce joueur. */
export function revoke(playerId, arena) {
  if (!arena || !arena.wallRects) return;
  for (const rect of arena.wallRects) setRect(playerId, rect, DEFAULT_WALK_THROUGH);
}
