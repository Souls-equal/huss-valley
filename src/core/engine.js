/* Moteur de partie — pur, sans aucun appel à `api`.
 *
 * Une partie est une suite de traversées (« legs ») :
 *
 *   intermission (30 s au spawn)
 *     -> départ : 1 chasseur au hasard, tous les autres survivants
 *     -> les survivants doivent atteindre l'autre ligne ; un toucher
 *        À DISTANCE ou le clic du chasseur à portée convertit le
 *        survivant (tous les dégâts entre joueurs sont bloqués au
 *        callback ; le dash rend invincible à la capture pendant 0,5 s)
 *     -> quand TOUS les survivants ont traversé : repositionnement sur la
 *        ligne du côté d'arrivée, nouvelle manche dans l'autre sens, les
 *        chasseurs (y compris les fraîchement attrapés) se re-lignent
 *     -> la partie ne s'arrête QUE quand tous les survivants sont
 *        capturés (victoire des chasseurs) — pas de temps limite, pas de
 *        victoire par traversées
 *     -> tp au spawn, 30 s, nouvelle partie (tirage au hasard)
 *
 * L'arène vient du contexte (`ctx.arena`) : chaque map a sa géométrie et
 * le vote des joueurs change l'arène d'une partie à l'autre (voir
 * `src/game/maps.js`).
 *
 * Toute la logique de décision est ici : `step()` observe un instantané du
 * monde (joueurs + positions + arène) et renvoie une liste d'événements que
 * la couche `src/game/` transforme en téléports, messages, score et HUD.
 * Les tests unitaires pilotent exactement cette fonction.
 */

import { RULES, SCORE } from "../config.js";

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
 * l'écartement voulu est de `spacing`, réduit automatiquement si la ligne
 * est trop courte pour tout accueillir.
 */
export function spreadOnLine(line, count, spacing = 2) {
  const out = [];
  if (count <= 0) return out;
  const x1 = Math.min(line.x1, line.x2);
  const x2 = Math.max(line.x1, line.x2);
  const mid = (x1 + x2) / 2;
  if (count === 1) {
    out.push([mid, line.y, line.z]);
    return out;
  }
  const step = Math.min(spacing, (x2 - x1) / (count - 1));
  const start = mid - (step * (count - 1)) / 2;
  for (let i = 0; i < count; i++) out.push([start + i * step, line.y, line.z]);
  return out;
}

/** Ligne cible de la traversée en cours. */
export function targetLine(game, arena) {
  return game.targetIsB ? arena.lineB : arena.lineA;
}

/** Ligne de départ de la manche courante (le côté d'où les survivants
 * repartent) : l'inverse de la ligne cible. Sert au mur traversable
 * du chasseur, qui inverse à chaque manche. */
export function startLine(game, arena) {
  return game.targetIsB ? arena.lineA : arena.lineB;
}

/**
 * Classement final : d'abord les traversées accomplies, puis les
 * attrapages, dans l'ordre des joueurs en cas d'égalité (tri stable).
 * Chaque rang touche `SCORE.ranking[i]`, les suivants `SCORE.participation`.
 */
export function computeStandings(game, players) {
  const list = players.filter(
    (id) => game.roles[id] === "hunter" || game.roles[id] === "runner",
  );
  list.sort(
    (a, b) =>
      (game.crossings[b] || 0) - (game.crossings[a] || 0) ||
      (game.catches[b] || 0) - (game.catches[a] || 0),
  );
  return list.map((id, i) => ({
    id,
    rank: i + 1,
    points: i < SCORE.ranking.length ? SCORE.ranking[i] : SCORE.participation,
    crossings: game.crossings[id] || 0,
    catches: game.catches[id] || 0,
  }));
}

