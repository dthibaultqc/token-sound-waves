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

Vercel sert alors `index.html`, `data/`, `assets/`, `public/`, `css/` et `js/`. [`vercel.json`](vercel.json) expose `/audio/*` et met ces fichiers en cache longue durée. Chaque push sur `main` redéploie le site.

## Catalogue

Les données affichées vivent dans [`data/albums.json`](data/albums.json). Ce fichier reste complet : la synchro Suno y conserve tous les albums et toutes les pistes.

Le réglage temporaire [`data/site.json`](data/site.json) contient `"hide_without_audio": true`. Tant qu'il est actif, le site masque tout album sans aucune piste audio, et masque dans les albums visibles les pistes sans fichier. Rien n'est supprimé des données. Dès qu'un album reçoit un fichier audio, il réapparaît. La numérotation, l'indicateur « x/y audio » et le catalogue suivent alors les pistes visibles. Pour tout réafficher, passe `hide_without_audio` à `false`.

La liste des albums Suno à synchroniser vit dans [`data/albums-source.json`](data/albums-source.json). Pour ajouter un album :

1. Publie l'album sur Suno.
2. Ajoute son URL (`https://suno.com/album/...`) dans `data/albums-source.json`.
3. Lance la synchro à la main, ou attends le passage hebdomadaire.

```bash
node scripts/sync-suno.mjs
```

Le script relit uniquement les albums listés. Il ignore toute chanson hors album, même si elle est publique. Il met à jour les titres, pochettes, pistes et tags Suno. Il ne touche jamais aux textes écrits à la main : `about` (album), `prompt` éditorial, `ideation` et `story` (pistes). Il ne touche jamais non plus à `audio_url`.

## Fichiers audio

Suno bloque l'accès direct à ses fichiers. Les pistes jouables sont hébergées dans [`public/audio`](public/audio), sous la forme `<uuid>.m4a` ou `<uuid>.mp3`. L'uuid est celui de la chanson Suno, aussi présent dans le tag comment `id=...`.

Pour ajouter d'autres fichiers :

1. Dépose `<uuid>.m4a` ou `<uuid>.mp3` dans `public/audio`.
2. Lance :

```bash
node scripts/attach-audio.mjs
```

Le script remplit `audio_url` avec `/audio/<fichier>` pour chaque fichier présent. Le lecteur holographique joue ce fichier avec l'élément `<audio>` caché. Les pistes sans fichier restent visibles, sans icône, et l'enchaînement les saute. Le lien « Écouter sur Suno » reste disponible.

Une chanson hors album Suno public se dépose aussi dans `public/audio`. Son tag comment peut contenir un id Suno privé : si cet id n'est dans aucun album du catalogue, le fichier devient une piste manuelle. Il faut indiquer l'album, et l'ordre des fichiers si plusieurs pistes sont ajoutées :

```bash
node scripts/attach-audio.mjs --album "Don't Unplug Me" metropolis.mp3 under-optimus-law.mp3
```

Le titre vient du nom du fichier : extension retirée, tirets et soulignés remplacés par des espaces, puis chaque mot est capitalisé sauf `the`, `of`, `and`, `a` et `in`. Le fichier est rangé sous `public/audio/manual/<album>/<slug>.mp3`, sans réencodage. La piste est enregistrée dans `albums[].extra_tracks` avec `source: "manuel"`, un id en slug, `audio_url`, et un prompt et une idéation vides. Elle s'ajoute à la fin, sauf si `position` est renseignée. La synchro Suno ne la supprime pas, ne la réordonne pas et ne la modifie pas. Ces pistes n'ont pas de lien « Écouter sur Suno », et elles comptent dans le total de l'album. Don't Unplug Me a 39 pistes dans les données, dont 28 avec audio. Avec `hide_without_audio`, le site en affiche 28.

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
Décor : scène de la boutique, sans hologramme ni robot figé, agrandie en Lanczos (`assets/scene-decor-*`). Le commis marche parfois dans l'allée du fond (`assets/robot-marche.png`), derrière les bacs. Il est absent si `prefers-reduced-motion` est actif, et sur mobile.
Lecture : fichiers hébergés dans `public/audio`, joués par le lecteur holographique du site.
