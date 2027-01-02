#!/usr/bin/env node
/**
 * Met le catalogue à jour à partir des dossiers Songs/<Nom de l'album>/.
 *
 *   node scripts/import-audio.mjs
 *   node scripts/import-audio.mjs --album "Cold Justice"
 *
 * Chaque dossier d'album contient cover.jpg et les fichiers audio (.mp3, .m4a).
 * Pour un album déjà présent, les pistes gardent leur ordre et leur identifiant :
 * seul audio_url est mis à jour, et un fichier nouveau est ajouté à la suite.
 * Pour un album nouveau, le titre vient du nom de fichier et l'ordre suit ce nom,
 * sauf si album.json liste les pistes dans l'ordre voulu.
 *
 * Les chemins sont encodés pour l'URL (espaces, apostrophe).
 */

import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SONGS_DIR = join(ROOT, "Songs");
const CATALOG_PATH = join(ROOT, "data", "albums.json");
const SMALL_WORDS = new Set(["the", "of", "and", "a", "in"]);
const AUDIO_EXT = new Set([".mp3", ".m4a"]);

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) {
    return process.argv[index + 1];
  }
  return "";
}

function mediaUrl(albumTitle, fileName) {
  const enc = (value) => encodeURIComponent(value).replace(/'/g, "%27");
  return "/Songs/" + enc(albumTitle) + "/" + enc(fileName);
}

function titleFromFilename(name) {
  const raw = basename(name, extname(name)).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  return raw.replace(/[a-z0-9']+/g, (word, offset) => {
    const before = raw.slice(0, offset).trimEnd();
    const opensGroup = before === "" || /[(\[]$/.test(before);
    if (!opensGroup && SMALL_WORDS.has(word)) return word;
    return word.charAt(0).toUpperCase() + word.slice(1);
  });
}

function slugify(value) {
  const slug = String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "piste";
}

function probeDuration(filePath) {
  const result = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", filePath],
    { encoding: "utf8" }
  );
  const seconds = Math.round(Number(result.stdout));
  if (!Number.isFinite(seconds) || seconds <= 0) return { seconds: 0, duration: "" };
  const m = Math.floor(seconds / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return { seconds, duration: m + ":" + s };
}

function albumTracks(album) {
  return [...(album.tracks || []), ...(album.extra_tracks || [])];
}

function findAlbum(catalog, title) {
  const needle = title.trim().toLowerCase();
  return (catalog.albums || []).find((album) => String(album.title).toLowerCase() === needle);
}

async function readAlbumManifest(dir) {
  try {
    const raw = await readFile(join(dir, "album.json"), "utf8");
    const data = JSON.parse(raw);
    return Array.isArray(data.tracks) ? data.tracks : [];
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    throw error;
  }
}

async function listAudio(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && AUDIO_EXT.has(extname(entry.name).toLowerCase()))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, "fr"));
}

function knownIds(catalog) {
  const ids = new Set();
  for (const album of catalog.albums || []) {
    for (const track of albumTracks(album)) ids.add(String(track.id));
  }
  return ids;
}

function uniqueId(title, known) {
  const base = slugify(title);
  let id = base;
  let n = 2;
  while (known.has(id)) {
    id = base + "-" + n;
    n += 1;
  }
  known.add(id);
  return id;
}

function matchTrack(tracks, albumTitle, fileName, entry) {
  if (entry && entry.id) {
    const byId = tracks.find((track) => String(track.id) === String(entry.id));
    if (byId) return byId;
  }
  const encoded = mediaUrl(albumTitle, fileName);
  const byUrl = tracks.find((track) => track.audio_url === encoded);
  if (byUrl) return byUrl;
  const title = ((entry && entry.title) || titleFromFilename(fileName)).toLowerCase();
  return tracks.find((track) => String(track.title).toLowerCase() === title) || null;
}

function applyFile(track, albumTitle, fileName, filePath, probe) {
  track.audio_url = mediaUrl(albumTitle, fileName);
  if (probe && !track.duration) {
    const timing = probeDuration(filePath);
    if (timing.duration) {
      track.duration = timing.duration;
      track.seconds = timing.seconds;
    }
  }
}

