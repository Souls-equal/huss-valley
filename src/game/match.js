/* Boucle de partie : relie le moteur pur (`core/engine.js`) à l'API.
 *
 * À chaque tick : lecture des positions, décompte du vote des maps (si
 * l'intermission se termine), `step()` du moteur, puis application des
 * événements (téléports, messages, nametags, flèche, HUD, crédits de
 * score, shop). Aucune décision de jeu ne prend place ici — elle
 * appartient au moteur ; les crédits, eux, sont posés ici (c'est de
 * l'argent, pas du jeu).
 */

import { CURRENCY, RULES, SCORE, SHOP, SPAWN_POS } from "../config.js";
import { createGame, forceStart, step } from "../core/engine.js";
import { getNow, getOnlinePlayers, getPos, hasApi, reportError } from "../utils/safe.js";
import { COLOURS, bold, text } from "../utils/text.js";
import * as combat from "./combat.js";
import * as hud from "./hud.js";
import * as maps from "./maps.js";
import * as score from "./score.js";
import * as shop from "./shop.js";
import * as skins from "./skins.js";
import * as walls from "./walls.js";

/** État vivant du serveur (recréé à chaque rechargement du World Code). */
let game = null;

function ensureGame() {
  if (!game) {
    game = createGame(getNow());
    shop.setPhase("intermission");
  }
  return game;
}

/** Nametag : rôle du moteur + couleurs de skin du joueur (nom et fond). */
function tag(playerId, role) {
  hud.setNametag(
    playerId,
    role,
    skins.nametagColour(playerId),
    skins.nametagBackground(playerId),
  );
}

/* ------------------------------------------------------------------ *
 * Coups portés (`onPlayerDamagingOtherPlayer`)
 * ------------------------------------------------------------------ */

/* File des hits reçus du callback de dégats, vidée à chaque tick vers le
 * moteur (`ctx.hits`) : la décision (conversion ou non) reste dans
 * `core/engine.js`, avec les mêmes règles de zone que le toucher par
 * distance. */
const pendingHits = [];

/**
 * Un joueur frappe un autre. Renvoie `1` pour plafonner les dégâts à 1
 * (« il n'y a pas de gros dégâts ») : le hit sert à CONVERTIR, pas à
 * tuer. Appelé par le callback Bloxd, hors tick.
 */
export function onDamage(attackingPlayer, damagedPlayer) {
  if (attackingPlayer && damagedPlayer && attackingPlayer !== damagedPlayer) {
    pendingHits.push({ from: attackingPlayer, to: damagedPlayer });
  }
  return 1;
}

/** Instantané du monde pour le moteur : joueurs + positions. */
function snapshot(players) {
  const positions = {};
  for (const id of players) {
    const pos = getPos(id);
    if (pos) positions[id] = pos;
  }
  return positions;
}

/* ------------------------------------------------------------------ *
 * tick
 * ------------------------------------------------------------------ */

export function onTick() {
  const state = ensureGame();
  const now = getNow();
  const players = getOnlinePlayers();

  /* Première passe : les joueurs déjà présents au chargement du code
   * doivent pouvoir être visés et frappés (canAttack). */
  combat.sweepAttack(players);

  /* La partie va démarrer ce tick : le vote est décompté AVANT le
   * moteur, pour que l'arène de la nouvelle partie soit déjà la
   * gagnante (placements, flèches, murs traversables — tout part de là). */
  const startingNow =
    state.phase === "intermission" &&
    players.length >= RULES.minPlayers &&
    (state.forceStart || now >= state.intermissionEndsAt);
  if (startingNow) maps.resolveNext(players, Math.random);

  const arena = maps.currentArena();
  const positions = snapshot(players);
  const hits = pendingHits.splice(0, pendingHits.length);
  const events = step(state, { now, players, positions, random: Math.random, arena, hits });
  for (const event of events) applyEvent(state, event, players);

  /* Immobilisation : gel avant le choix, puis (pendant la tentative
   * hero) sauf le hero. Les positions épinglées sont réappliquées à
   * chaque tick — c'est ce qui fige les joueurs en place. */
  updatePins(state, players);

  /* Trainées : uniquement pendant les parties (choix du joueur). */
  skins.onTick(now, state.phase, players, positions);
  hud.updateHud(state, players, now);
}

