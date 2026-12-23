# Architecture — la boucle de partie

**Statut : livré.** 8 modules de jeu, 1 module pur, 64 tests verts, bundle
de ~46 k caractères sur les 512 k autorisés.

Ce document décrit ce qui existe, pas ce qui est prévu : toute divergence
entre ce texte et le code est un défaut du texte.

Règles de travail : [`AGENT_RULES.md`](../AGENT_RULES.md).

---

## 1. L'idée, en une phrase

Une partie est une **suite de traversées** entre deux murs : les survivants
courent d'un mur à l'autre, les chasseurs les touchent (à distance ou d'un
coup) pour les convertir, et la boucle (intermission → partie →
intermission) tourne en permanence.

Le code ne construit rien : il **mesure des positions**, **téléporte** et
**parle**. Aucun bloc n'est écrit.

## 2. Les modules

```
src/config.js        coordonnées, règles, MAPS, SCORE, SKINS, CURRENCY
src/core/engine.js   le moteur PUR : états, touchers, traversées, classement
src/game/match.js    la boucle de ticks : prises au clic, esquive, choix
                     Hero/Chicken, votes -> moteur -> effets (gel)
src/game/combat.js   arme cosmétique des chasseurs + réglage canAttack
src/game/hud.js      téléports, messages, nametags (couleur et fond de skin), flèche
src/game/shop.js     tuiles du shop par joueur (vote des maps, skins, armes)
src/game/maps.js     votes en cours, arène courante, décompte avant le départ
src/game/skins.js    skins possédés/équipés (nametag, fond, trainée, arme), trainées
src/game/score.js    devise `score` (HUD) + miroir PlayerDb `hv.score`
src/game/walls.js    setWalkThroughRect : murs traversables (chasseur : mur
                     de départ, inversé à chaque manche)
src/utils/safe.js    enveloppes défensives, horloge, joueurs en ligne
src/utils/text.js    mise en forme des messages (morceaux stylés)
src/worldCode.js     callbacks Bloxd (tick, onPlayerJoin, onPlayerLeave,
                     onPlayerBoughtShopItem, onPlayerDamagingOtherPlayer,
                     onPlayerClick, playerCommand)
```

`src/core/` n'appelle jamais `api` : il reçoit un instantané
(`{ now, players, positions, random, arena, hits }`) — l'**arène** vient du
vote des joueurs, `hits` porte les clics-attaques du chasseur
`[{ from, to }]` (file `pendingHits` alimentée par
`match.onPlayerClick`, cf. §8) — et
renvoie une liste d'**événements**. `src/game/` transforme ces événements en
appels API. C'est cette frontière qui permet de tester toute la logique sans
ouvrir le jeu.

## 3. Le cycle de vie

```
intermission (30 s au spawn, compte à rebours des 5 dernières secondes)
    │  assez de joueurs (≥ 2) ?  -> décompte du vote des maps AVANT le
    │                               départ : l'arène gagnante devient celle
    │                               de la partie qui commence
    ▼
start : rôles tirés, TOUT LE MONDE téléporté et étalé
    │   survivants -> ligne nord (z = 92.5), centrés, écartés de 2 blocs
    │   chasseurs  -> milieu   (z = 64),  idem
    │   chasseurs  : arme cosmétique (Wood Sword ou variante achetée)
    │   murs : les survivants reçoivent les 2 rects traversables,
    │          le chasseur seulement celui de la zone de départ
    │   shop entier -> hidden: true (pendant la partie, aucun bouton)
    │
    │   CHOIX (avant chaque manche, y compris la première) :
    │     gel de 2 s (vitesse à 0, pas de téléport) -> tirage d'un
    │     survivant -> page "Hero or Chicken" ouverte dans SON shop ;
    │     sans réponse en 10 s -> Chicken
    ▼
running, à chaque tick (20/s) :
    0. relais      : sans aucun chasseur, un survivant est promu
    0b. choix      : pendant la tentative hero, seuls le hero compte
                     aux traversées et seul il est attrapable ; les
                     autres survivants restent à l'arrêt (vitesse 0)
    1. clics       : le clic du chasseur sur une cible ≤ 4 blocs
                     (file match.onPlayerClick) convertit, mêmes
                     règles que les touchers ; tous les dégâts entre
                     joueurs renvoient "preventDamage"
    2. touchers    : distance 3D ≤ 2.2, tant que
                     PERSONNE n'a passé la ligne cible (passé la
                     ligne : sécurité) — un dash rend invincible
                     0,5 s
    3. traversées  : le côté observé change -> franchissement du mur
    4. manche finie (tous les survivants ont traversé) :
         repositionnement (survivants -> ligne du côté d'arrivée,
         chasseurs -> leur ligne) + flip de la cible + **mur du
         chasseur inversé**, gel + nouveau choix, et la partie
         CONTINUE — elle n'a qu'une seule condition de fin
    ▼
end (uniquement si plus aucun survivant) :
    message du vainqueur, points de classement, murs solides pour tous,
    flèches levées, tout le monde au spawn
    └──> intermission (30 s) -> nouvelle partie (tirage au hasard)
```

