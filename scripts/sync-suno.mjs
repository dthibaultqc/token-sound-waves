#!/usr/bin/env node
/**
 * Relit les albums Suno publics listés dans data/albums-source.json
 * et met à jour data/albums.json (titres, pochettes, pistes, tags).
 *
 * Règles :
 * - uniquement les pistes présentes dans chaque album (jamais le catalogue hors album) ;
 * - ne touche jamais aux textes écrits à la main : à propos de l'album, prompt final, idéation, histoire ;
 * - n'écrit les fichiers que s'il y a un changement réel.
 */

import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile, access, copyFile, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { spawnSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_PATH = join(ROOT, "data", "albums-source.json");
const CATALOG_PATH = join(ROOT, "data", "albums.json");
const COVERS_DIR = join(ROOT, "assets", "covers");
const API_HOSTS = [
  "https://studio-api.prod.suno.com",
  "https://studio-api-prod.suno.com",
];
const USER_AGENT = "TokenSoundWavesSync/1.0 (+https://github.com/dthibaultqc/token-sound-waves)";
const PROVISIONAL_IDEATION = "Texte à venir — David et Richie préparent cette note.";
const PROVISIONAL_STORY = "";
const PROVISIONAL_ABOUT = "Le texte « À propos de l'album » sera publié ici prochainement.";

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has("--dry-run");

function albumIdFromUrl(url) {
  const match = String(url).match(/suno\.com\/(?:album|playlist)\/([0-9a-f-]{36})/i);
  if (!match) throw new Error("URL d'album Suno invalide : " + url);
  return match[1].toLowerCase();
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(total / 60);
  const s = String(total % 60).padStart(2, "0");
  return m + ":" + s;
}

function splitStyleTags(tags) {
  return String(tags || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 8);
}

function subtitleFromTags(tags, trackCount) {
  const parts = splitStyleTags(tags).slice(0, 2);
  if (parts.length) return parts.join(" · ");
  return trackCount + " pistes Suno";
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": USER_AGENT },
  });
  if (!response.ok) {
    const err = new Error("HTTP " + response.status + " pour " + url);
    err.status = response.status;
    throw err;
  }
  return response.json();
}

async function fetchAlbum(albumId) {
  let lastError = null;
  for (const host of API_HOSTS) {
    try {
      const clips = [];
      let meta = null;
      for (let page = 1; page <= 30; page += 1) {
        const data = await fetchJson(host + "/api/playlist/" + albumId + "/?page=" + page);
        if (!meta) meta = data;
        const pageClips = Array.isArray(data.playlist_clips) ? data.playlist_clips : [];
        if (!pageClips.length) break;
        for (const item of pageClips) {
          if (item && item.clip && item.clip.id) clips.push(item.clip);
        }
        const total = Number(data.num_total_results || 0);
        if (total && clips.length >= total) break;
      }
      if (!meta) throw new Error("Album vide : " + albumId);
      if (meta.is_public === false) throw new Error("Album non public : " + albumId);
      return { meta, clips };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("Impossible de lire l'album " + albumId);
}

async function fileExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function optimizeJpeg(inputPath, outputPath) {
  const result = spawnSync(
    "ffmpeg",
    ["-y", "-i", inputPath, "-vf", "scale=800:800:force_original_aspect_ratio=decrease", "-q:v", "4", outputPath],
    { stdio: "ignore" }
  );
  return result.status === 0;
}

async function downloadCover(imageUrl, albumId) {
  if (!imageUrl) return { cover: "assets/logo-token-sound-waves-512.jpg", coverSource: "" };
  await mkdir(COVERS_DIR, { recursive: true });
  const dest = join(COVERS_DIR, albumId + ".jpg");
  const tmp = dest + ".download";
  const response = await fetch(imageUrl, { headers: { "User-Agent": USER_AGENT } });
  if (!response.ok) throw new Error("Pochette introuvable : " + imageUrl);
  await pipeline(response.body, createWriteStream(tmp));
  const optimized = dest + ".opt.jpg";
  if (optimizeJpeg(tmp, optimized)) {
    await copyFile(optimized, dest);
    await unlink(optimized).catch(() => {});
  } else {
    await copyFile(tmp, dest);
  }
  await unlink(tmp).catch(() => {});
  return { cover: "assets/covers/" + albumId + ".jpg", coverSource: imageUrl };
}

function previousAlbumMap(catalog) {
  const map = new Map();
  for (const album of catalog.albums || []) map.set(album.id, album);
  return map;
}

function previousTrackMap(album) {
  const map = new Map();
  for (const track of album?.tracks || []) map.set(track.id, track);
  return map;
}

function handwritten(value, fallback) {
  if (typeof value === "string" && value.trim()) return value;
  return fallback;
}

function publicMp3Url(clipId) {
  return "https://cdn1.suno.ai/" + clipId + ".mp3";
}

function mediaFallbackUrl(clip) {
  const media = Array.isArray(clip.media_urls) ? clip.media_urls : [];
  const progressive = media.find((item) => item && item.url && item.delivery === "progressive");
  return (progressive && progressive.url) || (media[0] && media[0].url) || "";
}

async function urlResponds(url) {
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Range: "bytes=0-1", "User-Agent": USER_AGENT },
    });
    const type = response.headers.get("content-type") || "";
    return response.ok && !type.includes("text/xml") && !type.includes("application/json");
  } catch {
    return false;
  }
}

