/* Boucle de partie : relie le moteur pur (`core/engine.js`) à l'API.
 *
 * À chaque tick : lecture des positions, décompte du vote des maps (si
 * l'intermission se termine), `step()` du moteur, puis application des
 * événements (téléports, messages, nametags, flèche, HUD, crédits de
 * score, shop). Aucune décision de jeu ne prend place ici — elle
 * appartient au moteur ; les crédits, eux, sont posés ici (c'est de
 * l'argent, pas du jeu).
 */

import { CURRENCY, RULES, SCORE, SHOP, SPAWN_POS } from "../config.js";
import { createGame, forceStart, startLine, step } from "../core/engine.js";
import { getNow, getOnlinePlayers, getPos, hasApi, reportError } from "../utils/safe.js";
import { COLOURS, bold, text } from "../utils/text.js";
import * as combat from "./combat.js";
import * as hud from "./hud.js";
import * as maps from "./maps.js";
import * as score from "./score.js";
import * as shop from "./shop.js";
import * as skins from "./skins.js";
import * as walls from "./walls.js";

/** État vivant du serveur (recréé à chaque rechargement du World Code). */
let game = null;

function ensureGame() {
  if (!game) {
    game = createGame(getNow());
    shop.setPhase("intermission");
  }
  return game;
}

/** Nametag : rôle du moteur + couleurs de skin du joueur (nom et fond). */
function tag(playerId, role) {
  hud.setNametag(
    playerId,
    role,
    skins.nametagColour(playerId),
    skins.nametagBackground(playerId),
  );
}

/* ------------------------------------------------------------------ *
 * Prises au clic (`onPlayerClick` du chasseur) et dégâts bloqués
 * ------------------------------------------------------------------ */

/* File des clics-attaques du chasseur, vidée à chaque tick vers le
 * moteur (`ctx.hits`) : la décision (conversion ou non) reste dans
 * `core/engine.js`, avec les mêmes règles de zone que le toucher par
 * distance. Le callback de dégâts, lui, renvoie toujours
 * "preventDamage" — aucun dégât entre joueurs. */
const pendingHits = [];

/** Le clic du chasseur sur une cible à portée part en file. */
function queueAttack(id, targetEId) {
  if (!targetEId || targetEId === id) return;
  const from = api.getPosition(id);
  const to = api.getPosition(targetEId);
  if (!from || !to) return;
  const dx = from[0] - to[0];
  const dy = from[1] - to[1];
  const dz = from[2] - to[2];
  if (dx * dx + dy * dy + dz * dz > RULES.attackReach * RULES.attackReach) return;
  pendingHits.push({ from: id, to: targetEId });
}

/**
 * Un joueur frappe un autre : **tous** les dégâts entre joueurs sont
 * bloqués (retour `"preventDamage"`), donc plus aucun hit ne part de
 * ce callback. La capture passe par le clic du chasseur sur une cible
 * à portée (`queueAttack`) ou par le toucher de 2.2 blocs
 * (`core/engine.js`). Appelé par le callback Bloxd, hors tick.
 */
export function onDamage() {
  return "preventDamage";
}

/* ------------------------------------------------------------------ *
 * Clics (`onPlayerClick`) : prise du chasseur, esquive du survivant
 * ------------------------------------------------------------------ */

/* Clic dans le monde, avec `targetEId` = l'entité cliquée (un joueur
 * est sa propre entité). Le chasseur convertit la cible à portée
 * (`queueAttack` ; le moteur applique les règles de zone au tick
 * suivant). Le survivant non gelé fait son esquive — code du
 * propriétaire (impulsion dans la direction du regard, particules
 * derrière, genou glissé), encadré par la recharge de
 * `RULES.dashCooldownMs`. Un joueur gelé (attente du choix, survivant
 * qui attend son hero) ne fait rien. */
