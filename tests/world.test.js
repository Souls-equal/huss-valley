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

import { ARENA, SKINS, SPAWN_POS } from "../src/config.js";
import { createWorld, flatten } from "./support/harness.js";

const EMOJI = /\p{Extended_Pictographic}/u;

/** 30 s d'intermission + le gel de 2 s + la réponse automatique au
 * choix Hero/Chicken + une marge : la partie TOURNE à coup sûr. */
const THROUGH_INTERMISSION = 660;

/** Passe un gel de choix (2 s) + la réponse automatique du banc. */
const THROUGH_CHOICE = 50;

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
  for (const name of [
    "tick",
    "onPlayerJoin",
    "onPlayerLeave",
    "onPlayerBoughtShopItem",
    "onPlayerDamagingOtherPlayer",
    "playerCommand",
  ]) {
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
  assert.match(flatten(world.hud("p1")), /Crossing 1/);
  assert.ok(flatten(world.hud("p1")).includes("\n"), "panneau sur plusieurs lignes");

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

test("each completed crossing repositions everyone and the match goes on", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);

  /* Manche 1 : p1 franchit le mur sud. */
  world.movePlayer("p1", [80.5, 33, 36]);
  world.tick(2);
  assert.match(world.chat(), /Crossing 1 complete/);
  assert.match(world.chat(), /Run back to the start/);
  /* Repositionnés : survivant sur la ligne d'arrivée (sud), chasseur au
   * milieu. */
  assert.deepEqual(world.player("p1").pos, [80, 33, 35.5]);
  assert.deepEqual(world.player("p2").pos, [80, 33, 64]);
  assert.equal(world.arrow("p1").text, "START");

  /* Gel + choix Hero/Chicken avant la manche suivante. */
  world.tick(THROUGH_CHOICE);

  /* Manche 2 : retour au nord. */
  world.movePlayer("p1", [80.5, 33, 91]);
  world.tick(2);
  assert.match(world.chat(), /Crossing 2 complete/);
  assert.deepEqual(world.player("p1").pos, [80.5, 33, 92.5]);
  assert.equal(world.arrow("p1").text, "FINISH");

  world.tick(THROUGH_CHOICE);

  /* Manche 3 : la partie ne se termine PAS au bout de N traversées. */
  world.movePlayer("p1", [80.5, 33, 36]);
  world.tick(2);
  assert.match(world.chat(), /Crossing 3 complete/);
  assert.doesNotMatch(world.chat(), /The Runners win/);
  assert.deepEqual(world.player("p1").pos, [80, 33, 35.5]);
  assert.match(flatten(world.hud("p1")), /RUNNER/, "toujours en partie");
});

test("a touch converts the runner immediately and ends the match", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);

  world.movePlayer("p1", [80, 33, 65]); // dans la poche du chasseur
  world.tick(2);

  assert.match(world.chat(), /P1 was caught and is now a Hunter/);
  assert.match(world.chat(), /You were caught/);
  assert.match(world.chat(), /The Hunters win/);
  /* La partie est finie : les rôles sont remis à zéro pour la suite. */
  assert.equal(world.nametag("p1").subtitle[0].str, "WAITING");
  assert.deepEqual(world.player("p1").pos, SPAWN_POS);
  assert.deepEqual(world.player("p2").pos, SPAWN_POS);

  /* Nouvelle partie après 30 s : rôles tirés à nouveau, téléports refaits. */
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

test("hunters roam free and tag runners in the start zone", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);

  /* Rien ne ramène plus le chasseur : il entre dans la zone de départ. */
  world.movePlayer("p2", [80, 33, 95]);
  world.tick(2);
  assert.equal(world.player("p2").pos[2], 95, "aucun confinement");

  /* Le survivant relâché en zone de départ n'y est pas en sécurité. */
  world.movePlayer("p1", [80.5, 33, 92.5]);
  world.movePlayer("p2", [80.5, 33, 92]);
  world.tick(2);
  assert.match(world.chat(), /P1 was caught/);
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

test("after everyone is captured the next match redraws the roles", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);
  /* p2 chasseur : p1 est pris, victoire des chasseurs. */
  world.movePlayer("p1", [80, 33, 65]);
  world.tick(2);
  assert.match(world.chat(), /The Hunters win/);

  /* Nouvelle partie : tirage au hasard complet (random 0.5 -> p2). */
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /The hunt begins/);
  assert.deepEqual(world.player("p2").pos, HUNTER_MID, "p2 re-chasseur par tirage");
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
  assert.match(world.lastMessageTo("p1"), /The Valley, crossing 1,/);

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
  /* Le chasseur va et vient dans la zone de départ : aucun rappel. */
  world.movePlayer("p2", [80, 33, 95]);
  world.tick(2);
  assert.equal(world.player("p2").pos[2], 95);
  world.movePlayer("p2", HUNTER_MID);
  world.tick(1);
  /* Deux manches avec repositionnements, la partie continue (gel +
   * choix Hero/Chicken passé entre chaque manche). */
  world.movePlayer("p1", [80.5, 33, 36]);
  world.tick(5);
  world.tick(THROUGH_CHOICE);
  world.movePlayer("p1", [80.5, 33, 91]);
  world.tick(5);
  assert.doesNotMatch(world.chat(), /The Runners win/);
  world.tick(THROUGH_CHOICE);
  /* Conversion -> victoire des chasseurs -> nouvelle partie. */
  world.movePlayer("p1", [80, 33, 65]);
  world.tick(5);
  assert.match(world.chat(), /The Hunters win/);
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /The hunt begins/);
  world.movePlayer("p1", [80, 33, 65]);
  world.tick(5);
  assert.match(world.chat(), /The Hunters win/);
  assert.deepEqual(world.state.logs, [], "aucune erreur journalisée");
});

/* ------------------------------------------------------------------ *
 * Shop : vote des maps, skins, score, trainees
 * ------------------------------------------------------------------ */

