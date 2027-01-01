# TOKEN SOUND WAVES — Record Company

Site officiel du label de David Thibault. Les albums et les chansons sont créés avec Suno, profil [@tokensoundwaves](https://suno.com/@tokensoundwaves).

L'interface est en français québécois. La page d'accueil est la scène photoréaliste de la boutique : on se tient au comptoir, devant la machine de l'an 2500. L'hologramme projette les vraies pochettes, et le panneau TRACK LIST lance la lecture.

## Voir le site en local

Aucun build n'est requis. Sers le dossier racine :

```bash
python3 -m http.server 4173
```

Puis ouvre [http://localhost:4173](http://localhost:4173).

## Déployer sur Vercel

Le site est statique. Sur le compte Vercel de David :

1. Importe le dépôt GitHub `dthibaultqc/token-sound-waves`.
2. Laisse le framework sur **Other** (ou la détection automatique).
3. Laisse la commande de build vide.
4. Laisse le répertoire de sortie sur la racine (`./`).
5. Déploie.

Vercel sert alors `index.html`, `data/`, `assets/`, `css/` et `js/` sans configuration spéciale. Chaque push sur `main` redéploie le site.

## Catalogue

Les données affichées vivent dans [`data/albums.json`](data/albums.json).

La liste des albums Suno à synchroniser vit dans [`data/albums-source.json`](data/albums-source.json). Pour ajouter un album :

1. Publie l'album sur Suno.
2. Ajoute son URL (`https://suno.com/album/...`) dans `data/albums-source.json`.
3. Lance la synchro à la main, ou attends le passage hebdomadaire.

```bash
node scripts/sync-suno.mjs
```

Le script relit uniquement les albums listés. Il ignore toute chanson hors album, même si elle est publique. Il met à jour les titres, pochettes, pistes, tags Suno et `audio_url` (`https://cdn1.suno.ai/<id>.mp3`). Il vérifie si cette adresse répond. Il ne touche jamais aux textes écrits à la main : `about` (album), `prompt` éditorial, `ideation` et `story` (pistes).

Le lecteur du site est un élément `<audio>` caché. Aucun lecteur Suno n'est affiché. Si une adresse audio échoue, la piste suivante s'enchaîne et un message holographique l'indique. Le lien discret « Écouter sur Suno » reste disponible.

## Textes éditoriaux

Dans `data/albums.json` :

- `albums[].about` : texte « À propos de l'album », environ 100 à 150 mots, rédigé à la main.
- `albums[].tracks[].prompt` : prompt de style final de Richie, affiché dans l'onglet Prompt
- `albums[].tracks[].style` et `styleTags` : tags Suno, affichés dans Style musical
- `albums[].tracks[].ideation` : idée derrière la chanson, rédigée par Richie
- `albums[].tracks[].story` : histoire de la pièce, si un texte distinct existe

L'onglet Histoire reste masqué tant que `story` est vide.

## Mise à jour automatique

La GitHub Action [`Sync albums Suno`](.github/workflows/sync-suno.yml) tourne chaque lundi et peut aussi être lancée à la main. Elle commit seulement s'il y a un changement.

## Crédits

Musique et pochettes : Token Sound Waves / Suno.  
Décor : scène de la boutique, sans hologramme, agrandie en Lanczos (`assets/scene-decor-*`).  
Lecture : fichier audio public de chaque piste, dans le lecteur holographique du site.
