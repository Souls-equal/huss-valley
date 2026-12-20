/* Boucle de partie : relie le moteur pur (`core/engine.js`) à l'API.
 *
 * À chaque tick : lecture des positions, `step()` du moteur, puis
 * application des événements (téléports, messages, nametags, flèche, HUD).
 * Aucune décision de jeu ne prend place ici — elle appartient au moteur.
 */

import { RULES, SPAWN_POS } from "../config.js";
import { createGame, forceStart, step } from "../core/engine.js";
import { getNow, getOnlinePlayers, getPos, reportError } from "../utils/safe.js";
import { COLOURS, bold, text } from "../utils/text.js";
import * as hud from "./hud.js";

/** État vivant du serveur (recréé à chaque rechargement du World Code). */
let game = null;

function ensureGame() {
  if (!game) game = createGame(getNow());
  return game;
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
  const events = step(state, { now, players, positions: snapshot(players), random: Math.random });
  for (const event of events) applyEvent(state, event, players);
  hud.updateHud(state, players, now);
}

/* ------------------------------------------------------------------ *
 * onPlayerJoin
 * ------------------------------------------------------------------ */

export function onPlayerJoin(playerId) {
  const state = ensureGame();
  if (!playerId) return;
  /* On est toujours téléporté au spawn en rejoignant. */
  hud.teleport(playerId, SPAWN_POS);
  if (state.phase === "running") {
    /* La partie est déjà lancée : il attend la prochaine. */
    hud.tell(playerId, [
      text("A match is in progress - you will join the next one.", COLOURS.soft),
    ]);
  }
  hud.setNametag(playerId, state.roles[playerId] || "waiting");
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

    case "confine":
      /* Chasseur passé derrière un mur : rappel discret dans l'arène. */
      hud.teleport(event.id, event.pos);
      break;

    case "legDone":
      applyLegDone(state, event);
      break;

    case "end":
      applyEnd(state, event, players);
      break;

    default:
      break;
  }
}

function applyStart(state, event) {
  hud.announce([bold("The hunt begins!", COLOURS.announce)]);
  for (const id of event.hunters) {
    hud.teleport(id, event.placements[id]);
    hud.tell(id, [text("You are a ", COLOURS.soft), bold("HUNTER", COLOURS.hunter), text(" - catch every runner!", COLOURS.soft)]);
    hud.setNametag(id, "hunter");
    hud.clearArrow(id);
  }
  for (const id of event.runners) {
    hud.teleport(id, event.placements[id]);
    hud.tell(id, [
      text("You are a ", COLOURS.soft),
      bold("RUNNER", COLOURS.runner),
      text(" - cross the valley " + RULES.crossingsToWin + " times!", COLOURS.soft),
    ]);
    hud.setNametag(id, "runner");
    hud.targetArrow(id, state.targetIsB);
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
  hud.setNametag(event.runnerId, "hunter");
  hud.clearArrow(event.runnerId);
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
  for (const id of Object.keys(state.roles)) {
    if (state.roles[id] === "runner") hud.targetArrow(id, state.targetIsB);
  }
}

function applyEnd(state, event, players) {
  if (event.winner === "hunters") {
    hud.announce([
      bold("The Hunters win", COLOURS.hunter),
      text(" - no runner left!", COLOURS.soft),
    ]);
  } else {
    const detail =
      event.reason === "time"
        ? " - time is up!"
        : event.reason === "abandoned"
          ? " - not enough players!"
          : " - " + event.leg + " crossings completed!";
    hud.announce([bold("The Runners win", COLOURS.runner), text(detail, COLOURS.soft)]);
  }
  for (const id of players) {
    hud.clearArrow(id);
    hud.teleport(id, SPAWN_POS);
    const role = state.roles[id] || "waiting";
    hud.setNametag(id, role);
  }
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
  if (state.phase === "running") {
    const left = Math.max(0, Math.ceil((RULES.timeLimitMs - (now - state.startedAt)) / 1000));
    hud.tell(playerId, [
      bold("Huss Valley", COLOURS.announce),
      text(
        " - running, crossing " + (state.leg + 1) + "/" + RULES.crossingsToWin +
          ", hunters " + hunters + ", runners " + runners + ", " + left + "s left",
        COLOURS.soft,
      ),
    ]);
  } else {
    const left = Math.max(0, Math.ceil((state.intermissionEndsAt - now) / 1000));
    hud.tell(playerId, [
      bold("Huss Valley", COLOURS.announce),
      text(" - intermission, next match in " + left + "s.", COLOURS.soft),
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