test("the shop lists map votes, skins and weapons for every player", () => {
  const world = readyWorld(["p1", "p2"]);
  const items = world.shopItems("p1");
  const maps = items.filter((i) => i.categoryKey === "hv.mapvote");
  const skins = items.filter((i) => i.categoryKey === "hv.skins");
  const weapons = items.filter((i) => i.categoryKey === "hv.weapons");
  assert.equal(maps.length, 2, "une tuile par map");
  assert.equal(skins.length, 34, "12 nametags + 12 fonds + 10 trainees");
  assert.equal(weapons.length, 57, "toutes les armes sauf fouets, lances et boomerangs");

  /* Effectif PAIRE pour chaque catégorie de skins. */
  assert.equal(SKINS.nametags.length % 2, 0, "nametags en nombre pair");
  assert.equal(SKINS.backgrounds.length % 2, 0, "fonds en nombre pair");
  assert.equal(SKINS.trails.length % 2, 0, "trainees en nombre pair");

  /* Les fouets, les lances et les boomerangs n'y sont pas ; les
   * familles oui. */
  assert.ok(!weapons.some((w) => w.itemKey.indexOf("whip") !== -1), "pas de fouets");
  assert.ok(!weapons.some((w) => w.itemKey.indexOf("spear") !== -1), "pas de lances");
  assert.ok(!weapons.some((w) => w.itemKey.indexOf("boomerang") !== -1), "pas de boomerangs");
  for (const key of ["wp.sword.iron", "wp.sword.knight", "wp.dagger.wood", "wp.club.iron", "wp.mace.geo"]) {
    assert.ok(weapons.some((w) => w.itemKey === key), key + " doit etre en vente");
  }

  /* Catégories configurées avec leur titre. */
  const cats = world.shopCategories();
  assert.ok(cats.some(([key]) => key === "hv.mapvote"));
  assert.ok(cats.some(([key]) => key === "hv.skins"));
  assert.ok(cats.some(([key, options]) => key === "hv.weapons" && options.customTitle === "Weapons"));
  /* La catégorie de choix n'existe qu'en cours de manche. */
  assert.ok(!cats.some(([key]) => key === "hv.choice" || key.indexOf("|hv.choice") !== -1));

  /* Tuile de vote : bouton gratuit, compteur a zero, visible en attente. */
  const dunes = world.shopItem("p1", "hv.mapvote", "map.dunes");
  assert.ok(dunes);
  assert.equal(dunes.hidden, undefined, "visible pendant l'intermission");
  assert.match(flatten(dunes.buyButtonText), /Vote/);
  assert.match(flatten(dunes.description), /0 votes/);
  assert.equal(dunes.cost, undefined, "un vote ne coute rien");

  /* Tuile de skin : prix affiche, jamais de `cost` (debit manuel). */
  const red = world.shopItem("p1", "hv.skins", "nt.red");
  assert.match(flatten(red.description), /30 Score/);
  assert.equal(red.cost, undefined);
  assert.equal(red.isSelected, false);

  /* L'arme par defaut est gratuite, les variantes ont un prix. */
  const wood = world.shopItem("p1", "hv.weapons", "wp.sword.wood");
  assert.match(flatten(wood.description), /Free/);
  assert.match(flatten(wood.buyButtonText), /Get/);
  const iron = world.shopItem("p1", "hv.weapons", "wp.sword.iron");
  assert.match(flatten(iron.description), /30 Score/);
  assert.equal(iron.cost, undefined);
});

test("voting for a map updates every shop and switches the next match", () => {
  const world = readyWorld(["p1", "p2"]);
  world.buy("p1", "hv.mapvote", "map.dunes");
  assert.match(world.lastMessageTo("p1"), /Vote recorded for The Dunes/);

  /* Le compteur monte chez TOUS les joueurs (rendu échelonné : un
   * joueur par tick, voir shop.onTick). */
  world.tick(2);
  assert.match(flatten(world.shopItem("p1", "hv.mapvote", "map.dunes").description), /1 vote/);
  assert.match(flatten(world.shopItem("p2", "hv.mapvote", "map.dunes").description), /1 vote/);

  /* Fin de l'intermission : la partie se joue sur la map gagnante. */
  world.tick(THROUGH_INTERMISSION);
  world.callbacks.playerCommand("p1", "/hv");
  assert.match(world.lastMessageTo("p1"), /The Dunes, crossing 1,/);
});

test("leaving the game clears your vote for the others", () => {
  const world = readyWorld(["p1", "p2"]);
  world.buy("p1", "hv.mapvote", "map.dunes");
  world.tick(2); // rendu échelonné du compteur
  assert.match(flatten(world.shopItem("p2", "hv.mapvote", "map.dunes").description), /1 vote/);
  world.leavePlayer("p1");
  world.tick(2);
  assert.match(flatten(world.shopItem("p2", "hv.mapvote", "map.dunes").description), /0 votes/);
});

test("during a match every shop tile is hidden without exception", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION); // partie en cours

  for (const id of ["p1", "p2"]) {
    const items = world.shopItems(id);
    assert.ok(items.length >= 11, "les tuiles existent toujours");
    for (const item of items) {
      assert.equal(item.hidden, true, id + ": " + item.itemKey + " doit etre cache");
    }
  }

  /* Fin de partie (tous capturés) : tout revient, sans rien oublier. */
  world.movePlayer("p1", [80, 33, 65]);
  world.tick(2);
  assert.match(world.chat(), /The Hunters win/);
  for (const item of world.shopItems("p1")) {
    assert.equal(item.hidden, undefined, item.itemKey + " doit etre visible");
  }
});