/* ------------------------------------------------------------------ *
 * Immobilisation des joueurs (gel + tentative hero)
 * ------------------------------------------------------------------ */

/* Positions épinglées (id -> [x, y, z]) et régime courant : "" (libre),
 * "all" (tout le monde figé) ou "hero:<id>" (tout le monde sauf le
 * hero, qui court). Le régime change seulement à frontière de manche. */
let pinKey = "";
const pinned = new Map();

function updatePins(state, players) {
  const choice = state.choice;
  let key = "";
  if (state.phase === "running" && choice) {
    if (choice.phase === "freeze" || choice.phase === "awaiting") key = "all";
    else if (choice.phase === "hero") key = "hero:" + choice.heroId;
  }
  if (key !== pinKey) {
    pinKey = key;
    pinned.clear();
    if (key) {
      for (const id of players) {
        if (key !== "all" && (state.roles[id] !== "runner" || id === choice.heroId)) continue;
        const pos = getPos(id);
        if (pos) pinned.set(id, pos.slice());
      }
    }
  } else if (key === "all") {
    /* Arrivé pendant le gel : il est figé sur place lui aussi. */
    for (const id of players) {
      if (pinned.has(id)) continue;
      const pos = getPos(id);
      if (pos) pinned.set(id, pos.slice());
    }
  }
  for (const [id, pos] of pinned) hud.teleport(id, pos);
}

/* ------------------------------------------------------------------ *
 * onPlayerJoin / onPlayerLeave
 * ------------------------------------------------------------------ */

export function onPlayerJoin(playerId) {
  const state = ensureGame();
  if (!playerId) return;

  /* Score et skins se chargent à l'arrivée (persistés entre les parties
   * et les sessions via PlayerDb). */
  score.initPlayer(playerId);
  skins.load(playerId);

  /* Cible visible et frappable pour les autres (canAttack). */
  combat.enableAttack(playerId);

  /* On est toujours téléporté au spawn en rejoignant. */
  hud.teleport(playerId, SPAWN_POS);
  if (state.phase === "running") {
    hud.tell(playerId, [
      text("A match is in progress - you will join the next one.", COLOURS.soft),
    ]);
  }
  tag(playerId, state.roles[playerId] || "waiting");

  /* Shop personnel — caché si une partie est déjà en cours. */
  shop.setPhase(state.phase);
  shop.render(playerId, state.phase);
}

export function onPlayerLeave(playerId) {
  if (!playerId) return;
  maps.forget(playerId);
  skins.forget(playerId);
  score.forget(playerId);
  combat.forget(playerId);
  /* Les votes ont changé : le shop des autres se recalcule. */
  shop.renderAll(ensureGame().phase);
}

/* ------------------------------------------------------------------ *
 * Application des événements du moteur
 * ------------------------------------------------------------------ */

function applyEvent(state, event, players) {
  switch (event.type) {
    case "countdown":
      hud.announce([text("Match starts in ", COLOURS.soft), bold(String(event.sec), COLOURS.gold)]);
      break;

    case "waiting":
      hud.announce([
        text("Waiting for players: ", COLOURS.soft),
        bold(event.have + "/" + event.need, COLOURS.white),
      ]);
      break;

    case "start":
      applyStart(state, event);
      break;

    case "caught":
      applyCaught(state, event);
      break;

    case "promoted":
      applyPromoted(state, event);
      break;

    case "legDone":
      applyLegDone(state, event);
      break;

    case "end":
      applyEnd(state, event, players);
      break;

    case "choicePrompt":
      applyChoicePrompt(event);
      break;

    case "choiceMade":
      applyChoiceMade(event);
      break;

    case "heroCross":
      applyHeroCross(event);
      break;

    case "heroEnd":
      applyHeroEnd(event);
      break;

    default:
      break;
  }
}

