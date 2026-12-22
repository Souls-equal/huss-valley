/* Huss Valley — World Code (point d'entrée unique).
 *
 * Ce fichier définit les callbacks Bloxd.io et délègue toute la logique aux
 * modules `src/core` (pur), `src/game` (API) et `src/utils`.
 * Bundlé en un seul script autonome dans `world-code/worldCode.js` via
 * `npm run build` (limite moteur Bloxd : 512 000 caractères).
 *
 * Installation : voir README.md — remplir les coordonnées dans
 * `src/config.js`, puis coller le bundle dans F8.
 */

import { SHOP } from "./config.js";
import { onChoiceBought, onCommand, onDamage, onPlayerClick as handleClick, onPlayerJoin as handlePlayerJoin, onPlayerLeave as handlePlayerLeave, onTick } from "./game/match.js";
import * as shop from "./game/shop.js";
import { hasApi, reportError } from "./utils/safe.js";

/* Valeur de repli des callbacks : une commande qui lève ne doit pas
 * couper le reste du World Code. */
if (hasApi("setCallbackValueFallback")) {
  try {
    api.setCallbackValueFallback("playerCommand", undefined);
  } catch (_) {
    /* Optionnel. */
  }
}

/* Boucle de jeu : 20 fois par seconde, le moteur avance d'un tick. */
tick = () => {
  try {
    onTick();
  } catch (error) {
    reportError("tick", error);
  }
};

onPlayerJoin = (playerId) => {
  try {
    handlePlayerJoin(playerId);
  } catch (error) {
    reportError("onPlayerJoin", error);
  }
};

onPlayerLeave = (playerId) => {
  try {
    handlePlayerLeave(playerId);
  } catch (error) {
    reportError("onPlayerLeave", error);
  }
};

onPlayerBoughtShopItem = (playerId, categoryKey, itemKey) => {
  try {
    /* Le choix Hero / Chicken appartient à la boucle de partie. */
    if (categoryKey === SHOP.choiceCategory) {
      onChoiceBought(playerId, itemKey);
      return;
    }
    shop.onBought(playerId, categoryKey, itemKey);
  } catch (error) {
    reportError("onPlayerBoughtShopItem", error);
  }
};

/* Clic dans le monde : esquive des survivants (dash vers le clic) ;
 * pour un chasseur, `targetEId` est l'entité cliquée (une cible à
 * portée est convertie). */
onPlayerClick = (playerId, wasAltClick, x, y, z, block, targetEId) => {
  try {
    handleClick(playerId, targetEId);
  } catch (error) {
    reportError("onPlayerClick", error);
  }
};

/* Coup porté entre deux joueurs : TOUS les dégâts sont bloqués
 * (retour "preventDamage") — la capture se fait à distance. */
onPlayerDamagingOtherPlayer = (attackingPlayer, damagedPlayer) => {
  try {
    return onDamage(attackingPlayer, damagedPlayer);
  } catch (error) {
    reportError("onPlayerDamagingOtherPlayer", error);
    return "preventDamage";
  }
};

/* Aucun drop d'objet : les objets restent en inventaire (le balayage
 * régulier de la boucle de partie s'en charge). */
onPlayerDropItem = () => {
  return "preventDrop";
};

playerCommand = (playerId, command) => {
  try {
    return onCommand(playerId, command);
  } catch (error) {
    reportError("playerCommand", error);
    return undefined;
  }
};
