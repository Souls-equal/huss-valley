/* Murs traversables : `setWalkThroughRect`, par joueur.
 *
 * Le propriétaire a posé des blocs "Invisible Solid" sur les deux murs de
 * l'arène : ils bloquent TOUT le monde, chasseurs comme survivants.
 * Chaque survivant reçoit les deux murs traversables. Le chasseur ne
 * reçoit que le mur de la zone de départ de la manche courante
 * (`grantHunter` + la ligne de départ passée par l'appelant — ce mur
 * inverse à chaque manche) : il y entre une fois relâché pour
 * décourager ceux qui attendraient, le mur de l'arrivée reste solide
 * pour lui.
 *
 * Accordé à l'attribution des rôles, retiré à la fin de la partie. Les
 * bornes de `src/config.js` (`wallRects`) servent de GRILLE DE DÉPART :
 * `resolveArena` les prolonge automatiquement le long des blocs
 * "Invisible Solid" réellement posés (`getBlock`) — et **raccourcit la
 * zone d'un bloc** quand un bloc n'est plus "Invisible Solid" —, et les
 * lignes de téléport / flèches suivent la largeur détectée. Les rects
 * construits ne couvrent QUE des blocs "Invisible Solid" : un bloc
 * régulier pris dedans scinde le rect et reste solide (pas de sortie du
 * terrain). Rien trouvé (décor non posé) → l'arène de config telle
 * quelle. Redétecté **à chaque manche** (`applyLegDone` révoque les
 * anciens rects puis réaccorde les nouveaux) et à chaque fin de partie.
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

/** Cette colonne contient au moins un bloc "Invisible Solid" ? */
function columnHasSolid(x, y1, y2, z1, z2) {
  for (let y = y1; y < y2; y++) {
    for (let z = z1; z < z2; z++) if (isSolid(x, y, z)) return true;
  }
  return false;
}

/** Cette rangée contient au moins un bloc "Invisible Solid" ? */
function rowHasSolid(y, x1, x2, z1, z2) {
  for (let x = x1; x < x2; x++) {
    for (let z = z1; z < z2; z++) if (isSolid(x, y, z)) return true;
  }
  return false;
}

/** Toutes les couches z de la case (x, y) sont-elles "Invisible Solid" ? */
function cellSolid(x, y, z1, z2) {
  for (let z = z1; z < z2; z++) if (!isSolid(x, y, z)) return false;
  return true;
}

/** Intervalles de x entièrement solides sur une rangée : un bloc
 * régulier (ou un trou) scinde l'intervalle, il n'est jamais couvert. */
function solidIntervals(y, x1, x2, z1, z2) {
  const out = [];
  let start = null;
  for (let x = x1; x <= x2; x++) {
    const solid = x < x2 && cellSolid(x, y, z1, z2);
    if (solid && start === null) start = x;
    if (!solid && start !== null) {
      out.push([start, x]);
      start = null;
    }
  }
  return out;
}

function sameIntervals(a, b) {
  if (a.length !== b.length) return false;
  return a.every((interval, i) => interval[0] === b[i][0] && interval[1] === b[i][1]);
}

function sameRect(a, b) {
  return (
    a.pos1[0] === b.pos1[0] && a.pos2[0] === b.pos2[0] &&
    a.pos1[1] === b.pos1[1] && a.pos2[1] === b.pos2[1] &&
    a.pos1[2] === b.pos1[2] && a.pos2[2] === b.pos2[2]
  );
}

/**
 * Depuis une borne de config : 1) prolongement de la zone tant que la
 * colonne / la rangée contient au moins un bloc "Invisible Solid",
 * 2) reconstruction par rangées — seuls les blocs "Invisible Solid"
 * entrent dans les rects (un bloc régulier scinde la rangée et reste
 * solide). Renvoie [] si aucun bloc n'est trouvé.
 */
function scanSeed(seed) {
  const z1 = Math.min(seed.pos1[2], seed.pos2[2]);
  const z2 = Math.max(seed.pos1[2], seed.pos2[2]);
  let x1 = Math.min(seed.pos1[0], seed.pos2[0]);
  let x2 = Math.max(seed.pos1[0], seed.pos2[0]);
  let y1 = Math.min(seed.pos1[1], seed.pos2[1]);
  let y2 = Math.max(seed.pos1[1], seed.pos2[1]);

  /* 1. Zone : x et y s'auto-renforcent (une extension en x peut
   * révéler une rangée en y, et inversement) — quelques passes suffisent. */
  for (let pass = 0; pass < 4; pass++) {
    const before = `${x1},${x2},${y1},${y2}`;
    let guard = 0;
    while (guard++ < MAX_X_SCAN && columnHasSolid(x1 - 1, y1, y2, z1, z2)) x1 -= 1;
    guard = 0;
    while (guard++ < MAX_X_SCAN && columnHasSolid(x2, y1, y2, z1, z2)) x2 += 1;
    guard = 0;
    while (guard++ < MAX_Y_SCAN && rowHasSolid(y1 - 1, x1, x2, z1, z2)) y1 -= 1;
    guard = 0;
    while (guard++ < MAX_Y_SCAN && rowHasSolid(y2, x1, x2, z1, z2)) y2 += 1;
    if (before === `${x1},${x2},${y1},${y2}`) break;
  }

  /* 2. Rects pures : rangées regroupées quand leurs intervalles sont
   * identiques (un mur uniforme = un seul rect, comme avant). */
  const rects = [];
  let runStartY = null;
  let runEndY = null;
  let runIntervals = null;
  const flush = () => {
    if (runIntervals === null) return;
    for (const [ix1, ix2] of runIntervals) {
      rects.push({ pos1: [ix1, runStartY, z1], pos2: [ix2, runEndY, z2] });
    }
    runIntervals = null;
  };
  for (let y = y1; y < y2; y++) {
    const intervals = solidIntervals(y, x1, x2, z1, z2);
    if (runIntervals !== null && sameIntervals(runIntervals, intervals)) {
      runEndY = y + 1;
      continue;
    }
    flush();
    if (intervals.length > 0) {
      runStartY = y;
      runEndY = y + 1;
      runIntervals = intervals;
    }
  }
  flush();
  return rects;
}

function detect(arena) {
  if (!hasApi("getBlock") || !arena.wallRects || arena.wallRects.length === 0) {
    return arena;
  }
  const rects = [];
  let changed = false;
  for (const seed of arena.wallRects) {
    const found = scanSeed(seed);
    if (found.length === 0 || (found.length === 1 && sameRect(found[0], seed))) {
      /* Rien de nouveau : la borne de config suffit (repli). */
      rects.push(seed);
    } else {
      changed = true;
      rects.push(...found);
    }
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
