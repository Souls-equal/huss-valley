/* Enveloppes défensives et journalisation dédupliquée.
 *
 * Dans Bloxd, une exception non attrapée dans `tick` peut couper
 * l'exécution ou noyer le chat. Chaque erreur distincte n'est journalisée
 * qu'une fois.
 */

const seenErrors = new Set();

export function reportError(context, error) {
  const detail = error && error.message ? error.message : String(error);
  const key = context + "::" + detail;
  if (seenErrors.has(key)) return;
  if (seenErrors.size > 200) seenErrors.clear();
  seenErrors.add(key);
  try {
    api.log("[Huss Valley] " + context + " - " + detail);
  } catch (_) {
    /* Rien à faire de plus : un log impossible ne doit pas relancer l'erreur. */
  }
}

export function resetErrorLog() {
  seenErrors.clear();
}

export function safeCall(context, fn, fallback) {
  try {
    return fn();
  } catch (error) {
    reportError(context, error);
    return fallback;
  }
}

export function hasApi(methodName) {
  return typeof api !== "undefined" && api !== null && typeof api[methodName] === "function";
}

/** Horloge du monde : `api.now()` de préférence, `Date.now()` en repli. */
export function getNow() {
  if (hasApi("now")) {
    try {
      const value = api.now();
      if (typeof value === "number" && Number.isFinite(value)) return value;
    } catch (_) {
      /* Repli ci-dessous. */
    }
  }
  return Date.now();
}

/** Liste des joueurs en ligne (jamais `null`). */
export function getOnlinePlayers() {
  if (!hasApi("getPlayerIds")) return [];
  try {
    const ids = api.getPlayerIds();
    return Array.isArray(ids) ? ids : [];
  } catch (error) {
    reportError("getPlayerIds", error);
    return [];
  }
}

/** Nom affiché d'une entité, avec repli neutre. */
export function getEntityNameSafe(id) {
  if (hasApi("getEntityName")) {
    try {
      const name = api.getEntityName(id);
      if (name) return String(name);
    } catch (_) {
      /* Repli ci-dessous. */
    }
  }
  return "Player";
}

/** Position d'une entité, ou `null` si elle est introuvable. */
export function getPos(id) {
  if (!hasApi("getPosition")) return null;
  try {
    const pos = api.getPosition(id);
    if (Array.isArray(pos) && pos.length >= 3) return pos;
  } catch (error) {
    reportError("getPosition", error);
  }
  return null;
}

/** Vrai si `playerId` est le propriétaire du monde (ou si le monde n'en a pas). */
export function isOwner(playerId) {
  if (!playerId) return false;
  let resolvedOwner = null;
  try {
    resolvedOwner =
      (typeof api !== "undefined" && api && api.ownerDbId) ||
      (typeof globalThis !== "undefined" && globalThis.ownerDbId) ||
      null;
  } catch (_) {
    return false;
  }
  /* Monde local sans propriétaire : tout le monde peut commander. */
  if (!resolvedOwner) return true;
  if (hasApi("getPlayerDbId")) {
    try {
      return api.getPlayerDbId(playerId) === resolvedOwner;
    } catch (_) {
      return false;
    }
  }
  return false;
}
