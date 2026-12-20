/*
 * Tests du moteur pur (`src/core/engine.js`) — aucun appel à `api`.
 *
 * Le moteur reçoit un instantané (joueurs + positions + horloge) et renvoie
 * des événements : c'est toute la logique du jeu, vérifiée ici sans Bloxd.
 *
 * Géométrie (coordonnées du propriétaire) :
 *   mur sud z=37, mur nord z=90, champ = [37, 90]
 *   survivants au départ : ligne nord z=92.5 ; chasseurs : milieu z=64
 */

import test from "node:test";
import assert from "node:assert/strict";

import { ARENA, RULES, SPAWN_POS } from "../src/config.js";
import {
  createGame,
  distanceSq,
  forceStart,
  inField,
  pickHunters,
  sideOf,
  spreadOnLine,
  step,
} from "../src/core/engine.js";

const T0 = 1_000_000;
const INTERMISSION_END = T0 + RULES.intermissionMs;

/* Places par défaut : centre de la ligne des survivants (x = 80.5) et
 * centre de la ligne des chasseurs (x = 80). */
const RUNNER_NORTH = [80.5, 33, 92.5];
const HUNTER_MID = [80, 33, 64];

/** Instantané commode : deux joueurs, positions par défaut. */
function ctx(overrides) {
  return Object.assign(
    {
      now: INTERMISSION_END,
      players: ["p1", "p2"],
      positions: { p1: RUNNER_NORTH.slice(), p2: HUNTER_MID.slice() },
      random: () => 0.5,
    },
    overrides || {},
  );
}

/** Lance une partie et renvoie le premier événement `start`. */
function startGame() {
  const game = createGame(T0);
  const events = step(game, ctx({}));
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "start");
  return { game, start: events[0] };
}

test("geometry helpers", () => {
  assert.equal(sideOf([0, 0, 36], "z", ARENA.lineB), -1);
  assert.equal(sideOf([0, 0, 37], "z", ARENA.lineB), 1);
  assert.equal(sideOf([0, 0, 91], "z", ARENA.lineA), 1);
  assert.equal(distanceSq([0, 0, 0], [3, 4, 0]), 25);
  assert.ok(inField([80, 33, 64]));
  assert.ok(!inField([80, 33, 36]), "derrière le mur sud");
  assert.ok(!inField([80, 33, 91]), "derrière le mur nord");
});

test("spreadOnLine centres players without overlapping them", () => {
  const line = ARENA.lines.runnersStart; // x 66.5 -> 94.5, longueur 28

  /* Un seul joueur : au centre exact. */
  assert.deepEqual(spreadOnLine(line, 1), [[80.5, 33, 92.5]]);

  /* Trois joueurs : centrés, écartés de 2 blocs. */
  const three = spreadOnLine(line, 3);
  assert.deepEqual(three, [
    [78.5, 33, 92.5],
    [80.5, 33, 92.5],
    [82.5, 33, 92.5],
  ]);

  /* Beaucoup de joueurs : l'écartement se réduit mais la ligne reste
   * centrée et dans les bornes. */
  const many = spreadOnLine(line, 30);
  assert.equal(many.length, 30);
  assert.ok(many[0][0] >= 66.5 - 0.001, "jamais avant le début de la ligne");
  assert.ok(many[29][0] <= 94.5 + 0.001, "jamais après la fin de la ligne");
  for (let i = 1; i < many.length; i++) {
    assert.ok(many[i][0] - many[i - 1][0] > 0.9, "aucun chevauchement");
  }
  const mid = (many[0][0] + many[29][0]) / 2;
  assert.ok(Math.abs(mid - 80.5) < 0.001, "la bande reste centrée");
});

test("pickHunters leaves at least one survivor", () => {
  const ids = ["a", "b", "c"];
  assert.deepEqual(pickHunters(ids, 1, () => 0.99), ["c"]);
  /* Demander plus de chasseurs que de joueurs ne convertit jamais tout. */
  const all = pickHunters(ids, 5, () => 0);
  assert.ok(all.length <= 2, "toujours au moins un survivant");
});

