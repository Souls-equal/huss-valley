/* Huss Valley — configuration unique.
 *
 * TOUTES les coordonnées du monde vivent dans ce fichier : le spawn, les
 * murs, les lignes de téléport et les lignes de traversée de CHAQUE map.
 * Ce sont les seules valeurs à modifier pour installer le jeu dans un monde
 * Bloxd construit à la main (voir README).
 *
 * Aucun appel à `api` ici : les modules de `src/core/` importent ces
 * constantes pour rester purs et testables.
 *
 * Coordonnées de "The Valley" (propriétaire, 2026-12-20) :
 *   - mur sud  : (65,38,37) -> (94,33,37)   [Invisible Solid, traversable
 *   - mur nord : (65,38,90) -> (94,33,90)    par les survivants seulement]
 *   - spawn survivants côté nord : [94.5,33,92.5] -> [66.5,33,92.5]
 *   - spawn survivants côté sud : [66.5,33,35.5] -> [93.5,33,35.5]
 *   - milieu des chasseurs       : [93.5,33,64]  -> [66.5,33,64]
 *   - spawn lobby : [37.5,43,62.5]
 */

/** Point d'attente : où les joueurs sont à chaque connexion et entre deux
 * parties. Partagé par toutes les maps. */
export const SPAWN_POS = [37.5, 43, 62.5];

/* =====================================================================
 * GEOMETRIE D'UNE ARÈNE (par map)
 * ===================================================================== */

/** Géométrie de "The Valley" (map réelle, coordonnées du propriétaire). */
const VALLEY_ARENA = {
  /* Axe de traversée : les deux murs sont perpendiculaires à z. */
  axis: "z",

  /* Lignes de traversée = plans des murs : une traversée est accomplie
   * quand on est passé·e de l'autre côté du mur. lineA = mur nord (côté
   * départ des survivants), lineB = mur sud (première cible).
   *
   * Derrière la ligne cible (côté d'arrivée), le survivant est en
   * sécurité : plus personne ne peut l'atteindre (voir engine). */
  lineA: 90,
  lineB: 37,

  /* Blocs "Invisible Solid" posés sur les deux murs par le propriétaire :
   * ils bloquent TOUT le monde. Chaque entrée est un rect accordé aux
   * SEULS survivants via `setWalkThroughRect` (deux appels, voir
   * src/game/walls.js) — les chasseurs restent bloqués.
   * Bloc n entier = [n, n+1] ; les bornes couvrent le mur entier
   * (x 65..94, y 33..38, épaisseur 1) avec une marge d'air inoffensive. */
  wallRects: [
    { pos1: [65, 33, 37], pos2: [95, 39, 38] }, /* mur sud  (z = 37) */
    { pos1: [65, 33, 90], pos2: [95, 39, 91] }, /* mur nord (z = 90) */
  ],

  /* Lignes de téléport : on étale les joueurs dessus, centrés et sans
   * superposition (voir `spreadOnLine`). */
  lines: {
    /* Survivants : départ au nord (première manche) et ligne d'arrivée
     * au sud. Après chaque traversée complète, les survivants sont
     * repositionnés SUR la ligne du côté où ils viennent d'arriver. */
    runnersStart: { y: 33, z: 92.5, x1: 66.5, x2: 94.5 },
    runnersOther: { y: 33, z: 35.5, x1: 66.5, x2: 93.5 },
    /* Chasseurs : au milieu du terrain. */
    hunters: { y: 33, z: 64, x1: 66.5, x2: 93.5 },
  },

  /* Points vers lesquels la flèche HUD des survivants pointe. */
  arrowA: [80, 36, 92.5],
  arrowB: [80, 36, 35.5],

  /* Écartement voulu entre deux joueurs téléportés sur une même ligne
   * (réduit automatiquement si la ligne est trop courte). */
  spreadSpacing: 2,
};

/* =====================================================================
 * MAPS — votées en shop pendant l'intermission
 * ---------------------------------------------------------------------
 * Chaque map fournit sa propre géométrie : murs, lignes, flèches. Le code
 * ne construit rien — donnez les coordonnées de votre décor pour en
 * ajouter (une entrée = une map, rien d'autre à toucher).
 * ===================================================================== */

