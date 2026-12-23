/*
 * Le banc d'essai du bundle.
 *
 * `world-code/worldCode.js` est chargé dans un contexte `vm` avec une fausse
 * `api` qui imite Bloxd : joueurs, positions, messages, nametags, flèches et
 * panneau HUD. C'est exactement le fichier qui sera collé dans F8, exécuté
 * avec une vraie boucle de ticks.
 *
 * Limite assumée : la physique est simulée (un joueur ne bouge que si le
 * test le déplace). Ce banc vérifie la LOGIQUE du jeu, pas le rendu du moteur.
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const BUNDLE = path.join(ROOT, "world-code", "worldCode.js");

/** Extrait tout le texte brut d'une chaîne ou d'un `CustomTextStyling`. */
export function flatten(parts) {
  if (parts === null || parts === undefined) return "";
  if (typeof parts === "string") return parts;
  if (Array.isArray(parts)) return parts.map(flatten).join("");
  if (typeof parts === "object") {
    if (typeof parts.str === "string") return parts.str;
    return "";
  }
  return String(parts);
}

/** Un monde Bloxd minimal mais suffisant pour jouer une partie. */
export function createWorld() {
  const state = {
    clock: 1_000_000,
    players: new Map(),
    messages: [],
    logs: [],
    /* Blocs posés dans le monde mocké (détection des murs). */
    blocks: new Map(),
    /* Nametags vus par tout le monde : [entityId, setting, value]. */
    entitySettings: [],
    /* Panneau HUD : [playerId, option, value]. */
    clientOptions: [],
    /* Flèches de direction. */
    directionArrows: [],
    directionCleared: [],
    random: 0.5,
    ownerDbId: null,
    /* Shop : catégories + tuiles par joueur. */
    shopCategories: new Map(),
    shop: new Map(),
    /* Devises : `id|playerId` -> { amount, config }. */
    currencies: new Map(),
    /* PlayerDb : `playerId|key` -> valeur (persiste après le départ). */
    playerDb: new Map(),
    /* Salves de particules émises. */
    particles: [],
    /* Impulsions d'esquive : [playerId, x, y, z]. */
    impulses: [],
    /* Directions du regard (getPlayerFacingInfo) : id -> [x, y, z]. */
    facing: new Map(),
    /* Animations jouées (animateEntity). */
    animations: [],
    /* Messages volants (sendFlyingMiddleMessage). */
    flyingMessages: [],
    /* Appels setWalkThroughRect : { playerId, pos1, pos2, type }. */
    walkThrough: [],
    /* Journal de l'inventaire artificiel (giveItem / removeItemName). */
    inventoryLog: [],
    /* setEveryoneSettingForPlayer : { playerId, setting, value, ... }. */
    everyoneSettings: [],
    /* Appels openShop : { playerId, toggle, forceCategoryKey }. */
    openedShops: [],
    /* Réponse automatique au choix Hero/Chicken ("chicken" | "hero" |
     * null) : le banc joue le survivant tiré au hasard. */
    autoChoice: "chicken",
  };

  const api = {
    ownerDbId: null,

    log(message) {
      state.logs.push(String(message));
    },
    now() {
      return state.clock;
    },

    /* --- joueurs --- */
    getPlayerIds() {
      return Array.from(state.players.keys());
    },
    playerIsInGame(id) {
      return state.players.has(id);
    },
    getEntityName(id) {
      const found = state.players.get(id);
      return found ? found.name : null;
    },
    getBlock(x, y, z) {
      return state.blocks.get(`${x},${y},${z}`) || null;
    },
    getPosition(id) {
      const found = state.players.get(id);
      return found ? found.pos.slice() : null;
    },
    setPosition(id, x, y, z) {
      const found = state.players.get(id);
      if (!found) return;
      const pos = Array.isArray(x) ? [x[0], x[1], x[2]] : [x, y, z];
      found.pos = pos.slice();
      found.teleports.push(pos.slice());
    },
    checkValid(id) {
      return state.players.has(id);
    },
    getPlayerDbId(id) {
      return "db-" + id;
    },

    /* --- interface --- */
    sendMessage(playerId, parts) {
      state.messages.push({ playerId, text: flatten(parts) });
    },
    broadcastMessage(parts) {
      state.messages.push({ playerId: null, text: flatten(parts) });
    },
    setClientOption(playerId, option, value) {
      /* Fidèle à Bloxd : erreur si le joueur n'est plus dans la partie. */
      if (!state.players.has(playerId)) {
        throw new Error(`setClientOption : joueur absent — ${playerId}`);
      }
      state.clientOptions.push([playerId, option, value]);
    },
    setClientOptions(playerId, options) {
      if (!state.players.has(playerId)) {
        throw new Error(`setClientOptions : joueur absent — ${playerId}`);
      }
      for (const key of Object.keys(options)) state.clientOptions.push([playerId, key, options[key]]);
    },
    setClientOptionToDefault(playerId, option) {
      if (!state.players.has(playerId)) {
        throw new Error(`setClientOptionToDefault : joueur absent — ${playerId}`);
      }
      state.clientOptions.push([playerId, option, null]);
    },
    setTargetedPlayerSettingForEveryone(entityId, setting, value) {
      state.entitySettings.push([entityId, setting, value]);
    },
    setDirectionArrow(playerId, id, position, text, showDistance, style) {
      state.directionArrows.push({ playerId, id, position, text, showDistance, style });
    },
    clearDirectionArrow(playerId, id) {
      state.directionCleared.push([playerId, id]);
    },

    /* --- shop --- */
    configureShopCategory(key, options) {
      state.shopCategories.set(key, { ...options });
    },
    createShopItemForPlayer(playerId, categoryKey, itemKey, item) {
      state.shop.set(playerId + "|" + categoryKey + "|" + itemKey, {
        ...item,
        categoryKey,
        itemKey,
      });
    },
    updateShopItemForPlayer(playerId, categoryKey, itemKey, patch) {
      const key = playerId + "|" + categoryKey + "|" + itemKey;
      const current = state.shop.get(key);
      if (!current) throw new Error("updateShopItemForPlayer: item missing");
      state.shop.set(key, { ...current, ...patch });
    },

    /* --- devise (score) --- */
    setCurrency(playerId, id, options) {
      state.currencies.set(id + "|" + playerId, {
        amount: Math.max(0, Math.floor(options.amount || 0)),
        config: { ...options },
      });
    },
    getCurrencyAmount(playerId, id) {
      const entry = state.currencies.get(id + "|" + playerId);
      return entry ? entry.amount : 0;
    },
    setCurrencyAmount(playerId, id, amount) {
      const entry = state.currencies.get(id + "|" + playerId);
      if (!entry) throw new Error("setCurrencyAmount: currency missing");
      entry.amount = Math.max(0, Math.floor(amount));
    },

    /* --- PlayerDb (survit même après le départ du joueur) --- */
    getPlayerDbValue(playerId, key) {
      const value = state.playerDb.get(playerId + "|" + key);
      return value === undefined ? null : value;
    },
    setPlayerDbValue(playerId, key, value) {
      state.playerDb.set(playerId + "|" + key, value);
    },

    /* --- particules --- */
    playParticleEffect(options) {
      /* TempParticleSystemOpts : tous les champs sont requis (la doc) —
       * un champ manquant lèverait dans le vrai Bloxd. */
      const required = [
        "texture", "minLifeTime", "maxLifeTime", "minEmitPower", "maxEmitPower",
        "minSize", "maxSize", "gravity", "velocityGradients", "colorGradients",
        "blendMode", "dir1", "dir2", "pos1", "pos2", "manualEmitCount", "hideDist",
      ];
      for (const key of required) {
        if (options[key] === undefined) {
          throw new Error("playParticleEffect : champ requis manquant — " + key);
        }
      }
      state.particles.push(JSON.parse(JSON.stringify(options)));
    },
    applyImpulse(id, x, y, z) {
      for (const value of [x, y, z]) {
        if (typeof value !== "number" || !Number.isFinite(value)) {
          throw new Error("applyImpulse : impulse non numérique — " + value);
        }
      }
      state.impulses.push([id, x, y, z]);
    },
    getPlayerFacingInfo(id) {
      const dir = state.facing.get(id) || [0, 0, -1];
      return { camPos: [0, 0, 0], dir: dir.slice(), angleDir: null, moveHeading: 0 };
    },
    animateEntity(id, animation, initialTimeFraction, animationSpeed) {
      /* AnimationSchema : animationDurationMs + nodeAnimations requis. */
      if (!animation || typeof animation.animationDurationMs !== "number" || !animation.nodeAnimations) {
        throw new Error("animateEntity : schéma d'animation invalide");
      }
      state.animations.push({ id, animation, initialTimeFraction, animationSpeed });
    },
    sendFlyingMiddleMessage(playerId, message, distanceFromAction, lifetimeMs) {
      state.flyingMessages.push({
        playerId,
        message: JSON.parse(JSON.stringify(message)),
        distanceFromAction,
        lifetimeMs,
      });
    },

    /* --- murs traversables --- */
    setWalkThroughRect(playerId, pos1, pos2, type) {
      state.walkThrough.push({
        playerId,
        pos1: [pos1[0], pos1[1], pos1[2]],
        pos2: [pos2[0], pos2[1], pos2[2]],
        type,
      });
    },

    /* --- inventaire (armes cosmétiques des chasseurs) --- */
    giveItem(playerId, itemName, itemAmount, attributes) {
      const amount = Math.max(1, Math.floor(itemAmount || 1));
      state.inventoryLog.push({ type: "give", playerId, itemName, amount });
      return amount;
    },
    removeItemName(playerId, itemName, amount) {
      const qty = Math.max(1, Math.floor(amount || 1));
      state.inventoryLog.push({ type: "remove", playerId, itemName, amount: qty });
    },
    clearInventory(playerId) {
      state.inventoryLog.push({ type: "clear", playerId });
    },

    /* --- settings par entité (canAttack, etc.) --- */
    setEveryoneSettingForPlayer(playerId, setting, value, includeNewJoiners) {
      state.everyoneSettings.push({ playerId, setting, value, includeNewJoiners });
    },

    /* --- shop par joueur : choix Hero / Chicken --- */
    configureShopCategoryForPlayer(playerId, categoryKey, config) {
      state.shopCategories.set(playerId + "|" + categoryKey, { ...config });
    },
    openShop(playerId, toggle, forceCategoryKey) {
      state.openedShops.push({
        playerId,
        toggle: !!toggle,
        forceCategoryKey: forceCategoryKey || null,
      });
    },
    deleteShopItem(categoryKey, itemKey) {
      const suffix = "|" + categoryKey + "|" + itemKey;
      let found = false;
      for (const key of Array.from(state.shop.keys())) {
        if (!key.endsWith(suffix)) continue;
        state.shop.delete(key);
        found = true;
      }
      if (!found) throw new Error("deleteShopItem: item missing: " + itemKey);
    },
  };

  /* `Math.random` contrôlé : le tirage des chasseurs doit être prévisible. */
  const math = Object.create(Math);
  math.random = () => state.random;

  const sandbox = {
    api,
    Math: math,
    Date: { now: () => state.clock },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(BUNDLE, "utf8"), sandbox, { filename: "worldCode.js" });

  /* Dès que la page du choix Hero/Chicken s'ouvre, le banc répond pour
   * le survivant concerné (désactivable avec `setAutoChoice(null)`). */
  function autoAnswerChoice() {
    if (!state.autoChoice) return;
    const want = state.autoChoice === "hero" ? "choice.hero" : "choice.chicken";
    for (const [key, item] of state.shop) {
      if (key.indexOf("|hv.choice|") === -1) continue;
      if (!key.endsWith("|" + want)) continue;
      if (item.hidden) continue;
      const playerId = key.slice(0, key.indexOf("|"));
      sandbox.onPlayerBoughtShopItem(playerId, "hv.choice", want, item, undefined);
      return;
    }
  }

  return {
    api,
    state,
    callbacks: sandbox,

    addPlayer(id, name, pos) {
      state.players.set(id, { name, pos: pos.slice(), teleports: [] });
    },
    removePlayer(id) {
      state.players.delete(id);
    },
    movePlayer(id, pos) {
      const found = state.players.get(id);
      if (found) found.pos = pos.slice();
    },
    /** Clic dans le monde (`onPlayerClick`) sur le bloc (x, y, z). */
    click(id, x, y, z, targetEId) {
      sandbox.onPlayerClick(id, false, x, y, z, "Stone", targetEId ?? null);
    },
    player(id) {
      return state.players.get(id) || null;
    },

    /** Avance l'horloge et fait tourner la boucle de ticks. */
    tick(times) {
      for (let i = 0; i < (times || 1); i++) {
        state.clock += 50;
        sandbox.tick();
        autoAnswerChoice();
      }
    },

    /** Réponse automatique au choix : "chicken" (défaut), "hero", null. */
    setAutoChoice(mode) {
      state.autoChoice = mode;
    },

    /** Tout le chat, une ligne par message. */
    chat() {
      return state.messages.map((m) => m.text).join("\n");
    },
    /** Dernier message reçu par ce joueur (`null` = diffusion). */
    lastMessageTo(playerId) {
      for (let i = state.messages.length - 1; i >= 0; i--) {
        const m = state.messages[i];
        if (m.playerId === playerId) return m.text;
      }
      return null;
    },

    /** Nametag vu par tout le monde pour cette entité (dernier en date). */
    nametag(id) {
      let tag = null;
      for (const [entityId, setting, value] of state.entitySettings) {
        if (entityId === id && setting === "nameTagInfo") tag = value;
      }
      return tag;
    },
    /** Texte du panneau HUD d'un joueur (dernier en date, null = vidé). */
    hud(playerId) {
      let value = null;
      for (const [id, option, v] of state.clientOptions) {
        if (id === playerId && option === "RightInfoText") value = v;
      }
      return value;
    },
    /** Texte middleTextTop d'un joueur (dernier en date, null = jamais mis). */
    middleText(playerId) {
      let value = null;
      for (const [id, option, v] of state.clientOptions) {
        if (id === playerId && option === "middleTextTop") value = v;
      }
      return value;
    },
    /** Flèche active d'un joueur (dernier en date, null = aucune). */
    arrow(playerId) {
      let found = null;
      for (const entry of state.directionArrows) {
        if (entry.playerId === playerId) found = entry;
      }
      for (const [id] of state.directionCleared) {
        if (id === playerId) found = null;
      }
      return found;
    },

    /* --- shop / score / skins --- */

    /** Change le tirage aléatoire (décisions du moteur et des votes). */
    setRandom(value) {
      state.random = value;
    },
    /** Toutes les tuiles de shop d'un joueur (copie hors realm vm). */
    shopItems(playerId) {
      const out = [];
      for (const [key, item] of state.shop) {
        if (!key.startsWith(playerId + "|")) continue;
        out.push(JSON.parse(JSON.stringify(item)));
      }
      return out;
    },
    /** Une tuile précise (ou null). */
    shopItem(playerId, categoryKey, itemKey) {
      const item = state.shop.get(playerId + "|" + categoryKey + "|" + itemKey);
      return item ? JSON.parse(JSON.stringify(item)) : null;
    },
    /** Configuration des catégories. */
    shopCategories() {
      return JSON.parse(JSON.stringify(Array.from(state.shopCategories.entries())));
    },
    /** Solde d'une devise (null = jamais créée). */
    currency(playerId, id) {
      const entry = state.currencies.get((id || "score") + "|" + playerId);
      return entry ? entry.amount : null;
    },
    /** Valeur brute du PlayerDb. */
    dbValue(playerId, key) {
      const value = state.playerDb.get(playerId + "|" + key);
      return value === undefined ? null : value;
    },
    /** Salves de particules émises (copies). */
    particleBursts() {
      return state.particles.slice();
    },
    /** Impulsions d'esquive émises (copies). */
    impulses() {
      return state.impulses.slice();
    },
    /** Direction du regard d'un joueur (défaut : nord). */
    setFacing(id, dir) {
      state.facing.set(id, dir.slice());
    },
    /** Animations jouées (copies). */
    animations() {
      return state.animations.slice();
    },
    /** Messages volants reçus par un joueur (copies). */
    flyingMessages(playerId) {
      return state.flyingMessages.filter((entry) => entry.playerId === playerId);
    },
    /** Clic sur une tuile du shop. */
    buy(playerId, categoryKey, itemKey) {
      const item = state.shop.get(playerId + "|" + categoryKey + "|" + itemKey);
      sandbox.onPlayerBoughtShopItem(playerId, categoryKey, itemKey, item || undefined, undefined);
    },
    /** Départ propre : retrait + callback onPlayerLeave. */
    leavePlayer(id) {
      state.players.delete(id);
      if (typeof sandbox.onPlayerLeave === "function") sandbox.onPlayerLeave(id);
    },

    /** Dernier `type` WalkThroughType appliqué pour ce joueur et le mur
     * commençant à `wallZ` (37 sud, 90 nord) — `null` = jamais touché. */
    walkThroughType(playerId, wallZ) {
      let type = null;
      for (const entry of state.walkThrough) {
        if (entry.playerId !== playerId) continue;
        if (entry.pos1[2] !== wallZ) continue;
        type = entry.type;
      }
      return type;
    },
    /** Tous les appels setWalkThroughRect d'un joueur. */
    walkThroughCalls(playerId) {
      return state.walkThrough.filter((entry) => entry.playerId === playerId);
    },

    /** Pose un bloc dans le monde mocké (détection des murs). */
    setBlock(x, y, z, name) {
      state.blocks.set(`${x},${y},${z}`, name);
    },

    /* --- inventaire / settings d'entité --- */

    /** Journal complet des dons/retraits d'un joueur (copies). */
    inventoryLog(playerId) {
      return state.inventoryLog
        .filter((entry) => entry.playerId === playerId)
        .map((entry) => ({ ...entry }));
    },
    /** Le joueur tient-il encore cet objet ? (dernier état du journal ;
     * un `clear` (balayage d'inventaire) remet le compte à zéro) */
    holdsItem(playerId, itemName) {
      let count = 0;
      for (const entry of state.inventoryLog) {
        if (entry.playerId !== playerId) continue;
        if (entry.type === "clear") {
          count = 0;
          continue;
        }
        if (entry.itemName !== itemName) continue;
        count += entry.type === "give" ? 1 : -1;
      }
      return count > 0;
    },
    /** Dernier setEveryoneSettingForPlayer d'un joueur (null = jamais). */
    everyoneSetting(playerId, setting) {
      let found = null;
      for (const entry of state.everyoneSettings) {
        if (entry.playerId === playerId && entry.setting === setting) found = { ...entry };
      }
      return found;
    },
    /** Dernier openShop pour ce joueur (null = jamais). */
    openedShop(playerId) {
      let found = null;
      for (const entry of state.openedShops) {
        if (entry.playerId === playerId) found = { ...entry };
      }
      return found;
    },
    /** Dernière vitesse d'un joueur (speedMultiplier, défaut 1). */
    speed(playerId) {
      let value = 1;
      for (const [id, option, v] of state.clientOptions) {
        if (id === playerId && option === "speedMultiplier") value = v;
      }
      return value;
    },
    /** Dernière valeur d'une option de client (null = jamais posée). */
    clientOption(playerId, option) {
      let value = null;
      for (const [id, key, v] of state.clientOptions) {
        if (id === playerId && key === option) value = v;
      }
      return value;
    },
  };
}
