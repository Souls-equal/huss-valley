# Huss Valley — Bloxd.io

Copie de **Huss Valley** (Roblox) pour Bloxd.io : une course-poursuite entre
**Chasseurs** et **Runners** (survivants), en boucle infinie.

- Un spawn lobby, une arène entre **deux murs infranchissables**.
- Au départ d'une partie : les joueurs sont **étalés sur leurs lignes**
  (centrés, sans superposition), un chasseur au milieu, tous les autres
  survivants d'un côté.
- Les survivants doivent **traverser l'arène** jusqu'à l'autre côté ;
  quand **tous** ont traversé, ils sont repositionnés sur la ligne du côté
  d'arrivée et **une nouvelle manche** commence dans l'autre sens, avec les
  attrapés de la manche précédente comme chasseurs.
- Un chasseur qui **touche** un survivant **à distance** (2.2 blocs) ou
  qui **le clique à portée** (4 blocs, `onPlayerClick` avec la cible
  cliquée) le convertit **immédiatement** en chasseur (infection) : il
  chasse dès ce tick, pendant la manche. **Tous les dégâts entre
  joueurs sont bloqués** (`onPlayerDamagingOtherPlayer` →
  `return "preventDamage"` dans tous les sens) : les coups d'épée ne
  convertissent pas, la capture ne passe que par le toucher ou le clic.