test("catches and final ranking pay score, saved in PlayerDb", () => {
  const world = readyWorld(["p1", "p2"]);
  assert.equal(world.currency("p1"), 0);
  assert.equal(world.currency("p2"), 0);

  world.tick(THROUGH_INTERMISSION);
  /* p1 (survivant) se fait prendre : +5 pour p2, victoire des chasseurs. */
  world.movePlayer("p1", [80, 33, 65]);
  world.tick(2);
  assert.match(world.chat(), /The Hunters win/);
  assert.match(world.chat(), /You caught P1 {2}\+5 points/);

  /* Classement : p2 premier (1 attrapage), p1 deuxieme. */
  assert.match(world.chat(), /Place #1 {2}\+50 points/);
  assert.match(world.chat(), /Place #2 {2}\+30 points/);
  assert.equal(world.currency("p2"), 55, "5 d'attrapage + 50 de classement");
  assert.equal(world.currency("p1"), 30, "30 de classement");

  /* Persiste dans PlayerDb (survit a un rechargement du World Code). */
  assert.equal(world.dbValue("p2", "hv.score"), 55);
  assert.equal(world.dbValue("p1", "hv.score"), 30);
});

test("skins: buy with score, equip, and the name takes the colour", () => {
  const world = readyWorld(["p1", "p2"]);

  /* Sans points : refuse, rien n'est achete. */
  world.buy("p1", "hv.skins", "nt.red");
  assert.match(world.lastMessageTo("p1"), /Not enough Score for Red Name/);
  assert.match(flatten(world.shopItem("p1", "hv.skins", "nt.red").description), /not enough/);
  assert.equal(world.currency("p1"), 0);

  /* p1 se fait attraper : 30 points (2e du classement). */
  world.tick(THROUGH_INTERMISSION);
  world.movePlayer("p1", [80, 33, 65]);
  world.tick(2);
  assert.match(world.chat(), /The Hunters win/);
  assert.equal(world.currency("p1"), 30);

  /* Achat + equipement immediat. */
  world.buy("p1", "hv.skins", "nt.red");
  assert.match(world.lastMessageTo("p1"), /Bought and equipped: Red Name/);
  assert.equal(world.currency("p1"), 0);
  const saved = JSON.parse(world.dbValue("p1", "hv.skins"));
  assert.ok(saved.owned.indexOf("nt.red") !== -1);
  assert.equal(saved.nt, "nt.red");

  const tile = world.shopItem("p1", "hv.skins", "nt.red");
  assert.equal(tile.isSelected, true);
  assert.match(flatten(tile.buyButtonText), /Unequip/);
  assert.doesNotMatch(flatten(tile.description), /Price/);

  /* Re-cliquer retire, re-re-cliquer remet. */
  world.buy("p1", "hv.skins", "nt.red");
  assert.match(world.lastMessageTo("p1"), /Removed: Red Name/);
  assert.equal(world.shopItem("p1", "hv.skins", "nt.red").isSelected, false);
  world.buy("p1", "hv.skins", "nt.red");
  assert.match(world.lastMessageTo("p1"), /Equipped: Red Name/);
  assert.equal(world.currency("p1"), 0, "un skin possede ne se re-paie jamais");

  /* Le nom prend la couleur au rendu suivant du nametag (depart). */
  world.tick(THROUGH_INTERMISSION);
  const tag = world.nametag("p1");
  assert.equal(tag.content[0].str, "P1");
  assert.equal(tag.content[0].style.color, "#ff6b6b");
  /* Le sous-titre de role garde sa propre couleur. */
  assert.equal(tag.subtitle[0].style.color, "#55ff88");
});

test("particle trails only emit during matches", () => {
  const world = readyWorld(["p1", "p2"]);

  /* p1 est chasseur (tirage) : il attrape p2 -> 55 points, puis
   * achete la trainee Spark (50). */
  world.setRandom(0.1); // -> p1 chasseur au tirage
  world.tick(THROUGH_INTERMISSION);
  world.movePlayer("p2", [80, 33, 65]); // p1 au milieu, sur sa ligne
  world.tick(2);
  assert.match(world.chat(), /The Hunters win/);
  assert.equal(world.currency("p1"), 55, "5 d'attrapage + 50 de classement");
  world.buy("p1", "hv.skins", "tr.spark");
  assert.match(world.lastMessageTo("p1"), /Bought and equipped: Spark Trail/);
  assert.equal(world.currency("p1"), 5);

  /* Intermission : rien ne part, jamais. */
  world.tick(100);
  assert.equal(world.particleBursts().length, 0, "pas de trainee au spawn");

  /* La partie suivante : les salves partent toutes les 250 ms.
   * (100 ticks d'intermission deja faits sur 600.) */
  world.tick(500);
  assert.match(world.chat(), /The hunt begins/);
  world.tick(12); // 600 ms de partie
  const bursts = world.particleBursts();
  assert.ok(bursts.length >= 2, "trainee pendant la partie, au moins 2 salves");
  assert.equal(bursts[bursts.length - 1].texture, "glint");
  assert.equal(bursts[bursts.length - 1].manualEmitCount, 5);
  /* p2 n'a pas de trainee : une seule salve par intervalle. */
  assert.ok(bursts.length <= 6, "une seule trainee equipee");
});

/* ------------------------------------------------------------------ *
 * Armes des chasseurs, coups portés, fonds de nametag
 * ------------------------------------------------------------------ */

test("hunters hold a free Wood Sword until the match ends, and a bought variant replaces it", () => {
  const world = readyWorld(["p1", "p2"]);
  world.setRandom(0.1); // -> p1 chasseur au tirage
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.lastMessageTo("p1"), /You are a HUNTER/);

  /* L'épée de bois par défaut est donnée au chasseur, jamais au
   * survivant (les `clear` du balayage d'inventaire mis de côté). */
  const armed = (id) =>
    world.inventoryLog(id).filter((e) => e.type === "give").map((e) => e.itemName);
  const withoutSweep = (id) => world.inventoryLog(id).filter((e) => e.type !== "clear");
  assert.equal(armed("p1")[0], "Wood Sword", "épée de bois au départ");
  assert.equal(world.holdsItem("p1", "Wood Sword"), true);
  assert.equal(armed("p2").length, 0, "le survivant n'a rien");

  /* p2 est pris : converti -> armé aussitôt, puis fin de partie ->
   * désarmé avec tout le monde. */
  world.movePlayer("p2", [80, 33, 65]);
  world.tick(2);
  assert.match(world.chat(), /The Hunters win/);
  assert.deepEqual(
    withoutSweep("p2").map((e) => e.type + ":" + e.itemName),
    ["give:Wood Sword", "remove:Wood Sword"],
  );
  assert.equal(world.holdsItem("p1", "Wood Sword"), false);
  assert.equal(world.holdsItem("p2", "Wood Sword"), false);

  /* 55 points (5 d'attrapage + 1er du classement) : p1 achète la
   * variante Iron Sword (30). */
  assert.equal(world.currency("p1"), 55);
  world.buy("p1", "hv.weapons", "wp.sword.iron");
  assert.match(world.lastMessageTo("p1"), /Bought and equipped: Iron Sword/);
  assert.equal(world.currency("p1"), 25);

  /* Partie suivante : la variante achetée remplace l'épée de bois
   * gratuite (jamais redonnée). */
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /The hunt begins/);
  assert.equal(world.holdsItem("p1", "Wood Sword"), false);
  assert.equal(world.holdsItem("p1", "Iron Sword"), true);
  assert.equal(withoutSweep("p2").length, 2, "toujours rien pour p2");
});

test("a bought nametag background colours the name from the next match", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION); // random 0.5 -> p2 chasseur
  assert.equal(world.nametag("p1").backgroundColor, undefined);

  /* p1 se fait prendre : 30 points, le shop se rouvre. */
  world.movePlayer("p1", [80, 33, 65]);
  world.tick(2);
  assert.match(world.chat(), /The Hunters win/);
  assert.equal(world.currency("p1"), 30);

  world.buy("p1", "hv.skins", "bg.midnight");
  assert.match(world.lastMessageTo("p1"), /Bought and equipped: Midnight Background/);
  assert.equal(world.currency("p1"), 0);

  /* Nametag suivant : le fond accompagne le nom, sans exception. */
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /The hunt begins/);
  assert.equal(world.nametag("p1").backgroundColor, "#101426");
  assert.equal(world.nametag("p2").backgroundColor, undefined);
});

