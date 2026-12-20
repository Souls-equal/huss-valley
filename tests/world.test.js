/*
 * Tests de bout en bout du bundle réel.
 *
 * `world-code/worldCode.js` est chargé dans un contexte `vm` avec une fausse
 * `api` : c'est exactement le fichier qui sera collé dans Bloxd, exécuté avec
 * une vraie boucle de ticks. Ce test attrape ce que les tests unitaires ne
 * peuvent pas voir — une fonction d'API mal appelée, un callback qui lève,
 * un état qui ne se réinitialise pas — sans avoir à ouvrir le jeu.
 *
 * Limite assumée : la physique est simulée (un joueur ne bouge que si le
 * test le déplace).
 */

import test from "node:test";
import assert from "node:assert/strict";

import { ARENA, SPAWN_POS } from "../src/config.js";
import { createWorld, flatten } from "./support/harness.js";

const EMOJI = /\p{Extended_Pictographic}/u;

/** 15 s d'intermission + une marge : la partie a démarré à coup sûr. */
const THROUGH_INTERMISSION = 310;

/* Places par défaut (1 survivant, 1 chasseur) : centres des lignes. */
const RUNNER_NORTH = [80.5, 33, 92.5];
const HUNTER_MID = [80, 33, 64];

function readyWorld(playerIds) {
  const world = createWorld();
  for (const id of playerIds) {
    world.addPlayer(id, id.toUpperCase(), SPAWN_POS);
    world.callbacks.onPlayerJoin(id);
  }
  return world;
}

test("the bundle loads and defines the expected callbacks", () => {
  const world = createWorld();
  for (const name of ["tick", "onPlayerJoin", "playerCommand"]) {
    assert.equal(typeof world.callbacks[name], "function", "missing callback: " + name);
  }
});

test("joining always teleports to the lobby spawn", () => {
  const world = createWorld();
  world.addPlayer("p1", "P1", [5, 60, 5]); // n'importe où ailleurs
  world.callbacks.onPlayerJoin("p1");
  assert.deepEqual(world.player("p1").pos, SPAWN_POS);
});

test("one player alone: the game waits and says so", () => {
  const world = readyWorld(["p1"]);
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /Waiting for players: 1\/2/);
  assert.doesNotMatch(world.chat(), /The hunt begins/);

  /* Le deuxième joueur arrive : la partie part au tick suivant. */
  world.addPlayer("p2", "P2", SPAWN_POS);
  world.callbacks.onPlayerJoin("p2");
  world.tick(2);
  assert.match(world.chat(), /The hunt begins/);
});

test("match start: countdown, teleports, roles and HUD", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);

  /* Compte à rebours puis départ. */
  assert.match(world.chat(), /Match starts in 5/);
  assert.match(world.chat(), /Match starts in 1/);
  assert.match(world.chat(), /The hunt begins/);

  /* random() = 0.5 -> p2 chasseur (milieu), p1 survivant (ligne nord). */
  assert.deepEqual(world.player("p1").pos, RUNNER_NORTH);
  assert.deepEqual(world.player("p2").pos, HUNTER_MID);
  assert.match(world.lastMessageTo("p1"), /You are a RUNNER/);
  assert.match(world.lastMessageTo("p2"), /You are a HUNTER/);

  /* Nametags et panneau HUD. */
  assert.equal(world.nametag("p1").subtitle[0].str, "RUNNER");
  assert.equal(world.nametag("p2").subtitle[0].str, "HUNTER");
  assert.match(flatten(world.hud("p1")), /RUNNER/);
  assert.match(flatten(world.hud("p1")), /Crossing 1 of 3/);

  /* Le survivant voit la flèche vers l'autre côté (le mur sud). */
  const arrow = world.arrow("p1");
  assert.ok(arrow, "le survivant doit avoir une flèche");
  /* Le tableau vient du contexte `vm` : on le copie dans ce realm. */
  assert.deepEqual([...arrow.position], [...ARENA.arrowB]);
  assert.equal(arrow.text, "FINISH");
});