test("no start before the intermission ends", () => {
  const game = createGame(T0);
  const events = step(game, ctx({ now: INTERMISSION_END - 6_000 }));
  assert.equal(events.length, 0);
  assert.equal(game.phase, "intermission");
});

test("countdown announces the last five seconds once each", () => {
  const game = createGame(T0);
  const seen = [];
  for (let now = INTERMISSION_END - 5_000; now < INTERMISSION_END; now += 250) {
    for (const event of step(game, ctx({ now }))) {
      if (event.type === "countdown") seen.push(event.sec);
    }
  }
  assert.deepEqual(seen, [5, 4, 3, 2, 1]);
});

test("not enough players: waiting message, no start", () => {
  const game = createGame(T0);
  const events = step(game, ctx({ players: ["p1"], positions: { p1: SPAWN_POS } }));
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "waiting");
  assert.equal(game.phase, "intermission");
});

test("start: one hunter at random, everyone else a runner, everyone placed", () => {
  const { game, start } = startGame();
  assert.equal(game.phase, "running");
  assert.equal(game.leg, 0);
  assert.equal(game.targetIsB, true);
  /* random() = 0.5 sur ["p1","p2"] -> le second joueur devient chasseur. */
  assert.deepEqual(start.hunters, ["p2"]);
  assert.deepEqual(start.runners, ["p1"]);
  assert.equal(game.roles.p1, "runner");
  assert.equal(game.roles.p2, "hunter");
  /* Placements : survivant au centre de la ligne nord, chasseur au milieu. */
  assert.deepEqual(start.placements.p1, [80.5, 33, 92.5]);
  assert.deepEqual(start.placements.p2, [80, 33, 64]);
});

test("forceStart skips the remaining intermission", () => {
  const game = createGame(T0);
  forceStart(game, T0 + 1_000);
  const events = step(game, ctx({ now: T0 + 1_000 }));
  assert.equal(events[0].type, "start");
});

test("a touch inside the radius converts the runner", () => {
  const { game } = startGame();
  const positions = {
    p1: [80, 33, 65], // dans la poche du chasseur (2.2 blocs)
    p2: HUNTER_MID.slice(),
  };
  const events = step(game, ctx({ now: INTERMISSION_END + 50, positions }));
  const caught = events.filter((e) => e.type === "caught");
  assert.equal(caught.length, 1);
  assert.equal(caught[0].runnerId, "p1");
  assert.equal(caught[0].hunterId, "p2");
  /* Conversion immédiate (l'événement `caught` le prouve) : la partie
   * s'arrête faute de survivant et les rôles sont remis à zéro. */
  assert.equal(game.roles.p1, "waiting");
  const end = events.find((e) => e.type === "end");
  assert.ok(end, "la partie doit se terminer");
  assert.equal(end.winner, "hunters");
  assert.equal(end.reason, "converted");
  assert.equal(game.phase, "intermission");
});

test("outside the radius nothing happens", () => {
  const { game } = startGame();
  const positions = {
    p1: [80, 33, 70], // 6 blocs du chasseur
    p2: HUNTER_MID.slice(),
  };
  const events = step(game, ctx({ now: INTERMISSION_END + 50, positions }));
  assert.equal(events.filter((e) => e.type === "caught").length, 0);
  assert.equal(game.phase, "running");
});

test("no tag through a wall: behind is always safe", () => {
  const { game } = startGame();
  /* Le survivant est à 1.6 bloc du chasseur, mais de l'AUTRE CÔTÉ du mur
   * sud : le toucher ne doit pas compter. */
  const positions = {
    p1: [80, 33, 36.9],
    p2: [80, 33, 38.5],
  };
  const events = step(game, ctx({ now: INTERMISSION_END + 50, positions }));
  assert.equal(events.filter((e) => e.type === "caught").length, 0);
  assert.equal(game.phase, "running");
});