function applyStart(state, event) {
  /* Partie en cours : le shop entier disparaît, sans exception. */
  shop.setPhase("running");
  shop.renderAll("running");

  hud.announce([bold("The hunt begins!", COLOURS.announce)]);
  for (const id of event.hunters) {
    hud.teleport(id, event.placements[id]);
    hud.tell(id, [text("You are a ", COLOURS.soft), bold("HUNTER", COLOURS.hunter), text(" - catch every runner!", COLOURS.soft)]);
    tag(id, "hunter");
    hud.clearArrow(id);
    /* Le décor reste solide pour un chasseur. */
    walls.revoke(id, state.arena);
    /* Son arme cosmétique (ou l'épée de bois par défaut). */
    combat.armHunter(id);
  }
  for (const id of event.runners) {
    hud.teleport(id, event.placements[id]);
    hud.tell(id, [
      text("You are a ", COLOURS.soft),
      bold("RUNNER", COLOURS.runner),
      text(" - cross the valley without getting caught!", COLOURS.soft),
    ]);
    tag(id, "runner");
    hud.targetArrow(id, state.targetIsB, state.arena);
    /* Les deux murs sont traversables pour un survivant. */
    walls.grant(id, state.arena);
  }
}

function applyCaught(state, event) {
  const name = safeName(event.runnerId);
  hud.announce([
    text(name + " was caught and is now a ", COLOURS.soft),
    bold("Hunter", COLOURS.hunter),
    text("!", COLOURS.soft),
  ]);
  hud.tell(event.runnerId, [
    text("You were caught! You are now a ", COLOURS.soft),
    bold("Hunter", COLOURS.hunter),
    text(".", COLOURS.soft),
  ]);
  tag(event.runnerId, "hunter");
  hud.clearArrow(event.runnerId);
  /* Converti : les murs redeviennent solides pour lui. */
  walls.revoke(event.runnerId, state.arena);
  /* Il chasse dans la foulée : il reçoit son arme. */
  combat.armHunter(event.runnerId);

  /* Barème : +5 points par attrapage, crédités en direct. */
  if (SCORE.catch > 0) {
    score.addScore(event.hunterId, SCORE.catch);
    hud.tell(event.hunterId, [
      text("You caught ", COLOURS.soft),
      bold(name, COLOURS.gold),
      text("  +" + SCORE.catch + " points.", COLOURS.soft),
    ]);
  }
}

function applyLegDone(state, event) {
  const goingToFinish = state.targetIsB;
  hud.announce([
    bold("Crossing " + event.leg + " complete!", COLOURS.gold),
    text(
      goingToFinish ? " Run to the finish line!" : " Run back to the start!",
      COLOURS.soft,
    ),
  ]);
  /* Replacer tout le monde pour la nouvelle manche : survivants sur la
   * ligne du côté d'où ils viennent, chasseurs (y compris les nouveaux)
   * sur leur ligne. */
  for (const id of Object.keys(event.reposition || {})) {
    hud.teleport(id, event.reposition[id]);
  }
  for (const id of Object.keys(state.roles)) {
    if (state.roles[id] === "runner") hud.targetArrow(id, state.targetIsB, state.arena);
  }
}

/** Un survivant prend le relais quand plus aucun chasseur n'est en jeu. */
function applyPromoted(state, event) {
  hud.announce([
    bold(safeName(event.id) + " is now a HUNTER!", COLOURS.hunter),
    text(" No hunter left - the hunt continues!", COLOURS.soft),
  ]);
  hud.tell(event.id, [
    text("No hunter left - you are now a ", COLOURS.soft),
    bold("HUNTER", COLOURS.hunter),
    text(".", COLOURS.soft),
  ]);
  tag(event.id, "hunter");
  hud.clearArrow(event.id);
  walls.revoke(event.id, state.arena);
  combat.armHunter(event.id);
}