function stableStringify(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

async function loadJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return fallback;
  }
}

async function main() {
  const source = await loadJson(SOURCE_PATH, null);
  if (!source || !Array.isArray(source.albums) || !source.albums.length) {
    throw new Error("data/albums-source.json doit contenir une liste d'URL d'albums.");
  }

  const previous = await loadJson(CATALOG_PATH, { albums: [] });
  const prevAlbums = previousAlbumMap(previous);
  const nextAlbums = [];

  for (let index = 0; index < source.albums.length; index += 1) {
    const albumUrl = source.albums[index];
    const albumId = albumIdFromUrl(albumUrl);
    const { meta, clips } = await fetchAlbum(albumId);
    const prev = prevAlbums.get(albumId);
    const prevTracks = previousTrackMap(prev);

    // Uniquement les pistes de l'album, dans l'ordre Suno. Aucune chanson hors album.
    const tracks = clips
      .filter((clip) => clip && clip.id && clip.is_public !== false && clip.is_trashed !== true)
      .map((clip) => {
        const old = prevTracks.get(clip.id) || {};
        const tags = (clip.metadata && clip.metadata.tags) || "";
        const seconds = Math.round(Number(clip.metadata && clip.metadata.duration) || 0);
        const keepPrompt = typeof old.prompt === "string" && old.prompt.trim();
        return {
          id: clip.id,
          title: clip.title || old.title || "Piste sans titre",
          duration: formatDuration(seconds),
          seconds,
          sunoUrl: "https://suno.com/song/" + clip.id,
          embedUrl: "https://suno.com/embed/" + clip.id,
          audio_url: publicMp3Url(clip.id),
          audio_fallback: mediaFallbackUrl(clip),
          style: tags,
          styleTags: splitStyleTags(tags),
          prompt: keepPrompt ? old.prompt : tags,
          promptIsReal: Boolean(keepPrompt || tags),
          promptSource: old.promptSource || (keepPrompt ? "editorial" : "suno-tags"),
          ideation: handwritten(old.ideation, PROVISIONAL_IDEATION),
          story: typeof old.story === "string" ? old.story : PROVISIONAL_STORY,
        };
      });

    let cover = prev?.cover || "assets/logo-token-sound-waves-512.jpg";
    let coverSource = prev?.coverSource || "";
    const imageUrl = meta.image_url || "";
    const coverPath = join(ROOT, cover);
    const needsCover = !prev || coverSource !== imageUrl || !(await fileExists(coverPath));
    if (needsCover && imageUrl && !DRY_RUN) {
      const downloaded = await downloadCover(imageUrl, albumId);
      cover = downloaded.cover;
      coverSource = downloaded.coverSource;
    } else if (imageUrl) {
      cover = "assets/covers/" + albumId + ".jpg";
      coverSource = imageUrl;
    }

    const description = (meta.description || "").trim()
      || prev?.description
      || ("Album officiel de @tokensoundwaves sur Suno (" + tracks.length + " pistes).");

    if (!DRY_RUN && tracks[0]) {
      const mp3Ok = await urlResponds(tracks[0].audio_url);
      console.log(
        (meta.name || albumId) +
          " : MP3 public " +
          (mp3Ok ? "disponible" : "indisponible") +
          " (" +
          tracks[0].audio_url +
          ")"
      );
    }

    nextAlbums.push({
      id: albumId,
      slot: "ALBUM " + String(index + 1).padStart(2, "0"),
      title: meta.name || prev?.title || "Album",
      subtitle: subtitleFromTags(tracks[0]?.style || "", tracks.length),
      sunoAlbumUrl: "https://suno.com/album/" + albumId,
      cover,
      coverSource,
      description,
      about: handwritten(prev?.about, PROVISIONAL_ABOUT),
      tracks,
    });
  }

  const catalog = {
    label: "Token Sound Waves",
    handle: source.handle || "tokensoundwaves",
    profile: source.profile || "https://suno.com/@tokensoundwaves",
    albums: nextAlbums,
  };

  const nextText = stableStringify(catalog);
  const prevText = (await fileExists(CATALOG_PATH)) ? await readFile(CATALOG_PATH, "utf8") : "";
  const changed = nextText !== prevText;

  if (!changed) {
    console.log("Aucun changement Suno.");
    return;
  }

  if (DRY_RUN) {
    console.log("Changements détectés (dry-run, rien n'a été écrit).");
    return;
  }

  await mkdir(dirname(CATALOG_PATH), { recursive: true });
  await writeFile(CATALOG_PATH, nextText);
  const trackCount = nextAlbums.reduce((sum, album) => sum + album.tracks.length, 0);
  console.log("Catalogue mis à jour : " + nextAlbums.length + " albums, " + trackCount + " pistes.");
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
