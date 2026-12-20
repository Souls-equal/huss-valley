# Règles de travail — Huss Valley

Ce document reprend les règles du propriétaire du projet (voir
[`Souls-equal/Dungeon-Break`](https://github.com/Souls-equal/Dungeon-Break),
[`Souls-equal/Golf-Rush`](https://github.com/Souls-equal/Golf-Rush) et
[`Souls-equal/aura-RNG`](https://github.com/Souls-equal/aura-RNG))
et les adapte à ce dépôt. À relire au début de chaque tâche.

## Général

- En cas de doute important sur une API ou un comportement, demander au
  propriétaire plutôt que d'inventer.
- Ne jamais supposer qu'une fonction existe : vérifier la signature dans la
  [documentation officielle](https://bloxd.io/docs/) (ou `Bloxdy/code-api`)
  avant de l'appeler.
- Choisir la solution la plus fiable, et expliquer brièvement ce choix.
- Ne jamais masquer une incertitude ni une erreur.

## Bloxd.io

- La documentation officielle est la référence prioritaire.
- Aucune dépendance externe globale (ex. `S`) ni `import`/`export` dans le
  World Code final.
- Pas de `await`, pas de `setTimeout`/`setInterval` natifs : les délais passent
  par `tick` et `api.now()`.
- Respecter strictement le nombre et l'ordre des arguments de l'API
  (`setPosition(id, x, y, z)` : x peut être un tableau, sinon y et z sont
  obligatoires).
- Un callback ne doit jamais lever : tout est enveloppé, et les erreurs sont
  journalisées une seule fois (`reportError`).
- **Zéro emoji** dans le jeu et les textes UI : uniquement des mots et des
  couleurs CSS simples (`#hex`, `rgb()`/`rgba()`, `hsl()`, noms CSS).
- **`nameTagInfo` strict** : `content` et `subtitle` n'acceptent que des
  `StyledText[]` (`{ str: string, style?: TextStyle }[]`) — **jamais**
  d'icône `{ icon }`. Tout passe par `hud.setNametag()`.
- Le World Code collé en jeu est limité à **512 000 caractères** ; le build
  échoue au-delà.
- **Shop** : les articles n'ont **jamais** de `cost` — le débit se fait à la
  main (`score.spend`) dans `onPlayerBoughtShopItem`, pour ne jamais dépendre
  du comportement de Bloxd. Pendant une partie, tous les articles sont
  réécrits avec `hidden: true` (le `hidden` masque la tuile ET son bouton de
  suppression : le shop est vide sans exception).

## Ce dépôt

- Modifier `src/`, **jamais** `world-code/worldCode.js` (généré).
- Langue : textes visibles en jeu en **anglais** ; commentaires, commits/docs,
  `README.md` et réponses en **français**.
- Après une modification : `npm run build` puis `npm test`.
- `npm run check` doit passer avant toute Pull Request.
- Les modules de `src/core/` restent purs (aucun appel à `api`) : c'est ce qui
  les rend testables.
- Toute nouvelle mécanique de jeu arrive avec au moins un test — unitaire si
  elle est pure, de bout en bout (`tests/world.test.js`) si elle touche
  l'API.
- Les coordonnées du décor vivent **uniquement** dans `src/config.js` : les
  changer ne doit jamais exiger de toucher au moteur.
- Ne jamais supprimer une fonctionnalité pour corriger un problème secondaire.
- Indiquer clairement ce qui n'a pas pu être testé (ce qui dépend du moteur
  Bloxd).
- Créer puis merger la Pull Request dès que le travail est terminé, sans
  demander d'autorisation intermédiaire ; vérifier `npm run check` et
  `npm test` avant le merge. Ne jamais forcer un push ni réécrire
  l'historique. Respecter la branche imposée par Arena.
