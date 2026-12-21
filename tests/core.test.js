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

import { ARENA, RULES, SCORE, SPAWN_POS } from "../src/config.js";
import {
  computeStandings,
  createGame,
  distanceSq,
  forceStart,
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
      arena: ARENA,
    },
    overrides || {},
  );
}

/**
 * Résout le choix entre deux manches SANS bouger personne : les positions
 * vides garantissent ni toucher ni traversée pendant le passage
 * (gel 2 s -> prompt -> réponse `mode`, défaut Chicken).
 */
function passChoice(game, now, mode) {
  const players = Object.keys(game.roles);
  step(game, ctx({ now: now + RULES.choiceDelayMs + 50, players, positions: {} }));
  game.choiceAnswer = mode || "chicken";
  step(game, ctx({ now: now + RULES.choiceDelayMs + 100, players, positions: {} }));
}

/** Lance une partie, résout le choix initial et renvoie le `start`. */
function startGame() {
  const game = createGame(T0);
  const events = step(game, ctx({}));
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "start");
  passChoice(game, INTERMISSION_END);
  return { game, start: events[0] };
}

test("geometry helpers", () => {
  assert.equal(sideOf([0, 0, 36], "z", ARENA.lineB), -1);
  assert.equal(sideOf([0, 0, 37], "z", ARENA.lineB), 1);
  assert.equal(sideOf([0, 0, 91], "z", ARENA.lineA), 1);
  assert.equal(distanceSq([0, 0, 0], [3, 4, 0]), 25);
});

/** Joue `count` manches complètes (le survivant court d'un mur à
 * l'autre) et renvoie tous les événements. Les côtés sont pré-observés
 * par le moteur : un seul tick par franchissement. */
function playLegs(game, count) {
  const hunter = HUNTER_MID.slice(); // repositionné au milieu à chaque manche
  let now = INTERMISSION_END + 50;
  const events = [];
  for (let i = 0; i < count; i++) {
    const target = game.targetIsB ? [80.5, 33, 36] : [80.5, 33, 91];
    events.push(...step(game, ctx({ now, positions: { p1: target, p2: hunter } })));
    now += 50;
    if (game.choice) {
      passChoice(game, now); // gel + réponse avant la manche suivante
      now += 50;
    }
  }
  return events;
}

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

test("a landed hit converts the runner even far from the hunter", () => {
  const { game } = startGame(); // p2 chasseur, p1 survivant
  /* 28 blocs les séparent : la distance ne toucherait pas, mais le coup
   * prouve le contact (épée ou main nue) — les règles de zone restent. */
  const events = step(
    game,
    ctx({ now: INTERMISSION_END + 50, hits: [{ from: "p2", to: "p1" }] }),
  );
  const caught = events.filter((e) => e.type === "caught");
  assert.equal(caught.length, 1);
  assert.equal(caught[0].runnerId, "p1");
  assert.equal(caught[0].hunterId, "p2");
  assert.equal(game.catches.p2, 1, "attrapage crédité");
  const end = events.find((e) => e.type === "end");
  assert.ok(end, "dernier survivant converti -> fin");
  assert.equal(end.winner, "hunters");
});

test("a hit never converts the other way around, nor past the line", () => {
  /* Le survivant frappe le chasseur : dégâts portés, aucune conversion. */
  const back = startGame();
  const backEvents = step(
    back.game,
    ctx({ now: INTERMISSION_END + 50, hits: [{ from: "p1", to: "p2" }] }),
  );
  assert.equal(backEvents.filter((e) => e.type === "caught").length, 0);
  assert.equal(back.game.phase, "running");

  /* Survivant déjà passé la ligne cible : zone d'arrivée, intouchable
   * même au corps-à-corps. */
  const safe = startGame();
  const safeEvents = step(
    safe.game,
    ctx({
      now: INTERMISSION_END + 50,
      positions: { p1: [80, 33, 36.5], p2: [80, 33, 64] },
      hits: [{ from: "p2", to: "p1" }],
    }),
  );
  assert.equal(safeEvents.filter((e) => e.type === "caught").length, 0);

  /* Réciproquement : chasseur passé la ligne, le survivant qui court
   * encore est hors de portée. */
  const hunterPast = startGame();
  const hunterEvents = step(
    hunterPast.game,
    ctx({
      now: INTERMISSION_END + 50,
      positions: { p1: [80, 33, 64], p2: [80, 33, 36.5] },
      hits: [{ from: "p2", to: "p1" }],
    }),
  );
  assert.equal(hunterEvents.filter((e) => e.type === "caught").length, 0);
  assert.equal(hunterPast.game.phase, "running");
});