test("melee damage is always prevented; only a distance touch converts", () => {
  const world = readyWorld(["p1", "p2"]);

  /* Hors partie comme en partie : le callback renvoie toujours
   * "preventDamage" — aucun coup ne passe. */
  assert.equal(
    world.callbacks.onPlayerDamagingOtherPlayer("p1", "p2", 10, { name: "Fist" }),
    "preventDamage",
  );
  world.tick(1);
  assert.doesNotMatch(world.chat(), /was caught/);

  /* En partie (p1 chasseur) : 28 blocs les séparent — l'épée ne
   * convertit pas, même pour Hunter > Runner. */
  world.setRandom(0.1);
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.lastMessageTo("p1"), /You are a HUNTER/);
  assert.equal(
    world.callbacks.onPlayerDamagingOtherPlayer("p1", "p2", 10, { name: "Wood Sword" }),
    "preventDamage",
  );
  world.tick(1);
  assert.doesNotMatch(world.chat(), /was caught/, "l'épée ne convertit pas");
  assert.equal(world.nametag("p2").subtitle[0].str, "RUNNER");

  /* La capture reste possible : le toucher à distance (2.2 blocs)
   * convertit le survivant sur-le-champ. */
  world.movePlayer("p1", world.player("p2").pos.slice());
  world.tick(1);
  assert.match(world.chat(), /P2 was caught and is now a Hunter/);
  assert.match(world.chat(), /The Hunters win/);
});

test("everyone can be aimed at and hit from the moment they join", () => {
  const world = readyWorld(["p1", "p2"]);
  for (const id of ["p1", "p2"]) {
    assert.deepEqual(world.everyoneSetting(id, "canAttack"), {
      playerId: id,
      setting: "canAttack",
      value: true,
      includeNewJoiners: true,
    });
  }

  /* Un arrivant tardif reçoit le même réglage. */
  world.addPlayer("p3", "P3", SPAWN_POS);
  world.callbacks.onPlayerJoin("p3");
  assert.deepEqual(world.everyoneSetting("p3", "canAttack"), {
    playerId: "p3",
    setting: "canAttack",
    value: true,
    includeNewJoiners: true,
  });
});

/* ------------------------------------------------------------------ *
 * Choix Hero / Chicken entre deux manches
 * ------------------------------------------------------------------ */

test("every leg starts frozen until a runner picks Hero or Chicken", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(600); // départ : p2 chasseur (random 0.5), p1 survivant
  assert.match(world.chat(), /The hunt begins/);

  /* Gel : vitesse à 0 pour tout le monde (chasseur compris) — pas de
   * téléport, les positions ne sont jamais réappliquées. */
  assert.equal(world.speed("p1"), 0, "survivant à l'arrêt");
  assert.equal(world.speed("p2"), 0, "chasseur à l'arrêt aussi");
  world.movePlayer("p1", [70, 33, 64]);
  world.tick(2);
  assert.equal(world.speed("p1"), 0, "toujours à l'arrêt pendant le gel");

  /* 2 s plus tard : le survivant unique reçoit la page du choix. */
  world.tick(THROUGH_CHOICE);
  assert.match(world.chat(), /P1 must choose: Hero or Chicken!/);
  assert.match(world.chat(), /P1 sticks with the pack - Chicken!/);
  assert.equal(world.openedShop("p1").forceCategoryKey, "hv.choice");
  assert.equal(world.shopItem("p1", "hv.choice", "choice.hero"), null, "tuiles supprimées");
  assert.equal(world.shopItem("p1", "hv.choice", "choice.chicken"), null);

  /* Chicken : vitesse remise à la normale, il court où il veut. */
  assert.equal(world.speed("p1"), 1, "remis à la normale après le choix");
  assert.equal(world.speed("p2"), 1, "chasseur remis aussi");
  world.movePlayer("p1", [70, 33, 64]);
  world.tick(1);
  assert.deepEqual(world.player("p1").pos, [70, 33, 64]);
});

test("a player leaving during the freeze does not log a clientOption error", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(600); // départ : tout le monde à l'arrêt (gel)
  assert.equal(world.speed("p1"), 0);

  world.leavePlayer("p1"); // quitte pile pendant le gel
  world.tick(THROUGH_CHOICE); // dégel : on ne touche plus à un joueur parti
  assert.deepEqual(world.state.logs, [], "aucune erreur clientOption");
  assert.equal(world.speed("p1"), 0, "plus jamais touché après son départ");
});

test("the hero crosses alone, earns the bonus, then the pack runs", () => {
  const world = readyWorld(["p1", "p2", "p3"]);
  world.setRandom(0.1); // chasseur p1 ; survivants p2, p3 ; tiré : p2
  world.setAutoChoice("hero");
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /P2 crosses as a HERO - alone, for the bonus!/);
  assert.equal(world.nametag("p1").subtitle[0].str, "HUNTER");
  assert.match(
    flatten(world.middleText("p2")),
    /You chose HERO/,
    "résultat affiché au hero",
  );

  /* Tentative hero : le hero et le chasseur courent (vitesse 1),
   * celui qui attend est à l'arrêt (vitesse 0, sans téléport). */
  assert.equal(world.speed("p2"), 1, "hero libre");
  assert.equal(world.speed("p1"), 1, "chasseur libre");
  assert.equal(world.speed("p3"), 0, "l'attendant à l'arrêt");
  world.movePlayer("p3", [70, 33, 64]);
  world.movePlayer("p1", [70, 33, 70]);
  world.tick(1);
  assert.equal(world.speed("p3"), 0, "toujours à l'arrêt");
  assert.deepEqual(world.player("p1").pos, [70, 33, 70], "le chasseur peut courir");

  /* Le hero franchit la ligne : +25 directs, libération du pack — et
   * le chasseur, qui campait sur l'attendant, repart au milieu. */
  world.movePlayer("p2", [79.5, 33, 36]);
  world.tick(1);
  assert.match(world.chat(), /P2 crossed as a HERO! \+25 Score\./);
  assert.equal(world.currency("p2"), 25);
  assert.equal(world.speed("p3"), 1, "vitesse remise après le hero");
  assert.deepEqual(world.player("p1").pos, [80, 33, 64], "chasseur retp au milieu");

  world.movePlayer("p3", [70, 33, 50]);
  world.tick(1);
  assert.deepEqual(world.player("p3").pos, [70, 33, 50], "libéré après le hero");

  /* Le reste doit traverser : p3 passe, la manche est terminée. */
  world.movePlayer("p3", [80.5, 33, 36]);
  world.tick(1);
  assert.match(world.chat(), /Crossing 1 complete/);
});