test("a hunter outside the field cannot tag either", () => {
  const { game } = startGame();
  const positions = {
    p1: [80, 33, 89.5], // dans le champ
    p2: [80, 33, 91], // derrière le mur nord (sera rappelé)
  };
  const events = step(game, ctx({ now: INTERMISSION_END + 50, positions }));
  assert.equal(events.filter((e) => e.type === "caught").length, 0);
  const confine = events.find((e) => e.type === "confine");
  assert.ok(confine, "le chasseur doit être rappelé dans l'arène");
  assert.deepEqual(confine.pos, [80, 33, 89.5]);
});

test("hunters are confined between the walls", () => {
  const { game } = startGame();
  let events = step(
    game,
    ctx({ now: INTERMISSION_END + 50, positions: { p1: RUNNER_NORTH, p2: [80, 33, 95] } }),
  );
  let confine = events.find((e) => e.type === "confine");
  assert.ok(confine);
  assert.equal(confine.pos[2], ARENA.hunterZMax);

  events = step(
    game,
    ctx({ now: INTERMISSION_END + 100, positions: { p1: RUNNER_NORTH, p2: [80, 33, 12] } }),
  );
  confine = events.find((e) => e.type === "confine");
  assert.ok(confine);
  assert.equal(confine.pos[2], ARENA.hunterZMin);

  /* Dans les bornes : pas de rappel. */
  events = step(
    game,
    ctx({ now: INTERMISSION_END + 150, positions: { p1: RUNNER_NORTH, p2: HUNTER_MID } }),
  );
  assert.equal(events.filter((e) => e.type === "confine").length, 0);
});

test("one hunter cannot catch the same runner twice in a tick", () => {
  const game = createGame(T0);
  /* Trois chasseurs autour d'un seul survivant : un seul événement. */
  const players = ["r1", "h1", "h2", "h3"];
  const positions = {
    r1: [80, 33, 64],
    h1: [80, 33, 64],
    h2: [81, 33, 64],
    h3: [79, 33, 64],
  };
  const startEvents = step(game, ctx({ players, positions, now: INTERMISSION_END }));
  assert.equal(startEvents[0].type, "start");
  /* On re-tire les rôles pour fabriquer 3 chasseurs. */
  for (const id of ["h1", "h2", "h3"]) game.roles[id] = "hunter";
  game.roles.r1 = "runner";
  const events = step(game, ctx({ players, positions, now: INTERMISSION_END + 50 }));
  assert.equal(events.filter((e) => e.type === "caught").length, 1);
});

test("crossing behind a wall completes a leg, then the target flips", () => {
  const { game } = startGame();
  const hunter = HUNTER_MID.slice();

  /* Premier tick : le côté du survivant est observé (post-téléport). */
  step(game, ctx({ now: INTERMISSION_END + 50, positions: { p1: RUNNER_NORTH, p2: hunter } }));
  assert.equal(game.leg, 0);

  /* Il franchit le mur sud (z < 37). */
  const after1 = step(game, ctx({ now: INTERMISSION_END + 100, positions: { p1: [80.5, 33, 36], p2: hunter } }));
  assert.equal(after1.filter((e) => e.type === "legDone").length, 1);
  assert.equal(game.leg, 1);
  assert.equal(game.targetIsB, false); // on repart vers le mur nord

  /* Puis il franchit le mur nord (z > 90). */
  step(game, ctx({ now: INTERMISSION_END + 150, positions: { p1: [80.5, 33, 36], p2: hunter } }));
  const after2 = step(game, ctx({ now: INTERMISSION_END + 200, positions: { p1: [80.5, 33, 91], p2: hunter } }));
  assert.equal(after2.filter((e) => e.type === "legDone").length, 1);
  assert.equal(game.leg, 2);
  assert.equal(game.targetIsB, true);
});