test("a hit and a touch in the same tick count as one catch", () => {
  const { game } = startGame();
  /* Collés à 1 bloc ET coup porté : un seul événement `caught`. */
  const events = step(
    game,
    ctx({
      now: INTERMISSION_END + 50,
      positions: { p1: [80, 33, 65], p2: HUNTER_MID.slice() },
      hits: [{ from: "p2", to: "p1" }],
    }),
  );
  assert.equal(events.filter((e) => e.type === "caught").length, 1);
  assert.equal(game.catches.p2, 1, "crédité une seule fois");
});

test("hits are ignored while the game waits", () => {
  const game = createGame(T0);
  const events = step(
    game,
    ctx({ now: INTERMISSION_END - 6_000, hits: [{ from: "p2", to: "p1" }] }),
  );
  assert.equal(events.filter((e) => e.type === "caught").length, 0);
  assert.equal(game.phase, "intermission");
});

test("the leg starts frozen: no catch, no crossing until the choice resolves", () => {
  const game = createGame(T0);
  const startEvents = step(game, ctx({}));
  assert.equal(startEvents[0].type, "start");
  assert.ok(game.choice && game.choice.phase === "freeze", "gel immédiat au départ");

  /* Chasseur collé au survivant + coup porté : pendant le gel, rien. */
  const frozen = step(
    game,
    ctx({
      now: INTERMISSION_END + 50,
      positions: { p1: [80, 33, 65], p2: [80, 33, 64] },
      hits: [{ from: "p2", to: "p1" }],
    }),
  );
  assert.equal(frozen.length, 0, "aucun événement pendant le gel");
  assert.equal(frozen.filter((e) => e.type === "caught").length, 0);

  /* Même une traversée immédiate est ignorée. */
  const crossing = step(
    game,
    ctx({ now: INTERMISSION_END + 100, positions: { p1: [80.5, 33, 36], p2: HUNTER_MID.slice() } }),
  );
  assert.equal(crossing.filter((e) => e.type === "legDone").length, 0);

  /* Fin du gel (2 s) : le survivant tiré au hasard reçoit le choix. */
  const prompt = step(game, ctx({ now: INTERMISSION_END + RULES.choiceDelayMs + 50 }));
  const choicePrompt = prompt.find((e) => e.type === "choicePrompt");
  assert.ok(choicePrompt, "le choix est proposé");
  assert.equal(choicePrompt.id, "p1"); // random 0.5 -> p2 chasseur
  assert.equal(game.choice.phase, "awaiting");

  /* Réponse Chicken (posée par le shop) : la partie tourne. */
  game.choiceAnswer = "chicken";
  const made = step(game, ctx({ now: INTERMISSION_END + RULES.choiceDelayMs + 100 }));
  assert.ok(made.find((e) => e.type === "choiceMade" && e.mode === "chicken"));
  assert.equal(game.choice, null);

  /* Libéré : le toucher redevient possible. */
  const run = step(
    game,
    ctx({
      now: INTERMISSION_END + RULES.choiceDelayMs + 150,
      positions: { p1: [80, 33, 65], p2: [80, 33, 64] },
    }),
  );
  assert.equal(run.filter((e) => e.type === "caught").length, 1);
});

test("timeout: nobody answers and the pack runs together", () => {
  const game = createGame(T0);
  step(game, ctx({}));
  step(game, ctx({ now: INTERMISSION_END + RULES.choiceDelayMs + 50 })); // prompt
  assert.equal(game.choice.phase, "awaiting");
  const events = step(
    game,
    ctx({ now: INTERMISSION_END + RULES.choiceDelayMs + RULES.choiceAnswerMs + 100 }),
  );
  const made = events.find((e) => e.type === "choiceMade");
  assert.ok(made, "le timeout tranche");
  assert.equal(made.mode, "chicken");
  assert.equal(made.reason, "timeout");
  assert.equal(game.choice, null);
});