async function syncAlbum(catalog, folderName) {
  const dir = join(SONGS_DIR, folderName);
  const files = await listAudio(dir);
  const manifest = await readAlbumManifest(dir);
  try {
    await readFile(join(dir, "cover.jpg"));
  } catch {
    throw new Error("Pochette manquante : Songs/" + folderName + "/cover.jpg");
  }
  if (!files.length) throw new Error("Aucun MP3 ou M4A dans Songs/" + folderName);

  const manifestByFile = new Map();
  for (const entry of manifest) {
    if (!entry || !entry.file) continue;
    if (!files.includes(entry.file)) {
      throw new Error("album.json cite un fichier absent : " + folderName + "/" + entry.file);
    }
    manifestByFile.set(entry.file, entry);
  }

  let album = findAlbum(catalog, folderName);
  const created = !album;
  if (!album) {
    album = {
      id: slugify(folderName),
      slot: "ALBUM " + String(catalog.albums.length + 1).padStart(2, "0"),
      title: folderName,
      subtitle: "",
      cover: "",
      description: "",
      about: "",
      tracks: [],
    };
    catalog.albums.push(album);
    console.log("Album créé : " + album.title);
  }

  album.tracks = albumTracks(album);
  delete album.extra_tracks;
  album.cover = mediaUrl(album.title, "cover.jpg");
  delete album.coverWebp;
  delete album.coverAvif;

  const ids = knownIds(catalog);

  if (created) {
    const ordered = [];
    const seen = new Set();
    for (const entry of manifest) {
      ordered.push(entry.file);
      seen.add(entry.file);
    }
    for (const fileName of files) if (!seen.has(fileName)) ordered.push(fileName);
    for (const fileName of ordered) {
      const entry = manifestByFile.get(fileName) || null;
      const title = (entry && entry.title) || titleFromFilename(fileName);
      const track = {
        id: (entry && entry.id) || uniqueId(title, ids),
        title,
        prompt: "",
        ideation: "",
      };
      applyFile(track, album.title, fileName, join(dir, fileName), true);
      album.tracks.push(track);
    }
  } else {
    for (const fileName of files) {
      const entry = manifestByFile.get(fileName) || null;
      let track = matchTrack(album.tracks, album.title, fileName, entry);
      let added = false;
      if (!track) {
        const title = (entry && entry.title) || titleFromFilename(fileName);
        track = {
          id: (entry && entry.id) || uniqueId(title, ids),
          title,
          prompt: "",
          ideation: "",
        };
        album.tracks.push(track);
        added = true;
        console.log("Piste ajoutée : " + album.title + " / " + title);
      }
      applyFile(track, album.title, fileName, join(dir, fileName), added);
    }
  }

  console.log(album.title + " : " + files.length + " fichier(s) audio, pochette " + album.cover);
}

async function main() {
  const only = argValue("--album");
  const catalog = JSON.parse(await readFile(CATALOG_PATH, "utf8"));
  catalog.albums = Array.isArray(catalog.albums) ? catalog.albums : [];
  const entries = await readdir(SONGS_DIR, { withFileTypes: true });
  const folders = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, "fr"));
  const selected = only
    ? folders.filter((name) => name.toLowerCase() === only.trim().toLowerCase())
    : folders;
  if (!selected.length) throw new Error(only ? "Dossier introuvable : Songs/" + only : "Aucun dossier dans Songs/.");
  for (const folder of selected) await syncAlbum(catalog, folder);
  await writeFile(CATALOG_PATH, JSON.stringify(catalog, null, 2) + "\n");
  const textureArgs = ["scripts/build-globe-textures.mjs"];
  if (only) textureArgs.push("--album", only);
  const textures = spawnSync(process.execPath, textureArgs, { cwd: ROOT, stdio: "inherit" });
  if (textures.status !== 0) {
    console.warn("Textures du globe non régénérées. Lance : node scripts/build-globe-textures.mjs");
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