test("players are spread on their lines, centred and apart", () => {
  const world = readyWorld(["p1", "p2", "p3", "p4"]);
  world.tick(THROUGH_INTERMISSION);

  /* random() = 0.5 sur 4 joueurs -> p3 chasseur ; les trois autres,
   * survivants, écartés de 2 blocs et centrés sur la ligne nord. */
  assert.deepEqual(world.player("p3").pos, HUNTER_MID);
  const runners = [world.player("p1").pos, world.player("p2").pos, world.player("p4").pos];
  assert.deepEqual(
    runners.map((p) => p[0]).sort((a, b) => a - b),
    [78.5, 80.5, 82.5],
  );
  for (const pos of runners) {
    assert.equal(pos[1], 33);
    assert.equal(pos[2], 92.5);
  }
});

test("three crossings win the match for the runners", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);

  world.movePlayer("p1", [80.5, 33, 36]); // derrière le mur sud
  world.tick(2);
  assert.match(world.chat(), /Crossing 1 complete/);
  assert.match(world.chat(), /Run back to the start/);
  assert.equal(world.arrow("p1").text, "START");

  world.movePlayer("p1", [80.5, 33, 91]); // derrière le mur nord
  world.tick(2);
  assert.match(world.chat(), /Crossing 2 complete/);
  assert.equal(world.arrow("p1").text, "FINISH");

  world.movePlayer("p1", [80.5, 33, 36]);
  world.tick(2);
  assert.match(world.chat(), /The Runners win/);
  assert.match(world.chat(), /3 crossings completed/);

  /* Tout le monde est renvoyé au spawn, le HUD est vidé. */
  assert.deepEqual(world.player("p1").pos, SPAWN_POS);
  assert.deepEqual(world.player("p2").pos, SPAWN_POS);
  assert.equal(world.hud("p1"), null);
  assert.equal(world.arrow("p1"), null);
});

test("a touch converts the runner immediately and ends the match", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);

  world.movePlayer("p1", [80, 33, 65]); // dans la poche du chasseur
  world.tick(2);

  assert.match(world.chat(), /P1 was caught and is now a Hunter/);
  assert.match(world.lastMessageTo("p1"), /You were caught/);
  assert.match(world.chat(), /The Hunters win/);
  /* La partie est finie : les rôles sont remis à zéro pour la suite. */
  assert.equal(world.nametag("p1").subtitle[0].str, "WAITING");
  assert.deepEqual(world.player("p1").pos, SPAWN_POS);
  assert.deepEqual(world.player("p2").pos, SPAWN_POS);

  /* Nouvelle partie après 15 s : rôles tirés à nouveau, téléports refaits. */
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /The hunt begins/);
  assert.deepEqual(world.player("p1").pos, RUNNER_NORTH);
  assert.deepEqual(world.player("p2").pos, HUNTER_MID);
});

test("no tag through a wall: behind is always safe", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);

  /* Le survivant se plaque derrière le mur sud, à 1.6 bloc du chasseur
   * qui patrouille de l'autre côté : intouchable. */
  world.movePlayer("p1", [80, 33, 36.9]);
  world.movePlayer("p2", [80, 33, 38.5]);
  world.tick(5);
  assert.doesNotMatch(world.chat(), /was caught/);
  assert.equal(world.nametag("p1").subtitle[0].str, "RUNNER");
});

test("a hunter past a wall is pulled back into the arena", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);

  world.movePlayer("p2", [80, 33, 95]); // derrière le mur nord
  world.tick(2);
  assert.equal(world.player("p2").pos[2], ARENA.hunterZMax);
  assert.equal(world.player("p2").pos[0], 80);

  world.movePlayer("p2", [80, 33, 10]); // derrière le mur sud
  world.tick(2);
  assert.equal(world.player("p2").pos[2], ARENA.hunterZMin);
});

test("a player joining mid-match waits at the spawn", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);

  world.addPlayer("p3", "P3", [5, 60, 5]);
  world.callbacks.onPlayerJoin("p3");
  assert.deepEqual(world.player("p3").pos, SPAWN_POS, "toujours tp au spawn en rejoignant");
  assert.match(world.lastMessageTo("p3"), /A match is in progress/);

  world.tick(30); // le HUD de l'attente s'affiche à la seconde suivante
  assert.match(flatten(world.hud("p3")), /WAITING/);
  assert.deepEqual(world.player("p3").pos, SPAWN_POS, "l'attente ne doit jamais entrer dans l'arène");
});

