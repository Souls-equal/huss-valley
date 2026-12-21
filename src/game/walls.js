/* Murs traversables : `setWalkThroughRect`, par joueur.
 *
 * Le propriétaire a posé des blocs "Invisible Solid" sur les deux murs de
 * l'arène : ils bloquent TOUT le monde, chasseurs comme survivants.
 * Chaque survivant reçoit un rect traversable sur chaque mur (deux appels
 * par joueur). Le chasseur ne reçoit que le mur de la zone de départ
 * (`grantHunter`, ligne `lineA`) : une fois relâché, il peut y entrer
 * pour décourager ceux qui y attendraient — l'autre mur reste solide.
 *
 * Accordé au départ de la partie (survivants), retiré à chaque conversion
 * et à la fin de la partie. Les bornes de `src/config.js` (`wallRects`)
 * servent de GRILLE DE DÉPART : `resolveArena` les prolonge
 * automatiquement le long des blocs "Invisible Solid" réellement posés
 * (`getBlock`), et les lignes de téléport / flèches suivent la largeur
 * détectée. Rien trouvé (décor non posé) → l'arène de config telle
 * quelle. Redétecté après chaque fin de partie.
 */

import { hasApi, reportError } from "../utils/safe.js";

/* `enum WalkThroughType` de la documentation Bloxd (api-reference/5) :
 * CAN_WALK_THROUGH = 1 (le rect devient traversable),
 * DEFAULT_WALK_THROUGH = 2 (le rect redevient ce qu'il serait par
 * défaut, c'est-à-dire solide). */
const CAN_WALK_THROUGH = 1;
const DEFAULT_WALK_THROUGH = 2;

/* Blocs du décor : c'est eux que l'on suit. */
const INVISIBLE_SOLID = "Invisible Solid";
/* Garde-fous du scan (nombre de blocs, pas des coordonnées). */
const MAX_X_SCAN = 512;
const MAX_Y_SCAN = 128;

/* Cache de détection : arène de config -> arène résolue. Invalide en
 * fin de partie (le propriétaire peut avoir bougé le décor). */
let cachedArena = null;
let cachedResult = null;
let cacheValid = false;

/** À appeler en fin de partie : les blocs ont pu changer. */
export function invalidate() {
  cacheValid = false;
}

/**
 * Arène avec la largeur réelle du décor : les rects traversables, les
 * lignes de téléport et les flèches suivent les blocs "Invisible Solid"
 * posés (prolongement automatique des bornes de config). Si aucun bloc
 * n'est trouvé, renvoie l'arène de configuration inchangée.
 */
export function resolveArena(arena) {
  if (cacheValid && cachedArena === arena) return cachedResult;
  const result = detect(arena);
  cachedArena = arena;
  cachedResult = result;
  cacheValid = true;
  return result;
}

function isSolid(x, y, z) {
  if (!hasApi("getBlock")) return false;
  try {
    return api.getBlock(x, y, z) === INVISIBLE_SOLID;
  } catch (_) {
    /* Case non chargée / hors monde : pas un mur. */
    return false;
  }
}

/** Prolonge un rect de config dans les quatre directions horizontales
 * et verticales, tant que le bloc voisin est "Invisible Solid". */
function expand(seed) {
  const x1 = Math.min(seed.pos1[0], seed.pos2[0]);
  const x2 = Math.max(seed.pos1[0], seed.pos2[0]);
  const y1 = Math.min(seed.pos1[1], seed.pos2[1]);
  const y2 = Math.max(seed.pos1[1], seed.pos2[1]);
  const z = seed.pos1[2];
  const z2 = seed.pos2[2];
  const yMid = Math.floor((y1 + y2) / 2);
  const xMid = Math.floor((x1 + x2) / 2);
  let left = x1;
  let right = x2;
  let bottom = y1;
  let top = y2;
  let guard = 0;
  while (guard++ < MAX_X_SCAN && isSolid(left - 1, yMid, z)) left -= 1;
  guard = 0;
  while (guard++ < MAX_X_SCAN && isSolid(right, yMid, z)) right += 1;
  guard = 0;
  while (guard++ < MAX_Y_SCAN && isSolid(xMid, bottom - 1, z)) bottom -= 1;
  guard = 0;
  while (guard++ < MAX_Y_SCAN && isSolid(xMid, top, z)) top += 1;
  return { pos1: [left, bottom, z], pos2: [right, top, z2] };
}

function detect(arena) {
  if (!hasApi("getBlock") || !arena.wallRects || arena.wallRects.length === 0) {
    return arena;
  }
  const rects = [];
  let changed = false;
  for (const seed of arena.wallRects) {
    const rect = expand(seed);
    if (
      rect.pos1[0] !== seed.pos1[0] || rect.pos2[0] !== seed.pos2[0] ||
      rect.pos1[1] !== seed.pos1[1] || rect.pos2[1] !== seed.pos2[1]
    ) {
      changed = true;
    }
    rects.push(rect);
  }
  if (!changed) return arena;

  /* Les lignes et les flèches suivent la largeur détectée : décalage
   * par rapport aux bornes de config (les insets réglés à la main sont
   * conservés tels quels). */
  const bound = (list, pick) => Math[pick](...list.map((r) => Math[pick](r.pos1[0], r.pos2[0])));
  const seedX1 = bound(arena.wallRects, "min");
  const seedX2 = bound(arena.wallRects, "max");
  const detX1 = bound(rects, "min");
  const detX2 = bound(rects, "max");
  const lineShift = detX1 - seedX1;
  const widthShift = detX2 - seedX2;
  const midShift = (lineShift + widthShift) / 2;
  const shiftLine = (line) => ({ ...line, x1: line.x1 + lineShift, x2: line.x2 + widthShift });
  return {
    ...arena,
    wallRects: rects,
    lines: {
      runnersStart: shiftLine(arena.lines.runnersStart),
      runnersOther: shiftLine(arena.lines.runnersOther),
      hunters: shiftLine(arena.lines.hunters),
    },
    arrowA: [arena.arrowA[0] + midShift, arena.arrowA[1], arena.arrowA[2]],
    arrowB: [arena.arrowB[0] + midShift, arena.arrowB[1], arena.arrowB[2]],
  };
}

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

/** Chasseur : seul le mur de la zone de départ (celui de la ligne
 * `lineA`) est ouvert pour lui — il peut y entrer une fois relâché, pour
 * décourager les survivants qui y attendraient ; l'autre mur reste
 * solide. */
export function grantHunter(playerId, arena) {
  if (!arena || !arena.wallRects) return;
  for (const rect of arena.wallRects) {
    const type = touchesLine(rect, arena.lineA) ? CAN_WALK_THROUGH : DEFAULT_WALK_THROUGH;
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