test("hero mode: only the hero can be caught and only he crosses", () => {
  const game = createGame(T0);
  const players = ["p1", "p2", "p3"];
  const positions = { p1: [80, 33, 64], p2: [79.5, 33, 92.5], p3: [80.5, 33, 92.5] };
  const startEvents = step(
    game,
    ctx({ players, positions, now: INTERMISSION_END, random: () => 0.1 }),
  );
  assert.deepEqual(startEvents[0].hunters, ["p1"]); // floor(0.1 x 3) = 0

  step(
    game,
    ctx({ players, positions, now: INTERMISSION_END + RULES.choiceDelayMs + 50, random: () => 0.1 }),
  );
  assert.equal(game.choice.forId, "p2"); // floor(0.1 x 2) = 0 -> premier survivant
  game.choiceAnswer = "hero";
  const made = step(
    game,
    ctx({ players, positions, now: INTERMISSION_END + RULES.choiceDelayMs + 100, random: () => 0.1 }),
  );
  assert.ok(made.find((e) => e.type === "choiceMade" && e.mode === "hero"));
  assert.equal(game.choice.phase, "hero");

  /* Le chasseur colle à l'autre survivant (le hero est loin) :
   * personne d'autre n'est touchable pendant la tentative. */
  const beside = step(
    game,
    ctx({
      players,
      positions: { p1: [81.5, 33, 92.5], p2: [70, 33, 92.5], p3: [81.5, 33, 92.5] },
      now: INTERMISSION_END + RULES.choiceDelayMs + 150,
    }),
  );
  assert.equal(beside.filter((e) => e.type === "caught").length, 0);

  /* Le chasseur colle au hero : conversion + fin de la tentative. */
  const caught = step(
    game,
    ctx({
      players,
      positions: { p1: [70, 33, 92.5], p2: [70, 33, 92.5], p3: [81.5, 33, 92.5] },
      now: INTERMISSION_END + RULES.choiceDelayMs + 200,
    }),
  );
  assert.equal(caught.filter((e) => e.type === "caught").length, 1);
  assert.equal(game.roles.p2, "hunter");
  assert.equal(game.choice, null, "tentative terminée");

  /* p3 est libéré : sa traversée compte, la manche se termine. */
  const released = step(
    game,
    ctx({
      players,
      positions: { p1: [80, 33, 64], p2: [80, 33, 64], p3: [80.5, 33, 36] },
      now: INTERMISSION_END + RULES.choiceDelayMs + 250,
    }),
  );
  assert.equal(released.filter((e) => e.type === "legDone").length, 1);
});

test("hero crosses alone: bonus event, then the others count again", () => {
  const game = createGame(T0);
  const players = ["p1", "p2", "p3"];
  const positions = { p1: [80, 33, 64], p2: [79.5, 33, 92.5], p3: [80.5, 33, 92.5] };
  const pass = (now) =>
    step(game, ctx({ players, positions, now, random: () => 0.1 }));
  pass(INTERMISSION_END);
  pass(INTERMISSION_END + RULES.choiceDelayMs + 50);
  game.choiceAnswer = "hero";
  pass(INTERMISSION_END + RULES.choiceDelayMs + 100);

  /* Le hero franchit la ligne : événement de bonus, tentative close. */
  const cross = step(
    game,
    ctx({
      players,
      positions: { p1: [80, 33, 64], p2: [79.5, 33, 36], p3: [80.5, 33, 92.5] },
      now: INTERMISSION_END + RULES.choiceDelayMs + 150,
    }),
  );
  const heroCross = cross.find((e) => e.type === "heroCross");
  assert.ok(heroCross, "traversée du hero signalée");
  assert.equal(heroCross.id, "p2");
  assert.equal(game.choice, null);
  assert.equal(cross.filter((e) => e.type === "legDone").length, 0, "p3 attend encore");
  assert.equal(game.crossings.p2, 1, "traversée créditée au hero");

  /* p3 traverse à son tour : la manche est complète. */
  const done = step(
    game,
    ctx({
      players,
      positions: { p1: [80, 33, 64], p2: [79.5, 33, 36], p3: [80.5, 33, 36] },
      now: INTERMISSION_END + RULES.choiceDelayMs + 200,
    }),
  );
  assert.equal(done.filter((e) => e.type === "legDone").length, 1);
});