test("runners win after the configured number of crossings", () => {
  const { game } = startGame();
  const hunter = HUNTER_MID.slice();
  let now = INTERMISSION_END + 50;
  const stepAt = (pos) => {
    const events = step(game, ctx({ now, positions: { p1: pos, p2: hunter } }));
    now += 50;
    return events;
  };
  stepAt(RUNNER_NORTH); // observation
  let end = null;
  for (const pos of [
    [80.5, 33, 36],
    [80.5, 33, 91],
    [80.5, 33, 36],
  ]) {
    for (const event of stepAt(pos)) if (event.type === "end") end = event;
  }
  assert.ok(end, "les survivants doivent gagner après " + RULES.crossingsToWin + " traversées");
  assert.equal(end.winner, "runners");
  assert.equal(end.reason, "crossed");
  assert.equal(game.phase, "intermission");
});

test("time limit: the remaining runners win", () => {
  const { game } = startGame();
  const events = step(
    game,
    ctx({
      now: INTERMISSION_END + RULES.timeLimitMs + 1,
      positions: { p1: RUNNER_NORTH, p2: HUNTER_MID },
    }),
  );
  const end = events.find((e) => e.type === "end");
  assert.ok(end);
  assert.equal(end.winner, "runners");
  assert.equal(end.reason, "time");
});

test("roles carry over after a runner win, reset after a hunter win", () => {
  /* Victoire des survivants : le chasseur reste chasseur. */
  const { game } = startGame();
  assert.equal(game.roles.p2, "hunter");
  const hunter = HUNTER_MID.slice();
  let now = INTERMISSION_END + 50;
  step(game, ctx({ now, positions: { p1: RUNNER_NORTH, p2: hunter } }));
  now += 50;
  for (const pos of [
    [80.5, 33, 36],
    [80.5, 33, 91],
    [80.5, 33, 36],
  ]) {
    step(game, ctx({ now, positions: { p1: pos, p2: hunter } }));
    now += 50;
  }
  assert.equal(game.phase, "intermission");
  assert.equal(game.roles.p2, "hunter", "rôle conservé après victoire des survivants");

  /* Nouvelle partie : mêmes rôles (report), pas de tirage. */
  const restart = step(game, ctx({ now: game.intermissionEndsAt }));
  assert.equal(restart[0].type, "start");
  assert.deepEqual(restart[0].hunters, ["p2"]);

  /* Victoire des chasseurs : tout est tiré à nouveau au hasard. */
  const { game: g2 } = startGame();
  const events = step(
    g2,
    ctx({
      now: INTERMISSION_END + 50,
      positions: { p1: HUNTER_MID, p2: HUNTER_MID },
    }),
  );
  assert.ok(events.find((e) => e.type === "end" && e.winner === "hunters"));
  for (const id of Object.keys(g2.roles)) assert.equal(g2.roles[id], "waiting");
  const restart2 = step(g2, ctx({ now: g2.intermissionEndsAt }));
  assert.equal(restart2[0].type, "start");
  /* random() = 0.5 -> p2 chasseur à nouveau, mais par tirage cette fois. */
  assert.deepEqual(restart2[0].hunters, ["p2"]);
});

test("a player who joins mid-match waits; a player who leaves is forgotten", () => {
  const { game } = startGame();
  const now = INTERMISSION_END + 50;
  const positions = {
    p1: RUNNER_NORTH,
    p2: HUNTER_MID,
    p3: SPAWN_POS,
  };

  /* Arrivée en cours de partie : en attente, sans toucher aux rôles. */
  step(game, ctx({ now, players: ["p1", "p2", "p3"], positions }));
  assert.equal(game.roles.p3, "waiting");
  assert.equal(game.roles.p1, "runner");

  /* Départ du chasseur ET du compagnon : plus assez de joueurs, la
   * partie s'arrête (les survivants restants gagnent). */
  const events = step(game, ctx({ now: now + 50, players: ["p1"], positions }));
  const end = events.find((e) => e.type === "end");
  assert.ok(end);
  assert.equal(end.winner, "runners");
  assert.equal(end.reason, "abandoned");
  assert.equal("p2" in game.roles, false);
  assert.equal("p3" in game.roles, false);
});
