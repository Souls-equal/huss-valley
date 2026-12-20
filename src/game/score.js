/* Score du joueur — devise native Bloxd + miroir PlayerDb.
 *
 * Modèle éprouvé (aura-RNG `store.js`) simplifié pour Huss Valley :
 *
 *   - `api.setCurrency(id, "score", { persistent: true })` affiche le score
 *     sur le HUD et Bloxd le sauvegarde lui-même ;
 *   - la clé PlayerDb `hv.score` fait foi de bord : elle est relue à chaque
 *     connexion et réécrite à chaque changement (repli si la Currency API
 *     n'est pas disponible, et copie d'après-recharge) ;
 *   - les achats du shop sont débités ICI, à la main : les articles du shop
 *     n'ont jamais de `cost`, donc Bloxd ne débite jamais tout seul — un
 *     achat ne peut donc pas être doublement débité ni gratuit par erreur.
 */

import { CURRENCY } from "../config.js";
import { hasApi, reportError } from "../utils/safe.js";

/** Joueurs pour lesquels la Currency API est active dans cette session. */
const currencyActive = new Set();
/** Cache mémoire des soldes (repli + affichage rapide). */
const balances = new Map();

function readMirror(playerId) {
  if (!hasApi("getPlayerDbValue")) return 0;
  try {
    const raw = api.getPlayerDbValue(playerId, CURRENCY.dbKey);
    const value = Math.floor(Number(raw) || 0);
    return value > 0 ? value : 0;
  } catch (error) {
    reportError("score.read", error);
    return 0;
  }
}

function writeMirror(playerId, amount) {
  balances.set(playerId, amount);
  if (!hasApi("setPlayerDbValue")) return false;
  try {
    api.setPlayerDbValue(playerId, CURRENCY.dbKey, amount);
    return true;
  } catch (error) {
    reportError("score.write", error);
    return false;
  }
}

function showCurrency(playerId, amount) {
  if (!hasApi("setCurrency")) return false;
  try {
    api.setCurrency(playerId, CURRENCY.id, {
      amount,
      icon: CURRENCY.icon,
      iconColour: CURRENCY.iconColour,
      persistent: true,
    });
    currencyActive.add(playerId);
    return true;
  } catch (error) {
    reportError("score.setCurrency", error);
    currencyActive.delete(playerId);
    return false;
  }
}

/** Initialise le score d'un joueur à son arrivée (miroir -> HUD). */
export function initPlayer(playerId) {
  const stored = readMirror(playerId);
  balances.set(playerId, stored);
  showCurrency(playerId, stored);
  return stored;
}

/** Score actuel du joueur. */
export function getScore(playerId) {
  if (currencyActive.has(playerId) && hasApi("getCurrencyAmount")) {
    try {
      const amount = api.getCurrencyAmount(playerId, CURRENCY.id);
      if (typeof amount === "number" && Number.isFinite(amount)) {
        const clean = Math.max(0, Math.floor(amount));
        balances.set(playerId, clean);
        return clean;
      }
    } catch (error) {
      reportError("score.getAmount", error);
    }
  }
  if (balances.has(playerId)) return balances.get(playerId);
  const stored = readMirror(playerId);
  balances.set(playerId, stored);
  return stored;
}

/** Applique un nouveau solde partout (HUD + miroir). */
function setScore(playerId, amount) {
  const clean = Math.max(0, Math.floor(amount));
  balances.set(playerId, clean);
  if (currencyActive.has(playerId) && hasApi("setCurrencyAmount")) {
    try {
      api.setCurrencyAmount(playerId, CURRENCY.id, clean);
    } catch (error) {
      reportError("score.setAmount", error);
    }
  } else {
    showCurrency(playerId, clean);
  }
  writeMirror(playerId, clean);
  return clean;
}

/** Ajoute des points (négatifs pour débiter). Renvoie le nouveau solde. */
export function addScore(playerId, delta) {
  const diff = Math.trunc(Number(delta) || 0);
  if (diff === 0) return getScore(playerId);
  return setScore(playerId, getScore(playerId) + diff);
}

/** Débite `price` si le joueur peut payer. Renvoie `false` sinon. */
export function spend(playerId, price) {
  const cost = Math.max(0, Math.floor(price));
  const current = getScore(playerId);
  if (current < cost) return false;
  setScore(playerId, current - cost);
  return true;
}

/** Le joueur a-t-il au moins `price` points ? */
export function canAfford(playerId, price) {
  return getScore(playerId) >= Math.max(0, Math.floor(price));
}

/** Oublie le cache d'un joueur parti. */
export function forget(playerId) {
  currencyActive.delete(playerId);
  balances.delete(playerId);
}
