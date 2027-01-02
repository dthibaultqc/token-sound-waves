# TOKEN SOUND WAVES — Record Company

Site officiel du label de David Thibault. La page d'accueil est la scène de la boutique : on se tient au comptoir, devant la machine de l'an 2500. L'hologramme projette un globe texturé de l'album, et le panneau TRACK LIST lance la lecture des fichiers hébergés sur le site. Si WebGL est indisponible, la pochette plate reste affichée.

Les albums publiés sont **Don't Unplug Me**, puis **Cold Justice**.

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

Vercel sert alors `index.html`, `data/`, `assets/`, `Songs/`, `css/` et `js/`. [`vercel.json`](vercel.json) met `/Songs/*` en cache longue durée. [`.vercelignore`](.vercelignore) empêche le déploiement de `archive/`, `scripts/`, `README.md` et des autres fichiers d'outillage. Chaque push sur `main` redéploie le site. Ne crée pas de dossier `public/` : Vercel ne servirait plus la racine.

## Catalogue

Les données affichées vivent dans [`data/albums.json`](data/albums.json). Ce fichier contient les titres, les textes « À propos », les prompts et les idéations. Les chemins des pochettes et des fichiers audio sont encodés pour l'URL.

Le réglage [`data/site.json`](data/site.json) contient `"hide_without_audio": true`. Tant qu'il est actif, le site masque tout album sans aucune piste audio, et masque dans les albums visibles les pistes sans fichier. Rien n'est supprimé des données. Dès qu'une piste reçoit un fichier audio, elle réapparaît. Pour tout réafficher, passe `hide_without_audio` à `false`. Une piste sans fichier affiche alors « Bientôt disponible ».

Si un album n'a pas de texte `about`, la section « À propos de l'album » reste masquée.

Au chargement, le site lit `cover.jpg` et en tire une couleur vive. Le faisceau, le halo et la lueur de la machine prennent cette couleur, avec une transition d'environ une seconde quand on change d'album. Le néon rose du logo et les néons UV de l'enseigne restent inchangés. Si l'extraction échoue, la machine garde sa teinte cyan actuelle. Pour forcer une couleur, ajoute un champ `accent` sur l'album dans `data/albums.json`, par exemple `"accent": "#3ec8ff"`.

## Ajouter un album

Un album correspond à un dossier, comme dans le Drive :

```text
Songs/Nom de l'album/
  cover.jpg
  titre-de-la-piste.mp3
  autre-piste.m4a
  album.json          (facultatif)
```

Le nom du dossier est le titre de l'album, avec ses espaces et son apostrophe. `cover.jpg` est la pochette. Chaque fichier `.mp3` ou `.m4a` devient une piste. Le titre affiché vient du nom du fichier : les tirets deviennent des espaces. L'ordre suit le nom de fichier.

Pour fixer l'ordre ou les titres, ajoute `album.json` :

```json
{
  "title": "Nom de l'album",
  "tracks": [
    { "file": "premiere-piste.mp3", "title": "Première piste" },
    { "file": "deuxieme-piste.mp3", "title": "Deuxième piste" }
  ]
}
```

Puis lance :

```bash
node scripts/import-audio.mjs
```

Le script crée l'album s'il n'existe pas, écrit la pochette et les `audio_url` dans `data/albums.json`, et encode les chemins. Pour un album déjà présent, il conserve l'ordre et les identifiants des pistes, met à jour les fichiers audio, et ajoute à la suite tout fichier nouveau. Les pistes sans fichier restent dans le catalogue. Il régénère ensuite `Songs/<Album>/globe.webp`, la texture du globe, avec `scripts/build-globe-textures.mjs`.

Pour ne refaire que les textures :

```bash
node scripts/build-globe-textures.mjs
```

Le script lit `cover-untitled.jpg` s'il est dans le dossier de l'album. Sinon il part de `cover.jpg` et masque le titre déjà imprimé, puis réécrit le titre en Outfit Light, hébergée dans `assets/fonts/`. La régénération demande Playwright avec Chromium ; le site publié n'en a pas besoin.

Pour ne traiter qu'un album :

```bash
node scripts/import-audio.mjs --album "Nom de l'album"
```

## Albums retirés

Les albums 2300, Morning Grace, String Theory, Surround Horizon et Lantern Hours ne sont plus sur le site. Une copie de leurs titres, textes, pistes, prompts et idéations est dans [`archive/albums-retires.json`](archive/albums-retires.json). Ce fichier n'est pas chargé par le site.

## Textes éditoriaux

Dans `data/albums.json` :

- `albums[].about` : texte « À propos de l'album », environ 100 à 150 mots, rédigé à la main. S'il est vide, la section n'apparaît pas.
- `albums[].tracks[].prompt` : prompt de style final, affiché dans l'onglet Prompt
- `albums[].tracks[].ideation` : idée derrière la chanson
- `albums[].tracks[].story` : histoire de la pièce, si un texte distinct existe

L'onglet Histoire reste masqué tant que `story` est vide.

## Crédits

Musique et pochettes : Token Sound Waves.  
Décor : scène de la boutique, sans hologramme ni robot figé, agrandie en Lanczos (`assets/scene-decor-*`). Le commis marche parfois dans l'allée du fond (`assets/robot-marche.png`), derrière les bacs. Il est absent si `prefers-reduced-motion` est actif, et sur mobile.  
Lecture : fichiers hébergés dans `Songs`, joués par le lecteur holographique du site.
