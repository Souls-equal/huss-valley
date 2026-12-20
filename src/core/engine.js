/* Moteur de partie — pur, sans aucun appel à `api`.
 *
 * Une partie est une suite de traversées (« legs ») :
 *
 *   intermission (15 s au spawn)
 *     -> départ : 1 chasseur au hasard, tous les autres survivants
 *     -> les survivants doivent atteindre l'autre ligne ; un toucher les
 *        convertit immédiatement en chasseur (infection)
 *     -> quand tous les survivants restants ont traversé : ligne suivante
 *        (on court dans l'autre sens), les rôles se conservent
 *     -> la partie s'arrête quand il ne reste plus aucun survivant
 *        (victoire des chasseurs), après `crossingsToWin` traversées ou
 *        au délai `timeLimitMs` (victoire des survivants)
 *     -> tp au spawn, 15 s, nouvelle partie
 *
 * Toute la logique de décision est ici : `step()` observe un instantané du
 * monde (joueurs + positions) et renvoie une liste d'événements que la
 * couche `src/game/` transforme en téléports, messages et HUD. Les tests
 * unitaires pilotent exactement cette fonction.
 */

import { ARENA, RULES } from "../config.js";

/** Côté d'une position par rapport à une ligne (-1 avant, +1 après). */
export function sideOf(pos, axis, line) {
  const value = axis === "x" ? pos[0] : pos[2];
  return value >= line ? 1 : -1;
}