test("no tag through a wall: past the line the survivor is safe", () => {
  const { game } = startGame();
  /* Le survivant est à 1.6 bloc du chasseur, mais DÉJÀ passé la ligne
   * cible (mur sud) : zone d'arrivée, intouchable. */
  const positions = {
    p1: [80, 33, 36.9],
    p2: [80, 33, 38.5],
  };
  const events = step(game, ctx({ now: INTERMISSION_END + 50, positions }));
  assert.equal(events.filter((e) => e.type === "caught").length, 0);
  assert.equal(game.phase, "running");
});

test("hunters may enter the start zone and tag runners there", () => {
  const { game } = startGame();
  /* Rien ne confine plus le chasseur : il entre dans la zone de départ
   * (au-delà du mur nord) et y attaque — les survivants y sont relâchés
   * sans protection. */
  const roam = step(
    game,
    ctx({ now: INTERMISSION_END + 50, positions: { p1: [80.5, 33, 92.5], p2: [80, 33, 95] } }),
  );
  assert.equal(roam.filter((e) => e.type === "confine").length, 0, "plus de confinement");
  assert.equal(roam.filter((e) => e.type === "caught").length, 0, "trop loin pour l'instant");

  const close = step(
    game,
    ctx({ now: INTERMISSION_END + 100, positions: { p1: [80.5, 33, 92.5], p2: [80.5, 33, 92] } }),
  );
  assert.equal(close.filter((e) => e.type === "caught").length, 1, "touché en zone de départ");
});

test("no tag across the target line: past it, nobody reaches anyone", () => {
  const { game } = startGame();
  /* Chasseur passé la ligne (collé au mur sud, en zone d'arrivée) à
   * 1 bloc d'un survivant qui court encore : le mur reste une barrière. */
  const events = step(
    game,
    ctx({ now: INTERMISSION_END + 50, positions: { p1: [80, 33, 38.5], p2: [80, 33, 36.5] } }),
  );
  assert.equal(events.filter((e) => e.type === "caught").length, 0);

  /* Réciproquement : survivant déjà passé la ligne, chasseur de
   * l'autre côté du mur, à 1 bloc — toujours rien. */
  const events2 = step(
    game,
    ctx({ now: INTERMISSION_END + 100, positions: { p1: [80, 33, 36.5], p2: [80, 33, 37.5] } }),
  );
  assert.equal(events2.filter((e) => e.type === "caught").length, 0);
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
  passChoice(game, INTERMISSION_END);
  /* On re-tire les rôles pour fabriquer 3 chasseurs. */
  for (const id of ["h1", "h2", "h3"]) game.roles[id] = "hunter";
  game.roles.r1 = "runner";
  const events = step(game, ctx({ players, positions, now: INTERMISSION_END + 50 }));
  assert.equal(events.filter((e) => e.type === "caught").length, 1);
});