test("a caught hero becomes a hunter and the others keep crossing", () => {
  const world = readyWorld(["p1", "p2", "p3"]);
  world.setRandom(0.1); // p1 chasseur ; p2 = hero
  world.setAutoChoice("hero");
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /P2 crosses as a HERO/);

  /* Tentative en cours : l'autre survivant est à l'arrêt. */
  assert.equal(world.speed("p3"), 0, "l'attendant à l'arrêt");

  /* Le chasseur vient camper sur l'attendant, hero à côté. */
  world.movePlayer("p1", [70, 33, 64]);
  world.movePlayer("p3", [71, 33, 64]);
  world.tick(1);

  /* Le chasseur attrape le hero (près de lui). */
  world.movePlayer("p2", [70, 33, 66]);
  world.tick(2);
  assert.match(world.chat(), /P2 was caught and is now a Hunter/);
  assert.doesNotMatch(world.chat(), /The Hunters win/, "p3 court encore");
  assert.equal(world.nametag("p3").subtitle[0].str, "RUNNER");
  assert.equal(world.speed("p3"), 1, "vitesse remise après la conversion");
  /* Libération : le campeur et le converti sont sur la ligne du milieu. */
  assert.deepEqual(world.player("p1").pos, [79, 33, 64], "campeur retp au milieu");
  assert.deepEqual(world.player("p2").pos, [81, 33, 64], "converti sur la ligne");

  /* Les autres sont libérés et terminent la manche normalement. */
  world.movePlayer("p3", [80.5, 33, 36]);
  world.tick(1);
  assert.match(world.chat(), /Crossing 1 complete/);
  assert.equal(world.nametag("p2").subtitle[0].str, "HUNTER");
});

test("a hunter camping the pack is sent back to the middle when the attempt times out", () => {
  const world = readyWorld(["p1", "p2", "p3"]);
  world.setRandom(0.1); // p1 chasseur ; p2 = hero ; p3 attend
  world.setAutoChoice("hero");
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /P2 crosses as a HERO/);

  /* Le chasseur vient camper sur l'attendant. */
  world.movePlayer("p3", [70, 33, 64]);
  world.movePlayer("p1", [70, 33, 65]);
  world.tick(1);

  /* Délai hero dépassé (60 s) : libération + renvoi au milieu. */
  world.tick(1_201);
  assert.match(world.chat(), /took too long - everyone runs!/);
  assert.deepEqual(world.player("p1").pos, [80, 33, 64], "campeur retp au milieu");
  assert.equal(world.speed("p3"), 1, "pack libéré");
});

test("no answer: the pack runs together after the timeout", () => {
  const world = readyWorld(["p1", "p2"]);
  world.setAutoChoice(null);
  world.tick(600); // départ + gel
  world.tick(40); // fin du gel -> prompt
  assert.match(world.chat(), /P1 must choose: Hero or Chicken!/);
  assert.ok(world.shopItem("p1", "hv.choice", "choice.hero"), "tuile Hero ouverte");
  assert.ok(world.shopItem("p1", "hv.choice", "choice.chicken"), "tuile Chicken ouverte");
  assert.equal(world.openedShop("p1").forceCategoryKey, "hv.choice");
  assert.match(
    flatten(world.middleText("p1")),
    /Choose: Hero or Chicken!/,
    "invitation en haut de l'écran",
  );

  /* Sans réponse, la vitesse reste à 0 pendant les 10 s. */
  assert.equal(world.speed("p1"), 0, "à l'arrêt dès le gel");
  world.movePlayer("p1", [70, 33, 64]);
  world.tick(2);
  assert.equal(world.speed("p1"), 0, "figé pendant l'attente");

  world.tick(200); // 10 s sans clic -> Chicken par défaut
  assert.match(world.chat(), /No choice - Chicken! Everyone runs together\./);
  assert.equal(world.shopItem("p1", "hv.choice", "choice.hero"), null);
  assert.equal(world.speed("p1"), 1, "vitesse remise après le timeout");
  assert.equal(world.middleText("p1"), "", "invitation effacée sans clic");

  world.movePlayer("p1", [70, 33, 64]);
  world.tick(1);
  assert.deepEqual(world.player("p1").pos, [70, 33, 64], "libéré après le timeout");
});

/* ------------------------------------------------------------------ *
 * Esquive des survivants (clic -> impulse)
 * ------------------------------------------------------------------ */

test("a runner dashes with the facing impulse, particles and a knee slide", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION); // partie lancée (chicken auto)
  world.setFacing("p1", [1, 0, 0]); // regarde l'est
  const pos = world.player("p1").pos.slice();
  world.click("p1", pos[0], pos[1], pos[2] - 10);

  /* Code du propriétaire : api.applyImpulse(id, dir[0]*22, -10, dir[2]*22). */
  const impulses = world.impulses();
  assert.equal(impulses.length, 1, "une seule impulsion");
  assert.deepEqual(impulses[0], ["p1", 22, -10, 0]);

  /* Son effet de particules, tel quel (z-particle, derrière le joueur). */
  const bursts = world.particleBursts();
  const fx = bursts[bursts.length - 1];
  assert.ok(fx, "un effet de particules");
  assert.equal(fx.texture, "z-particle");
  assert.equal(fx.blendMode, 0);
  assert.equal(fx.hideDist, 60);
  assert.equal(fx.manualEmitCount, 30);
  /* dir1/dir2 : dispersion à l'opposé du regard (back = [-1, 0]). */
  assert.deepEqual(fx.dir1, [-1.35, 0.05, -0.35]);
  assert.deepEqual(fx.dir2, [-0.65, 0.05, 0.35]);
  /* pos1/pos2 : centerX = x + backX * (-2) = x + 2 ; y = pos + 0.7. */
  const y = pos[1] + 0.7;
  assert.deepEqual(fx.pos1, [pos[0] + 2 - 0.35, y - 0.3, pos[2] - 0.35]);
  assert.deepEqual(fx.pos2, [pos[0] + 2 + 0.35, y + 0.3, pos[2] + 0.35]);

  /* Son animation de genou glissé : animateEntity(id, kneeSlide, 0, 1). */
  const anims = world.animations();
  assert.equal(anims.length, 1, "une animation");
  const anim = anims[0];
  assert.equal(anim.id, "p1");
  assert.equal(anim.initialTimeFraction, 0);
  assert.equal(anim.animationSpeed, 1);
  assert.equal(anim.animation.animationDurationMs, 260);
  assert.equal(anim.animation.loop, false);
  const nodes = Object.keys(anim.animation.nodeAnimations);
  for (const node of ["TorsoNode", "HeadMesh", "LegRightMesh", "LegLeftMesh", "ArmRightMesh", "ArmLeftMesh"]) {
    assert.ok(nodes.indexOf(node) !== -1, node + " présent");
  }
  assert.deepEqual(world.state.logs, [], "aucune erreur journalisée");
});

