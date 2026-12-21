/* Le shop du jeu : vote des maps + skins + armes cosmétiques.
 *
 * Trois catégories, des articles PAR JOUEUR (`createShopItemForPlayer` —
 * les votes, les achats et les équipements sont personnels) :
 *
 *   hv.mapvote : une tuile par map, bouton gratuit "Vote" ;
 *   hv.skins   : une tuile par skin (couleur de nom, fond de nametag,
 *                trainée), prix affiché, débité à la main (jamais de
 *                `cost` : Bloxd ne débite rien tout seul) ;
 *   hv.weapons : une tuile par variante d'arme des chasseurs.
 *
 * PENDANT UNE PARTIE, tout est caché : chaque article est réécrit avec
 * `hidden: true` — « Bloxd n'a pas de supprimer un article : hidden fait
 * le travail » (Golf-Rush). Un article caché ne montre NI son bouton NI
 * son éventuel bouton de suppression : pendant la partie, le shop est
 * vide, sans exception.
 */

import { CURRENCY, MAPS, SHOP, SKINS } from "../config.js";
import * as maps from "./maps.js";
import * as score from "./score.js";
import * as skins from "./skins.js";
import { getOnlinePlayers, hasApi, reportError } from "../utils/safe.js";
import { COLOURS, bold, text } from "../utils/text.js";

/** Catégories configurées (une fois par session). */
let categoriesReady = false;

function ensureCategories() {
  if (categoriesReady || !hasApi("configureShopCategory")) return;
  categoriesReady = true;
  try {
    api.configureShopCategory(SHOP.mapsCategory, {
      customTitle: SHOP.mapsTitle,
      description: SHOP.mapsDescription,
      sortPriority: 10,
    });
    api.configureShopCategory(SHOP.skinsCategory, {
      customTitle: SHOP.skinsTitle,
      description: SHOP.skinsDescription,
      sortPriority: 20,
    });
    api.configureShopCategory(SHOP.weaponsCategory, {
      customTitle: SHOP.weaponsTitle,
      description: SHOP.weaponsDescription,
      sortPriority: 30,
    });
  } catch (error) {
    reportError("shop.categories", error);
  }
}

/** Écrit une tuile pour un joueur, avec repli d'image si le bloc n'existe pas. */
function put(playerId, categoryKey, itemKey, item) {
  if (!hasApi("createShopItemForPlayer")) return;
  try {
    api.createShopItemForPlayer(playerId, categoryKey, itemKey, item);
  } catch (error) {
    reportError("shop.tile:" + itemKey, error);
    if (item.image && item.image !== "White Wool") {
      try {
        api.createShopItemForPlayer(playerId, categoryKey, itemKey, {
          ...item,
          image: "White Wool",
        });
      } catch (fallbackError) {
        reportError("shop.tile-fallback:" + itemKey, fallbackError);
      }
    }
  }
}

/* ------------------------------------------------------------------ *
 * Construction des tuiles
 * ------------------------------------------------------------------ */

function mapItem(mapIndex, voteCount, isCurrent, hidden) {
  const map = MAPS[mapIndex];
  const description = [
    text(voteCount + (voteCount === 1 ? " vote" : " votes"), COLOURS.gold, { fontWeight: "bold" }),
  ];
  if (isCurrent) description.push(text("\nPlaying now", COLOURS.runner));
  const item = {
    image: map.icon,
    customTitle: [text(map.name, COLOURS.white, { fontWeight: "bold" })],
    description,
    buyButtonText: [text("Vote", COLOURS.white)],
    sortPriority: 100 - mapIndex,
    canBuy: true,
  };
  if (hidden) item.hidden = true;
  return item;
}

/** Une ligne de description propre au type de skin (préfixe de l'id). */
function skinKindLine(skin) {
  const slot = skin.id.slice(0, skin.id.indexOf("."));
  if (slot === "tr") return "Particle trail, shown during matches.";
  if (slot === "bg") return "Colour behind your name and role.";
  if (slot === "wp") return "Weapon held by hunters - purely cosmetic.";
  return "Colour of your name above your head.";
}

function skinItem(playerId, skin, hidden, sortPriority) {
  const isOwned = skins.owned(playerId, skin.id);
  const isEquipped = skins.equipped(playerId, skin.id);
  const description = [
    text(skinKindLine(skin), COLOURS.soft),
    text("\n", COLOURS.soft),
  ];
  if (isOwned) {
    description.push(
      isEquipped
        ? text("Equipped - click to remove", COLOURS.runner, { fontWeight: "bold" })
        : text("Owned - click to equip", COLOURS.gold, { fontWeight: "bold" }),
    );
  } else {
    description.push(
      text("Price: ", COLOURS.soft),
      text(
        skin.price > 0 ? skin.price + " " + CURRENCY.label : "Free",
        COLOURS.gold,
        { fontWeight: "bold" },
      ),
      text(
        score.canAfford(playerId, skin.price) ? "" : " (not enough)",
        COLOURS.muted,
      ),
    );
  }
  const isTrail = skin.id.indexOf("tr.") === 0;
  const item = {
    image: skin.image || "White Wool",
    customTitle: [text(skin.name, COLOURS.white, { fontWeight: "bold" })],
    description,
    buyButtonText: [
      text(
        isOwned
          ? (isEquipped ? "Unequip" : "Equip")
          : skin.price > 0
            ? "Buy " + skin.price
            : "Get",
        COLOURS.white,
      ),
    ],
    sortPriority: sortPriority !== undefined ? sortPriority : isTrail ? 50 : 100,
    canBuy: isOwned || score.canAfford(playerId, skin.price),
    isSelected: isEquipped,
  };
  if (skin.colour && typeof skin.colour === "string") item.imageColour = skin.colour;
  if (hidden) item.hidden = true;
  return item;
}