test("a completed crossing repositions everyone for the next round", () => {
  const { game } = startGame();
  const hunter = HUNTER_MID.slice();

  /* Il franchit le mur sud (z < 37) : manche terminée. */
  const after1 = step(game, ctx({ now: INTERMISSION_END + 50, positions: { p1: [80.5, 33, 36], p2: hunter } }));
  assert.equal(after1.filter((e) => e.type === "legDone").length, 1);
  assert.equal(game.leg, 1);
  assert.equal(game.targetIsB, false); // on repart vers le mur nord
  assert.equal(game.crossings.p1, 1, "traversée créditée");

  /* Repositionnement : survivant SUR la ligne du côté d'arrivée (sud),
   * chasseur sur sa ligne — le tout appliqué par la couche api. */
  const leg1 = after1.find((e) => e.type === "legDone");
  assert.deepEqual(leg1.reposition.p1, [80, 33, 35.5]);
  assert.deepEqual(leg1.reposition.p2, [80, 33, 64]);

  /* Gel + choix Hero/Chicken avant de rejouer. */
  passChoice(game, INTERMISSION_END + 50);

  /* Manche 2 : le retour au nord, depuis la ligne sud. */
  const after2 = step(
    game,
    ctx({ now: INTERMISSION_END + 100, positions: { p1: leg1.reposition.p1, p2: leg1.reposition.p2 } }),
  );
  assert.equal(after2.filter((e) => e.type === "legDone").length, 0, "tick de re-observation");

  const after3 = step(game, ctx({ now: INTERMISSION_END + 150, positions: { p1: [80.5, 33, 91], p2: hunter } }));
  const leg2 = after3.find((e) => e.type === "legDone");
  assert.ok(leg2, "retour au nord compté");
  assert.equal(game.leg, 2);
  assert.equal(game.targetIsB, true);
  assert.equal(game.crossings.p1, 2);
  assert.deepEqual(leg2.reposition.p1, [80.5, 33, 92.5]);
  assert.equal(game.phase, "running", "la partie continue");
});

test("crossings never end the match: it goes on until all are caught", () => {
  const { game } = startGame();
  const events = playLegs(game, 5);
  assert.equal(game.leg, 5, "cinq manches jouées");
  assert.equal(game.crossings.p1, 5);
  assert.equal(events.filter((e) => e.type === "end").length, 0, "aucune fin par traversée");
  assert.equal(game.phase, "running");
});

test("everyone captured: the match ends and the next one redraws roles", () => {
  const { game } = startGame();
  assert.equal(game.roles.p2, "hunter");

  /* Le dernier survivant est touché : victoire des chasseurs. */
  const events = step(
    game,
    ctx({ now: INTERMISSION_END + 50, positions: { p1: [80, 33, 65], p2: HUNTER_MID } }),
  );
  const end = events.find((e) => e.type === "end");
  assert.ok(end, "tous capturés -> fin");
  assert.equal(end.winner, "hunters");
  assert.equal(end.reason, "converted");
  assert.equal(game.phase, "intermission");
  for (const id of Object.keys(game.roles)) assert.equal(game.roles[id], "waiting");

  /* Nouvelle partie : tirage au hasard complet (random 0.5 -> p2). */
  const restart = step(game, ctx({ now: game.intermissionEndsAt }));
  assert.equal(restart[0].type, "start");
  assert.deepEqual(restart[0].hunters, ["p2"]);
  assert.equal(restart[0].runners.length, 1);
});

test("a player who joins mid-match waits; a leaving hunter is replaced", () => {
  const { game } = startGame(); // random 0.5 sur [p1,p2,p3] -> p2 chasseur
  const players = ["p1", "p2", "p3"];
  const now = INTERMISSION_END + 50;
  const positions = {
    p1: RUNNER_NORTH,
    p2: HUNTER_MID,
    p3: [70, 33, 92.5], // loin de p1 : le relais ne doit pas toucher
  };

  /* Arrivée en cours de partie : en attente, sans toucher aux rôles. */
  step(game, ctx({ now, players, positions }));
  assert.equal(game.roles.p3, "waiting");
  assert.equal(game.roles.p1, "runner");
  assert.equal(game.roles.p2, "hunter");

  /* On fabrique un deuxième survivant déjà en jeu (p3 était arrivé en
   * attente) pour observer le relais sans fin immédiate. */
  game.roles.p3 = "runner";

  /* Le chasseur quitte : un survivant prend le relais sur-le-champ, la
   * partie continue — elle ne s'arrête que si plus aucun survivant
   * ne reste. */
  const events = step(
    game,
    ctx({ now: now + 50, players: ["p1", "p3"], positions }),
  );
  const promoted = events.find((e) => e.type === "promoted");
  assert.ok(promoted, "un survivant doit remplacer le chasseur parti");
  assert.ok(promoted.id === "p1" || promoted.id === "p3");
  assert.equal(game.roles[promoted.id], "hunter");
  const stillRunner = promoted.id === "p1" ? "p3" : "p1";
  assert.equal(game.roles[stillRunner], "runner");
  assert.equal(events.filter((e) => e.type === "end").length, 0, "la partie continue");
  assert.equal("p2" in game.roles, false, "le parti est oublié");
});

