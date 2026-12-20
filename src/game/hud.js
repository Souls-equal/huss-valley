/* Rendu du jeu : téléports, messages, nametags, flèche et panneau HUD.
 *
 * Seul fichier (avec `match.js` et `commands.js`) qui appelle `api`. Chaque
 * appel est enveloppé : un échec de rendu ne doit jamais arrêter la boucle
 * de ticks.
 */

import { ARENA, RULES, SPAWN_POS } from "../config.js";
import { COLOURS, bold, say, sayAll, text } from "../utils/text.js";
import { getEntityNameSafe, reportError } from "../utils/safe.js";

export const ARROW_ID = "hv.target";

/* ------------------------------------------------------------------ *
 * Téléports
 * ------------------------------------------------------------------ */

/** Téléporte un joueur (`setPosition(id, x, y, z)` — signature vérifiée). */
export function teleport(playerId, pos) {
  try {
    api.setPosition(playerId, pos[0], pos[1], pos[2]);
  } catch (error) {
    reportError("teleport", error);
  }
}

/** Renvoie tout le monde au spawn d'attente. */
export function teleportAllToSpawn(playerIds) {
  for (const id of playerIds) teleport(id, SPAWN_POS);
}

/* ------------------------------------------------------------------ *
 * Nametags : le rôle doit se voir de loin
 * ------------------------------------------------------------------ */

const ROLE_STYLE = {
  hunter: { label: "HUNTER", colour: COLOURS.hunter },
  runner: { label: "RUNNER", colour: COLOURS.runner },
  waiting: { label: "WAITING", colour: COLOURS.muted },
};

/**
 * Pose le sous-titre du nametag d'un joueur. `nameTagInfo` attend
 * strictement des `StyledText[]` (jamais d'icône `{ icon }`) : les
 * morceaux sont construits ici, et nulle part ailleurs.
 *
 * `nameColour` : couleur de skin posée sur le NOM (le sous-titre de
 * rôle garde sa couleur — les deux informations restent lisibles).
 */
export function setNametag(playerId, role, nameColour) {
  const style = ROLE_STYLE[role] || ROLE_STYLE.waiting;
  const name = getEntityNameSafe(playerId);
  const tag = {
    content: [bold(name, nameColour || COLOURS.white)],
    subtitle: [bold(style.label, style.colour)],
    healthbar: { display: "never" },
  };
  try {
    api.setTargetedPlayerSettingForEveryone(playerId, "nameTagInfo", tag, true);
  } catch (error) {
    reportError("nametag", error);
  }
}

/* ------------------------------------------------------------------ *
 * Flèche de direction (les survivants savent où courir)
 * ------------------------------------------------------------------ */

/**
 * Pointe la flèche du joueur vers la ligne cible de la traversée.
 * `arena` : arène de la partie en cours (le hall d'accueil reste sur
 * l'arène par défaut).
 */
export function targetArrow(playerId, targetIsB, arena) {
  const map = arena || ARENA;
  const point = targetIsB ? map.arrowB : map.arrowA;
  const label = targetIsB ? "FINISH" : "START";
  try {
    api.setDirectionArrow(playerId, ARROW_ID, point, label, false, null);
  } catch (error) {
    reportError("targetArrow", error);
  }
}

export function clearArrow(playerId) {
  try {
    api.clearDirectionArrow(playerId, ARROW_ID);
  } catch (error) {
    reportError("clearArrow", error);
  }
}

/* ------------------------------------------------------------------ *
 * Panneau de droite (`RightInfoText`)
 * ------------------------------------------------------------------ */

function setRightInfo(playerId, parts) {
  try {
    if (typeof api.setClientOption === "function") {
      api.setClientOption(playerId, "RightInfoText", parts);
      return;
    }
    if (typeof api.setClientOptions === "function") {
      api.setClientOptions(playerId, { RightInfoText: parts });
    }
  } catch (error) {
    reportError("rightInfo", error);
  }
}

/** Rend le panneau au moteur (valeur par défaut : vide). */
export function clearRightInfo(playerId) {
  try {
    if (typeof api.setClientOptionToDefault === "function") {
      api.setClientOptionToDefault(playerId, "RightInfoText");
      return;
    }
  } catch (_) {
    /* Repli ci-dessous. */
  }
  setRightInfo(playerId, "");
}

function formatLeft(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(total / 60);
  const sec = total % 60;
  return min + ":" + (sec < 10 ? "0" : "") + sec;
}

/**
 * Met à jour le panneau de tous les joueurs, au plus une fois par seconde.
 * En intermission, le panneau est rendu une seule fois puis vidé.
 */
export function updateHud(game, players, now) {
  if (game.phase === "running") {
    if (now - updateHud.lastMs < 1_000) return;
    updateHud.lastMs = now;
    const left = RULES.timeLimitMs - (now - game.startedAt);
    for (const id of players) {
      const role = game.roles[id];
      if (role === "hunter") {
        setRightInfo(id, [
          bold("HUNTER", COLOURS.hunter, { fontSize: "18px" }),
          text("Catch every runner", COLOURS.soft, { fontSize: "14px" }),
          text(formatLeft(left) + " left", COLOURS.muted, { fontSize: "13px" }),
        ]);
      } else if (role === "runner") {
        setRightInfo(id, [
          bold("RUNNER", COLOURS.runner, { fontSize: "18px" }),
          text(
            "Crossing " + (game.leg + 1) + " of " + RULES.crossingsToWin,
            COLOURS.soft,
            { fontSize: "14px" },
          ),
          text(formatLeft(left) + " left", COLOURS.muted, { fontSize: "13px" }),
        ]);
      } else {
        setRightInfo(id, [
          bold("WAITING", COLOURS.muted, { fontSize: "18px" }),
          text("Match in progress", COLOURS.soft, { fontSize: "14px" }),
        ]);
      }
    }
    return;
  }
  /* Intermission : vider une seule fois, puis plus rien jusqu'au départ. */
  if (updateHud.clearedFor === game.intermissionEndsAt) return;
  updateHud.clearedFor = game.intermissionEndsAt;
  for (const id of players) clearRightInfo(id);
}
updateHud.lastMs = 0;
updateHud.clearedFor = null;

/* ------------------------------------------------------------------ *
 * Messages
 * ------------------------------------------------------------------ */

export function announce(parts) {
  sayAll(parts);
}

export function tell(playerId, parts) {
  say(playerId, parts);
}

export { COLOURS, bold, text };
