/* Skins : couleurs de nametag et trainées de particules.
 *
 * - Possédés à vie, sauvegardés en PlayerDb (`hv.skins`) ;
 * - un achat équipe directement ; re-cliquer déséquipe, re-re-cliquer
 *   rééquipe (les articles du shop n'ont jamais de `cost` : ce sont des
 *   boutons, le débit est fait par `score.spend`) ;
 * - la trainée ne se déclenche QUE pendant les parties (choix du
 *   propriétaire) : `onTick` ne l'émet que si la partie tourne.
 */

import { SKINS, SKINS_DB_KEY, TRAIL_INTERVAL_MS } from "../config.js";
import { hasApi, reportError } from "../utils/safe.js";

/** État par joueur : { owned: Set, nt: string|null, tr: string|null }. */
const states = new Map();

/** État vide : aucun skin possédé. */
function emptyState() {
  return { owned: new Set(), nt: null, tr: null };
}

function all() {
  return SKINS.nametags.concat(SKINS.trails);
}

export function findSkin(skinId) {
  return all().find((s) => s.id === skinId) || null;
}

function readState(playerId) {
  if (!hasApi("getPlayerDbValue")) return emptyState();
  try {
    const raw = api.getPlayerDbValue(playerId, SKINS_DB_KEY);
    if (!raw) return emptyState();
    const data = JSON.parse(raw);
    const owned = new Set(Array.isArray(data && data.owned) ? data.owned : []);
    const nt = typeof data.nt === "string" && findSkin(data.nt) ? data.nt : null;
    const tr = typeof data.tr === "string" && findSkin(data.tr) ? data.tr : null;
    return { owned, nt, tr };
  } catch (error) {
    reportError("skins.read", error);
    return emptyState();
  }
}

function writeState(playerId, state) {
  states.set(playerId, state);
  if (!hasApi("setPlayerDbValue")) return;
  try {
    api.setPlayerDbValue(
      playerId,
      SKINS_DB_KEY,
      JSON.stringify({ owned: Array.from(state.owned), nt: state.nt, tr: state.tr }),
    );
  } catch (error) {
    reportError("skins.write", error);
  }
}

/** Charge l'état d'un joueur à son arrivée. */
export function load(playerId) {
  states.set(playerId, readState(playerId));
  return states.get(playerId);
}

function stateOf(playerId) {
  if (!states.has(playerId)) return load(playerId);
  return states.get(playerId);
}

export function owned(playerId, skinId) {
  return stateOf(playerId).owned.has(skinId);
}

export function equipped(playerId, skinId) {
  const state = stateOf(playerId);
  return state.nt === skinId || state.tr === skinId;
}

/** Couleur de nametag équipée, ou `null` (nom blanc par défaut). */
export function nametagColour(playerId) {
  const state = stateOf(playerId);
  if (!state.nt) return null;
  const skin = findSkin(state.nt);
  return skin ? skin.colour : null;
}

/** Trainée équipée, ou `null`. */
export function equippedTrail(playerId) {
  const state = stateOf(playerId);
  if (!state.tr) return null;
  return findSkin(state.tr);
}

/**
 * Achat ou bascule d'équipement. `spend` est la fonction de débit fournie
 * par l'appelant (le module reste sans effet sur le score). Renvoie :
 *   { ok, reason: "bought" | "equipped" | "unequipped" | "poor" | "unknown" }
 */
export function activate(playerId, skinId, spend) {
  const skin = findSkin(skinId);
  if (!skin) return { ok: false, reason: "unknown" };
  const state = stateOf(playerId);

  if (!state.owned.has(skinId)) {
    if (!spend(skin.price)) return { ok: false, reason: "poor" };
    state.owned.add(skinId);
    equipSlot(state, skinId, true);
    writeState(playerId, state);
    return { ok: true, reason: "bought" };
  }

  const isEquipped = state.nt === skinId || state.tr === skinId;
  equipSlot(state, skinId, !isEquipped);
  writeState(playerId, state);
  return { ok: true, reason: isEquipped ? "unequipped" : "equipped" };
}

function equipSlot(state, skinId, on) {
  const slot = skinId.indexOf("nt.") === 0 ? "nt" : "tr";
  if (!on) {
    if (state[slot] === skinId) state[slot] = null;
    return;
  }
  state[slot] = skinId;
}

/** Oublie l'état d'un joueur parti. */
export function forget(playerId) {
  states.delete(playerId);
}

/* ------------------------------------------------------------------ *
 * Trainées de particules (pendant les parties seulement)
 * ------------------------------------------------------------------ */

let lastEmitMs = 0;

/**
 * Émet une salve de particules derrière chaque joueur équipé, au plus une
 * fois par `TRAIL_INTERVAL_MS`. `positions` : id -> [x,y,z].
 */
export function onTick(now, phase, players, positions) {
  if (phase !== "running") return;
  if (now - lastEmitMs < TRAIL_INTERVAL_MS) return;
  lastEmitMs = now;
  if (!hasApi("playParticleEffect")) return;
  for (const id of players) {
    const trail = equippedTrail(id);
    if (!trail) continue;
    const pos = positions[id];
    if (!pos) continue;
    emitTrail(trail, pos);
  }
}

function emitTrail(trail, pos) {
  const [r, g, b] = trail.colour;
  try {
    api.playParticleEffect({
      texture: trail.texture,
      minLifeTime: 0.3,
      maxLifeTime: 0.7,
      minEmitPower: 0.05,
      maxEmitPower: 0.2,
      minSize: 0.1,
      maxSize: 0.22,
      gravity: [0, -2, 0],
      velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }],
      colorGradients: [
        { timeFraction: 0, minColor: [r, g, b, 1], maxColor: [r, g, b, 0.2] },
      ],
      blendMode: 1,
      dir1: [-0.1, 0.2, -0.1],
      dir2: [0.1, 0.5, 0.1],
      pos1: [pos[0] - 0.25, pos[1] + 0.05, pos[2] - 0.25],
      pos2: [pos[0] + 0.25, pos[1] + 0.6, pos[2] + 0.25],
      manualEmitCount: 5,
      hideDist: 50,
    });
  } catch (error) {
    reportError("skins.trail:" + trail.id, error);
  }
}
