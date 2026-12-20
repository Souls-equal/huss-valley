# Architecture — la boucle de partie

**Statut : livré.** 6 modules de jeu, 1 module pur, 43 tests verts, bundle
de ~30 k caractères sur les 512 k autorisés.

Ce document décrit ce qui existe, pas ce qui est prévu : toute divergence
entre ce texte et le code est un défaut du texte.

Règles de travail : [`AGENT_RULES.md`](../AGENT_RULES.md).

---

## 1. L'idée, en une phrase

Une partie est une **suite de traversées** entre deux murs : les survivants
courent d'un mur à l'autre, les chasseurs les touchent pour les convertir, et
la boucle (intermission → partie → intermission) tourne en permanence.

Le code ne construit rien : il **mesure des positions**, **téléporte** et
**parle**. Aucun bloc n'est écrit.

## 2. Les quatre modules

```
src/config.js        coordonnées, règles, MAPS, SCORE, SKINS, CURRENCY
src/core/engine.js   le moteur PUR : états, touchers, traversées, classement
src/game/match.js    la boucle de ticks : votes -> moteur -> effets -> score
src/game/hud.js      téléports, messages, nametags (couleur de skin), flèche
src/game/shop.js     tuiles du shop par joueur (vote des maps + skins)
src/game/maps.js     votes en cours, arène courante, décompte avant le départ
src/game/skins.js    skins possédés/équipés, trainées de particules
src/game/score.js    devise `score` (HUD) + miroir PlayerDb `hv.score`
src/utils/safe.js    enveloppes défensives, horloge, joueurs en ligne
src/utils/text.js    mise en forme des messages (morceaux stylés)
src/worldCode.js     callbacks Bloxd (tick, onPlayerJoin, onPlayerLeave,
                     onPlayerBoughtShopItem, playerCommand)
```

`src/core/` n'appelle jamais `api` : il reçoit un instantané
(`{ now, players, positions, random, arena }`) — l'**arène** vient du vote
des joueurs — et renvoie une liste d'**événements**. `src/game/` transforme
ces événements en appels API. C'est cette frontière qui permet de tester
toute la logique sans ouvrir le jeu.

## 3. Le cycle de vie

```
intermission (15 s au spawn, compte à rebours des 5 dernières secondes)
    │  assez de joueurs (≥ 2) ?  -> décompte du vote des maps AVANT le
    │                               départ : l'arène gagnante devient celle
    │                               de la partie qui commence
    ▼
start : rôles tirés (ou reportés), TOUT LE MONDE téléporté et étalé
    │   survivants -> ligne nord (z = 92.5), centrés, écartés de 2 blocs
    │   chasseurs  -> milieu   (z = 64),  idem
    │   shop entier -> hidden: true (pendant la partie, aucun bouton)
    ▼
running, à chaque tick (20/s) :
    0. confinement : un chasseur hors [38.5 ; 89.5] est rappelé
    1. touchers     : distance 3D ≤ 2.2, seulement DANS le champ
    2. traversées   : le côté observé change -> franchissement du mur
    3. garde-fou    : 5 minutes -> les survivants gagnent
    ▼
end : message du vainqueur, flèches levées, tout le monde au spawn
    └──> intermission (15 s) -> nouvelle partie
```

### Fin de partie (dans cet ordre)

| Condition | Vainqueur | Raison |
| --- | --- | --- |
| plus aucun survivant | chasseurs | `converted` |
| moins de 2 joueurs | survivants | `abandoned` |
| `crossingsToWin` traversées | survivants | `crossed` |
| `timeLimitMs` écoulé | survivants | `time` |

## 4. Les murs : deux règles, deux mécaniques

Les murs (`z = 37` et `z = 90`) ne sont pas lus dans le monde : ce sont des
**constantes** que le propriétaire a fournies, et le moteur les fait respecter
de deux façons différentes :