export function onPlayerClick(id, targetEId) {
  const state = ensureGame();
  if (state.phase !== "running") return;
  if (frozen.has(id)) return;
  if (state.roles[id] === "hunter") {
    queueAttack(id, targetEId);
    return;
  }
  if (state.roles[id] !== "runner") return;
  const now = getNow();
  if (now < (state.dashAt[id] || 0)) {
    /* Secondes restantes affichées dans le message du propriétaire. */
    const seconds = Math.ceil(((state.dashAt[id] || 0) - now) / 1000);
    api.sendFlyingMiddleMessage(id, [
      {str:"Huss", style:{color:"#E2CE73"}}, // nom
      {str:" not ready"},
      {str:" " + seconds + "s", style:{color:"#E2CE73"}} // recharge
    ], 100, 1000)
    return;
  }
  state.dashAt[id] = now + RULES.dashCooldownMs;
  /* Invincible à la capture pendant `dashInvincibleMs`. */
  state.dashInvincibleUntil[id] = now + RULES.dashInvincibleMs;

  let dir = api.getPlayerFacingInfo(id).dir
  api.applyImpulse(id, dir[0]*22, -10, dir[2]*22)

  // Direction inverse du regard
  let backX = -dir[0];
  let backZ = -dir[2];

  let [x, y, z] = api.getPosition(id);
  y += 0.7;

  // Zone d'émission derrière le joueur
  let distance = -2;
  let width = 0.35;

  let centerX = x + backX * distance;
  let centerZ = z + backZ * distance;

  api.playParticleEffect({
    // Dispersion orientée vers l'arrière
    dir1: [backX - width, 0.05, backZ - width],
    dir2: [backX + width, 0.05, backZ + width],

    // Zone d'émission derrière le joueur
    pos1: [
      centerX - width,
      y - 0.3,
      centerZ - width
    ],
    pos2: [
      centerX + width,
      y + 0.3,
      centerZ + width
    ],

    texture: "z-particle",
    minLifeTime: 1.35,
    maxLifeTime: 1.9,
    minEmitPower: 3,
    maxEmitPower: 18,
    minSize: 0.15,
    maxSize: 0.25,
    manualEmitCount: 30,
    gravity: [0, -24, 0],
    colorGradients: [
      {
        timeFraction: 0,
        minColor: [227, 164, 104, 0],
        maxColor: [241, 255, 138, 0],
      },
      {
        timeFraction: 0.95,
        minColor: [213, 160, 68, 0],
        maxColor: [255, 255, 255, 0],
      },
    ],
    velocityGradients: [
      {timeFraction: 0, factor: 0.5, factor2: 0.5},
      {timeFraction: 1, factor: 0.1, factor2: 0.1},
    ],
    blendMode: 0,
    hideDist: 60,
  });

  let kneeSlide = {
    animationDurationMs: 260,
    loop: false,
    nodeAnimations: {
      TorsoNode: {
        timeline: [
          {timeFraction: 0, rotation: [0, 0, 0], position: [0, 0, 0]},
          {timeFraction: 0.15, rotation: [-0.25, 0, 0], position: [0, -0.3, 0]},
          {timeFraction: 0.75, rotation: [-0.25, 0, 0], position: [0, -0.3, 0]},
          {timeFraction: 1, rotation: [0, 0, 0], position: [0, 0, 0]}
        ]
      },

      HeadMesh: {
        timeline: [
          {timeFraction: 0, rotation: [0, 0, 0]},
          {timeFraction: 0.15, rotation: [0.2, 0, 0]},
          {timeFraction: 0.75, rotation: [0.2, 0, 0]},
          {timeFraction: 1, rotation: [0, 0, 0]}
        ]
      },

      LegRightMesh: {
        timeline: [
          {timeFraction: 0, rotation: [0, 0, 0], position: [0, 0, 0]},
          {timeFraction: 0.15, rotation: [-1.4, 0, 0], position: [0, -0.45, 0]},
          {timeFraction: 0.75, rotation: [-1.4, 0, 0], position: [0, -0.45, 0]},
          {timeFraction: 1, rotation: [0, 0, 0], position: [0, 0, 0]}
        ]
      },

      LegLeftMesh: {
        timeline: [
          {timeFraction: 0, rotation: [0, 0, 0], position: [0, 0, 0]},
          {timeFraction: 0.15, rotation: [-1.4, 0, 0], position: [0, -0.45, 0]},
          {timeFraction: 0.75, rotation: [-1.4, 0, 0], position: [0, -0.45, 0]},
          {timeFraction: 1, rotation: [0, 0, 0], position: [0, 0, 0]}
        ]
      },

      ArmRightMesh: {
        timeline: [
          {timeFraction: 0, rotation: [0, 0, 0]},
          {timeFraction: 0.15, rotation: [2.2, 0, -0.3]},
          {timeFraction: 0.75, rotation: [2.2, 0, -0.3]},
          {timeFraction: 1, rotation: [0, 0, 0]}
        ]
      },

      ArmLeftMesh: {
        timeline: [
          {timeFraction: 0, rotation: [0, 0, 0]},
          {timeFraction: 0.15, rotation: [2.2, 0, 0.3]},
          {timeFraction: 0.75, rotation: [2.2, 0, 0.3]},
          {timeFraction: 1, rotation: [0, 0, 0]}
        ]
      }
    }
  };

  api.animateEntity(id, kneeSlide, 0, 1);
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

  /* Première passe : les joueurs déjà présents au chargement du code
   * doivent pouvoir être visés et frappés (canAttack). */
  combat.sweepAttack(players);

  /* La partie va démarrer ce tick : le vote est décompté AVANT le
   * moteur, pour que l'arène de la nouvelle partie soit déjà la
   * gagnante (placements, flèches, murs traversables — tout part de là). */
  const startingNow =
    state.phase === "intermission" &&
    players.length >= RULES.minPlayers &&
    (state.forceStart || now >= state.intermissionEndsAt);
  if (startingNow) maps.resolveNext(players, Math.random);

  /* Arène = la map votée : positions fixes, rien à détecter. */
  const arena = maps.currentArena();
  const positions = snapshot(players);
  const hits = pendingHits.splice(0, pendingHits.length);
  const events = step(state, { now, players, positions, random: Math.random, arena, hits });
  for (const event of events) applyEvent(state, event, players);

  /* Immobilisation : gel avant le choix, puis (pendant la tentative
   * hero) sauf le hero. Pas de téléport — on coupe la vitesse de
   * déplacement (speedMultiplier 0) et on la remet à 1 ensuite. */
  updateFreeze(state, players);

  /* Inventaire : balayage très fréquent (objets étrangers purgés,
   * arme du chasseur remise aussitôt). */
  sweepInventory(state, players, now);

  /* Shop : un joueur rendu par tick (réafficher tous d'un coup lagge). */
  shop.onTick();

  /* Trainées : uniquement pendant les parties (choix du joueur). */
  skins.onTick(now, state.phase, players, positions);
  hud.updateHud(state, players, now);
}

