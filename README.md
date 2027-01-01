# TOKEN SOUND WAVES — Record Company

Site officiel du label de David Thibault. La page d'accueil est la scène de la boutique : on se tient au comptoir, devant la machine de l'an 2500. L'hologramme projette la pochette, et le panneau TRACK LIST lance la lecture des fichiers hébergés sur le site.

Pour l'instant, le seul album publié est **Don't Unplug Me**.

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

Les données affichées vivent dans [`data/albums.json`](data/albums.json). Ce fichier est la source de vérité, éditée à la main. Il contient les titres, les textes « À propos », les prompts et les idéations.

Le réglage [`data/site.json`](data/site.json) contient `"hide_without_audio": true`. Tant qu'il est actif, le site masque tout album sans aucune piste audio, et masque dans les albums visibles les pistes sans fichier. Rien n'est supprimé des données. Dès qu'une piste reçoit un fichier audio, elle réapparaît. Pour tout réafficher, passe `hide_without_audio` à `false`. Une piste sans fichier affiche alors « Bientôt disponible ».

Les pochettes sont dans [`public/covers`](public/covers), en AVIF, WebP et JPEG.

## Ajouter des fichiers audio

Dépose les MP3 dans un dossier, puis lance :

```bash
node scripts/import-audio.mjs --album "Don't Unplug Me" --dir ./mp3
```

Le script lit chaque fichier. Si le tag comment contient `id=<uuid>` et que cet identifiant correspond à une piste de l'album, le fichier est copié dans `public/audio` et `audio_url` est rempli. Sinon, une piste manuelle est créée : le titre vient du nom du fichier. Les fichiers sont copiés sans réencodage.

Pour créer un album :

```bash
node scripts/import-audio.mjs --album "Nouvel album" --dir ./mp3 --cover ./pochette.jpg --create
```

La pochette est écrite dans `public/covers` en JPEG, WebP et AVIF. `ffmpeg` et Pillow doivent être disponibles.

## Albums retirés

Les albums 2300, Morning Grace, String Theory, Surround Horizon et Lantern Hours ne sont plus sur le site. Une copie de leurs titres, textes, pistes, prompts et idéations est dans [`archive/albums-retires.json`](archive/albums-retires.json). Ce fichier n'est pas chargé par le site.

## Textes éditoriaux

Dans `data/albums.json` :

- `albums[].about` : texte « À propos de l'album », environ 100 à 150 mots, rédigé à la main.
- `albums[].tracks[].prompt` : prompt de style final, affiché dans l'onglet Prompt
- `albums[].tracks[].ideation` : idée derrière la chanson
- `albums[].tracks[].story` : histoire de la pièce, si un texte distinct existe

L'onglet Histoire reste masqué tant que `story` est vide.

## Crédits

Musique et pochette : Token Sound Waves.  
Décor : scène de la boutique, sans hologramme ni robot figé, agrandie en Lanczos (`assets/scene-decor-*`). Le commis marche parfois dans l'allée du fond (`assets/robot-marche.png`), derrière les bacs. Il est absent si `prefers-reduced-motion` est actif, et sur mobile.  
Lecture : fichiers hébergés dans `public/audio`, joués par le lecteur holographique du site.