export const MAPS = [
  {
    id: "valley",
    name: "The Valley",
    /* Image de la tuile de shop (nom de bloc Bloxd). */
    icon: "Grass Block",
    arena: VALLEY_ARENA,
  },
  {
    id: "dunes",
    name: "The Dunes",
    icon: "Sand",
    /* TODO(propriétaire) : remplacer par les coordonnées de la map "The
     * Dunes" — même forme que Valley en attendant (murs, lignes, flèches). */
    arena: VALLEY_ARENA,
  },
];

/** Arène par défaut (tests et premier état). Le jeu courant est choisi
 * par le vote des joueurs — voir `src/game/maps.js`. */
export const ARENA = MAPS[0].arena;

/* =====================================================================
 * RÈGLES DE LA PARTIE
 * ===================================================================== */

export const RULES = {
  /* Joueurs minimum pour lancer une partie (1 chasseur + 1 survivant). */
  minPlayers: 2,

  /* Chasseurs tirés au hasard quand la partie repart de zéro. */
  initialChasers: 1,

  /* Distance (en blocs, en 3D) à laquelle un toucher convertit un
   * survivant en chasseur. Possible partout SAUF passé la ligne cible :
   * dans la zone d'arrivée, le survivant est en sécurité, et un chasseur
   * qui s'y trouve n'atteint personne (le mur reste une barrière). */
  tagRadius: 2.2,

  /* Temps d'attente au spawn entre deux parties. */
  intermissionMs: 15_000,

  /* Les rôles se conservent d'une partie à la suivante quand des
   * survivants ont gagné (la loupe continue de se propager) ; après une
   * victoire des chasseurs (plus aucun survivant), tout est tiré à
   * nouveau au hasard. */
  carryOverRoles: true,
};

/** Cadence de Bloxd : 20 ticks par seconde (utilisé pour l'affichage HUD). */
export const TICKS_PER_SECOND = 20;

/* =====================================================================
 * SCORE (barème léger, choisi par le propriétaire — tout est modifiable)
 * ===================================================================== */

export const SCORE = {
  /* Points par survivant attrapé (crédités au chasseur, immédiats). */
  catch: 5,

  /* Points du classement final : 1er, 2e, 3e… */
  ranking: [50, 30, 20],

  /* Points de tous les autres participants classés. */
  participation: 10,
};

/** Devise native Bloxd (`api.setCurrency`) + clé miroir en PlayerDb. */
export const CURRENCY = {
  id: "score",
  dbKey: "hv.score",
  icon: "coins",
  iconColour: "#FFD76A",
  label: "Score",
};

/* =====================================================================
 * SKINS — achetés avec le Score, possédés à vie (PlayerDb)
 * ---------------------------------------------------------------------
 * TROIS catégories de skins à effectif PAIRE : nt. (8), bg. (6),
 * tr. (6). La quatrième, wp., reprend le catalogue d'armes (71 entrées,
 * hors lances et boomerangs) :
 *   nt.  couleurs de nom (nametag)
 *   bg.  couleurs de FOND derrière le nametag
 *   tr.  trainées de particules (pendant les parties seulement)
 *   wp.  variantes d'armes cosmétiques (tenues par les chasseurs)
 * ===================================================================== */

/** Clé PlayerDb :
 *  { owned: string[], nt|null, bg|null, tr|null, wp|null }. */
export const SKINS_DB_KEY = "hv.skins";

/* ------------------------------------------------------------------ *
 * Construction des variantes d'armes (avant SKINS : appel immédiat)
 * ------------------------------------------------------------------
 * Familles d'armes de corps à corps du catalogue Bloxd : sabres, dagues,
 * clubs, macges et fouets, tous les paliers de matière. Exclus : lances
 * et boomerangs (choix du propriétaire), outils (pioches, haches…) et
 * armes à distance (arcs, armes à feu).
 */
const WEAPON_FAMILIES = ["Sword", "Dagger", "Club", "Mace", "Whip"];
const WEAPON_TIERS = [
  ["Wood", 0], /* variante par défaut : gratuite */
  ["Stone", 20],
  ["Iron", 30],
  ["Gold", 40],
  ["Diamond", 50],
  ["Knight", 50], /* sabre uniquement */
  ["Moonstone", 60],
  ["Amethite", 70],
  ["Magmasteel", 70],
  ["Rubellite", 70],
  ["Serpentite", 70],
  ["Sanguine", 70],
  ["Spectral", 70],
  ["Geo", 70],
  ["Astral", 70],
];

