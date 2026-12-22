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
   * ils bloquent TOUT le monde. Chaque entrée est un rect accordé via
   * `setWalkThroughRect` (deux appels, voir src/game/walls.js) —
   * survivants : les DEUX murs ; chasseurs : le seul mur de la zone de
   * départ de la manche courante (lineA en manche 1, lineB ensuite —
   * inverse à chaque manche), jamais celui de l'arrivée (ils n'entrent
   * pas dans la zone d'arrivée). Seuls les blocs "Invisible Solid" seront
   * couverts (les blocs réguliers restent solides, voir
   * walls.resolveArena).
   * Bloc n entier = [n, n+1] ; les bornes couvrent le mur entier
   * (x 65..94, y 33..38, épaisseur 1) avec une marge d'air inoffensive.
   * Ces bornes servent de GRILLE DE DÉPART : `walls.resolveArena` les
   * prolonge automatiquement le long des blocs réellement posés (détection
   * via `getBlock`), et les lignes / flèches suivent la largeur trouvée. */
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

  /* Portée du clic-attaque du chasseur (`onPlayerClick` + `targetEId`) :
   * la cible à cette distance est convertie (portée melee de Bloxd,
   * ~4 blocs) — au-delà, le clic ne convertit pas. */
  attackReach: 4,

  /* Temps d'attente au spawn entre deux parties (le temps d'acheter un
   * skin ou une arme au shop). */
  intermissionMs: 30_000,

  /* Les rôles se conservent d'une partie à la suivante quand des
   * survivants ont gagné (la loupe continue de se propager) ; après une
   * victoire des chasseurs (plus aucun survivant), tout est tiré à
   * nouveau au hasard. */
  carryOverRoles: true,

  /* Choix Hero / Chicken entre deux manches (y compris avant la
   * première) : tous les joueurs sont immobilisés, puis 2 s plus tard
   * un survivant tiré au hasard reçoit la page du choix (shop ouvert).
   * Sans réponse en 10 s : Chicken (tout le monde court ensemble). */
  choiceDelayMs: 2_000,
  choiceAnswerMs: 10_000,

  /* Tentative « hero » sans traversée ni attrapage (afk, bloqué) :
   * au-delà, les autres survivants sont libérés et continuent. */
  heroAttemptMs: 60_000,

  /* Esquive des survivants (clic) : code du propriétaire — impulsion
   * dans la direction du regard, particules derrière, genou glissé.
   * Recharge de 2 s par joueur. */
  dashCooldownMs: 2_000,

  /* Juste après un dash, le survivant est invincible à la capture
   * (aucun toucher ne le convertit) pendant ce délai. */
  dashInvincibleMs: 500,

  /* Balayage de l'inventaire : les objets étrangers (ramassés, laissés
   * par le décor) sont purgés très souvent, l'arme du chasseur
   * remise aussitôt. */
  inventorySweepMs: 1_000,
};

/** Cadence de Bloxd : 20 ticks par seconde (utilisé pour l'affichage HUD). */
export const TICKS_PER_SECOND = 20;

/* =====================================================================
 * SCORE (barème léger, choisi par le propriétaire — tout est modifiable)
 * ===================================================================== */

export const SCORE = {
  /* Points par survivant attrapé (crédités au chasseur, immédiats). */
  catch: 5,

  /* Points versés DIRECTEMENT au hero s'il traverse seul avec succès
   * (montant non publié dans le jeu original — choisi ici). */
  heroCross: 25,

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
 * Catégories de skins à effectif PAIRE : nt. (12), bg. (12), tr. (10) ;
 * la quatrième, wp., reprend le catalogue d'armes (57 entrées — exception
 * impaire acceptée par le propriétaire — hors fouets, lances et
 * boomerangs) :
 *   nt.  couleurs de nom (nametag)
 *   bg.  couleurs de FOND derrière le nametag
 *   tr.  trainées de particules (pendant les parties seulement)
 *   wp.  variantes d'armes cosmétiques (tenues par les chasseurs)
 * Toutes les images (`image`) sont des noms vérifiés dans la doc Bloxd
 * (block-names / item-names) : « Block of Gold », pas « Gold Block ».
 * ===================================================================== */

/** Clé PlayerDb :
 *  { owned: string[], nt|null, bg|null, tr|null, wp|null }. */
export const SKINS_DB_KEY = "hv.skins";

/* ------------------------------------------------------------------ *
 * Construction des variantes d'armes (avant SKINS : appel immédiat)
 * ------------------------------------------------------------------
 * Familles d'armes de corps à corps du catalogue Bloxd : sabres, dagues,
 * clubs et macges, tous les paliers de matière. Exclus : fouets (portée
 * supérieure : ce ne sont pas de simples skins), lances et boomerangs
 * (choix du propriétaire), outils (pioches, haches…) et armes à
 * distance (arcs, armes à feu).
 */
