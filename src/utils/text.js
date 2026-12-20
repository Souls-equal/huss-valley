/* Mise en forme des messages de chat.
 *
 * Bloxd accepte, en plus d'une chaîne, un tableau de morceaux
 * `{ str, style: { color } }` : c'est la forme utilisée partout ici, pour
 * que les rôles et les comptes ressortent. Seules les fonctions d'envoi
 * dépendent de `api`.
 *
 * Zéro emoji (règle du projet) : uniquement des mots et des couleurs CSS.
 */

/** Un morceau de texte, coloré et éventuellement stylé. */
export function text(str, colour, style) {
  const part = { str: String(str) };
  const merged = {};
  if (colour) merged.color = colour;
  if (style && typeof style === "object") Object.assign(merged, style);
  if (Object.keys(merged).length) part.style = merged;
  return part;
}

/** Un morceau en gras. */
export function bold(str, colour, style) {
  const merged = {};
  if (style && typeof style === "object") Object.assign(merged, style);
  merged.color = merged.color || colour || "#ffffff";
  merged.fontWeight = "bold";
  return { str: String(str), style: merged };
}

/** Palette du jeu (couleurs CSS simples uniquement). */
export const COLOURS = {
  hunter: "#ff5555",
  runner: "#55ff88",
  gold: "#ffcc44",
  white: "#ffffff",
  soft: "#bbbbbb",
  muted: "#888888",
  announce: "#ffaa33",
};

/** Envoie une ligne à un joueur. `parts` peut être une chaîne ou un tableau. */
export function say(playerId, parts) {
  try {
    api.sendMessage(playerId, parts);
    return true;
  } catch (_) {
    return false;
  }
}

/** Envoie une ligne à tout le monde, avec repli joueur par joueur. */
export function sayAll(parts) {
  try {
    api.broadcastMessage(parts);
    return true;
  } catch (_) {
    let sent = false;
    try {
      const ids = api.getPlayerIds() || [];
      for (const id of ids) {
        if (say(id, parts)) sent = true;
      }
    } catch (_) {
      /* Rien à faire de plus. */
    }
    return sent;
  }
}