function buildWeaponSkins() {
  const list = [];
  for (const family of WEAPON_FAMILIES) {
    for (const [tier, price] of WEAPON_TIERS) {
      if (tier === "Knight" && family !== "Sword") continue;
      const itemName = tier + " " + family;
      list.push({
        id: "wp." + family.toLowerCase() + "." + tier.toLowerCase(),
        name: itemName,
        price,
        item: itemName,
        image: itemName,
      });
    }
  }
  return list;
}

export const SKINS = {
  /* Couleurs de nom (nametag) : la couleur du NOM du joueur. */
  nametags: [
    { id: "nt.red", name: "Red Name", price: 30, colour: "#ff6b6b", image: "Red Wool" },
    { id: "nt.blue", name: "Blue Name", price: 30, colour: "#6bb6ff", image: "Blue Wool" },
    { id: "nt.green", name: "Green Name", price: 30, colour: "#6bff9c", image: "Green Wool" },
    { id: "nt.orange", name: "Orange Name", price: 30, colour: "#ff9f43", image: "Orange Wool" },
    { id: "nt.gold", name: "Gold Name", price: 60, colour: "#ffd76a", image: "Gold Block" },
    { id: "nt.purple", name: "Purple Name", price: 60, colour: "#c98cff", image: "Purple Wool" },
    { id: "nt.cyan", name: "Cyan Name", price: 30, colour: "#4dd8ff", image: "Cyan Wool" },
    { id: "nt.pink", name: "Pink Name", price: 60, colour: "#ff7ab8", image: "Pink Wool" },
  ],

  /* Fond du nametag : `background` est posé tel quel dans
   * `nameTagInfo.backgroundColor` (couleur CSS ou dégradé
   * { colours: [...] } — formes vérifiées dans la doc Bloxd). */
  backgrounds: [
    { id: "bg.midnight", name: "Midnight Background", price: 30, background: "#101426", image: "Obsidian" },
    { id: "bg.crimson", name: "Crimson Background", price: 30, background: "#7f1d2e", image: "Red Wool" },
    { id: "bg.forest", name: "Forest Background", price: 30, background: "#14532d", image: "Green Wool" },
    { id: "bg.rose", name: "Rose Background", price: 30, background: "#9d174d", image: "Pink Wool" },
    { id: "bg.sunset", name: "Sunset Background", price: 60, background: { colours: ["#ff9a3c", "#ff3f6c"] }, image: "Gold Block" },
    { id: "bg.ocean", name: "Ocean Background", price: 60, background: { colours: ["#22d3ee", "#1e3a8a"] }, image: "Blue Wool" },
  ],

  /* Traînées de particules : visibles UNIQUEMENT pendant les parties. */
  trails: [
    { id: "tr.spark", name: "Spark Trail", price: 50, texture: "glint", colour: [255, 215, 100], image: "Glowstone" },
    { id: "tr.frost", name: "Frost Trail", price: 50, texture: "snowflake", colour: [160, 230, 255], image: "Ice" },
    { id: "tr.bubble", name: "Bubble Trail", price: 55, texture: "bubble", colour: [130, 215, 255], image: "Glass" },
    { id: "tr.mist", name: "Mist Trail", price: 55, texture: "drift", colour: [205, 215, 230], image: "White Wool" },
    { id: "tr.heart", name: "Heart Trail", price: 80, texture: "heart", colour: [255, 120, 170], image: "Pink Wool" },
    { id: "tr.void", name: "Void Trail", price: 80, texture: "soul_0", colour: [190, 130, 255], image: "Obsidian" },
  ],

  /* Variantes d'armes cosmétiques : l'objet réellement tenu par le
   * chasseur, sans effet sur les règles. Généré plus bas. */
  weapons: buildWeaponSkins(),
};

/** Écart entre deux salves de la trainée (pendant les parties seulement). */
export const TRAIL_INTERVAL_MS = 250;

/** Objet tenu par les chasseurs sans variante équipée. */
export const WEAPON_DEFAULT = "Wood Sword";

/* =====================================================================
 * SHOP
 * ===================================================================== */

export const SHOP = {
  mapsCategory: "hv.mapvote",
  mapsTitle: "Map Vote",
  mapsDescription: "Vote for the map of the next match.",
  skinsCategory: "hv.skins",
  skinsTitle: "Skins",
  skinsDescription: "Name colours, name backgrounds and particle trails, bought with Score.",
  weaponsCategory: "hv.weapons",
  weaponsTitle: "Weapons",
  weaponsDescription: "Cosmetic weapons held by hunters. Spears and boomerangs are not included.",
};