function applyEnd(state, event, players) {
  /* Fin de partie : le shop revient (vote pour la prochaine map). */
  shop.setPhase("intermission");
  shop.renderAll("intermission");

  if (event.winner === "hunters") {
    hud.announce([
      bold("The Hunters win", COLOURS.hunter),
      text(" - no runner left!", COLOURS.soft),
    ]);
  } else {
    /* Plus aucun survivant ne gagne jamais : défense contre un état
     * inattendu. */
    hud.announce([bold("The Runners win", COLOURS.runner), text(".", COLOURS.soft)]);
  }

  /* Barème : points de classement (traversées puis attrapages). */
  for (const standing of event.standings || []) {
    if (players.indexOf(standing.id) === -1) continue;
    if (standing.points > 0) score.addScore(standing.id, standing.points);
    hud.tell(standing.id, [
      text("Place #" + standing.rank + "  ", COLOURS.soft),
      text("+" + standing.points + " points", COLOURS.gold, { fontWeight: "bold" }),
      text(
        "  (" + standing.crossings + " crossings, " + standing.catches + " catches)",
        COLOURS.muted,
      ),
    ]);
  }

  for (const id of players) {
    hud.clearArrow(id);
    hud.teleport(id, SPAWN_POS);
    const role = state.roles[id] || "waiting";
    tag(id, role);
    /* Fin de partie : les murs redeviennent solides pour tout le monde. */
    walls.revoke(id, state.arena);
    /* Les armes cosmétiques sont retirées : la prochaine partie les
     * redonnera (nouveau tirage, nouvelle variante éventuelle). */
    combat.disarm(id);
  }
}

/* ------------------------------------------------------------------ *
 * Choix Hero / Chicken (entre deux manches)
 * ------------------------------------------------------------------ */

/** Supprime les deux tuiles de choix ouvertes pour ce survivant. */
function clearChoiceTiles(playerId) {
  for (const key of [SHOP.choiceHeroKey, SHOP.choiceChickenKey]) {
    try {
      if (hasApi("deleteShopItem")) api.deleteShopItem(SHOP.choiceCategory, key);
    } catch (error) {
      /* Repli si la suppression échoue : on cache la tuile. */
      try {
        if (hasApi("updateShopItemForPlayer")) {
          api.updateShopItemForPlayer(playerId, SHOP.choiceCategory, key, { hidden: true });
        }
      } catch (_) {
        /* La tuile n'existe plus : rien à faire. */
      }
    }
  }
}

/** Ouvre la page du choix pour le survivant tiré au hasard. */
function applyChoicePrompt(event) {
  const id = event.id;
  try {
    if (hasApi("configureShopCategoryForPlayer")) {
      api.configureShopCategoryForPlayer(id, SHOP.choiceCategory, {
        customTitle: SHOP.choiceTitle,
        description: SHOP.choiceDescription,
        sortPriority: 5,
      });
    }
    if (hasApi("createShopItemForPlayer")) {
      api.createShopItemForPlayer(id, SHOP.choiceCategory, SHOP.choiceHeroKey, {
        image: "Knight Sword",
        customTitle: [bold("Hero", COLOURS.gold)],
        description: [
          text(
            "Cross alone for +" +
              SCORE.heroCross +
              " " +
              CURRENCY.label +
              ". If caught, you become a Hunter.",
            COLOURS.soft,
          ),
        ],
        buyButtonText: [text("Choose", COLOURS.white)],
        sortPriority: 10,
        canBuy: true,
      });
      api.createShopItemForPlayer(id, SHOP.choiceCategory, SHOP.choiceChickenKey, {
        image: "Chicken",
        customTitle: [bold("Chicken", COLOURS.white)],
        description: [text("Stay with the pack - everyone crosses together.", COLOURS.soft)],
        buyButtonText: [text("Choose", COLOURS.white)],
        sortPriority: 9,
        canBuy: true,
      });
    }
    if (hasApi("openShop")) api.openShop(id, false, SHOP.choiceCategory, false);
  } catch (error) {
    reportError("match.choicePrompt", error);
  }
  hud.announce([
    bold(safeName(id), COLOURS.gold),
    text(" must choose: ", COLOURS.soft),
    bold("Hero", COLOURS.gold),
    text(" or ", COLOURS.soft),
    bold("Chicken", COLOURS.white),
    text("!", COLOURS.soft),
  ]);
}

/** Résultat du choix : tuiles supprimées + annonce. */
function applyChoiceMade(event) {
  clearChoiceTiles(event.id);
  const name = safeName(event.id);
  if (event.mode === "hero") {
    hud.announce([
      bold(name + " crosses as a HERO", COLOURS.gold),
      text(" - alone, for the bonus!", COLOURS.soft),
    ]);
  } else if (event.reason === "picked") {
    hud.announce([
      text(name + " sticks with the pack - ", COLOURS.soft),
      bold("Chicken!", COLOURS.white),
    ]);
  } else {
    hud.announce([
      text("No choice - ", COLOURS.soft),
      bold("Chicken!", COLOURS.white),
      text(" Everyone runs together.", COLOURS.soft),
    ]);
  }
}