### Fin de partie

| Condition | Vainqueur | Raison |
| --- | --- | --- |
| plus aucun survivant (tous capturés) | chasseurs | `converted` |

C'est la **seule** fin : pas de limite de temps, pas de victoire par
traversées, pas d'abandon. Si les chasseurs disparaissent (déconnexion),
un survivant est promu dans le même tick (`promoted`) — la partie reprend
ou se termine si le promu était le dernier survivant.

## 4. Les murs : traversables pour les survivants, côté départ pour le chasseur

Les deux murs (`z = 37` et `z = 90`) sont des **blocs « Invisible Solid »**
posés par le propriétaire : le moteur Bloxd les respecte pour tout le monde
— il n'y a plus aucun confinement à téléporter.

1. **Traversée** — `src/game/walls.js` appelle `setWalkThroughRect(joueur,
   pos1, pos2, type)` une fois par mur. Le survivant reçoit
   `CAN_WALK_THROUGH` (1) sur **les deux murs** (`walls.grant`) ; le
   chasseur reçoit `grantHunter(playerId, arena, line)` : seul le mur
   de la **zone de départ de la manche courante** (la ligne passée —
   `startLine(state, arena)` : `lineA` en manche 1, `lineB` ensuite) est
   ouvert — le mur de l'arrivée (ligne cible) reste `DEFAULT`, il ne
   franchit pas la ligne cible. **Ce mur inverse à chaque manche**
   (`applyLegDone` réaccorde tous les chasseurs après le flip de
   `targetIsB`). Accordé à l'attribution des rôles (`start`, `caught`,
   `promoted`), retiré à la fin (`end`). Les rects (`wallRects`) vivent
   dans `src/config.js`.
