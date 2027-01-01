#!/usr/bin/env node
/**
 * Relie les fichiers de public/audio au catalogue.
 *
 * Piste Suno déjà connue :
 *   node scripts/attach-audio.mjs
 * L'id Suno vient du tag comment « id=... ». À défaut, un nom de fichier
 * <uuid>.m4a / <uuid>.mp3 déjà présent dans le catalogue est accepté.
 *
 * Piste manuelle, hors album Suno public :
 *   node scripts/attach-audio.mjs --album "Don't Unplug Me" [fichiers...]
 * Un fichier devient une piste manuelle si son tag id Suno n'appartient à
 * aucun album du catalogue, ou s'il n'a pas de tag id. L'id privé n'a pas
 * besoin d'exister dans albums.json.
 * Le titre vient du nom de fichier : extension retirée, tirets et soulignés
 * remplacés par des espaces, puis casse de titre. Chaque mot est capitalisé,
 * sauf the, of, and, a, in lorsqu'ils ne sont pas en tête.
 * Le fichier est rangé sous public/audio/manual/<album-slug>/<slug>.<ext>,
 * sans réencodage. audio_url vaut /audio/manual/<album-slug>/<slug>.<ext>.
 * Les pistes s'ajoutent à la fin, dans l'ordre des fichiers indiqués.
 * Une piste manuelle déjà enregistrée n'est ni renommée, ni réordonnée, ni réécrite.
 *
 * Le script n'efface pas un audio_url déjà écrit si le fichier est absent.
 */

import { readdir, readFile, writeFile, rename, access, mkdir } from "node:fs/promises";
import { join, dirname, extname, basename, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const AUDIO_DIR = join(ROOT, "public", "audio");
const CATALOG_PATH = join(ROOT, "data", "albums.json");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SMALL_WORDS = new Set(["the", "of", "and", "a", "in"]);

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  return "";
}

function listedFiles() {
  const names = [];
  for (let i = 2; i < process.argv.length; i += 1) {
    const arg = process.argv[i];
    if (arg === "--album") {
      i += 1;
      continue;
    }
    if (arg.startsWith("--")) continue;
    names.push(basename(arg));
  }
  return names;
}

function commentId(filePath) {
  const result = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format_tags=comment", "-of", "default=nw=1:nk=1", filePath],
    { encoding: "utf8" }
  );
  const comment = (result.stdout || "").trim();
  const match = comment.match(/id=([0-9a-f-]{36})/i);
  return match ? match[1].toLowerCase() : "";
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

function slugFromTitle(title) {
  const slug = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "piste-manuelle";
}

function albumSlug(album) {
  return slugFromTitle(album.title || album.id || "album");
}

function findAlbum(catalog, label) {
  const needle = label.trim().toLowerCase();
  return (catalog.albums || []).find((album) =>
    String(album.id).toLowerCase() === needle || String(album.title).toLowerCase() === needle
  );
}

function allTracks(catalog) {
  const tracks = [];
  for (const album of catalog.albums || []) {
    for (const track of album.tracks || []) tracks.push(track);
    for (const track of album.extra_tracks || []) tracks.push(track);
  }
  return tracks;
}

function extraTracks(catalog) {
  const tracks = [];
  for (const album of catalog.albums || []) {
    for (const track of album.extra_tracks || []) tracks.push(track);
  }
  return tracks;
}

async function fileExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function listAudioFiles(dir) {
  const found = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...await listAudioFiles(path));
    else if (/\.(m4a|mp3)$/i.test(entry.name)) found.push(path);
  }
  return found;
}

function uniqueSlug(title, known) {
  const base = slugFromTitle(title);
  let id = base;
  let n = 2;
  while (known.has(id)) {
    id = base + "-" + n;
    n += 1;
  }
  return id;
}

function publicUrl(filePath) {
  return "/audio/" + relative(AUDIO_DIR, filePath).split("\\").join("/");
}