/** Le hero a franchi la ligne : bonus direct, les autres sont libérés. */
function applyHeroCross(event) {
  score.addScore(event.id, SCORE.heroCross);
  hud.announce([
    bold(safeName(event.id) + " crossed as a HERO!", COLOURS.gold),
    text(" +" + SCORE.heroCross + " " + CURRENCY.label + ".", COLOURS.soft),
  ]);
}

/** Tentative hero interrompue (afk ou départ) : la course reprend. */
function applyHeroEnd(event) {
  hud.announce([
    bold(safeName(event.id), COLOURS.gold),
    text(
      event.reason === "timeout"
        ? " took too long - everyone runs!"
        : " is out - everyone runs!",
      COLOURS.soft,
    ),
  ]);
}

/**
 * Clic sur une tuile `hv.choice` : note la réponse du survivant, que le
 * moteur consomme au tick suivant. Renvoie `false` si la fenêtre du
 * choix est déjà close (clic tardif, mauvais joueur…).
 */
export function onChoiceBought(playerId, itemKey) {
  const state = ensureGame();
  const choice = state.choice;
  if (state.phase !== "running" || !choice || choice.phase !== "awaiting") return false;
  if (choice.forId !== playerId) return false;
  if (itemKey !== SHOP.choiceHeroKey && itemKey !== SHOP.choiceChickenKey) return false;
  state.choiceAnswer = itemKey === SHOP.choiceHeroKey ? "hero" : "chicken";
  return true;
}

function safeName(playerId) {
  try {
    if (typeof api !== "undefined" && api && typeof api.getEntityName === "function") {
      const name = api.getEntityName(playerId);
      if (name) return String(name);
    }
  } catch (_) {
    /* Repli ci-dessous. */
  }
  return "A runner";
}

/* ------------------------------------------------------------------ *
 * Commandes
 * ------------------------------------------------------------------ */

/** `/hv` : état de la partie. `/hv start` : force le départ (propriétaire). */
export function onCommand(playerId, command) {
  const state = ensureGame();
  const cmd = String(command || "").trim();
  if (cmd !== "/hv" && cmd !== "/hv start" && cmd !== "/hv status") return;

  if (cmd === "/hv start") {
    if (!isOwnerCommander(playerId)) {
      hud.tell(playerId, [text("Only the world owner can use /hv start.", COLOURS.muted)]);
      return;
    }
    forceStart(state, getNow());
    hud.tell(playerId, [text("Starting as soon as enough players are here.", COLOURS.gold)]);
    return;
  }

  const now = getNow();
  const hunters = Object.values(state.roles).filter((r) => r === "hunter").length;
  const runners = Object.values(state.roles).filter((r) => r === "runner").length;
  const mapName = maps.currentMap().name;
  if (state.phase === "running") {
    hud.tell(playerId, [
      bold("Huss Valley", COLOURS.announce),
      text(
        " - " + mapName + ", crossing " + (state.leg + 1) +
          ", hunters " + hunters + ", runners " + runners,
        COLOURS.soft,
      ),
    ]);
  } else {
    const left = Math.max(0, Math.ceil((state.intermissionEndsAt - now) / 1000));
    hud.tell(playerId, [
      bold("Huss Valley", COLOURS.announce),
      text(
        " - " + mapName + ", intermission, next match in " + left +
          "s. Vote for the next map in the shop.",
        COLOURS.soft,
      ),
    ]);
  }
}

function isOwnerCommander(playerId) {
  try {
    if (typeof api !== "undefined" && api && typeof api.getPlayerDbId === "function") {
      const owner =
        (api && api.ownerDbId) || (typeof globalThis !== "undefined" && globalThis.ownerDbId) || null;
      if (!owner) return true; // monde local : tout le monde peut lancer
      return api.getPlayerDbId(playerId) === owner;
    }
  } catch (_) {
    return false;
  }
  return false;
}