/* ------------------------------------------------------------------ *
 * Balayage de l'inventaire
 * ------------------------------------------------------------------ */

/* Purge les inventaires très souvent (`RULES.inventorySweepMs`) : les
 * objets ramassés ou laissés par le décor n'ont rien à faire là. Le
 * chasseur est réarmé juste après (son arme cosmétique fait partie du
 * jeu, pas du butin). */
function sweepInventory(state, players, now) {
  if (!hasApi("clearInventory")) return;
  if (now - (state.lastSweepAt || 0) < RULES.inventorySweepMs) return;
  state.lastSweepAt = now;
  for (const id of players) {
    try {
      api.clearInventory(id);
    } catch (error) {
      reportError("sweepInventory", error);
      return;
    }
    if (state.phase === "running" && state.roles[id] === "hunter") {
      combat.rearm(id);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Immobilisation des joueurs (gel + tentative hero)
 * ------------------------------------------------------------------ */

/* Joueurs dont la vitesse est à 0. Le gel ne déplace personne : on
 * coupe `speedMultiplier` à 0, puis on rend la vitesse de course dès
 * que la manche repart — `RULES.hunterSpeed` (0,9) pour un chasseur,
 * 1 pour les autres. Pendant la tentative hero, le hero et les
 * chasseurs courent, les autres survivants restent à l'arrêt. */
const frozen = new Set();
/* Dernière vitesse appliquée par joueur (id -> `speedMultiplier`) :
 * on ne réécrit l'option que quand elle change — y compris quand un
 * rôle bascule en cours de route (converti, promu). */
const speeds = new Map();

function updateFreeze(state, players) {
  const choice = state.choice;
  const want = new Set();
  if (state.phase === "running" && choice) {
    const hero = choice.phase === "hero" ? choice.heroId : null;
    for (const id of players) {
      if (hero && (id === hero || state.roles[id] === "hunter")) continue;
      want.add(id);
    }
  }
  for (const id of [...frozen]) {
    if (want.has(id)) continue;
    frozen.delete(id);
  }
  for (const id of want) {
    if (frozen.has(id)) continue;
    frozen.add(id);
  }
  for (const id of players) {
    const wanted = wantedSpeed(state, id);
    if (speeds.get(id) === wanted) continue;
    setSpeed(id, wanted);
    speeds.set(id, wanted);
  }
}

/** Vitesse voulue d'un joueur en ligne : 0 s'il est gelé, sinon la
 * vitesse de course de son rôle (chasseur ralenti de 10 %). */
function wantedSpeed(state, id) {
  if (frozen.has(id)) return 0;
  return state.roles[id] === "hunter" ? RULES.hunterSpeed : 1;
}

function setSpeed(id, value) {
  if (!hasApi("setClientOption")) return;
  /* Un joueur peut quitter pile à ce moment : toucher l'option d'un
   * joueur parti fait lever une erreur (clientOption) — on saute. */
  if (hasApi("playerIsInGame") && !api.playerIsInGame(id)) return;
  try {
    api.setClientOption(id, "speedMultiplier", value);
  } catch (error) {
    reportError("setSpeed", error);
  }
}

/* ------------------------------------------------------------------ *
 * onPlayerJoin / onPlayerLeave
 * ------------------------------------------------------------------ */

/* Options de client posées à l'arrivée (liste du propriétaire) :
 * pas de crafting, coordonnées masquées, inventaire standard (pas le
 * plein écran), objets non déplaçables, fond d'inventaire sombre (noir
 * doux, pas de noir pur), aucune aura par niveau. */
const JOIN_CLIENT_OPTIONS = [
  ["auraPerLevel", 0],
  ["canCraft", false],
  ["hideCoordinates", true],
  ["inventoryColourOverride", "#1a1a1a"],
  ["inventoryItemsMoveable", false],
  ["useFullInventory", false],
];

function applyClientOptions(playerId) {
  if (!hasApi("setClientOption")) return;
  for (const [option, value] of JOIN_CLIENT_OPTIONS) {
    try {
      api.setClientOption(playerId, option, value);
    } catch (error) {
      reportError("clientOptions." + option, error);
    }
  }
}

export function onPlayerJoin(playerId) {
  const state = ensureGame();
  if (!playerId) return;

  /* Score et skins se chargent à l'arrivée (persistés entre les parties
   * et les sessions via PlayerDb). */
  score.initPlayer(playerId);
  skins.load(playerId);

  /* Cible visible et frappable pour les autres (canAttack). */
  combat.enableAttack(playerId);
  /* Réglages de confort du client (JOIN_CLIENT_OPTIONS). */
  applyClientOptions(playerId);

  /* On est toujours téléporté au spawn en rejoignant. */
  hud.teleport(playerId, SPAWN_POS);
  /* Pas de texte de choix périmé d'une partie précédente. */
  hud.clearMiddleText(playerId);
  if (state.phase === "running") {
    hud.tell(playerId, [
      text("A match is in progress - you will join the next one.", COLOURS.soft),
    ]);
  }
  tag(playerId, state.roles[playerId] || "waiting");

  /* Shop personnel — caché si une partie est déjà en cours. */
  shop.setPhase(state.phase);
  shop.render(playerId, state.phase);
}

export function onPlayerLeave(playerId) {
  if (!playerId) return;
  maps.forget(playerId);
  skins.forget(playerId);
  score.forget(playerId);
  combat.forget(playerId);
  /* La vitesse repart de zéro à son retour (option du client propre). */
  speeds.delete(playerId);
  /* Les votes ont changé : le shop des autres se recalcule. */
  shop.renderAll(ensureGame().phase);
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

    case "saved":
      /* Prise bloquée par l'invincibilité du dash : le survivant est
       * prévenu (une seule fois par dash, cf. engine.notifySaved). */
      api.sendFlyingMiddleMessage(event.runnerId, [
        { str: "Huss", style: { color: "#E2CE73" } },
        { str: " protected you!" },
      ], 100, 1000);
      break;

    case "promoted":
      applyPromoted(state, event);
      break;

    case "legDone":
      applyLegDone(state, event);
      break;

    case "end":
      applyEnd(state, event, players);
      break;

    case "choicePrompt":
      applyChoicePrompt(event);
      break;

    case "choiceMade":
      applyChoiceMade(event);
      break;

    case "heroCross":
      applyHeroCross(event);
      break;

    case "heroEnd":
      applyHeroEnd(event);
      break;

    default:
      break;
  }
}

function applyStart(state, event) {
  /* Partie en cours : le shop entier disparaît, sans exception. */
  shop.setPhase("running");
  shop.renderAll("running");

  hud.announce([bold("The hunt begins!", COLOURS.announce)]);
  for (const id of event.hunters) {
    hud.teleport(id, event.placements[id]);
    hud.tell(id, [text("You are a ", COLOURS.soft), bold("HUNTER", COLOURS.hunter), text(" - catch every runner!", COLOURS.soft)]);
    tag(id, "hunter");
    hud.clearArrow(id);
    /* Seul le mur de la zone de départ est ouvert au chasseur (il ne
     * peut s'en servir qu'une fois relâché du gel) ; le mur de
     * l'arrivée reste solide : pas d'entrée dans la zone d'arrivée.
     * Ce mur inverse à chaque manche (cf. applyLegDone). */
    walls.grantHunter(id, state.arena, startLine(state, state.arena));
    /* Son arme cosmétique (ou l'épée de bois par défaut). */
    combat.armHunter(id);
  }
  for (const id of event.runners) {
    hud.teleport(id, event.placements[id]);
    hud.tell(id, [
      text("You are a ", COLOURS.soft),
      bold("RUNNER", COLOURS.runner),
      text(" - cross the valley without getting caught!", COLOURS.soft),
    ]);
    tag(id, "runner");
    hud.targetArrow(id, state.targetIsB, state.arena);
    /* Les deux murs sont traversables pour un survivant. */
    walls.grant(id, state.arena);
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
  tag(event.runnerId, "hunter");
  hud.clearArrow(event.runnerId);
  /* Converti : le mur de la zone de départ de la manche courante lui
   * redevient traversable, le mur de l'arrivée reste solide. */
  walls.grantHunter(event.runnerId, state.arena, startLine(state, state.arena));
  /* Il chasse dans la foulée : il reçoit son arme. */
  combat.armHunter(event.runnerId);
  /* Anti-camp (fin de tentative hero) : les chasseurs sont replacés sur
   * leur ligne, le converti compris. */
  releaseHunters(event);

  /* Barème : +5 points par attrapage, crédités en direct. */
  if (SCORE.catch > 0) {
    score.addScore(event.hunterId, SCORE.catch);
    hud.tell(event.hunterId, [
      text("You caught ", COLOURS.soft),
      bold(name, COLOURS.gold),
      text("  +" + SCORE.catch + " points.", COLOURS.soft),
    ]);
  }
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
  /* Positions fixes : rien à redétecter, les rects des survivants ne
   * bougent pas d'une manche à l'autre. Le mur traversable du
   * chasseur INVERSE en revanche à chaque manche : les survivants
   * repartent de l'autre côté (targetIsB a basculé avant l'événement),
   * donc chaque chasseur reçoit le mur de départ de la nouvelle
   * manche — grantHunter remet les deux types, pas de révocation
   * nécessaire. */
  for (const id of Object.keys(state.roles)) {
    if (state.roles[id] !== "hunter") continue;
    walls.grantHunter(id, state.arena, startLine(state, state.arena));
  }
  /* Replacer tout le monde pour la nouvelle manche : survivants sur la
   * ligne du côté d'où ils viennent, chasseurs (y compris les nouveaux)
   * sur leur ligne. */
  for (const id of Object.keys(event.reposition || {})) {
    hud.teleport(id, event.reposition[id]);
  }
  for (const id of Object.keys(state.roles)) {
    if (state.roles[id] === "runner") hud.targetArrow(id, state.targetIsB, state.arena);
  }
}

/** Un survivant prend le relais quand plus aucun chasseur n'est en jeu. */
function applyPromoted(state, event) {
  hud.announce([
    bold(safeName(event.id) + " is now a HUNTER!", COLOURS.hunter),
    text(" No hunter left - the hunt continues!", COLOURS.soft),
  ]);
  hud.tell(event.id, [
    text("No hunter left - you are now a ", COLOURS.soft),
    bold("HUNTER", COLOURS.hunter),
    text(".", COLOURS.soft),
  ]);
  tag(event.id, "hunter");
  hud.clearArrow(event.id);
  walls.grantHunter(event.id, state.arena, startLine(state, state.arena));
  combat.armHunter(event.id);
}

function applyEnd(state, event, players) {
  /* Fin de partie : le shop revient (vote pour la prochaine map). */
  shop.setPhase("intermission");
  shop.renderAll("intermission");

  if (event.winner === "hunters") {
    hud.announce([
      bold("The Hunters win", COLOURS.hunter),
      text(" - no runner left!", COLOURS.soft),
    ]);
  } else {
    /* Plus aucun survivant ne gagne jamais : défense contre un état
     * inattendu. */
    hud.announce([bold("The Runners win", COLOURS.runner), text(".", COLOURS.soft)]);
  }

  /* Barème : points de classement (traversées puis attrapages). */
  for (const standing of event.standings || []) {
    if (players.indexOf(standing.id) === -1) continue;
    if (standing.points > 0) score.addScore(standing.id, standing.points);
    hud.tell(standing.id, [
      text("Place #" + standing.rank + "  ", COLOURS.soft),
      text("+" + standing.points + " points", COLOURS.gold, { fontWeight: "bold" }),
      text(
        "  (" + standing.crossings + " crossings, " + standing.catches + " catches)",
        COLOURS.muted,
      ),
    ]);
  }

  for (const id of players) {
    hud.clearArrow(id);
    hud.teleport(id, SPAWN_POS);
    /* Plus d'invitation / de choix affiché en haut de l'écran. */
    hud.clearMiddleText(id);
    const role = state.roles[id] || "waiting";
    tag(id, role);
    /* Fin de partie : les murs redeviennent solides pour tout le monde. */
    walls.revoke(id, state.arena);
    /* Les armes cosmétiques sont retirées : la prochaine partie les
     * redonnera (nouveau tirage, nouvelle variante éventuelle). */
    combat.disarm(id);
  }
}

/* ------------------------------------------------------------------ *
 * Choix Hero / Chicken (entre deux manches)
 * ------------------------------------------------------------------ */

/** Supprime les deux tuiles de choix ouvertes pour ce survivant. */
function clearChoiceTiles(playerId) {
  for (const key of [SHOP.choiceHeroKey, SHOP.choiceChickenKey]) {
    try {
      if (hasApi("deleteShopItem")) api.deleteShopItem(SHOP.choiceCategory, key);
    } catch (error) {
      /* Repli si la suppression échoue : on cache la tuile. */
      try {
        if (hasApi("updateShopItemForPlayer")) {
          api.updateShopItemForPlayer(playerId, SHOP.choiceCategory, key, { hidden: true });
        }
      } catch (_) {
        /* La tuile n'existe plus : rien à faire. */
      }
    }
  }
}

/** Ouvre la page du choix pour le survivant tiré au hasard. */
function applyChoicePrompt(event) {
  const id = event.id;
  try {
    if (hasApi("configureShopCategoryForPlayer")) {
      api.configureShopCategoryForPlayer(id, SHOP.choiceCategory, {
        customTitle: SHOP.choiceTitle,
        description: SHOP.choiceDescription,
        sortPriority: 5,
      });
    }
    if (hasApi("createShopItemForPlayer")) {
      api.createShopItemForPlayer(id, SHOP.choiceCategory, SHOP.choiceHeroKey, {
        image: "Knight Sword",
        customTitle: [bold("Hero", COLOURS.gold)],
        description: [
          text(
            "Cross alone for +" +
              SCORE.heroCross +
              " " +
              CURRENCY.label +
              ". If caught, you become a Hunter.",
            COLOURS.soft,
          ),
        ],
        buyButtonText: [text("Choose", COLOURS.white)],
        sortPriority: 10,
        canBuy: true,
      });
      api.createShopItemForPlayer(id, SHOP.choiceCategory, SHOP.choiceChickenKey, {
        image: "Chicken",
        customTitle: [bold("Chicken", COLOURS.white)],
        description: [text("Stay with the pack - everyone crosses together.", COLOURS.soft)],
        buyButtonText: [text("Choose", COLOURS.white)],
        sortPriority: 9,
        canBuy: true,
      });
    }
    if (hasApi("openShop")) api.openShop(id, false, SHOP.choiceCategory, false);
  } catch (error) {
    reportError("match.choicePrompt", error);
  }
  hud.announce([
    bold(safeName(id), COLOURS.gold),
    text(" must choose: ", COLOURS.soft),
    bold("Hero", COLOURS.gold),
    text(" or ", COLOURS.soft),
    bold("Chicken", COLOURS.white),
    text("!", COLOURS.soft),
  ]);
  /* L'invitation aussi, en haut de l'écran de celui qui décide. */
  hud.setMiddleText(id, [
    text("Choose: ", COLOURS.soft, { fontSize: "15px" }),
    bold("Hero or Chicken!", COLOURS.gold, { fontSize: "15px" }),
  ]);
}

/** Résultat du choix : tuiles supprimées + annonce. */
function applyChoiceMade(event) {
  clearChoiceTiles(event.id);
  const name = safeName(event.id);
  if (event.mode === "hero") {
    /* Confirmation du choix en haut de l'écran de celui qui a cliqué. */
    hud.setMiddleText(event.id, [
      text("You chose ", COLOURS.soft, { fontSize: "15px" }),
      bold("HERO", COLOURS.gold, { fontSize: "15px" }),
    ]);
    hud.announce([
      bold(name + " crosses as a HERO", COLOURS.gold),
      text(" - alone, for the bonus!", COLOURS.soft),
    ]);
  } else if (event.reason === "picked") {
    hud.setMiddleText(event.id, [
      text("You chose ", COLOURS.soft, { fontSize: "15px" }),
      bold("Chicken", COLOURS.white, { fontSize: "15px" }),
    ]);
    hud.announce([
      text(name + " sticks with the pack - ", COLOURS.soft),
      bold("Chicken!", COLOURS.white),
    ]);
  } else {
    /* Sans clic (délai dépassé) : l'invitation expire. Parti : rien. */
    if (event.reason === "timeout") hud.clearMiddleText(event.id);
    hud.announce([
      text("No choice - ", COLOURS.soft),
      bold("Chicken!", COLOURS.white),
      text(" Everyone runs together.", COLOURS.soft),
    ]);
  }
}

/** Le hero a franchi la ligne : bonus direct, les autres sont libérés. */
function applyHeroCross(event) {
  score.addScore(event.id, SCORE.heroCross);
  hud.announce([
    bold(safeName(event.id) + " crossed as a HERO!", COLOURS.gold),
    text(" +" + SCORE.heroCross + " " + CURRENCY.label + ".", COLOURS.soft),
  ]);
  releaseHunters(event);
}

/** Tentative hero interrompue (afk ou départ) : la course reprend. */
function applyHeroEnd(event) {
  hud.announce([
    bold(safeName(event.id), COLOURS.gold),
    text(
      event.reason === "timeout"
        ? " took too long - everyone runs!"
        : " is out - everyone runs!",
      COLOURS.soft,
    ),
  ]);
  releaseHunters(event);
}

/** Anti-camp : à la libération du pack, les chasseurs quittent les
 * survivants qui attendaient et repartent sur leur ligne. */
function releaseHunters(event) {
  for (const id of Object.keys(event.huntersReposition || {})) {
    hud.teleport(id, event.huntersReposition[id]);
  }
}

/**
 * Clic sur une tuile `hv.choice` : note la réponse du survivant, que le
 * moteur consomme au tick suivant. Renvoie `false` si la fenêtre du
 * choix est déjà close (clic tardif, mauvais joueur…).
 */
export function onChoiceBought(playerId, itemKey) {
  const state = ensureGame();
  const choice = state.choice;
  if (state.phase !== "running" || !choice || choice.phase !== "awaiting") return false;
  if (choice.forId !== playerId) return false;
  if (itemKey !== SHOP.choiceHeroKey && itemKey !== SHOP.choiceChickenKey) return false;
  state.choiceAnswer = itemKey === SHOP.choiceHeroKey ? "hero" : "chicken";
  return true;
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
  const mapName = maps.currentMap().name;
  if (state.phase === "running") {
    hud.tell(playerId, [
      bold("Huss Valley", COLOURS.announce),
      text(
        " - " + mapName + ", crossing " + (state.leg + 1) +
          ", hunters " + hunters + ", runners " + runners,
        COLOURS.soft,
      ),
    ]);
  } else {
    const left = Math.max(0, Math.ceil((state.intermissionEndsAt - now) / 1000));
    hud.tell(playerId, [
      bold("Huss Valley", COLOURS.announce),
      text(
        " - " + mapName + ", intermission, next match in " + left +
          "s. Vote for the next map in the shop.",
        COLOURS.soft,
      ),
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