- **Les chasseurs sont libres** : ils entrent dans la zone de départ des
  survivants dès le lâcher. En revanche, passé la **ligne cible** (zone
  d'arrivée), le survivant est en sécurité : plus personne n'atteint
  personne de part et d'autre du mur. Ils courent en revanche **10 %
  moins vite** que les survivants (`RULES.hunterSpeed` = `0,9` contre
  `1`).
- **La partie ne s'arrête que quand tous les survivants sont capturés**
  (victoire des chasseurs) : pas de limite de temps, pas de victoire par
  traversées. Si plus aucun chasseur n'est en jeu, un survivant prend le
  relais sur-le-champ. Tout le monde est renvoyé au spawn, **30 secondes**
  plus tard, une nouvelle partie (tirage au hasard).
- **Boutique** : vote pour la map de la prochaine partie (The Valley,
  The Dunes), skins achetés avec le score — **nametag coloré**, **fond de
  nametag** et **trainée de particules** (visible uniquement pendant les
  parties) — et **variantes d'armes cosmétiques** pour les chasseurs.
- **Armes des chasseurs** : à chaque prise de rôle (départ, conversion,
  relais), le chasseur reçoit son arme cosmétique — **Wood Sword**
  gratuite par défaut, variante achetée si possédée — retirée en fin de
  partie. L'objet est réel (`giveItem`) : il change l'apparence tenue,
  jamais les règles.
- **Hero ou Chicken entre chaque manche** (y compris avant la première) :
  tout le monde est **immobilisé 2 s**, puis un survivant tiré au hasard
  — **jamais deux fois de suite la même personne** tant qu'il en reste
  d'autres — reçoit la page du choix ouverte dans son shop — **Hero**
  (traversée solitaire : **+25 Score directs** s'il franchit la ligne,
  conversion s'il est pris) ou **Chicken** (tout le monde court en même
  temps). Sans réponse en **10 s** : Chicken. Les images du shop sont des
  noms **vérifiés** dans la doc Bloxd (`block-names` / `item-names`).
- **Esquive des survivants** : un clic dans le monde déclenche le dash
  **dans la direction du regard** — impulsion `22` en horizontal et
  `-10` en y, nuage de particules `z-particle` derrière le joueur et
  animation de **genou glissé**. **2 s de recharge** (le message volant
  affiche les secondes restantes) ; les chasseurs
  et les joueurs gelés (attente du choix) ne dashent pas. Un dash rend
  **invincible à la capture pendant 0,5 s**.
- **Inventaire tenu propre** : les objets étrangers (ramassés, laissés
  par le décor) sont **purgés toutes les secondes** — l'arme du chasseur
  est remise aussitôt — et **aucun drop d'objet n'est possible**.
- **Score persistant** : +5 par attrapage, puis points de classement en fin
  de partie (traversées puis attrapages) : 50 / 30 / 20 puis 10. Sauvegardé
  par joueur (PlayerDb) — il survit aux rechargements.
- **Pendant une partie, la boutique est entièrement masquée** (aucun bouton,
  sans exception).

Les règles de travail du projet sont dans [`AGENT_RULES.md`](AGENT_RULES.md) ;
l'architecture est dans [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Le monde attendu

Le code n'écrit **aucun bloc** : il ne fait que téléporter, mesurer et
parler. Le monde doit fournir :

| Élément | Coordonnées (dans `src/config.js`) |
| --- | --- |
| Spawn lobby (tp à chaque connexion) | `[37.5, 43, 62.5]` |
| Mur sud (chasseurs bloqués) | `(65,38,37) → (94,33,37)` |
| Mur nord (chasseurs autorisés) | `(65,38,90) → (94,33,90)` |
| Ligne de départ des survivants (nord) | z = `92.5`, x de `66.5` à `94.5`, y `33` |
| Ligne des survivants (sud, arrivée/départ) | z = `35.5`, x de `66.5` à `93.5`, y `33` |
| Milieu des chasseurs | z = `64`, x de `66.5` à `93.5`, y `33` |

**Les deux murs sont en blocs « Invisible Solid »** : ils bloquent tout le
monde. Le code donne un `setWalkThroughRect` sur chaque mur (deux appels
par joueur) : **les deux murs sont traversables pour un survivant** ;
**le chasseur ne reçoit que le mur de la zone de départ de la manche
courante** (nord en manche 1, sud ensuite — **ce mur inverse à chaque
manche**) — le mur de l'arrivée reste solide pour lui : il entre
décourager ceux qui attendraient, sans jamais franchir la ligne cible.
Les positions sont **fixes** (données par le propriétaire, `wallRects`
dans `src/config.js`) : les deux murs vont de `x 65` à `x 118`, `y 33`
à `y 38`, épaisseur 1 (une seule map pour l'instant) — pas de
détection, le décor ne bouge pas, les lignes de téléport et les flèches
restent celles de la config.

## Installer dans Bloxd

1. Vérifiez/remplissez les coordonnées dans [`src/config.js`](src/config.js)
   (c'est le **seul** fichier à toucher pour le décor).
2. Ouvrez le **World Code** (`F8` par défaut), collez le contenu de
   [`world-code/worldCode.js`](world-code/worldCode.js), sauvegardez.
3. Rejoignez le monde : vous êtes téléporté au spawn. À partir de
   **2 joueurs**, la partie démarre après le compte à rebours de 30 s.

## Boutique et score

Trois catégories dans le shop Bloxd, des tuiles **par joueur** :

| Catégorie | Contenu |
| --- | --- |
| `Map Vote` | une tuile par map, bouton gratuit « Vote » — le vote donne la **prochaine** partie (un vote par joueur, révocable ; égalité tirée au hasard, aucun vote = map gardée) |
| `Skins` | **12** couleurs de nametag, **12** fonds de nametag (30–60) et **10** trainées de particules (50–80), payées avec le score ; un achat **équipe** directement, re-cliquer déséquipe |
| `Weapons` | 57 variantes d'armes cosmétiques (Sword, Dagger, Club, Mace — tous les paliers ; ni fouets, ni lances, ni boomerangs) : la **Wood Sword est gratuite**, les variantes coûtent 20 à 70 |

- Les articles n'ont **jamais** de `cost` : le prix est affiché, le débit est
  fait à la main (« Not enough Score » si le solde manque).
- **Pendant une partie, toutes les tuiles repassent `hidden: true`** — ni
  bouton d'achat, ni bouton de suppression, rien. Elles reviennent à la fin.
- **Réaffichage échelonné** : un affichage collectif (vote, début/fin de
  partie) ne rend qu'**un joueur par tick** — re-montrer tout le monde
  d'un coup faisait laguer le jeu.
- La **trainée** ne se déclenche que pendant les parties (jamais au spawn).
- Le score s'affiche sur le HUD (devise `score`) et est sauvegardé dans
  PlayerDb (`hv.score`), les skins (nametag, fond, trainée, arme) dans
  `hv.skins`.

## Commandes en jeu

| Commande | Effet |
| --- | --- |
| `/hv` | État de la partie (phase, traversée, rôles, temps restant) |
| `/hv start` | Force le départ (propriétaire du monde) |

## Développement local

```bash
npm install
npm run build   # régénère world-code/worldCode.js
npm run check   # bundle à jour + syntaxe de tous les fichiers src
npm test        # moteur pur + bundle dans un banc d'essai vm
npm run watch   # reconstruction automatique
```

- Modifier `src/`, **jamais** `world-code/worldCode.js` (généré).
- `src/core/` est pur (aucun appel à `api`) : c'est ce qui le rend testable.
- Textes visibles en jeu en **anglais** ; commentaires, commits et docs en
  **français**. Zéro emoji.
- Bundle limité à **512 000 caractères** (actuellement ~46 k).

## Règles détaillées

- **Conversion immédiate** : un survivant touché devient chasseur sur-le-champ
  et continue de chasser dans la même partie (les attrapés chassent aussi à
  la manche suivante).
- **Manches** : les lignes de traversée sont les plans des murs. Quand
  tous les survivants ont franchi la ligne cible, ils sont repositionnés
  (étalés) sur la ligne du côté d'où ils viennent, les chasseurs sur leur
  ligne, et la manche suivante part dans l'autre sens — indéfiniment.
- **Fin de partie** : uniquement quand **tous** les survivants sont
  capturés. Aucune limite de temps, aucune victoire par traversées. Si le
  lobby reste sans aucun chasseur, un survivant est promu dans la foulée.
- **Toucher ou clic de prise** : **distance 3D ≤ `2.2` blocs**, ou
  **clic du chasseur sur la cible jusqu'à `4` blocs**
  (`RULES.attackReach`, `onPlayerClick` porte `targetEId` = l'entité
  cliquée) — tous les dégâts entre joueurs sont bloqués
  (`onPlayerDamagingOtherPlayer` renvoie **toujours**
  `"preventDamage"`, les coups d'épée ne convertissent pas), autorisé
  **tant que ni le chasseur ni le survivant n'a passé la ligne cible**.
  Passé la ligne (zone d'arrivée) : plus personne n'atteint personne —
  le mur reste une barrière d'attaque des deux côtés. Seul un chasseur
  convertit un survivant, jamais l'inverse.
- **Visée** : chaque joueur reçoit `canAttack = true` à sa connexion
  (réglage vu par tous, valable aussi pour les futurs arrivants) : sans
  lui, la visée ne se pose même pas sur un autre joueur.
- **Options du client** : à la connexion, le joueur reçoit aussi les
  réglages du propriétaire — `auraPerLevel = 0`, `canCraft = false`,
  `hideCoordinates = true`, `inventoryColourOverride = #1a1a1a` (fond
  d'inventaire sombre), `inventoryItemsMoveable = false`,
  `useFullInventory = false`.
- **Hero / Chicken** : à chaque début de manche, gel de **2 s** puis un
  survivant tiré au hasard — **jamais deux fois de suite la même
  personne** tant qu'il en reste d'autres — choisit dans le shop entre
  **Hero** (traversée solitaire, **+25 Score** directs s'il réussit,
  conversion s'il est pris) et **Chicken** (course commune). Pendant la
  tentative hero, les autres survivants sont **immobilisés** (vitesse de
  déplacement à 0, remise à la normale à la libération — sans
  téléport) : seul le hero est compté aux traversées et seul il peut
  être attrapé. Sans réponse en **10 s** : Chicken. Si le hero échoue,
  il devient chasseur et **les autres terminent la manche normalement**.
- **Esquive** : clic → dash **vers le regard**
  (`getPlayerFacingInfo().dir` → `applyImpulse(dir[0]*22, -10, dir[2]*22)`),
  effet de particules `z-particle` derrière le joueur et animation de
  **genou glissé** (`animateEntity`) — le tout pris **tel quel** chez
  le propriétaire. Recharge de **2 s** par joueur
  (`RULES.dashCooldownMs`, réservée **avant** l'exécution) : un clic
  pendant la recharge affiche le message volant **« Huss not ready »**
  suivi des **secondes restantes**
  (`sendFlyingMiddleMessage`, or `#E2CE73`, 1 s). Seuls les
  **survivants non gelés** dashent — le hero peut pendant sa tentative,
  les chasseurs jamais. Un dash rend **invincible à la capture pendant
  0,5 s** (`RULES.dashInvincibleMs`) : le toucher et la prise au clic
  l'ignorent — le survivant reçoit alors un message volant
  **« Huss protected you! »** (une seule fois par dash).
- **Murs** : les blocs « Invisible Solid » du décor bloquent tout le monde ;
  le survivant reçoit les **deux** `setWalkThroughRect`, le chasseur
  **seulement celui de la zone de départ de la manche courante** — et ce
  mur **inverse à chaque manche** (les survivants repartent de l'autre
  côté : ouvert au départ de cette manche, jamais celui de l'arrivée) —
  accordés au départ, ajustés à la conversion et à la promotion,
  **réaccordés à chaque manche**, retirés à la fin de partie. Les
  positions des murs sont **fixes** (`wallRects` dans `src/config.js`) :
  rien à redétecter, le décor ne bouge pas.
- **Inventaire** : un balayage **toutes les secondes** purge les objets
  étrangers de chaque joueur et **remet l'arme du chasseur** juste après ;
  `onPlayerDropItem` renvoie toujours `"preventDrop"` — aucun objet ne
  tombe au sol.