async function main() {
  const albumLabel = argValue("--album");
  const catalog = JSON.parse(await readFile(CATALOG_PATH, "utf8"));
  const files = await listAudioFiles(AUDIO_DIR);
  const sunoIds = new Set();
  for (const album of catalog.albums || []) {
    album.extra_tracks = Array.isArray(album.extra_tracks) ? album.extra_tracks : [];
    for (const track of album.tracks || []) sunoIds.add(String(track.id).toLowerCase());
  }

  const knownManualUrls = new Set(extraTracks(catalog).map((track) => track.audio_url).filter(Boolean));
  const byId = new Map();
  const manualFiles = [];
  for (const filePath of files) {
    const name = basename(filePath);
    const url = publicUrl(filePath);
    if (knownManualUrls.has(url)) continue;
    const tagged = commentId(filePath);
    const stem = basename(name, extname(name)).toLowerCase();
    if (tagged && sunoIds.has(tagged)) {
      byId.set(tagged, url);
      continue;
    }
    // Fichiers déjà hébergés sous leur uuid, si le tag est absent.
    if (!tagged && UUID.test(stem) && sunoIds.has(stem)) {
      byId.set(stem, url);
      continue;
    }
    // Tag absent, ou id Suno privé absent de tous les albums : piste manuelle.
    manualFiles.push(filePath);
  }

  const order = listedFiles();
  if (order.length) {
    const rank = new Map(order.map((name, index) => [name, index]));
    manualFiles.sort((a, b) => {
      const left = rank.has(basename(a)) ? rank.get(basename(a)) : order.length;
      const right = rank.has(basename(b)) ? rank.get(basename(b)) : order.length;
      if (left !== right) return left - right;
      return basename(a).localeCompare(basename(b));
    });
    const missing = order.filter((name) => !manualFiles.some((filePath) => basename(filePath) === name));
    if (missing.length) throw new Error("Fichiers introuvables dans public/audio : " + missing.join(", "));
  } else {
    manualFiles.sort((a, b) => basename(a).localeCompare(basename(b)));
  }

  let linked = 0;
  for (const album of catalog.albums || []) {
    for (const track of album.tracks || []) {
      const url = byId.get(String(track.id).toLowerCase());
      if (url && track.audio_url !== url) {
        track.audio_url = url;
        linked += 1;
      }
    }
  }

  let added = 0;
  if (manualFiles.length) {
    if (!albumLabel) {
      throw new Error("Des fichiers hors album public sont présents. Indique l'album : node scripts/attach-audio.mjs --album \"Don't Unplug Me\"");
    }
    const album = findAlbum(catalog, albumLabel);
    if (!album) throw new Error("Album introuvable : " + albumLabel);

    const knownIds = new Set(allTracks(catalog).map((track) => String(track.id).toLowerCase()));
    const destDir = join(AUDIO_DIR, "manual", albumSlug(album));
    await mkdir(destDir, { recursive: true });

    for (const sourcePath of manualFiles) {
      const name = basename(sourcePath);
      const title = titleFromFilename(name);
      const ext = extname(name).toLowerCase();
      const id = uniqueSlug(title, knownIds);
      const destName = id + ext;
      const destPath = join(destDir, destName);
      const audioUrl = publicUrl(destPath);

      if (sourcePath !== destPath) {
        if (await fileExists(destPath)) {
          throw new Error("Le fichier cible existe déjà : public/audio/manual/" + albumSlug(album) + "/" + destName);
        }
        await rename(sourcePath, destPath);
      }

      album.extra_tracks.push({
        id,
        source: "manuel",
        title,
        audio_url: audioUrl,
        prompt: "",
        ideation: "",
      });
      knownIds.add(id);
      added += 1;
      console.log("Piste manuelle ajoutée à « " + album.title + " » : " + title + " → " + audioUrl);
    }
  }

  let missing = 0;
  for (const album of catalog.albums || []) {
    for (const track of album.tracks || []) if (!track.audio_url) missing += 1;
  }

  await writeFile(CATALOG_PATH, JSON.stringify(catalog, null, 2) + "\n");
  console.log("Fichiers Suno reliés : " + byId.size);
  console.log("audio_url mis à jour : " + linked);
  console.log("Pistes manuelles ajoutées : " + added);
  console.log("Pistes Suno encore sans fichier : " + missing);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
