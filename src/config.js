/* Huss Valley — configuration unique.
 *
 * TOUTES les coordonnées du monde vivent dans ce fichier : le spawn, les
 * murs, les lignes de téléport et les lignes de traversée. Ce sont les
 * seules valeurs à modifier pour installer le jeu dans un monde Bloxd
 * construit à la main (voir README).
 *
 * Aucun appel à `api` ici : les modules de `src/core/` importent ces
 * constantes pour rester purs et testables.
 *
 * Coordonnées du propriétaire du projet (2026-12-20) :
 *   - mur sud  : (65,38,37) -> (94,33,37)
 *   - mur nord : (65,38,90) -> (94,33,90)
 *   - spawn survivants côté nord : [94.5,33,92.5] -> [66.5,33,92.5]
 *   - spawn survivants côté sud : [66.5,33,35.5] -> [93.5,33,35.5]
 *   - milieu des chasseurs       : [93.5,33,64]  -> [66.5,33,64]
 *   - spawn lobby : [37.5,43,62.5]
 */

/** Point d'attente : où les joueurs sont à chaque connexion et entre deux
 * parties. */
export const SPAWN_POS = [37.5, 43, 62.5];

export const ARENA = {
  /* Axe de traversée : les deux murs sont perpendiculaires à z. */
  axis: "z",

  /* Plans des deux murs. Les chasseurs ne les franchissent pas et n'attaquent
   * jamais au-delà : tout ce qui est hors de [wallZMin, wallZMax] est hors
   * champ pour un chasseur (« derrière »). */
  wallZMin: 37,
  wallZMax: 90,

  /* Bornes de confinement des chasseurs : rappel immédiat dans l'arène,
   * avec une demi-marge pour ne pas les téléporter dans la pierre. */
  hunterZMin: 38.5,
  hunterZMax: 89.5,

  /* Lignes de traversée = plans des murs : une traversée est accomplie
   * quand on est passé·e de l'autre côté du mur. lineA = mur nord (côté
   * départ des survivants), lineB = mur sud (première cible). */
  lineA: 90,
  lineB: 37,

  /* Lignes de téléport : on étale les joueurs dessus, centrés et sans
   * superposition (voir `spreadOnLine`). */
  lines: {
    /* Survivants : départ au nord, vers l'autre côté. */
    runnersStart: { y: 33, z: 92.5, x1: 66.5, x2: 94.5 },
    /* L'autre côté des survivants (repère, pas de téléport). */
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
 * RÈGLES DE LA PARTIE
 * ===================================================================== */

export const RULES = {
  /* Joueurs minimum pour lancer une partie (1 chasseur + 1 survivant). */
  minPlayers: 2,

  /* Chasseurs tirés au hasard quand la partie repart de zéro. */
  initialChasers: 1,

  /* Distance (en blocs, en 3D) à laquelle un toucher convertit un
   * survivant en chasseur. Ne s'applique QUE dans le champ entre les
   * murs : derrière un mur, personne n'est touchable. */
  tagRadius: 2.2,

  /* Traversées (allers simple) à réussir pour gagner la partie. */
  crossingsToWin: 3,

  /* Temps d'attente au spawn entre deux parties. */
  intermissionMs: 15_000,

  /* Garde-fou anti-blocage : passé ce délai, les survivants restants
   * gagnent la partie. */
  timeLimitMs: 300_000,

  /* Les rôles se conservent d'une partie à la suivante quand des
   * survivants ont gagné (la loupe continue de se propager) ; après une
   * victoire des chasseurs (plus aucun survivant), tout est tiré à
   * nouveau au hasard. */
  carryOverRoles: true,
};

/** Cadence de Bloxd : 20 ticks par seconde (utilisé pour l'affichage HUD). */
export const TICKS_PER_SECOND = 20;