test("the dash recharges after 2 seconds", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION);
  const pos = world.player("p1").pos.slice();
  const target = [pos[0], pos[1], pos[2] - 10];

  world.click("p1", target[0], target[1], target[2]);
  assert.equal(world.impulses().length, 1, "premier dash");
  assert.equal(world.flyingMessages("p1").length, 0, "pas de message au premier dash");

  world.click("p1", target[0], target[1], target[2]);
  assert.equal(world.impulses().length, 1, "immédiatement après : rien");
  /* Pas prêt : le joueur reçoit le message volant du propriétaire,
   * avec les secondes qu'il reste avant la recharge. */
  const notes = world.flyingMessages("p1");
  assert.equal(notes.length, 1, "message envoyé pendant la recharge");
  assert.deepEqual(notes[0].message, [
    { str: "Huss", style: { color: "#E2CE73" } },
    { str: " not ready" },
    { str: " 2s", style: { color: "#E2CE73" } },
  ]);
  assert.equal(notes[0].distanceFromAction, 100);
  assert.equal(notes[0].lifetimeMs, 1000);

  world.tick(39); // 1,95 s
  world.click("p1", target[0], target[1], target[2]);
  assert.equal(world.impulses().length, 1, "toujours en recharge");
  assert.equal(world.flyingMessages("p1").length, 2, "un message par clic en recharge");

  world.tick(1); // 2 s pile
  world.click("p1", target[0], target[1], target[2]);
  assert.equal(world.impulses().length, 2, "rechargé");
  assert.equal(world.flyingMessages("p1").length, 2, "plus de message une fois prêt");
});

test("hunters and frozen runners cannot dash", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(600); // départ + gel du choix
  world.click("p1", 80, 33, 60);
  world.click("p2", 80, 33, 60);
  assert.equal(world.impulses().length, 0, "gel : personne ne dash");

  world.tick(THROUGH_CHOICE); // réponse auto Chicken -> manche en cours
  world.click("p2", 80, 33, 60); // p2 = chasseur
  assert.equal(world.impulses().length, 0, "le chasseur ne dash pas");

  world.click("p1", 80, 33, 60); // p1 = survivant libre
  assert.equal(world.impulses().length, 1, "le survivant dash");
});

test("a dash makes the runner untouchable for half a second", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION); // random 0.5 -> p1 survivant, p2 chasseur

  world.click("p1", world.player("p1").pos[0], world.player("p1").pos[1], world.player("p1").pos[2] - 10);
  assert.equal(world.impulses().length, 1, "dash déclenché");

  /* Le chasseur se plaque sur le survivant pendant l'invincibilité. */
  world.movePlayer("p2", world.player("p1").pos.slice());
  world.tick(2); // 100 ms < 500 ms
  assert.doesNotMatch(world.chat(), /was caught/, "invincible pendant le dash");
  assert.equal(world.nametag("p1").subtitle[0].str, "RUNNER");

  /* 500 ms écoulées : le toucher reprend. */
  world.tick(10); // 600 ms au total
  assert.match(world.chat(), /P1 was caught and is now a Hunter/);
});

test("a hunter catches by clicking a target within the attack reach", () => {
  const world = readyWorld(["p1", "p2"]); // random 0.5 -> p1 survivant, p2 chasseur
  world.tick(THROUGH_INTERMISSION);

  /* Hors portée (28 blocs) : le clic du chasseur ne convertit pas. */
  world.click("p2", 80, 33, 92, "p1");
  world.tick(1);
  assert.doesNotMatch(world.chat(), /was caught/, "clic hors portée ignoré");

  /* À3 blocs : la portée du clic (4) dépasse le toucher (2.2) — le
   * clic convertit là où le toucher n'atteindrait pas. */
  const p1 = world.player("p1").pos;
  world.movePlayer("p2", [p1[0], p1[1], p1[2] + 3]);
  world.click("p2", p1[0], p1[1], p1[2], "p1");
  world.tick(1);
  assert.match(world.chat(), /P1 was caught and is now a Hunter/);
  assert.match(world.chat(), /The Hunters win/);
});

test("the dash immunity also blocks the click-catch", () => {
  const world = readyWorld(["p1", "p2"]); // random 0.5 -> p1 survivant, p2 chasseur
  world.tick(THROUGH_INTERMISSION);

  /* Le survivant dash en cliquant sur le chasseur : le clic d'un
   * survivant est un dash, jamais une prise. */
  const p1 = world.player("p1").pos;
  world.movePlayer("p2", [p1[0], p1[1], p1[2] + 3]);
  world.click("p1", p1[0], p1[1], p1[2], "p2");
  assert.equal(world.impulses().length, 1, "dash déclenché même avec une cible");
  world.tick(1);
  assert.doesNotMatch(world.chat(), /was caught/, "un survivant n'attrape pas");

  /* Le chasseur est à3 blocs : son clic est dans la portée, mais le
   * dash rend le survivant invincible 0,5 s. */
  world.click("p2", p1[0], p1[1], p1[2], "p1");
  world.tick(2); // 100 ms < 500 ms
  assert.doesNotMatch(world.chat(), /was caught/, "invincible après le dash");
  assert.equal(
    world.flyingMessages("p1").length,
    1,
    "le survivant est prévenu : Huss l'a protégé du clic",
  );

  /* Passé les 500 ms : le clic du chasseur convertit. */
  world.tick(10); // 600 ms au total
  world.click("p2", p1[0], p1[1], p1[2], "p1");
  world.tick(1);
  assert.match(world.chat(), /P1 was caught and is now a Hunter/);
});

test("an invincible runner is told Huss protected him when touched", () => {
  const world = readyWorld(["p1", "p2"]); // random 0.5 -> p1 survivant, p2 chasseur
  world.tick(THROUGH_INTERMISSION);
  assert.equal(world.flyingMessages("p1").length, 0, "aucun message avant le dash");

  /* Le survivant dash : invincible 0,5 s. */
  world.click("p1", world.player("p1").pos[0], world.player("p1").pos[1], world.player("p1").pos[2] - 10);
  assert.equal(world.impulses().length, 1, "dash déclenché");

  /* Le chasseur se plaque dessus : le toucher échoue et le message
   * « Huss protected you! » part vers le survivant. */
  world.movePlayer("p2", world.player("p1").pos.slice());
  world.tick(1);
  const saved = world.flyingMessages("p1");
  assert.equal(saved.length, 1, "un seul message de sauvegarde");
  assert.equal(
    saved[0].message.map((part) => part.str).join(""),
    "Huss protected you!",
    "le message nomme le Huss",
  );

  /* Collé plusieurs ticks : pas de spam (une fois par dash). */
  world.tick(2);
  assert.equal(world.flyingMessages("p1").length, 1, "pas de re-envoi pendant la fenêtre");

  /* Passé les 500 ms : le toucher reprend, plus de sauvegarde. */
  world.tick(10); // 600 ms au total
  assert.match(world.chat(), /P1 was caught and is now a Hunter/);
  assert.equal(world.flyingMessages("p1").length, 1, "aucun message sans invincibilité");
});