const WEAPON_FAMILIES = ["Sword", "Dagger", "Club", "Mace"];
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
    { id: "nt.gold", name: "Gold Name", price: 60, colour: "#ffd76a", image: "Block of Gold" },
    { id: "nt.purple", name: "Purple Name", price: 60, colour: "#c98cff", image: "Purple Wool" },
    { id: "nt.cyan", name: "Cyan Name", price: 30, colour: "#4dd8ff", image: "Cyan Wool" },
    { id: "nt.pink", name: "Pink Name", price: 60, colour: "#ff7ab8", image: "Pink Wool" },
    { id: "nt.yellow", name: "Yellow Name", price: 30, colour: "#ffe066", image: "Yellow Wool" },
    { id: "nt.lime", name: "Lime Name", price: 30, colour: "#b8ff5c", image: "Lime Wool" },
    { id: "nt.gray", name: "Gray Name", price: 60, colour: "#b9c2d0", image: "Gray Wool" },
    { id: "nt.brown", name: "Brown Name", price: 30, colour: "#d8a678", image: "Brown Wool" },
  ],

  /* Fond du nametag : `background` est posé tel quel dans
   * `nameTagInfo.backgroundColor` (couleur CSS ou dégradé
   * { colours: [...] } — formes vérifiées dans la doc Bloxd). */
  backgrounds: [
    { id: "bg.midnight", name: "Midnight Background", price: 30, background: "#101426", image: "Obsidian" },
    { id: "bg.crimson", name: "Crimson Background", price: 30, background: "#7f1d2e", image: "Red Wool" },
    { id: "bg.forest", name: "Forest Background", price: 30, background: "#14532d", image: "Green Wool" },
    { id: "bg.rose", name: "Rose Background", price: 30, background: "#9d174d", image: "Pink Wool" },
    { id: "bg.sunset", name: "Sunset Background", price: 60, background: { colours: ["#ff9a3c", "#ff3f6c"] }, image: "Orange Wool" },
    { id: "bg.ocean", name: "Ocean Background", price: 60, background: { colours: ["#22d3ee", "#1e3a8a"] }, image: "Blue Wool" },
    { id: "bg.steel", name: "Steel Background", price: 30, background: "#334155", image: "Gray Concrete" },
    { id: "bg.sand", name: "Sand Background", price: 30, background: "#d9c78f", image: "Sand" },
    { id: "bg.plum", name: "Plum Background", price: 30, background: "#6b21a8", image: "Magenta Wool" },
    { id: "bg.amber", name: "Amber Background", price: 60, background: { colours: ["#f59e0b", "#b45309"] }, image: "Hay Bale" },
    { id: "bg.emerald", name: "Emerald Background", price: 60, background: { colours: ["#34d399", "#064e3b"] }, image: "Lime Wool" },
    { id: "bg.lavender", name: "Lavender Background", price: 60, background: { colours: ["#c4b5fd", "#6d28d9"] }, image: "Purple Wool" },
  ],

  /* Traînées de particules : visibles UNIQUEMENT pendant les parties.
   * `texture` : liste officielle PARTICLES.md (bloxd.io/docs). */
  trails: [
    { id: "tr.spark", name: "Spark Trail", price: 50, texture: "glint", colour: [255, 215, 100], image: "Beacon" },
    { id: "tr.frost", name: "Frost Trail", price: 50, texture: "snowflake", colour: [160, 230, 255], image: "Ice" },
    { id: "tr.bubble", name: "Bubble Trail", price: 55, texture: "bubble", colour: [130, 215, 255], image: "Glass" },
    { id: "tr.mist", name: "Mist Trail", price: 55, texture: "drift", colour: [205, 215, 230], image: "White Wool" },
    { id: "tr.heart", name: "Heart Trail", price: 80, texture: "heart", colour: [255, 120, 170], image: "Pink Wool" },
    { id: "tr.void", name: "Void Trail", price: 80, texture: "soul_0", colour: [190, 130, 255], image: "Obsidian" },
    { id: "tr.critical", name: "Critical Trail", price: 60, texture: "critical_hit", colour: [255, 140, 60], image: "Red Wool" },
    { id: "tr.puff", name: "Puff Trail", price: 50, texture: "pixel_puff_6", colour: [240, 244, 255], image: "Sponge" },
    { id: "tr.square", name: "Square Trail", price: 55, texture: "square_particle", colour: [140, 160, 255], image: "Stone Bricks" },
    { id: "tr.arrow", name: "Arrow Trail", price: 70, texture: "arrow", colour: [210, 225, 255], image: "Arrow" },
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
  /* Choix Hero / Chicken : catégorie ouverte UNE fois par manche, pour
   * le seul survivant tiré au hasard (voir src/game/match.js). */
  choiceCategory: "hv.choice",
  choiceTitle: "Hero or Chicken",
  choiceDescription: "One runner picks: cross alone for a bonus, or stay with the pack.",
  choiceHeroKey: "choice.hero",
  choiceChickenKey: "choice.chicken",
};
