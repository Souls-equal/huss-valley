# Huss Valley — Bloxd.io

Copie de **Huss Valley** (Roblox) pour Bloxd.io : une course-poursuite entre
**Chasseurs** et **Runners** (survivants), en boucle infinie.

- Un spawn lobby, une arène entre **deux murs infranchissables**.
- Au départ d'une partie : les joueurs sont **étalés sur leurs lignes**
  (centrés, sans superposition), un chasseur au milieu, tous les autres
  survivants d'un côté.
- Les survivants doivent **traverser l'arène** jusqu'à l'autre côté, puis
  revenir, et ainsi de suite.
- Un chasseur qui **touche** un survivant le convertit **immédiatement**
  en chasseur (infection).
- **Derrière un mur, personne n'est touchable** : les chasseurs ne
  franchissent pas les murs et n'attaquent jamais au-delà.
- La partie s'arrête quand il ne reste **plus aucun survivant** (victoire
  des chasseurs), après **3 traversées** (victoire des survivants) ou au
  délai de 5 minutes. Tout le monde est renvoyé au spawn, **15 secondes**
  plus tard, une nouvelle partie commence.

Les règles de travail du projet sont dans [`AGENT_RULES.md`](AGENT_RULES.md) ;
l'architecture est dans [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Le monde attendu

Le code n'écrit **aucun bloc** : il ne fait que téléporter, mesurer et
parler. Le monde doit fournir :

| Élément | Coordonnées (dans `src/config.js`) |
| --- | --- |
| Spawn lobby (tp à chaque connexion) | `[37.5, 43, 62.5]` |
| Mur sud (chasseurs bloqués) | `(65,38,37) → (94,33,37)` |
| Mur nord (chasseurs bloqués) | `(65,38,90) → (94,33,90)` |
| Ligne de départ des survivants | z = `92.5`, x de `66.5` à `94.5`, y `33` |
| Ligne de l'autre côté | z = `35.5`, x de `66.5` à `93.5`, y `33` |
| Milieu des chasseurs | z = `64`, x de `66.5` à `93.5`, y `33` |

Les survivants passent entre les murs (ou autour de leurs extrémités) ; les
chasseurs, confinés par le code entre `z = 38.5` et `z = 89.5`, ne peuvent
pas les suivre derrière.

## Installer dans Bloxd

1. Vérifiez/remplissez les coordonnées dans [`src/config.js`](src/config.js)
   (c'est le **seul** fichier à toucher pour le décor).
2. Ouvrez le **World Code** (`F8` par défaut), collez le contenu de
   [`world-code/worldCode.js`](world-code/worldCode.js), sauvegardez.
3. Rejoignez le monde : vous êtes téléporté au spawn. À partir de
   **2 joueurs**, la partie démarre après le compte à rebours de 15 s.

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
- Bundle limité à **512 000 caractères** (actuellement ~16 k).

## Règles détaillées

- **Conversion immédiate** : un survivant touché devient chasseur sur-le-champ
  et continue de chasser dans la même partie.
- **Report des rôles** : quand les survivants gagnent, les chasseurs restent
  chasseurs à la partie suivante (et inversement) ; après une victoire
  complète des chasseurs, tout est tiré à nouveau au hasard (1 chasseur).
- **Traversées** : les lignes de traversée sont les plans des murs — une
  traversée est accomplie dès qu'on est passé·e de l'aut côté du mur.
- **Toucher** : distance 3D ≤ `2.2` blocs, **uniquement dans le champ**
  entre les murs (`37 ≤ z ≤ 90`). Derrière un mur : intouchable.
- **Confine­ment** : un chasseur dont `z` sort de `[38.5, 89.5]` est
  rappelé sur la borne la plus proche.
- **Anti-blocage** : au-delà de 5 minutes, les survivants restants gagnent.