/* ------------------------------------------------------------------ *
 * Murs traversables et relais du chasseur
 * ------------------------------------------------------------------ */

test("walk-through walls: runners cross both, hunters only the start side", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION); // random 0.5 -> p1 survivant, p2 chasseur

  /* Départ : le survivant a les DEUX murs traversables (type 1 =
   * CAN_WALK_THROUGH) ; le chasseur n'a que le mur de la zone de
   * départ (ligne 90) — jamais celui de l'arrivée. */
  assert.equal(world.walkThroughType("p1", 37), 1, "mur sud traversable");
  assert.equal(world.walkThroughType("p1", 90), 1, "mur nord traversable");
  assert.equal(world.walkThroughType("p2", 37), 2, "chasseur : mur d'arrivée solide");
  assert.equal(world.walkThroughType("p2", 90), 1, "chasseur : mur de départ traversable");

  /* Fin de partie : tout se referme, y compris pour le chasseur. */
  world.movePlayer("p1", [80, 33, 65]);
  world.tick(2);
  assert.match(world.chat(), /The Hunters win/);
  assert.equal(world.walkThroughType("p1", 37), 2, "refermé en fin de partie");
  assert.equal(world.walkThroughType("p1", 90), 2);
  assert.equal(world.walkThroughType("p2", 37), 2, "refermé en fin de partie");
  assert.equal(world.walkThroughType("p2", 90), 2);
  assert.equal(world.middleText("p1"), "", "texte de choix effacé en fin de partie");

  /* Partie suivante : p1 redevient survivant, les deux murs ouverts. */
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /The hunt begins/);
  assert.equal(world.walkThroughType("p1", 37), 1, "redevenu survivant");
  assert.equal(world.walkThroughType("p1", 90), 1);
});

test("the hunter's walk-through wall flips every leg", () => {
  const world = readyWorld(["p1", "p2"]);
  world.tick(THROUGH_INTERMISSION); // random 0.5 -> p1 survivant, p2 chasseur

  /* Manche 1 : les survivants partent du nord — le chasseur ouvre le
   * mur NORD (leur départ) ; le mur SUD (arrivée) reste solide. */
  assert.equal(world.walkThroughType("p2", 90), 1, "manche 1 : nord ouvert");
  assert.equal(world.walkThroughType("p2", 37), 2, "manche 1 : sud solide");

  /* Le survivant traverse -> manche 2 : ils repartent du sud. */
  world.movePlayer("p1", [80.5, 33, 36]);
  world.tick(2);
  assert.match(world.chat(), /Crossing 1 complete/);

  /* Inversion : le chasseur ouvre le mur SUD (le nouveau départ,
   * celui des survivants de cette manche) et le mur NORD devient
   * solide (la nouvelle arrivée). */
  assert.equal(world.walkThroughType("p2", 37), 1, "manche 2 : sud ouvert");
  assert.equal(world.walkThroughType("p2", 90), 2, "manche 2 : nord solide");
  /* Le survivant garde les deux murs. */
  assert.equal(world.walkThroughType("p1", 37), 1, "survivant : les deux murs");
  assert.equal(world.walkThroughType("p1", 90), 1);
});

test("the walk-through zone follows the Invisible Solid walls", () => {
  const world = readyWorld(["p1", "p2"]);
  /* Le mur complet est posé, prolongement compris : x 65..104 (blocs
   * avant le premier tick — le code doit découvrir la largeur tout
   * seul, la borne de config s'arrêtant à 95). */
  for (let x = 65; x <= 104; x++) {
    for (let y = 33; y <= 38; y++) {
      world.setBlock(x, y, 37, "Invisible Solid");
      world.setBlock(x, y, 90, "Invisible Solid");
    }
  }
  world.tick(THROUGH_INTERMISSION); // détection au premier tick, puis départ

  /* Les rects traversables ont suivi : bornes 65..105. */
  const south = world
    .walkThroughCalls("p1")
    .find((entry) => entry.type === 1 && entry.pos1[2] === 37);
  assert.deepEqual(south.pos1, [65, 33, 37], "coin sud-ouest inchangé");
  assert.deepEqual(south.pos2, [105, 39, 38], "mur prolongé à droite");
  const north = world
    .walkThroughCalls("p1")
    .find((entry) => entry.type === 1 && entry.pos1[2] === 90);
  assert.deepEqual(north.pos1, [65, 33, 90]);
  assert.deepEqual(north.pos2, [105, 39, 91]);

  /* Les lignes suivent : départ centré sur la nouvelle largeur. */
  assert.equal(world.player("p1").pos[0], 85.5, "centré sur 66.5..104.5");
  assert.equal(world.arrow("p1").position[0], 85, "flèche recentrée");
  assert.deepEqual(world.state.logs, [], "détection sans erreur");
});

test("the Invisible Solid zone is redetected every leg: one block shorter", () => {
  const world = readyWorld(["p1", "p2"]);
  /* Le mur complet est posé avant le premier tick : zone 65..105. */
  for (let x = 65; x <= 104; x++) {
    for (let y = 33; y <= 38; y++) {
      world.setBlock(x, y, 37, "Invisible Solid");
      world.setBlock(x, y, 90, "Invisible Solid");
    }
  }
  world.tick(THROUGH_INTERMISSION); // détection au départ

  /* Le propriétaire casse le dernier bloc du mur sud (x = 104). */
  for (let y = 33; y <= 38; y++) {
    world.setBlock(104, y, 37, "Stone");
  }

  /* Traversée -> manche suivante -> la zone est recalculée. */
  world.movePlayer("p1", [80.5, 33, 36]);
  world.tick(2);
  assert.match(world.chat(), /Crossing 1 complete/);

  /* Le rect du mur sud s'est raccourci d'un bloc (105 -> 104), le nord
   * reste entier, et l'ancien rect est bien révoqué. */
  const south = world
    .walkThroughCalls("p1")
    .filter((entry) => entry.type === 1 && entry.pos1[2] === 37)
    .pop();
  assert.deepEqual(south.pos2, [104, 39, 38], "mur sud raccourci d'un bloc");
  const north = world
    .walkThroughCalls("p1")
    .filter((entry) => entry.type === 1 && entry.pos1[2] === 90)
    .pop();
  assert.deepEqual(north.pos2, [105, 39, 91], "mur nord inchangé");
  assert.ok(
    world
      .walkThroughCalls("p1")
      .some((entry) => entry.type === 2 && entry.pos1[2] === 37 && entry.pos2[0] === 105),
    "l'ancien rect du mur sud est révoqué",
  );
  assert.deepEqual(world.state.logs, [], "redétection sans erreur");
});