test("the last runner alone is promoted, then the match ends", () => {
  const { game } = startGame(); // p2 chasseur, p1 survivant ; p2 part
  const events = step(
    game,
    ctx({ now: INTERMISSION_END + 50, players: ["p1"], positions: { p1: RUNNER_NORTH } }),
  );
  const promoted = events.find((e) => e.type === "promoted");
  assert.ok(promoted, "relais du dernier survivant");
  assert.equal(promoted.id, "p1");
  const end = events.find((e) => e.type === "end");
  assert.ok(end, "personne à courir -> tous capturés");
  assert.equal(end.winner, "hunters");
});

test("standings: crossings first, then catches, ties keep player order", () => {
  const game = createGame(T0);
  game.roles = { a: "runner", b: "hunter", c: "runner", d: "runner", e: "waiting" };
  game.crossings = { a: 3, c: 1, d: 1 };
  game.catches = { b: 2, d: 1 };

  /* a (3 traversées) d'abord ; d (1 traversée, 1 attrapage) devant c
   * (1 traversée, 0) ; b (0 traversée, 2 attrapages) dernier : les
   * traversées priment toujours. `e` (en attente) est exclu. */
  const standings = computeStandings(game, ["a", "b", "c", "d", "e"]);
  assert.deepEqual(
    standings.map((s) => s.id),
    ["a", "d", "c", "b"],
  );
  assert.deepEqual(
    standings.map((s) => s.rank),
    [1, 2, 3, 4],
  );
  assert.deepEqual(
    standings.map((s) => s.points),
    [SCORE.ranking[0], SCORE.ranking[1], SCORE.ranking[2], SCORE.participation],
  );
  assert.equal(standings[0].crossings, 3);
  assert.equal(standings[1].catches, 1);

  /* Égalité parfaite : l'ordre des joueurs est conservé (tri stable). */
  const tie = computeStandings({ ...game, crossings: {}, catches: {} }, ["c", "d"]);
  assert.deepEqual(tie.map((s) => s.id), ["c", "d"]);
});

test("crossings and catches are counted, and the end event carries the standings", () => {
  const { game } = startGame();
  playLegs(game, 2);
  assert.equal(game.crossings.p1, 2, "deux traversées créditées");
  assert.ok(!game.crossings.p2, "le chasseur ne traverse pas");
  assert.ok(!game.catches.p2, "aucun attrapage pour l'instant");

  /* La partie ne finit pas au bout de N traversées : on attrape le
   * dernier survivant pour la terminer. */
  const events = step(
    game,
    ctx({ now: INTERMISSION_END + 500, positions: { p1: [80, 33, 65], p2: HUNTER_MID } }),
  );
  const end = events.find((e) => e.type === "end");
  assert.ok(end, "tous capturés -> fin");
  assert.equal(game.catches.p2, 1);

  /* L'événement `end` porte le classement complet, calculé avant la
   * remise à zéro des rôles : d'abord les traversées, puis les
   * attrapages. */
  assert.equal(end.standings.length, 2);
  const [first, second] = end.standings;
  assert.equal(first.id, "p1");
  assert.equal(first.rank, 1);
  assert.equal(first.crossings, 2);
  assert.equal(first.catches, 0);
  assert.equal(first.points, SCORE.ranking[0]);
  assert.equal(second.id, "p2");
  assert.equal(second.rank, 2);
  assert.equal(second.catches, 1);
  assert.equal(second.points, SCORE.ranking[1]);
});

test("a catch is credited to the hunter who made it", () => {
  const { game } = startGame();
  const positions = {
    p1: [80, 33, 65],
    p2: HUNTER_MID.slice(),
  };
  const events = step(game, ctx({ now: INTERMISSION_END + 50, positions }));
  assert.equal(events.filter((e) => e.type === "caught").length, 1);
  assert.equal(game.catches.p2, 1);
  assert.equal(game.catches.p1, undefined, "le survivant converti n'a rien attrapé");
});