1. **Confine­ment des chasseurs** — un chasseur dont `z` sort de
   `[38.5 ; 89.5]` reçoit un événement `confine` avec la borne la plus
   proche. La couche API téléporte. Les survivants, eux, ne sont jamais
   confinés : ils passent entre les murs ou autour de leurs extrémités.
2. **Zone d'attaque** — un toucher n'a lieu que si le chasseur **et** le
   survivant sont dans le champ (`37 ≤ z ≤ 90`). Un survivant plaque contre
   le mur, de l'autre côté du chasseur, est intouchable : « attaquer
   derrière » est impossible, même à 1 bloc de distance.

Les **lignes de traversée sont les plans des murs eux-mêmes** : le côté
observé d'un survivant par rapport à `lineB = 37` (ou `lineA = 90`) change
quand il est passé·e de l'autre côté — il n'y a donc pas de « ligne atteinte
mais pas encore comptée » : dès qu'on est derrière le mur, la traversée est
comptée.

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
| `start {hunters, runners, placements}` | téléports étalés, rôle personnalisé, nametag, flèche |
| `caught {runnerId, hunterId}` | annonce + message au converti + nametag chasseur + **+5 points** au chasseur |
| `confine {id, pos}` | téléport de rappel dans l'arène |
| `legDone {leg}` | annonce « Crossing N complete », flèche inversée |
| `end {winner, reason, leg, standings}` | annonce du vainqueur, **points de classement**, flèches levées, tp spawn, shop visible à nouveau |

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

## 7. Les rôles et leur report

- **Conversion immédiate** : `caught` passe le survivant en chasseur dans
  l'état, sur-le-champ — il chasse dès ce tick suivant.
- **Report entre parties** (`RULES.carryOverRoles`) :
  - victoire des **survivants** → les rôles sont conservés à la partie
    suivante (la loupe continue de se propager) ;
  - victoire des **chasseurs** (plus aucun survivant) → les rôles sont
    remis à `waiting` et tout est **tiré au hasard** (1 chasseur) au
    départ suivant — sinon la partie suivante commencerait sans aucun
    survivant.
- Un joueur qui rejoint en cours de partie est `waiting` : tp au spawn, il
  joue la prochaine.

## 8. La boutique : vote des maps et skins

Deux catégories de shop, des tuiles **par joueur** (`createShopItemForPlayer`)
— votes, achats et équipements sont personnels :

- **`hv.mapvote`** — une tuile par map, bouton gratuit « Vote ». Un clic
  donne un vote pour la **prochaine** partie (un vote par joueur,
  révocable). Le décompte a lieu **avant** que le moteur ne démarre la
  partie (`maps.resolveNext`) : égalité tirée au hasard, aucun vote = la
  map courante est gardée, puis les votes sont oubliés. Un joueur parti est
  retiré du décompte (`onPlayerLeave`).
- **`hv.skins`** — 5 nametags colorés et 4 trainées de particules, prix
  30 à 80. Un achat **équipe** le skin ; re-cliquer déséquipe (articles
  gratuits une fois possédés, `isSelected` dessus).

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
   persistante pour le HUD), skins dans `hv.skins` (`{ owned, nt, tr }`),
   relus à chaque connexion.

Les **trainées** (`skins.onTick`) n'émettent des particules
(`api.playParticleEffect`) que si `phase === "running"` et au plus une fois
par `TRAIL_INTERVAL_MS` (250 ms) — jamais au spawn ni entre les parties.

## 9. Ce qui n'a pas été vérifié en jeu

- Le confinement et la zone d'attaque reposent sur les coordonnées fournies
  (plans `z = 37` et `z = 90`) : si le décor change, seul `src/config.js`
  doit bouger.
- La physique (course, portée réelle d'un toucher, passages entre les murs)
  n'est pas simulée par le banc d'essai : les positions sont déplacées à la
  main par les tests. Un essai en vrai monde reste à faire, avec deux
  comptes.