/** État initial : intermission de `intermissionMs` à partir de `now`. */
export function createGame(now) {
  return {
    phase: "intermission",
    intermissionEndsAt: now + RULES.intermissionMs,
    lastCountdownSec: 0,
    nextWaitingAt: now + RULES.intermissionMs,
    roles: {}, // id -> "hunter" | "runner" | "waiting"
    leg: 0, // traversées déjà accomplies par l'équipe
    targetIsB: true, // première traversée : nord -> sud
    sides: {}, // id -> dernier côté observé par rapport à la ligne cible
    crossed: {}, // id -> vrai une fois la traversée en cours accomplie
    crossings: {}, // id -> traversées accomplies par ce joueur
    catches: {}, // id -> attrapages faits par ce chasseur
    startedAt: 0,
    arena: null, // arène de la partie en cours (figée au départ)

    /* Choix Hero / Chicken entre deux manches (voir stepRunning) :
     *   null                        -> pas de choix en cours
     *   { phase: "freeze", endsAt } -> tout le monde est immobilisé (2 s)
     *   { phase: "awaiting", forId, answerEndsAt } -> un survivant tiré
     *        au hasard a la page du choix ouverte (timeout -> chicken)
     *   { phase: "hero", heroId, endsAt } -> traversée solitaire en cours
     */
    choice: null,
    /* Réponse posée par le shop (`match.onChoiceBought`), consommée au
     * tick suivant : "hero" | "chicken" | null. */
    choiceAnswer: null,
    /* Esquive des survivants (`match.onPlayerClick`) : horodatage de
     * fin de recharge par joueur (id -> timestamp). */
    dashAt: {},
    /* Juste après un dash : fin de l'invincibilité à la capture
     * (id -> timestamp) — le toucher l'ignore tant que non écoulée. */
    dashInvincibleUntil: {},
    /* Sauvegarde déjà notifiée pour la fenêtre d'invincibilité
     * courante (id -> timestamp notifié) : un seul message « Huss
     * protected you! » par dash, le chasseur pouvant rester collé. */
    savedNotified: {},
    /* Dernier survivant tiré pour le choix Hero / Chicken : on ne reprend
     * jamais deux fois de suite la même personne (tant qu'il y en a
     * d'autres). */
    lastChoiceId: null,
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
    if (players.indexOf(id) === -1) {
      delete game.roles[id];
      delete game.crossings[id];
      delete game.catches[id];
    }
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
  const arena = ctx.arena;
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
  game.arena = arena; // l'arène ne change qu'au prochain départ
  game.leg = 0;
  game.targetIsB = true;
  game.sides = {};
  game.crossed = {};
  game.crossings = {};
  game.catches = {};

  const runners = ids.filter((id) => game.roles[id] === "runner");

  /* Chacun a sa place : centré sur sa ligne, écarté de ses voisins. */
  const placements = {};
  const hunterSpots = spreadOnLine(arena.lines.hunters, hunters.length, arena.spreadSpacing);
  hunters.forEach((id, i) => {
    placements[id] = hunterSpots[i];
  });
  const runnerSpots = spreadOnLine(arena.lines.runnersStart, runners.length, arena.spreadSpacing);
  runners.forEach((id, i) => {
    placements[id] = runnerSpots[i];
  });

  /* Côtés pré-observés depuis les placements : une traversée se détecte
   * au premier tick suivant, sans tick d'observation. */
  const firstLine = targetLine(game, arena);
  for (const id of runners) {
    game.sides[id] = sideOf(placements[id], arena.axis, firstLine);
  }

  /* Entre deux manches (y compris avant la première) : tout le monde
   * est gelé 2 s, puis un survivant reçoit le choix Hero / Chicken. */
  game.choiceAnswer = null;
  game.choice = { phase: "freeze", endsAt: ctx.now + RULES.choiceDelayMs };

  events.push({ type: "start", hunters: hunters.slice(), runners, placements });
}

/* ------------------------------------------------------------------ *
 * Fin de partie
 * ------------------------------------------------------------------ */

function endMatch(game, winner, reason, now, events, players) {
  /* Le classement est calculé AVANT le remise à zéro des rôles. */
  const standings = computeStandings(game, players);
  const completedLegs = game.leg;
  game.phase = "intermission";
  game.intermissionEndsAt = now + RULES.intermissionMs;
  game.nextWaitingAt = game.intermissionEndsAt;
  game.lastCountdownSec = 0;
  game.leg = 0;
  game.sides = {};
  game.crossed = {};
  game.choice = null;
  game.choiceAnswer = null;
  if (winner === "hunters" && RULES.carryOverRoles) {
    /* Plus aucun survivant : la prochaine partie sera tirée au hasard. */
    for (const id of Object.keys(game.roles)) game.roles[id] = "waiting";
  }
  /* Survivants vainqueurs : les rôles sont conservés (voir startMatch). */
  events.push({ type: "end", winner, reason, leg: completedLegs, standings });
}

/* ------------------------------------------------------------------ *
 * Étape principale
 * ------------------------------------------------------------------ */

/** Re-place les chasseurs sur leur ligne : anti-camp quand le pack est
 * délivré à la fin d'une tentative hero (passage, timeout, capture). */
function repositionHunters(game, players, arena) {
  const hunterIds = players.filter((id) => game.roles[id] === "hunter");
  const spots = spreadOnLine(arena.lines.hunters, hunterIds.length, arena.spreadSpacing);
  const reposition = {};
  hunterIds.forEach((id, i) => {
    reposition[id] = spots[i];
  });
  return reposition;
}

/**
 * Avance la partie d'un tick.
 *
 * @param game   état muté en place
 * @param ctx    { now, players, positions, random, arena, hits }
 *               `hits` : coups portés [{ from, to }] — canal gardé par
 *               le moteur, mais le jeu n'en envoie plus (tous les
 *               dégâts entre joueurs renvoient "preventDamage")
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

/** Un survivant invincible vient d'échapper à une prise (touch ou
 * clic) : événement `saved`, envoyé une seule fois par fenêtre
 * d'invincibilité (le chasseur peut rester collé plusieurs ticks). */
function notifySaved(game, ctx, events, runnerId) {
  const until = game.dashInvincibleUntil[runnerId] || 0;
  if (game.savedNotified[runnerId] === until) return;
  game.savedNotified[runnerId] = until;
  events.push({ type: "saved", runnerId });
}

function stepRunning(game, ctx, events) {
  const { now, players, positions, arena } = ctx;

  /* Les survivants d'abord : sans aucun, tous sont capturés -> fin. */
  let runners = players.filter((id) => game.roles[id] === "runner");
  if (runners.length === 0) {
    endMatch(game, "hunters", "converted", now, events, players);
    return;
  }

  /* Plus aucun chasseur en jeu : un survivant prend le relais sur-le-champ
   * (la partie ne s'arrête que si plus aucun survivant ne reste). */
  let hunters = players.filter((id) => game.roles[id] === "hunter");
  if (hunters.length === 0) {
    const chosen = runners[Math.floor(ctx.random() * runners.length)];
    game.roles[chosen] = "hunter";
    delete game.sides[chosen];
    delete game.crossed[chosen];
    events.push({ type: "promoted", id: chosen });
    hunters = [chosen];
    runners = runners.filter((id) => id !== chosen);
    if (runners.length === 0) {
      endMatch(game, "hunters", "converted", now, events, players);
      return;
    }
  }

  /* Choix Hero / Chicken entre deux manches : gel (freeze) → tirage du
   * survivant (`choicePrompt`) → réponse du shop ou timeout → course.
   * Un hero traverse seul pour un bonus ; Chicken = course normale. */
  if (game.choice) {
    const choice = game.choice;
    if (choice.phase === "freeze") {
      if (now >= choice.endsAt) {
        const pool = players.filter((id) => game.roles[id] === "runner");
        if (pool.length === 0) {
          game.choice = null;
        } else {
          /* Jamais deux fois de suite la même personne tant qu'il en
           * reste d'autres : le tirage reste au hasard, mais sans
           * répétition immédiate qui donne l'impression de favoris. */
          let candidates = pool;
          if (pool.length > 1 && game.lastChoiceId) {
            const rest = pool.filter((id) => id !== game.lastChoiceId);
            if (rest.length > 0) candidates = rest;
          }
          const picked = candidates[Math.floor(ctx.random() * candidates.length)];
          game.lastChoiceId = picked;
          game.choice = {
            phase: "awaiting",
            forId: picked,
            answerEndsAt: now + RULES.choiceAnswerMs,
          };
          events.push({ type: "choicePrompt", id: picked });
        }
      }
    } else if (choice.phase === "awaiting") {
      const answer = game.choiceAnswer;
      const chooserGone =
        players.indexOf(choice.forId) === -1 || game.roles[choice.forId] !== "runner";
      if (answer === "hero" || answer === "chicken") {
        game.choiceAnswer = null;
        if (answer === "hero") {
          game.choice = { phase: "hero", heroId: choice.forId, endsAt: now + RULES.heroAttemptMs };
          events.push({ type: "choiceMade", id: choice.forId, mode: "hero", reason: "picked" });
        } else {
          game.choice = null;
          events.push({ type: "choiceMade", id: choice.forId, mode: "chicken", reason: "picked" });
        }
      } else if (chooserGone) {
        game.choiceAnswer = null;
        game.choice = null;
        events.push({ type: "choiceMade", id: choice.forId, mode: "chicken", reason: "gone" });
      } else if (now >= choice.answerEndsAt) {
        game.choiceAnswer = null;
        game.choice = null;
        events.push({ type: "choiceMade", id: choice.forId, mode: "chicken", reason: "timeout" });
      }
    } else if (choice.phase === "hero") {
      const heroGone =
        players.indexOf(choice.heroId) === -1 || game.roles[choice.heroId] !== "runner";
      if (heroGone) {
        game.choice = null;
        events.push({
          type: "heroEnd",
          id: choice.heroId,
          reason: "gone",
          huntersReposition: repositionHunters(game, players, arena),
        });
      } else if (now >= choice.endsAt) {
        game.choice = null;
        events.push({
          type: "heroEnd",
          id: choice.heroId,
          reason: "timeout",
          huntersReposition: repositionHunters(game, players, arena),
        });
      }
    }
  }

  /* Gel : tant que le choix n'est pas résolu, personne ne se convertit
   * ni ne franchit (la couche api épine les positions à chaque tick). */
  if (game.choice && (game.choice.phase === "freeze" || game.choice.phase === "awaiting")) {
    return events;
  }
  /* Traversée solitaire en cours : seul le hero est compté (et seul il
   * peut être attrapé) — les autres survivants attendent. */
  let heroId = game.choice && game.choice.phase === "hero" ? game.choice.heroId : null;

  /* 1. Touchers : distance 3D, mais UNIQUEMENT tant que ni le chasseur ni
   * le survivant n'a passé la ligne cible. Passé la ligne (zone
   * d'arrivée) : sécurité totale. Avant (terrain + zone de départ) :
   * les chasseurs y entrent et y attaquent — le mur ne protège pas de
   * part et d'autre tant qu'on ne l'a pas franchi. */
  const axis = arena.axis;
  const line = targetLine(game, arena);
  const goalSide = game.targetIsB ? -1 : 1; // côté au-delà de la ligne cible
  const pastGoal = (pos) => sideOf(pos, axis, line) === goalSide;
  const radiusSq = RULES.tagRadius * RULES.tagRadius;
  const caught = [];
  const alreadyCaught = new Set();

  /* 1a. Clics-attaques du chasseur (ctx.hits, file alimentée par
   * match.onPlayerClick) : la cible est déjà à portée — le moteur
   * applique les règles de zone, le hero seul pendant la tentative,
   * l'invincibilité après dash, et un seul attrapage par tick. Tous
   * les dégâts entre joueurs restent bloqués au callback. */
  for (const hit of ctx.hits || []) {
    const attackerId = hit.from;
    const targetId = hit.to;
    if (game.roles[attackerId] !== "hunter") continue;
    if (game.roles[targetId] !== "runner") continue;
    if (heroId && targetId !== heroId) continue; // pendant la tentative : le hero seul
    if (alreadyCaught.has(targetId)) continue;
    const attackerPos = positions[attackerId];
    const targetPos = positions[targetId];
    if (!attackerPos || !targetPos) continue; // chargement en cours
    if (pastGoal(attackerPos) || pastGoal(targetPos)) continue;
    /* Invincible après un dash (0,5 s) : la prise échoue, mais le
     * survivant est prévenu (une fois par fenêtre). */
    if ((game.dashInvincibleUntil[targetId] || 0) > ctx.now) {
      notifySaved(game, ctx, events, targetId);
      continue;
    }
    alreadyCaught.add(targetId);
    caught.push({ runnerId: targetId, hunterId: attackerId });
  }

  /* 1b. Toucher par distance. */
  for (const hunterId of hunters) {
    const hunterPos = positions[hunterId];
    if (!hunterPos || pastGoal(hunterPos)) continue;
    for (const runnerId of runners) {
      if (heroId && runnerId !== heroId) continue; // les autres attendent
      if (alreadyCaught.has(runnerId)) continue;
      const runnerPos = positions[runnerId];
      if (!runnerPos || pastGoal(runnerPos)) continue;
      if (distanceSq(hunterPos, runnerPos) <= radiusSq) {
        /* Invincible après un dash (0,5 s) : le toucher n'attrape
         * pas, mais le survivant est prévenu (une fois par fenêtre). */
        if ((game.dashInvincibleUntil[runnerId] || 0) > ctx.now) {
          notifySaved(game, ctx, events, runnerId);
          continue;
        }
        alreadyCaught.add(runnerId);
        caught.push({ runnerId, hunterId });
        break; // un seul toucher suffit par tick et par survivant
      }
    }
  }
  for (const hit of caught) {
    game.roles[hit.runnerId] = "hunter";
    game.catches[hit.hunterId] = (game.catches[hit.hunterId] || 0) + 1;
    delete game.sides[hit.runnerId];
    delete game.crossed[hit.runnerId];
    events.push({ type: "caught", runnerId: hit.runnerId, hunterId: hit.hunterId });
  }
  /* Le hero attrapé met fin à la tentative : les autres sont libérés et
   * terminent la manche normalement (il devient chasseur). */
  if (heroId && caught.length > 0) {
    game.choice = null;
    heroId = null;
    /* Pack délivré : les chasseurs (converti compris) quittent ceux qui
     * attendaient — anti-camp, comme après un passage ou un délai. */
    const reposition = repositionHunters(game, players, arena);
    for (let i = events.length - caught.length; i < events.length; i += 1) {
      events[i].huntersReposition = reposition;
    }
  }

  /* Le dernier survivant touché dans ce tick : tous capturés -> fin. */
  const survivors = players.filter((id) => game.roles[id] === "runner");
  if (survivors.length === 0) {
    endMatch(game, "hunters", "converted", now, events, players);
    return;
  }

  /* 2. Traversées : le côté observé change -> la ligne est franchie.
   * Pendant la tentative hero, seul le hero compte : les autres
   * survivants attendent (positions épinglées par la couche api). */
  const crossingIds = heroId ? [heroId] : survivors;
  let heroCrossed = false;
  for (const id of crossingIds) {
    const pos = positions[id];
    if (!pos) continue; // joueur en cours de chargement : on le reprendra
    const side = sideOf(pos, axis, line);
    if (game.sides[id] === undefined) {
      game.sides[id] = side; // première observation post-téléport
    } else if (!game.crossed[id] && side !== game.sides[id]) {
      game.sides[id] = side;
      game.crossed[id] = true;
      /* La traversée compte pour CE joueur, dès qu'il la fait — même si
       * les autres n'ont pas fini (il peut être attrapé ensuite). */
      game.crossings[id] = (game.crossings[id] || 0) + 1;
      if (heroId && id === heroId) heroCrossed = true;
    }
  }
  /* Le hero a franchi la ligne : bonus direct (couche api) et les
   * autres survivants sont libérés pour terminer la manche. */
  if (heroCrossed) {
    events.push({
      type: "heroCross",
      id: heroId,
      huntersReposition: repositionHunters(game, players, arena),
    });
    game.choice = null;
    heroId = null;
  }

  /* Tous les survivants ont traversé : la manche est terminée. Tout le
   * monde est repositionné — survivants sur la ligne du côté d'où ils
   * viennent, chasseurs (y compris les nouveaux) sur leur ligne — puis
   * nouvelle manche dans l'autre sens. La partie continue : elle ne
   * s'arrête que quand tous sont capturés. */
  const allCrossed = survivors.every((id) => game.crossed[id]);
  if (allCrossed) {
    game.leg += 1;
    const arrivalLine = game.targetIsB
      ? arena.lines.runnersOther // arrivée au sud
      : arena.lines.runnersStart; // arrivée au nord
    const reposition = {};
    const runnerSpots = spreadOnLine(arrivalLine, survivors.length, arena.spreadSpacing);
    survivors.forEach((id, i) => {
      reposition[id] = runnerSpots[i];
    });
    const hunterIds = players.filter((id) => game.roles[id] === "hunter");
    const hunterSpots = spreadOnLine(arena.lines.hunters, hunterIds.length, arena.spreadSpacing);
    hunterIds.forEach((id, i) => {
      reposition[id] = hunterSpots[i];
    });
    game.targetIsB = !game.targetIsB;
    /* Côtés pré-observés depuis les COORDONNÉES de repositionnement (les
     * téléports sont appliqués par la couche api juste après) : le tick
     * suivant part de la bonne base, sans fausse traversée. */
    game.sides = {};
    game.crossed = {};
    const newLine = targetLine(game, arena);
    for (const id of survivors) {
      game.sides[id] = sideOf(reposition[id], axis, newLine);
    }
    events.push({ type: "legDone", leg: game.leg, reposition });
    /* Nouvelle manche : gel de 2 s puis nouveau choix Hero / Chicken. */
    game.choiceAnswer = null;
    game.choice = { phase: "freeze", endsAt: now + RULES.choiceDelayMs };
  }
}