2. **Positions fixes** — les deux rects viennent tels quels de
   `src/config.js` (`wallRects`, données par le propriétaire) : de `x 65`
   à `x 118`, `y 33` à `y 38`, épaisseur 1, pour les murs `z = 37` et
   `z = 90`. Pas de détection (`getBlock` n'est plus appelé), le décor
   ne bouge pas — une seule map pour l'instant : les lignes de
   téléport et les flèches restent celles de la config. Le scan par
   manche (`walls.invalidate` + révocation/réaccord) a disparu avec.
3. **Attaque** — un toucher **à distance** ou le **clic du chasseur
   sur une cible à portée** (les deux formes de capture ; tous les
   dégâts entre joueurs sont bloqués au callback) n'a lieu que
   si **ni le chasseur ni le survivant n'a passé la ligne cible** (le
   plan du mur visé) :
   - côté de la ligne cible (terrain + zone de départ) : attaque libre —
     les chasseurs y entrent et y chassent ;
   - au-delà de la ligne (zone d'arrivée) : plus personne n'atteint
     personne, même à 1 bloc — le mur reste une barrière d'attaque.

Les **lignes de traversée sont les plans des murs eux-mêmes** : le côté
observé d'un survivant par rapport à `lineB = 37` (ou `lineA = 90`) change
quand il est passé·e de l'autre côté — il n'y a donc pas de « ligne atteinte
mais pas encore comptée » : dès qu'on est derrière le mur, la traversée est
comptée. Les côtés sont **pré-observés** au départ et à chaque
repositionnement (depuis les coordonnées cibles), pour éviter les fausses
traversées juste après un téléport.

## 5. L'étalage des joueurs

`spreadOnLine(line, count)` place `count` joueurs sur une ligne, **centrés**
et **sans superposition** :

- écartement voulu : `ARENA.spreadSpacing = 2` blocs ;
- si la ligne est trop courte, l'écartement se réduit automatiquement
  (`longueur / (count - 1)`) — 30 joueurs tiennent sur 28 blocs ;
- un seul joueur : au centre exact.

Le placements est calculé par le moteur (pur) dans l'événement `start` et
appliqué par la couche API : le jeu ne devine jamais une position au tick.

## 6. Les événements du moteur

| Événement | Effet (couche API) |
| --- | --- |
| `countdown {sec}` | annonce « Match starts in N » |
| `waiting {have, need}` | annonce « Waiting for players » |
| `start {hunters, runners, placements}` | téléports étalés, murs traversables des survivants, rôle, nametag, flèche, **arme du chasseur** |
| `caught {runnerId, hunterId}` | annonce + message au converti + nametag chasseur + murs traversables + **arme du converti** + **+5 points** au chasseur ; si c'était le hero : tentative close, libération du pack **et chasseurs retp au milieu** (`huntersReposition`, anti-camp) |
| `saved {runnerId}` | message volant **« Huss protected you! »** vers le survivant (`sendFlyingMiddleMessage`, or `#E2CE73`, 1 s) — prise bloquée par l'invincibilité du dash, **une fois par dash** (`savedNotified`) |
| `promoted {id}` | annonce du relais, nametag chasseur, murs traversables, **arme du promu** |
| `legDone {leg, reposition}` | annonce « Crossing N complete », téléports de repositionnement, flèche inversée |
| `choicePrompt {id}` | catégorie `hv.choice` configurée **pour ce joueur**, tuiles Hero/Chicken créées, `openShop` forcé sur la page, annonce, **invitation en haut de son écran** (`middleTextTop`) |
| `choiceMade {id, mode, reason}` | tuiles de choix supprimées (`deleteShopItem`), annonce du résultat, **« You chose HERO/Chicken » en haut de l'écran** de celui qui a cliqué (effacé si délai dépassé sans clic) |
| `heroCross {id}` | **+25 Score directs** au hero, annonce, libération des autres survivants, **chasseurs retp au milieu** (anti-camp) |
| `heroEnd {id, reason}` | tentative interrompue (afk / départ) : annonce, course reprise, **chasseurs retp au milieu** (anti-camp) |
| `end {winner, reason, leg, standings}` | annonce du vainqueur, **points de classement**, flèches levées, tp spawn, **armes retirées**, shop visible à nouveau |

Le moteur tient aussi deux compteurs par joueur, remis à zéro au départ de
chaque partie et conservés pendant toute la partie :

- `game.crossings[id]` — traversées accomplies **par ce joueur** (créditées
  au moment du franchissement, même si le joueur est attrapé ensuite) ;
- `game.catches[id]` — attrapages faits **par ce chasseur**.

`computeStandings(game, players)` transforme ces compteurs en classement
final : d'abord les **traversées**, puis les **attrapages**, dans l'ordre
des joueurs en cas d'égalité (tri stable). L'événement `end` porte ce
classement (`standings : [{ id, rank, points, crossings, catches }]`),
calculé **avant** la remise à zéro des rôles ; la couche API crédite les
points (`SCORE.ranking` : 50 / 30 / 20, puis `SCORE.participation` : 10)
et les annonce joueur par joueur.

## 7. Les rôles, les manches et le relais

- **Conversion immédiate** : `caught` passe le survivant en chasseur dans
  l'état, sur-le-champ — il chasse dès ce tick, y compris pendant la
  manche en cours ; il repart comme chasseur à la manche suivante.
- **Vitesse par rôle** : les survivants courent à `1`
  (`speedMultiplier`), les chasseurs à `0,9` (`RULES.hunterSpeed`,
  10 % de moins) — `match.updateFreeze` réécrit l'option dès que le
  rôle change (conversion, promotion, libération du gel).
- **Manches** : quand tous les survivants ont traversé, chacun est
  repositionné (étalé) sur la ligne du côté d'où il vient, les chasseurs
  (y compris les fraîchement attrapés) sur leur ligne, la cible change de
  côté — et la partie continue, pour toujours.
- **Relais** (`promoted`) : sans aucun chasseur en jeu, un survivant est
  promu dans le même tick ; s'il était le dernier, tout le monde est
  capturé et la partie s'arrête.
- **Entre deux parties** : une fin de partie remet tous les rôles à
  `waiting` et la partie suivante **retire au hasard** (1 chasseur).
- Un joueur qui rejoint en cours de partie est `waiting` : tp au spawn, il
  joue la prochaine.

## 8. Le clic-attaque du chasseur et les armes cosmétiques

**Prise au clic** — `onPlayerClick` porte `targetEId` (l'entité
cliquée ; un joueur est sa propre entité). Le chasseur convertit la
cible cliquée **à portée** (`RULES.attackReach` = 4 blocs, vérifiée
dans `match.queueAttack` — le moteur ne mesure pas la distance d'un
hit) : la prise part en file (`pendingHits`) et le moteur l'applique
au tick suivant avec les mêmes règles que le toucher (règles de zone,
hero seul pendant la tentative, invincibilité 0,5 s après dash, un
seul attrapage par runner et par tick). Le clic d'un survivant est son
dash, jamais une prise.

**Dégâts bloqués** — le callback Bloxd `onPlayerDamagingOtherPlayer`
(`src/worldCode.js`) délègue à `match.onDamage`, qui renvoie
**toujours** `"preventDamage"` : **aucun dégât entre joueurs ne passe**,
dans aucun sens (survivant sur chasseur, chasseur sur survivant, chasseur
sur chasseur, hors partie) — les coups d'épée ne convertissent jamais.
La capture ne passe donc que par le clic à portée ou le toucher de 2.2
blocs.

**Armes cosmétiques** — `src/game/combat.js` équipe les chasseurs à
chaque prise de rôle (départ `start`, conversion `caught`, relais
`promoted`) : `skins.weaponItem(joueur)` (variante `wp.` achetée) ou
l'objet par défaut `WEAPON_DEFAULT` (« Wood Sword », gratuit). L'objet
est réel (`api.giveItem`) : il change l'apparence tenue, pas les règles.
La fin de partie (`end`) le retire (`disarm`) — la prochaine partie
redonne selon le nouveau tirage et la variante éventuellement équipée.

**Inventaire** — `match.sweepInventory` (pompe depuis `match.onTick`,
throttle `RULES.inventorySweepMs` = 1 s) appelle `api.clearInventory`
sur **chaque joueur** : les objets étrangers (ramassés, laissés par le
décor) sont purgés très souvent. En cours de partie, le chasseur est
**réarmé juste après** son balayage (`combat.rearm` : `held.set` +
`give`). `onPlayerDropItem` (callback Bloxd) renvoie toujours
`"preventDrop"` : aucun objet ne tombe au sol.

**Visée** — `canAttack` (réglage d'entity, défaut `false`) est activé
pour chaque joueur à sa connexion (`setEveryoneSettingForPlayer` avec
`includeNewJoiners = true`) et en une passe au premier tick pour les
joueurs déjà présents au chargement du code : sans lui, la visée ne se
pose même pas sur un autre joueur.

**Options du client** — `match.onPlayerJoin` pose en même temps les
réglages du propriétaire (`JOIN_CLIENT_OPTIONS`, un `setClientOption`
par option : celle qui échoue n'empêche pas les autres) :
`auraPerLevel = 0`, `canCraft = false`, `hideCoordinates = true`,
`inventoryColourOverride = #1a1a1a` (fond d'inventaire sombre),
`inventoryItemsMoveable = false`, `useFullInventory = false`.

**Esquive des survivants** — le callback `onPlayerClick` →
`match.onPlayerClick` : un **survivant** (jamais un chasseur, jamais un
joueur gelé en attente du choix) qui clique dans le monde déclenche le
dash du propriétaire **tel quel** : `getPlayerFacingInfo(id).dir` →
`applyImpulse(id, dir[0]*22, -10, dir[2]*22)` (impulsion dans la
direction du regard, `-10` en y), son effet de particules `z-particle`
émis **derrière le joueur** (`blendMode: 0`, `hideDist: 60`,
`manualEmitCount: 30`), puis son animation de **genou glissé**
`animateEntity(id, kneeSlide, 0, 1)` (schéma `AnimationSchema` :
260 ms, `loop: false`, 6 nœuds). Seul le cadre est nôtre : phase
`running`, rôle survivant, pas de gel, et recharge
`RULES.dashCooldownMs` (2 s) par joueur stockée dans `state.dashAt`
**avant** l'exécution ; un clic pendant la recharge envoie au joueur
seul `sendFlyingMiddleMessage(id, [{str:"Huss", color #E2CE73},
{str:" not ready"}, {str:" Ns", color #E2CE73}], 100, 1000)` — `N`
étant les **secondes restantes** (`Math.ceil`). Chaque dash réussi met
aussi `state.dashInvincibleUntil[id] = now + RULES.dashInvincibleMs`
(0,5 s) : le toucher du moteur **et** la prise au clic (1a comme 1b)
**ignorent ce survivant** tant que l'invincibilité n'est pas écoulée —
il est invincible **à la capture** et reçoit le message volant
**« Huss protected you! »** (événements `saved`, **une fois par dash** :
`notifySaved` + `savedNotified`). Nouveau callback : `onPlayerClick`.

## 9. Le choix Hero / Chicken entre deux manches

À chaque début de manche — **y compris avant la première** — la boucle
entre dans un mini-jeu de choix piloté par l'état `game.choice` du
moteur (voir aussi README) :

1. **Gel (2 s, `RULES.choiceDelayMs`)** — `match.updateFreeze` coupe la
   vitesse de déplacement de tout le monde
   (`setClientOption(id, "speedMultiplier", 0)`, remise à la vitesse du
   rôle à la libération : `1`, ou `0,9` pour un chasseur) : aucun
   téléport, les positions ne sont jamais
   réappliquées. Un joueur qui **quitte pendant le gel** est ignoré
   (`playerIsInGame` vérifié avant chaque `setClientOption`) : aucun
   réglage sur un joueur parti, donc aucune erreur journalisée. En
   parallèle, le moteur sort de `stepRunning` tant que
   le choix n'est pas résolu — ni toucher ni traversée n'est possible.
2. **Tirage** — un survivant au hasard reçoit `choicePrompt` : la
   catégorie `hv.choice` est configurée **pour lui seul**
   (`configureShopCategoryForPlayer`), deux tuiles sont créées (Hero,
   Chicken) et son shop s'ouvre (`openShop`, forcé sur la catégorie).
   **Jamais deux fois de suite la même personne** : si le pool compte
   plus d'un survivant, `game.lastChoiceId` est écarté du tirage
   (`engine.stepRunning`) — le hasard reste du hasard, sans répétition
   immédiate.
3. **Réponse** — le clic passe par `onPlayerBoughtShopItem` →
   `match.onChoiceBought`, qui note `choiceAnswer` ; le moteur consomme
   au tick suivant (`choiceMade`). Sans réponse en 10 s
   (`RULES.choiceAnswerMs`), si le joueur part ou s'il est promu :
   **Chicken** par défaut.
4. **Hero** — tentative solitaire (`phase: "hero"`, délai de 60 s
   `RULES.heroAttemptMs`) :
   - les autres survivants restent à l'arrêt (vitesse 0) : seuls le
     hero et les chasseurs courent ;
   - seules ses traversées comptent, seul il peut être attrapé (**à
     distance uniquement**) ;
   - s'il franchit la ligne : `heroCross` → **+25 Score directs**
     (`SCORE.heroCross`), libération du pack, puis **le reste doit
     traverser** (la manche ne se termine que quand tous ont traversé) ;
   - s'il est pris : conversion normale (`caught`), tentative close,
     libération — les autres terminent la manche **normalement** ;
   - afk au-delà du délai ou départ : `heroEnd`, libération ;
   - **anti-camp** : à chaque libération du pack (passage, délai,
     capture), les chasseurs sont retp sur leur ligne
     (`huntersReposition`) — impossible d'attendre sur un survivant
     gelé pour le toucher à la sortie.
5. **Chicken** — plus d'état : la manche se joue comme d'habitude.

Les tuiles de choix sont supprimées (`deleteShopItem`, repli
`hidden: true`) dès la décision : la catégorie n'existe qu'en cours de
manche. L'invitation et le résultat passent aussi par
`middleTextTop` en haut de l'écran **du seul joueur concerné**
(`Choose: Hero or Chicken!` pendant l'attente, `You chose HERO/Chicken`
après le clic, effacé sans clic et en fin de partie). Le gel ne
déplace **jamais** personne : il coupe simplement
`speedMultiplier` à 0 puis le remet à la vitesse du rôle (`1`, chasseur
`0,9`) — pas de téléport en boucle, les joueurs gardent leur position.

## 10. La boutique : vote des maps, skins et armes

Trois catégories de shop, des tuiles **par joueur** (`createShopItemForPlayer`)
— votes, achats et équipements sont personnels :

- **`hv.mapvote`** — une tuile par map, bouton gratuit « Vote ». Un clic
  donne un vote pour la **prochaine** partie (un vote par joueur,
  révocable). Le décompte a lieu **avant** que le moteur ne démarre la
  partie (`maps.resolveNext`) : égalité tirée au hasard, aucun vote = la
  map courante est gardée, puis les votes sont oubliés. Un joueur parti est
  retiré du décompte (`onPlayerLeave`).
- **`hv.skins`** — 12 nametags colorés, 12 fonds de nametag et 10
  trainées de particules, prix 30 à 80 (effectifs **pairs**, exigence du
  propriétaire). Un achat **équipe** le skin ; re-cliquer déséquipe
  (articles gratuits une fois possédés, `isSelected` dessus). Toutes les
  images sont des noms **vérifiés** dans la doc Bloxd (`block-names` /
  `item-names`) : « Block of Gold » et « Beacon », pas les faux noms
  « Gold Block » / « Glowstone ».
- **`hv.weapons`** — 57 variantes d'armes cosmétiques (Sword, Dagger,
  Club, Mace ; tous les paliers sauf fouets, lances et boomerangs — les
  fouets ont une plus grande portée et attirent les joueurs : ce ne sont
  pas de simples skins), de la Wood Sword **gratuite** aux variantes à
  70. Elles changent l'objet tenu par le chasseur, jamais les règles
  (voir §8).

Trois règles structurantes :

1. **Jamais de `cost` sur un article.** Le prix est affiché
   (`description` / `buyButtonText`), le débit est fait à la main par
   `score.spend` dans `onPlayerBoughtShopItem` : impossible d'être débité
   deux fois ni d'obtenir un skin gratuitement par erreur.
2. **Pendant une partie, tout est `hidden: true`.** Chaque tuile est
   réécrite au départ (`applyStart`) et au retour en intermission
   (`applyEnd`) — le `hidden` masque la tuile entière, bouton d'achat
   **et** bouton de suppression compris. Aucun article, sans exception.
3. **Persistance.** Score dans PlayerDb `hv.score` (+ Currency `score`
   persistante pour le HUD), skins dans `hv.skins`
   (`{ owned, nt, bg, tr, wp }`), relus à chaque connexion.
4. **Réaffichage échelonné.** `shop.renderAll` (vote, début/fin de
   partie) ne fait qu'empiler la file `pendingRenders` —
   `shop.onTick`, pompé par `match.onTick`, ne rend qu'**un joueur par
   tick** (ceux qui sont partis sont sautés) : re-montrer tout le monde
   dans le même tick faisait laguer le jeu. Les rendus personnels
   (connexion, choix, achat de skin) restent directs.

Les **trainées** (`skins.onTick`) n'émettent des particules
(`api.playParticleEffect`) que si `phase === "running"` et au plus une fois
par `TRAIL_INTERVAL_MS` (250 ms) — jamais au spawn ni entre les parties.

## 11. Ce qui n'a pas été vérifié en jeu

- Les rects traversables (`wallRects`) et les plans d'attaque reposent sur
  les coordonnées fournies (murs `z = 37` et `z = 90`) : les positions
  sont **fixes** (`src/config.js` : `x 65..118`, `y 33..38`) — pas de
  détection, c'est toujours là qu'on ajuste si le décor bouge. Le
  comportement exact de
  `setWalkThroughRect` (voxels partiellement couverts) reste à confirmer
  en jeu avec les blocs réellement posés.
- La physique (course, portée réelle d'un toucher, passages à travers les
  murs) n'est pas simulée par le banc d'essai : les positions sont
  déplacées à la main par les tests. Un essai en vrai monde reste à faire,
  avec deux comptes.
- L'immobilisation du gel repose sur `setClientOption(id,
  "speedMultiplier", 0)` : à confirmer en vrai que `0` fige bien les
  déplacements (marche, course, saut) et que la remise à `1` restaure
  le comportement normal. Idem pour `openShop(toggle, forceCategoryKey)`
  qui doit forcer la catégorie du shop sur la page de choix pour le
  joueur qui décide.
- L'esquive du propriétaire (impulsion `22`/`-10`, particules
  `z-particle`, animation « genou glissé ») est prise **telle quelle** —
  ses valeurs, à ajuster par lui si besoin. Le banc valide le schéma
  `AnimationSchema` (`animationDurationMs` + `nodeAnimations`) et les
  champs requis de `TempParticleSystemOpts`, plus des impulsions
  numériques finies.
