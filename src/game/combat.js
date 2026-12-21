/* Combat cosmétique : objet tenu par les chasseurs + permission d'attaquer.
 *
 * Deux responsabilités, aucune règle de jeu :
 *
 *   1. L'épée des chasseurs : à chaque prise de rôle (départ, attrapage,
 *      relais), le chasseur reçoit sa variante cosmétique d'arme
 *      (`skins.weaponItem`) ou l'objet par défaut `WEAPON_DEFAULT`. La
 *      partie suivante, l'objet est retiré (`disarm`) puis redistribué.
 *      L'objet est réel (`api.giveItem`) : il change l'apparence, pas
 *      les règles — la conversion se joue au toucher (distance ou coup
 *      porté), pas aux dégâts.
 *
 *   2. `canAttack` (setting par joueur vu par les autres, défaut
 *      `false`) : sans lui, la visée ne se pose même pas sur un autre
 *      joueur. Activé pour chaque joueur à son arrivée, et en une passe
 *      au premier tick pour ceux déjà présents au chargement du code.
 */

import { WEAPON_DEFAULT } from "../config.js";
import { hasApi, reportError } from "../utils/safe.js";
import * as skins from "./skins.js";

/** Objet donné à chaque joueur (oublié à son départ). */
const held = new Map();

function give(playerId, item) {
  if (!hasApi("giveItem")) return;
  try {
    api.giveItem(playerId, item, 1);
  } catch (error) {
    reportError("combat.give", error);
  }
}

function remove(playerId, item) {
  if (!hasApi("removeItemName")) return;
  try {
    api.removeItemName(playerId, item, 1);
  } catch (error) {
    reportError("combat.remove", error);
  }
}

/** Donne au chasseur son arme (variante équipée ou épée de bois). */
export function armHunter(playerId) {
  const item = skins.weaponItem(playerId) || WEAPON_DEFAULT;
  const current = held.get(playerId);
  if (current === item) return; // déjà armé avec la bonne variante
  if (current) remove(playerId, current);
  if (item !== WEAPON_DEFAULT) remove(playerId, WEAPON_DEFAULT); // anti-empilement
  give(playerId, item);
  held.set(playerId, item);
}

/** Retire l'objet qu'on lui a donné (fin de partie). */
export function disarm(playerId) {
  remove(playerId, held.get(playerId) || WEAPON_DEFAULT);
  held.delete(playerId);
}

/** Après un balayage d'inventaire : remet l'arme du chasseur (l'inventaire
 * vient d'être vidé, rien à retirer). */
export function rearm(playerId) {
  const item = skins.weaponItem(playerId) || WEAPON_DEFAULT;
  held.set(playerId, item);
  give(playerId, item);
}

/** Oublie un joueur parti (son inventaire part avec lui). */
export function forget(playerId) {
  held.delete(playerId);
}

/** Autorise tout le monde à viser et frapper ce joueur (`canAttack`). */
export function enableAttack(playerId) {
  if (!hasApi("setEveryoneSettingForPlayer")) return;
  try {
    api.setEveryoneSettingForPlayer(playerId, "canAttack", true, true);
  } catch (error) {
    reportError("combat.canAttack", error);
  }
}

let swept = false;

/** Première passe : les joueurs déjà présents au chargement du code. */
export function sweepAttack(players) {
  if (swept) return;
  swept = true;
  for (const id of players) enableAttack(id);
}
