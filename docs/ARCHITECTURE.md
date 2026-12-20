# Architecture — la boucle de partie

**Statut : livré.** 3 modules de jeu, 1 module pur, 33 tests verts, bundle
de ~16 k caractères sur les 512 k autorisés.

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
src/config.js        toutes les coordonnées et toutes les règles
src/core/engine.js   le moteur PUR : états, touchers, traversées, fin
src/game/match.js    la boucle de ticks : positions -> moteur -> effets
src/game/hud.js      téléports, messages, nametags, flèche, panneau
src/utils/safe.js    enveloppes défensives, horloge, joueurs en ligne
src/utils/text.js    mise en forme des messages (morceaux stylés)
src/worldCode.js     callbacks Bloxd (tick, onPlayerJoin, playerCommand)
```

`src/core/` n'appelle jamais `api` : il reçoit un instantané
(`{ now, players, positions, random }`) et renvoie une liste d'**événements**.
`src/game/` transforme ces événements en appels API. C'est cette frontière qui
permet de tester toute la logique sans ouvrir le jeu.

## 3. Le cycle de vie

```
intermission (15 s au spawn, compte à rebours des 5 dernières secondes)
    │  assez de joueurs (≥ 2) ?
    ▼
start : rôles tirés (ou reportés), TOUT LE MONDE téléporté et étalé
    │   survivants -> ligne nord (z = 92.5), centrés, écartés de 2 blocs
    │   chasseurs  -> milieu   (z = 64),  idem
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
| `caught {runnerId, hunterId}` | annonce + message au converti + nametag chasseur |
| `confine {id, pos}` | téléport de rappel dans l'arène |
| `legDone {leg}` | annonce « Crossing N complete », flèche inversée |
| `end {winner, reason, leg}` | annonce du vainqueur, flèches levées, tp spawn |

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

## 8. Ce qui n'a pas été vérifié en jeu

- Le confinement et la zone d'attaque reposent sur les coordonnées fournies
  (plans `z = 37` et `z = 90`) : si le décor change, seul `src/config.js`
  doit bouger.
- La physique (course, portée réelle d'un toucher, passages entre les murs)
  n'est pas simulée par le banc d'essai : les positions sont déplacées à la
  main par les tests. Un essai en vrai monde reste à faire, avec deux
  comptes.