/** Carré de la distance 3D (pas de racine carrée dans la boucle de ticks). */
export function distanceSq(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Étale `count` joueurs sur une ligne, centrés et sans superposition :
 * l'écartement voulu est de `ARENA.spreadSpacing`, réduit automatiquement
 * si la ligne est trop courte pour tout accueillir.
 */
export function spreadOnLine(line, count) {
  const out = [];
  if (count <= 0) return out;
  const x1 = Math.min(line.x1, line.x2);
  const x2 = Math.max(line.x1, line.x2);
  const mid = (x1 + x2) / 2;
  if (count === 1) {
    out.push([mid, line.y, line.z]);
    return out;
  }
  const spacing = Math.min(ARENA.spreadSpacing, (x2 - x1) / (count - 1));
  const start = mid - (spacing * (count - 1)) / 2;
  for (let i = 0; i < count; i++) out.push([start + i * spacing, line.y, line.z]);
  return out;
}

/** Vrai si une position est dans le champ entre les murs. */
export function inField(pos) {
  return pos[2] >= ARENA.wallZMin && pos[2] <= ARENA.wallZMax;
}

/** Ligne cible de la traversée en cours. */
export function targetLine(game) {
  return game.targetIsB ? ARENA.lineB : ARENA.lineA;
}

/** État initial : intermission de `intermissionMs` à partir de `now`. */
export function createGame(now) {
  return {
    phase: "intermission",
    intermissionEndsAt: now + RULES.intermissionMs,
    lastCountdownSec: 0,
    nextWaitingAt: now + RULES.intermissionMs,
    roles: {}, // id -> "hunter" | "runner" | "waiting"
    leg: 0, // traversées déjà accomplies
    targetIsB: true, // première traversée : A -> B
    sides: {}, // id -> dernier côté observé par rapport à la ligne cible
    crossed: {}, // id -> vrai une fois la traversée en cours accomplie
    startedAt: 0,
  };
}

/** Force le compte à rebours à zéro (`/hv start`). */
export function forceStart(game, now) {
  if (game.phase === "intermission") game.intermissionEndsAt = now;
}

/** Retire les joueurs partis, ajoute les arrivants (en attente). */
function syncRoles(game, players) {
  for (const id of players) {
    if (!game.roles[id]) game.roles[id] = "waiting";
  }
  for (const id of Object.keys(game.roles)) {
    if (players.indexOf(id) === -1) delete game.roles[id];
  }
}

/** Tire `count` joueurs distincts au hasard (partielle de Fisher-Yates). */
export function pickHunters(ids, count, random) {
  const pool = ids.slice();
  const picked = [];
  const take = Math.min(count, Math.max(0, pool.length - 1)); // toujours >= 1 survivant
  for (let i = 0; i < take; i++) {
    const idx = i + Math.floor(random() * (pool.length - i));
    const tmp = pool[i];
    pool[i] = pool[idx];
    pool[idx] = tmp;
    picked.push(pool[i]);
  }
  return picked;
}

/* ------------------------------------------------------------------ *
 * Début de partie
 * ------------------------------------------------------------------ */

function startMatch(game, ctx, events) {
  const ids = ctx.players.slice();
  const hasRunner = ids.some((id) => game.roles[id] === "runner");
  let hunters;

  if (!hasRunner || !RULES.carryOverRoles) {
    /* Repartir de zéro : un chasseur tiré au hasard, tous les autres
     * survivants. C'est aussi le cas après une victoire complète des
     * chasseurs (plus aucun survivant). */
    hunters = pickHunters(ids, RULES.initialChasers, ctx.random);
    for (const id of ids) game.roles[id] = "runner";
    for (const id of hunters) game.roles[id] = "hunter";
  } else {
    /* La loupe continue : les chasseurs le restent, les survivants aussi,
     * les nouveaux venus courent. */
    hunters = ids.filter((id) => game.roles[id] === "hunter");
    for (const id of ids) {
      if (game.roles[id] !== "hunter") game.roles[id] = "runner";
    }
    if (hunters.length === 0) {
      /* Plus aucun chasseur dans le lobby : on en re-tire. */
      hunters = pickHunters(ids, RULES.initialChasers, ctx.random);
      for (const id of hunters) game.roles[id] = "hunter";
    }
  }

  game.phase = "running";
  game.startedAt = ctx.now;
  game.leg = 0;
  game.targetIsB = true;
  game.sides = {};
  game.crossed = {};

  const runners = ids.filter((id) => game.roles[id] === "runner");

  /* Chacun a sa place : centré sur sa ligne, écarté de ses voisins. */
  const placements = {};
  const hunterSpots = spreadOnLine(ARENA.lines.hunters, hunters.length);
  hunters.forEach((id, i) => {
    placements[id] = hunterSpots[i];
  });
  const runnerSpots = spreadOnLine(ARENA.lines.runnersStart, runners.length);
  runners.forEach((id, i) => {
    placements[id] = runnerSpots[i];
  });

  events.push({ type: "start", hunters: hunters.slice(), runners, placements });
}

/* ------------------------------------------------------------------ *
 * Fin de partie
 * ------------------------------------------------------------------ */

function endMatch(game, winner, reason, now, events) {
  const completedLegs = game.leg;
  game.phase = "intermission";
  game.intermissionEndsAt = now + RULES.intermissionMs;
  game.nextWaitingAt = game.intermissionEndsAt;
  game.lastCountdownSec = 0;
  game.leg = 0;
  game.sides = {};
  game.crossed = {};
  if (winner === "hunters" && RULES.carryOverRoles) {
    /* Plus aucun survivant : la prochaine partie sera tirée au hasard. */
    for (const id of Object.keys(game.roles)) game.roles[id] = "waiting";
  }
  /* Survivants vainqueurs : les rôles sont conservés (voir startMatch). */
  events.push({ type: "end", winner, reason, leg: completedLegs });
}

/* ------------------------------------------------------------------ *
 * Étape principale
 * ------------------------------------------------------------------ */

/**
 * Avance la partie d'un tick.
 *
 * @param game   état muté en place
 * @param ctx    { now, players: string[], positions: {id: [x,y,z]}, random }
 * @returns      liste d'événements à appliquer par la couche api
 */
export function step(game, ctx) {
  const events = [];
  syncRoles(game, ctx.players);
  if (game.phase === "intermission") stepIntermission(game, ctx, events);
  else stepRunning(game, ctx, events);
  return events;
}

function stepIntermission(game, ctx, events) {
  const { now, players } = ctx;
  if (now >= game.intermissionEndsAt) {
    if (players.length >= RULES.minPlayers) {
      startMatch(game, ctx, events);
      return;
    }
    if (now >= game.nextWaitingAt) {
      events.push({ type: "waiting", have: players.length, need: RULES.minPlayers });
      game.nextWaitingAt = now + 5_000;
    }
    return;
  }
  /* Compte à rebours des 5 dernières secondes, une annonce par seconde. */
  const remain = game.intermissionEndsAt - now;
  if (remain <= 5_000) {
    const sec = Math.ceil(remain / 1_000);
    if (sec >= 1 && sec !== game.lastCountdownSec) {
      game.lastCountdownSec = sec;
      events.push({ type: "countdown", sec });
    }
  }
}

function stepRunning(game, ctx, events) {
  const { now, players, positions } = ctx;

  /* Les survivants d'abord : sans aucun, la partie est terminée. */
  const runners = players.filter((id) => game.roles[id] === "runner");
  if (runners.length === 0) {
    endMatch(game, "hunters", "converted", now, events);
    return;
  }
  /* Trop peu de joueurs : on arrête, les survivants restants gagnent. */
  if (players.length < RULES.minPlayers) {
    endMatch(game, "runners", "abandoned", now, events);
    return;
  }

  /* 0. Murs : un chasseur qui dépasse est rappelé dans l'arène. */
  const hunters = players.filter((id) => game.roles[id] === "hunter");
  for (const id of hunters) {
    const pos = positions[id];
    if (!pos) continue;
    if (pos[2] < ARENA.hunterZMin || pos[2] > ARENA.hunterZMax) {
      const clamped = Math.min(ARENA.hunterZMax, Math.max(ARENA.hunterZMin, pos[2]));
      events.push({ type: "confine", id, pos: [pos[0], pos[1], clamped] });
    }
  }

  /* 1. Touchers : distance 3D, mais UNIQUEMENT dans le champ entre les
   * murs — derrière un mur, un survivant n'est jamais touchable. */
  const radiusSq = RULES.tagRadius * RULES.tagRadius;
  const caught = [];
  const alreadyCaught = new Set();
  for (const hunterId of hunters) {
    const hunterPos = positions[hunterId];
    if (!hunterPos || !inField(hunterPos)) continue;
    for (const runnerId of runners) {
      if (alreadyCaught.has(runnerId)) continue;
      const runnerPos = positions[runnerId];
      if (!runnerPos || !inField(runnerPos)) continue;
      if (distanceSq(hunterPos, runnerPos) <= radiusSq) {
        alreadyCaught.add(runnerId);
        caught.push({ runnerId, hunterId });
        break; // un seul toucher suffit par tick et par survivant
      }
    }
  }
  for (const hit of caught) {
    game.roles[hit.runnerId] = "hunter";
    delete game.sides[hit.runnerId];
    delete game.crossed[hit.runnerId];
    events.push({ type: "caught", runnerId: hit.runnerId, hunterId: hit.hunterId });
  }

  /* Un dernier survivant touché dans ce tick : victoire des chasseurs. */
  const survivors = players.filter((id) => game.roles[id] === "runner");
  if (survivors.length === 0) {
    endMatch(game, "hunters", "converted", now, events);
    return;
  }

  /* 2. Traversées : le côté observé change -> la ligne est franchie. */
  const axis = ARENA.axis;
  const line = targetLine(game);
  for (const id of survivors) {
    const pos = positions[id];
    if (!pos) continue; // joueur en cours de chargement : on le reprendra
    const side = sideOf(pos, axis, line);
    if (game.sides[id] === undefined) {
      game.sides[id] = side; // première observation post-téléport
    } else if (!game.crossed[id] && side !== game.sides[id]) {
      game.sides[id] = side;
      game.crossed[id] = true;
    }
  }

  /* Tous les survivants ont traversé : ligne suivante. */
  const allCrossed = survivors.every((id) => game.crossed[id]);
  if (allCrossed) {
    game.leg += 1;
    if (game.leg >= RULES.crossingsToWin) {
      endMatch(game, "runners", "crossed", now, events);
      return;
    }
    game.targetIsB = !game.targetIsB;
    game.sides = {};
    game.crossed = {};
    /* Les survivants sont déjà à l'endroit où ils viennent d'arriver : on
     * enregistre leur côté par rapport à la NOUVELLE ligne tout de suite,
     * pour ne jamais confondre leur position actuelle avec un franchissement. */
    const newLine = targetLine(game);
    for (const id of survivors) {
      const pos = positions[id];
      if (pos) game.sides[id] = sideOf(pos, ARENA.axis, newLine);
    }
    events.push({ type: "legDone", leg: game.leg });
    return;
  }

  /* 3. Garde-fou anti-blocage. */
  if (now - game.startedAt >= RULES.timeLimitMs) {
    endMatch(game, "runners", "time", now, events);
  }
}