test("if the hunter leaves mid-match, a runner takes over", () => {
  const world = readyWorld(["p1", "p2", "p3"]);
  world.tick(THROUGH_INTERMISSION); // p2 chasseur, p1 et p3 survivants

  /* On écarte p1 pour que le relais ne se transforme pas en toucher. */
  world.movePlayer("p1", [70, 33, 92.5]);
  world.tick(1);

  world.leavePlayer("p2");
  world.tick(2);
  assert.match(world.chat(), /is now a HUNTER/);
  assert.doesNotMatch(world.chat(), /The Hunters win/, "la partie continue");

  /* Un des survivants chasse maintenant, l'autre court encore. */
  const promoted = ["p1", "p3"].find(
    (id) => world.nametag(id).subtitle[0].str === "HUNTER",
  );
  const runner = promoted === "p1" ? "p3" : "p1";
  assert.ok(promoted, "un survivant a pris le relais");
  assert.equal(world.nametag(runner).subtitle[0].str, "RUNNER");

  /* Le relais chasse : seul le mur de la zone de départ (nord, 90)
   * lui est ouvert ; celui de l'arrivée (sud, 37) reste solide. */
  assert.equal(world.walkThroughType(promoted, 37), 2, "relais : mur d'arrivée solide");
  assert.equal(world.walkThroughType(promoted, 90), 1, "relais : mur de départ traversable");
  assert.equal(world.walkThroughType(runner, 37), 1, "survivant : mur traversable");
});

test("a regular block inside the wall never becomes walk-through", () => {
  const world = readyWorld(["p1", "p2"]);
  /* Mur complet des deux côtés, avec un bloc régulier planté dedans :
   * le traverser laisserait sortir du terrain. */
  for (let x = 65; x <= 104; x++) {
    for (let y = 33; y <= 38; y++) {
      world.setBlock(x, y, 37, "Invisible Solid");
      world.setBlock(x, y, 90, "Invisible Solid");
    }
  }
  world.setBlock(100, 34, 37, "Stone");
  world.tick(THROUGH_INTERMISSION);

  const covers = (entry, x, y, z) =>
    entry.pos1[0] <= x && x < entry.pos2[0] &&
    entry.pos1[1] <= y && y < entry.pos2[1] &&
    entry.pos1[2] <= z && z < entry.pos2[2];
  const grants = world.walkThroughCalls("p1").filter((entry) => entry.type === 1);
  assert.ok(
    !grants.some((entry) => covers(entry, 100, 34, 37)),
    "le bloc régulier n'est couvert par aucun rect",
  );
  assert.ok(
    grants.some((entry) => covers(entry, 99, 34, 37)),
    "le Invisible Solid voisin reste traversable",
  );
  assert.deepEqual(world.state.logs, [], "détection sans erreur");
});

/* ------------------------------------------------------------------ *
 * Hasard du choix, inventaire, drops et dégâts
 * ------------------------------------------------------------------ */

test("the Hero/Chicken pick never repeats the same runner twice in a row", () => {
  const world = readyWorld(["p1", "p2", "p3"]);
  world.setRandom(0.1); // chasseur p1 ; survivants p2, p3 ; tiré : p2
  world.tick(THROUGH_INTERMISSION);
  assert.match(world.chat(), /P2 must choose: Hero or Chicken!/);

  /* Les deux survivants franchissent : nouvelle manche, nouveau tirage. */
  world.movePlayer("p2", [80.5, 33, 36]);
  world.movePlayer("p3", [80.5, 33, 36]);
  world.tick(2);
  assert.match(world.chat(), /Crossing 1 complete/);

  world.tick(THROUGH_CHOICE); // gel 2 s + page du choix
  /* Le même random (0.1) aurait repris p2 : l'anti-répétition impose p3. */
  assert.match(world.chat(), /P3 must choose: Hero or Chicken!/);
});

test("the inventory is swept often: foreign items purged, hunter rearmed", () => {
  const world = readyWorld(["p1", "p2"]);
  world.setRandom(0.1); // -> p1 chasseur au tirage
  world.tick(THROUGH_INTERMISSION);

  /* Chaque joueur est purgé très souvent (balayage ~1 s), y compris
   * en cours de partie. */
  const p1Log = world.inventoryLog("p1");
  const p2Log = world.inventoryLog("p2");
  assert.ok(
    p1Log.filter((e) => e.type === "clear").length >= 5,
    "inventaire du chasseur purgé au moins 5 fois",
  );
  assert.ok(
    p2Log.filter((e) => e.type === "clear").length >= 5,
    "inventaire du survivant purgé au moins 5 fois",
  );

  /* Le chasseur est réarmé juste après son balayage (give qui suit
   * immédiatement le clear) ; le survivant, jamais. */
  const rearmed = p1Log.some((e, i) => e.type === "clear" && p1Log[i + 1] && p1Log[i + 1].type === "give");
  assert.ok(rearmed, "arme du chasseur remise après le balayage");
  const runnerRearmed = p2Log.some((e, i) => e.type === "clear" && p2Log[i + 1] && p2Log[i + 1].type === "give");
  assert.equal(runnerRearmed, false, "le survivant n'est jamais réarmé");
  assert.deepEqual(world.state.logs, [], "balayage sans erreur");
});

test("players cannot drop items", () => {
  const world = readyWorld(["p1"]);
  assert.equal(
    world.callbacks.onPlayerDropItem("p1", "wp.sword.wood", 1),
    "preventDrop",
  );
});

test("every melee pairing returns preventDamage", () => {
  const world = readyWorld(["p1", "p2"]);
  world.setRandom(0.1); // -> p1 chasseur, p2 survivant
  world.tick(THROUGH_INTERMISSION);

  /* Aucun sens n'est accepté, même Hunter > Runner en pleine partie. */
  assert.equal(world.callbacks.onPlayerDamagingOtherPlayer("p1", "p2"), "preventDamage", "hunter -> runner");
  assert.equal(world.callbacks.onPlayerDamagingOtherPlayer("p2", "p1"), "preventDamage", "runner -> hunter");
  assert.equal(world.callbacks.onPlayerDamagingOtherPlayer("p1", "p1"), "preventDamage", "soi-même");
  assert.equal(world.callbacks.onPlayerDamagingOtherPlayer("p3", "p2"), "preventDamage", "hors ligne");
  assert.equal(world.callbacks.onPlayerDamagingOtherPlayer(null, "p2"), "preventDamage", "sans joueur");

  /* Rien n'est mis en file : aucune conversion au tick suivant. */
  world.tick(2);
  assert.doesNotMatch(world.chat(), /was caught/);
  assert.equal(world.nametag("p2").subtitle[0].str, "RUNNER");
  assert.deepEqual(world.state.logs, [], "dégâts sans erreur");
});