/* ------------------------------------------------------------------ *
 * Rendu
 * ------------------------------------------------------------------ */

/**
 * (Ré)écrit TOUTES les tuiles d'un joueur. `phase` : "intermission" ou
 * "running" — pendant la partie, chaque tuile repart `hidden: true`.
 */
export function render(playerId, phase) {
  ensureCategories();
  const hidden = phase === "running";
  const online = getOnlinePlayers();
  const voteCounts = maps.counts(online);
  const currentId = maps.currentMap().id;

  for (let i = 0; i < MAPS.length; i++) {
    put(
      playerId,
      SHOP.mapsCategory,
      "map." + MAPS[i].id,
      mapItem(i, voteCounts[i], MAPS[i].id === currentId, hidden),
    );
  }
  for (const skin of SKINS.nametags) {
    put(playerId, SHOP.skinsCategory, skin.id, skinItem(playerId, skin, hidden));
  }
  for (const skin of SKINS.backgrounds) {
    put(playerId, SHOP.skinsCategory, skin.id, skinItem(playerId, skin, hidden));
  }
  for (const skin of SKINS.trails) {
    put(playerId, SHOP.skinsCategory, skin.id, skinItem(playerId, skin, hidden));
  }
  for (let i = 0; i < SKINS.weapons.length; i++) {
    const weapon = SKINS.weapons[i];
    put(
      playerId,
      SHOP.weaponsCategory,
      weapon.id,
      skinItem(playerId, weapon, hidden, SKINS.weapons.length - i),
    );
  }
}

/* File du rendu échelonné : réafficher tout le monde dans le même tick
 * fait laggé le jeu — un joueur par tick suffit (remplacée à chaque
 * nouvel affichage collectif). */
let pendingRenders = [];

/** Rendu pour tout le monde (votes comptés, scores changés…) — mis en
 * file, puis rendu un joueur par tick (`onTick`). */
export function renderAll(phase) {
  pendingRenders = getOnlinePlayers().map((id) => ({ id, phase }));
}

/** Pompé à chaque tick de partie (`match.onTick`) : un joueur de la
 * file rendu à la fois, ceux qui sont partis sont sautés. */
export function onTick() {
  if (pendingRenders.length === 0) return;
  const { id, phase } = pendingRenders.shift();
  if (getOnlinePlayers().indexOf(id) !== -1) render(id, phase);
}

/* ------------------------------------------------------------------ *
 * Clics (`onPlayerBoughtShopItem`)
 * ------------------------------------------------------------------ */

/**
 * Traite un clic. Renvoie `true` si l'appartenance au shop a été
 * reconnue (sinon le clic vient d'un autre système du monde).
 */
export function onBought(playerId, categoryKey, itemKey) {
  if (categoryKey === SHOP.mapsCategory) {
    onVote(playerId, itemKey);
    return true;
  }
  if (categoryKey === SHOP.skinsCategory || categoryKey === SHOP.weaponsCategory) {
    onSkin(playerId, itemKey);
    return true;
  }
  return false;
}

function onVote(playerId, itemKey) {
  if (!itemKey || itemKey.indexOf("map.") !== 0) return;
  const mapId = itemKey.slice(4);
  const index = MAPS.findIndex((map) => map.id === mapId);
  if (index < 0) return;
  if (maps.vote(playerId, index)) {
    try {
      api.sendMessage(playerId, [
        text("Vote recorded for ", COLOURS.soft),
        bold(MAPS[index].name, COLOURS.gold),
        text(".", COLOURS.soft),
      ]);
    } catch (error) {
      reportError("shop.voteMsg", error);
    }
    /* Les compteurs changent pour tout le monde. */
    renderAll(phaseOf());
  }
}

function onSkin(playerId, itemKey) {
  const result = skins.activate(playerId, itemKey, (price) => score.spend(playerId, price));
  const skin = skins.findSkin(itemKey);
  if (!skin) return;
  if (!result.ok) {
    try {
      api.sendMessage(playerId, [
        text(
          result.reason === "poor"
            ? "Not enough " + CURRENCY.label + " for " + skin.name + "."
            : "Unknown skin.",
          COLOURS.muted,
        ),
      ]);
    } catch (error) {
      reportError("shop.skinMsg", error);
    }
    render(playerId, phaseOf());
    return;
  }
  try {
    api.sendMessage(playerId, [
      text(
        result.reason === "bought"
          ? "Bought and equipped: "
          : result.reason === "equipped"
            ? "Equipped: "
            : "Removed: ",
        COLOURS.soft,
      ),
      bold(skin.name, COLOURS.gold),
      text(".", COLOURS.soft),
    ]);
  } catch (error) {
    reportError("shop.skinMsg", error);
  }
  render(playerId, phaseOf());
}

/* ------------------------------------------------------------------ *
 * Phase courante (pour re-rendre au bon moment)
 * ------------------------------------------------------------------ */

/* Le shop est rendu par `match.js` qui connaît la phase : ce module garde
 * un miroir léger pour ses propres re-renders (vote, achat). */
let currentPhase = "intermission";

export function setPhase(phase) {
  currentPhase = phase;
}

function phaseOf() {
  return currentPhase;
}