test("roles carry over to the next match after a runner win", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);
  /* p2 chasseur : il doit le rester à la partie suivante. */
  world.movePlayer("p1", [80.5, 33, 36]);
  world.tick(2);
  world.movePlayer("p1", [80.5, 33, 91]);
  world.tick(2);
  world.movePlayer("p1", [80.5, 33, 36]);
  world.tick(2);
  assert.match(world.chat(), /The Runners win/);

  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /The hunt begins/);
  assert.deepEqual(world.player("p2").pos, HUNTER_MID, "le chasseur est conservé");
  assert.deepEqual(world.player("p1").pos, RUNNER_NORTH);
  assert.equal(world.lastMessageTo("p2"), "You are a HUNTER - catch every runner!");
});

test("/hv reports the state, /hv start is owner-only", () => {
  const world = readyWorld(["p1", "p2"]);
  world.callbacks.playerCommand("p1", "/hv");
  assert.match(world.lastMessageTo("p1"), /intermission, next match in \d+s/);

  /* Sans propriétaire, n'importe qui peut lancer. */
  world.callbacks.playerCommand("p1", "/hv start");
  world.tick(2);
  assert.match(world.chat(), /The hunt begins/);

  world.callbacks.playerCommand("p1", "/hv");
  assert.match(world.lastMessageTo("p1"), /running, crossing 1\/3/);

  /* Propriétaire défini : seul p2 peut relancer. */
  world.state.ownerDbId = "db-p2";
  world.api.ownerDbId = "db-p2";
  world.callbacks.playerCommand("p1", "/hv start");
  assert.match(world.lastMessageTo("p1"), /Only the world owner/);
  world.callbacks.playerCommand("p2", "/hv start");
  assert.match(world.lastMessageTo("p2"), /Starting as soon as enough players/);
});

test("no emoji anywhere, and every name tag is strict StyledText", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);
  world.movePlayer("p1", [80, 33, 65]);
  world.tick(2);

  /* Zéro emoji dans les messages. */
  for (const message of world.state.messages) {
    assert.ok(!EMOJI.test(message.text), "emoji in message: " + message.text);
  }

  /* `nameTagInfo` : content et subtitle sont des tableaux de { str }. */
  for (const [entityId, setting, value] of world.state.entitySettings) {
    if (setting !== "nameTagInfo") continue;
    for (const key of ["content", "subtitle"]) {
      const list = value[key];
      assert.ok(Array.isArray(list), entityId + ": " + key + " must be an array");
      for (const part of list) {
        assert.equal(typeof part.str, "string", entityId + ": " + key + " parts need a string str");
        assert.equal(part.icon, undefined, entityId + ": " + key + " must not carry an icon");
      }
    }
    assert.deepEqual({ ...value.healthbar }, { display: "never" });
  }

  /* Panneau HUD sans emoji non plus. */
  for (const [playerId] of world.state.clientOptions) {
    const hud = flatten(world.hud(playerId));
    assert.ok(!EMOJI.test(hud), "emoji in HUD: " + hud);
  }
});

test("the whole loop runs without a single error log", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);
  /* Confinement du chasseur en cours de partie. */
  world.movePlayer("p2", [80, 33, 95]);
  world.tick(2);
  assert.equal(world.player("p2").pos[2], ARENA.hunterZMax);
  world.movePlayer("p2", HUNTER_MID);
  world.tick(1);
  /* Trois traversées -> victoire des survivants -> nouvelle partie. */
  world.movePlayer("p1", [80.5, 33, 36]);
  world.tick(5);
  world.movePlayer("p1", [80.5, 33, 91]);
  world.tick(5);
  world.movePlayer("p1", [80.5, 33, 36]);
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /The Runners win/);
  assert.match(world.chat(), /The hunt begins/);
  /* Conversion -> victoire des chasseurs. */
  world.movePlayer("p1", [80, 33, 65]);
  world.tick(5);
  assert.match(world.chat(), /The Hunters win/);
  assert.deepEqual(world.state.logs, [], "aucune erreur journalisée");
});
