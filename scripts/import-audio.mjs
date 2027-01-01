#!/usr/bin/env node
/**
 * Importe des fichiers audio dans le catalogue local.
 *
 *   node scripts/import-audio.mjs --album "Don't Unplug Me" --dir ./mp3
 *   node scripts/import-audio.mjs --album "Nouvel album" --dir ./mp3 --cover ./pochette.jpg --create
 *
 * Chaque fichier est relu. Si le tag comment contient id=<uuid> et que cet
 * identifiant correspond à une piste déjà présente dans l'album, le fichier
 * est copié dans public/audio et audio_url est mis à jour.
 * Sinon, une piste manuelle est créée : le titre vient du nom de fichier
 * (extension retirée, tirets et soulignés remplacés par des espaces, casse
 * de titre). the, of, and, a et in restent en minuscules s'ils ne sont pas
 * en tête.
 *
 * --create crée l'album s'il n'existe pas. --cover fournit la pochette :
 * JPEG, WebP et AVIF sont écrits dans public/covers.
 * Les fichiers sont copiés sans réencodage.
 */

import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const AUDIO_DIR = join(ROOT, "public", "audio");
const COVER_DIR = join(ROOT, "public", "covers");
const CATALOG_PATH = join(ROOT, "data", "albums.json");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SMALL_WORDS = new Set(["the", "of", "and", "a", "in"]);
const AUDIO_EXT = new Set([".mp3", ".m4a"]);

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) {
    return process.argv[index + 1];
  }
  return "";
}

function hasFlag(flag) {
  return process.argv.includes(flag);
}

function commentId(filePath) {
  const result = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format_tags=comment:format_tags=COMMENT", "-of", "default=nw=1:nk=1", filePath],
    { encoding: "utf8" }
  );
  const comment = (result.stdout || "").trim();
  const match = comment.match(/id=([0-9a-f-]{36})/i);
  return match ? match[1].toLowerCase() : "";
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
  return slug || "album";
}

function findAlbum(catalog, label) {
  const needle = label.trim().toLowerCase();
  return (catalog.albums || []).find((album) =>
    String(album.id).toLowerCase() === needle || String(album.title).toLowerCase() === needle
  );
}

function albumTracks(album) {
  return [...(album.tracks || []), ...(album.extra_tracks || [])];
}

function findTrack(album, id) {
  const needle = id.toLowerCase();
  return albumTracks(album).find((track) => String(track.id).toLowerCase() === needle);
}

function knownIds(catalog) {
  const ids = new Set();
  for (const album of catalog.albums || []) {
    for (const track of albumTracks(album)) ids.add(String(track.id).toLowerCase());
  }
  return ids;
}

function uniqueSlug(title, known) {
  const base = slugify(title);
  let id = base;
  let n = 2;
  while (known.has(id)) {
    id = base + "-" + n;
    n += 1;
  }
  return id;
}

async function listAudio(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && AUDIO_EXT.has(extname(entry.name).toLowerCase()))
    .map((entry) => join(dir, entry.name))
    .sort((a, b) => basename(a).localeCompare(basename(b), "fr"));
}

function writeCovers(sourcePath, slug) {
  const py = `
from PIL import Image
im = Image.open(${JSON.stringify(sourcePath)}).convert("RGB")
base = ${JSON.stringify(join(COVER_DIR, slug))}
im.save(base + ".jpg", format="JPEG", quality=86, optimize=True, progressive=True)
im.save(base + ".webp", format="WEBP", quality=82, method=6)
im.save(base + ".avif", format="AVIF", quality=55)
`;
  const result = spawnSync("python3", ["-c", py], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || "Impossible d'écrire la pochette.").trim());
  }
  return {
    cover: "public/covers/" + slug + ".jpg",
    coverWebp: "public/covers/" + slug + ".webp",
    coverAvif: "public/covers/" + slug + ".avif",
  };
}

async function main() {
  const albumLabel = argValue("--album");
  const dir = argValue("--dir");
  const coverPath = argValue("--cover");
  if (!albumLabel || !dir) {
    throw new Error('Usage : node scripts/import-audio.mjs --album "Nom" --dir ./dossier [--cover pochette.jpg] [--create]');
  }

  const catalog = JSON.parse(await readFile(CATALOG_PATH, "utf8"));
  catalog.albums = Array.isArray(catalog.albums) ? catalog.albums : [];
  let album = findAlbum(catalog, albumLabel);
  if (!album) {
    if (!hasFlag("--create")) throw new Error("Album introuvable : " + albumLabel + ". Ajoute --create pour le créer.");
    const slug = slugify(albumLabel);
    album = {
      id: slug,
      slot: "ALBUM " + String(catalog.albums.length + 1).padStart(2, "0"),
      title: albumLabel,
      subtitle: "",
      cover: "",
      description: "",
      about: "",
      tracks: [],
      extra_tracks: [],
    };
    catalog.albums.push(album);
    console.log("Album créé : " + album.title);
  }

  album.tracks = Array.isArray(album.tracks) ? album.tracks : [];
  album.extra_tracks = Array.isArray(album.extra_tracks) ? album.extra_tracks : [];

  if (coverPath) {
    await mkdir(COVER_DIR, { recursive: true });
    Object.assign(album, writeCovers(resolve(coverPath), slugify(album.title)));
    console.log("Pochette écrite pour « " + album.title + " ».");
  }

  const files = await listAudio(resolve(dir));
  if (!files.length) throw new Error("Aucun MP3 ou M4A dans " + dir);

  const ids = knownIds(catalog);
  let linked = 0;
  let added = 0;

  for (const sourcePath of files) {
    const ext = extname(sourcePath).toLowerCase();
    const tagged = commentId(sourcePath);
    const existing = tagged && UUID.test(tagged) ? findTrack(album, tagged) : null;
    const timing = probeDuration(sourcePath);

    if (existing) {
      const destName = String(existing.id).toLowerCase() + ext;
      const destPath = join(AUDIO_DIR, destName);
      await mkdir(AUDIO_DIR, { recursive: true });
      await copyFile(sourcePath, destPath);
      existing.audio_url = "/audio/" + destName;
      if (timing.duration && !existing.duration) {
        existing.duration = timing.duration;
        existing.seconds = timing.seconds;
      }
      linked += 1;
      console.log("Piste reliée : " + existing.title + " → " + existing.audio_url);
      continue;
    }

    const title = titleFromFilename(basename(sourcePath));
    const id = uniqueSlug(title, ids);
    const destDir = join(AUDIO_DIR, "manual", slugify(album.title));
    const destPath = join(destDir, id + ext);
    await mkdir(destDir, { recursive: true });
    await copyFile(sourcePath, destPath);
    const track = {
      id,
      source: "manuel",
      title,
      audio_url: "/audio/manual/" + slugify(album.title) + "/" + id + ext,
      prompt: "",
      ideation: "",
    };
    if (timing.duration) {
      track.duration = timing.duration;
      track.seconds = timing.seconds;
    }
    album.extra_tracks.push(track);
    ids.add(id);
    added += 1;
    console.log("Piste manuelle ajoutée : " + title + " → " + track.audio_url);
  }

  await writeFile(CATALOG_PATH, JSON.stringify(catalog, null, 2) + "\n");
  console.log("Pistes reliées : " + linked);
  console.log("Pistes manuelles ajoutées : " + added);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
