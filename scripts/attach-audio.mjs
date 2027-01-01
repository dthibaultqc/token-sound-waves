#!/usr/bin/env node
/**
 * Relie les fichiers de public/audio au catalogue.
 *
 * Piste Suno déjà connue :
 *   node scripts/attach-audio.mjs
 * L'uuid vient du nom <uuid>.m4a / <uuid>.mp3, sinon du tag comment « id=... ».
 *
 * Piste manuelle, hors album Suno :
 *   node scripts/attach-audio.mjs --album "Don't Unplug Me"
 * Un fichier sans uuid ni tag id devient une piste manuelle de cet album.
 * Le titre vient du nom de fichier : extension retirée, tirets et soulignés
 * remplacés par des espaces. L'id est un slug. La piste est ajoutée à la fin.
 *
 * Le script n'efface pas un audio_url déjà écrit si le fichier est absent.
 */

import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, dirname, extname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const AUDIO_DIR = join(ROOT, "public", "audio");
const CATALOG_PATH = join(ROOT, "data", "albums.json");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  return "";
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

function sunoIdForFile(filePath) {
  const stem = basename(filePath, extname(filePath)).toLowerCase();
  if (UUID.test(stem)) return stem;
  return commentId(filePath);
}

function titleFromFilename(name) {
  return basename(name, extname(name)).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}

function slugFromTitle(title) {
  const slug = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "piste-manuelle";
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

async function main() {
  const albumLabel = argValue("--album");
  const catalog = JSON.parse(await readFile(CATALOG_PATH, "utf8"));
  const files = (await readdir(AUDIO_DIR)).filter((name) => /\.(m4a|mp3)$/i.test(name));
  const sunoIds = new Set();
  for (const album of catalog.albums || []) {
    album.extra_tracks = Array.isArray(album.extra_tracks) ? album.extra_tracks : [];
    for (const track of album.tracks || []) sunoIds.add(String(track.id).toLowerCase());
  }

  const byId = new Map();
  const manualFiles = [];
  for (const name of files) {
    const filePath = join(AUDIO_DIR, name);
    const id = sunoIdForFile(filePath);
    if (id && sunoIds.has(id)) byId.set(id, "/audio/" + name);
    else manualFiles.push(name);
  }

  let linked = 0;
  for (const track of allTracks(catalog)) {
    const url = byId.get(String(track.id).toLowerCase());
    if (url && track.audio_url !== url) {
      track.audio_url = url;
      linked += 1;
    }
  }

  let added = 0;
  if (manualFiles.length) {
    if (!albumLabel) {
      throw new Error("Des fichiers sans id Suno sont présents. Indique l'album : node scripts/attach-audio.mjs --album \"Don't Unplug Me\"");
    }
    const album = findAlbum(catalog, albumLabel);
    if (!album) throw new Error("Album introuvable : " + albumLabel);
    const known = new Set(allTracks(catalog).map((track) => String(track.id).toLowerCase()));
    const knownUrls = new Set(allTracks(catalog).map((track) => track.audio_url).filter(Boolean));

    for (const name of manualFiles) {
      const url = "/audio/" + name;
      if (knownUrls.has(url)) continue;
      const title = titleFromFilename(name);
      let id = slugFromTitle(title);
      let n = 2;
      while (known.has(id)) {
        id = slugFromTitle(title) + "-" + n;
        n += 1;
      }
      album.extra_tracks.push({
        id,
        source: "manuel",
        title,
        audio_url: url,
        prompt: "",
        ideation: "",
        style: "",
        story: "",
      });
      known.add(id);
      knownUrls.add(url);
      added += 1;
      console.log("Piste manuelle ajoutée à « " + album.title + " » : " + title);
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
