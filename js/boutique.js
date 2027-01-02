(() => {
  const scene = document.getElementById("scene");
  const stack = document.getElementById("holoStack");
  const trackList = document.getElementById("trackList");
  const player = document.getElementById("player");
  const toastEl = document.getElementById("toast");
  const waveCanvas = document.getElementById("waveCanvas");
  const fxCanvas = document.getElementById("fxCanvas");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let albums = [];
  let albumIndex = 0;
  let trackIndex = 0;
  let detailTrack = 0;
  let activeTab = "prompt";
  let spinning = false;
  let detailOpen = false;
  let catalogOpen = false;
  let toastTimer = null;
  let cassetteFlashTimer = null;
  let failSkips = 0;
  let loadToken = 0;
  let wantPlay = false;
  let audioCtx = null;
  let analyser = null;
  let sourceNode = null;
  let lightsDimmed = false;
  let waveData = null;
  let particles = [];
  let raf = 0;
  let holoYaw = -28;
  let holoTilt = -6;
  let holoDragging = false;
  let holoDragged = false;
  let holoLastX = 0;
  let holoLastY = 0;
  let holoSpinAt = 0;
  let holoSpinRaf = 0;
  let holoSpinPrev = 0;
  const DEFAULT_GLOW = { r: 120, g: 230, b: 255 };
  const GLOW_MS = 1000;
  let glowNow = { r: 120, g: 230, b: 255 };
  let glowFrom = { r: 120, g: 230, b: 255 };
  let glowTo = { r: 120, g: 230, b: 255 };
  let glowStarted = 0;
  let glowRaf = 0;

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 3200);
  }

  function wrap(index, length) {
    return ((index % length) + length) % length;
  }

  function currentAlbum() {
    return albums[albumIndex];
  }

  function currentTrack() {
    const album = currentAlbum();
    return album && album.tracks[trackIndex];
  }

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const m = Math.floor(total / 60);
    const s = String(total % 60).padStart(2, "0");
    return m + ":" + s;
  }

  function hasAudio(track) {
    return Boolean(track && typeof track.audio_url === "string" && track.audio_url.trim());
  }

  function missingAudioMessage() {
    return "Bientôt disponible";
  }

  function unreadableMessage(track) {
    return "« " + track.title + " » n'a pas pu être lue.";
  }

  function clampByte(value) {
    return Math.max(0, Math.min(255, Math.round(value)));
  }

  function rgbToHsl(r, g, b) {
    const rf = r / 255;
    const gf = g / 255;
    const bf = b / 255;
    const max = Math.max(rf, gf, bf);
    const min = Math.min(rf, gf, bf);
    const light = (max + min) / 2;
    const delta = max - min;
    if (delta < 1e-6) return { h: 0, s: 0, l: light };
    const sat = light > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    let hue = 0;
    if (max === rf) hue = ((gf - bf) / delta) % 6;
    else if (max === gf) hue = (bf - rf) / delta + 2;
    else hue = (rf - gf) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
    return { h: hue, s: sat, l: light };
  }

  function hslToRgb(h, s, l) {
    const hue = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs((hue / 60) % 2 - 1));
    const m = l - c / 2;
    let rf = 0;
    let gf = 0;
    let bf = 0;
    if (hue < 60) { rf = c; gf = x; }
    else if (hue < 120) { rf = x; gf = c; }
    else if (hue < 180) { gf = c; bf = x; }
    else if (hue < 240) { gf = x; bf = c; }
    else if (hue < 300) { rf = x; bf = c; }
    else { rf = c; bf = x; }
    return {
      r: clampByte((rf + m) * 255),
      g: clampByte((gf + m) * 255),
      b: clampByte((bf + m) * 255),
    };
  }

  function liftGlow(color) {
    const hsl = rgbToHsl(color.r, color.g, color.b);
    if (hsl.s < 0.12) return { r: DEFAULT_GLOW.r, g: DEFAULT_GLOW.g, b: DEFAULT_GLOW.b };
    const sat = Math.min(0.92, Math.max(0.62, hsl.s * 1.12));
    const light = Math.min(0.66, Math.max(0.52, hsl.l < 0.42 ? 0.56 : hsl.l));
    return hslToRgb(hsl.h, sat, light);
  }

  function lightenGlow(color, amount) {
    return {
      r: clampByte(color.r + (255 - color.r) * amount),
      g: clampByte(color.g + (255 - color.g) * amount),
      b: clampByte(color.b + (255 - color.b) * amount),
    };
  }

  function parseAccent(value) {
    const text = String(value || "").trim();
    const hex = text.match(/^#([0-9a-f]{6})$/i);
    if (hex) {
      const n = parseInt(hex[1], 16);
      return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
    }
    const rgb = text.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
    if (!rgb) return null;
    return { r: clampByte(rgb[1]), g: clampByte(rgb[2]), b: clampByte(rgb[3]) };
  }

  function writeGlow(color) {
    const hi = lightenGlow(color, 0.42);
    const root = document.documentElement;
    root.style.setProperty("--album-glow", color.r + ", " + color.g + ", " + color.b);
    root.style.setProperty("--album-glow-hi", hi.r + ", " + hi.g + ", " + hi.b);
    glowNow = { r: color.r, g: color.g, b: color.b };
  }

  function stepGlow(now) {
    if (!glowStarted) return;
    const t = Math.min(1, (now - glowStarted) / GLOW_MS);
    const eased = t * (2 - t);
    writeGlow({
      r: glowFrom.r + (glowTo.r - glowFrom.r) * eased,
      g: glowFrom.g + (glowTo.g - glowFrom.g) * eased,
      b: glowFrom.b + (glowTo.b - glowFrom.b) * eased,
    });
    if (t >= 1) {
      glowStarted = 0;
      glowRaf = 0;
      return;
    }
    glowRaf = requestAnimationFrame(stepGlow);
  }

  function setAlbumGlow(color, instant) {
    const next = color || DEFAULT_GLOW;
    glowTo = { r: next.r, g: next.g, b: next.b };
    if (instant || reduceMotion) {
      if (glowRaf) cancelAnimationFrame(glowRaf);
      glowRaf = 0;
      glowStarted = 0;
      writeGlow(glowTo);
      return;
    }
    glowFrom = { r: glowNow.r, g: glowNow.g, b: glowNow.b };
    glowStarted = performance.now();
    if (glowRaf) cancelAnimationFrame(glowRaf);
    glowRaf = requestAnimationFrame(stepGlow);
  }

  function dominantCoverColor(image) {
    const size = 160;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, size, size);
    const pixels = ctx.getImageData(0, 0, size, size).data;
    const buckets = Array.from({ length: 24 }, () => ({ r: 0, g: 0, b: 0, n: 0, chroma: 0, sat: 0, y: 0 }));
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const rf = r / 255;
      const gf = g / 255;
      const bf = b / 255;
      const y = 0.2126 * rf + 0.7152 * gf + 0.0722 * bf;
      if (y < 0.12 || y > 0.92) continue;
      const hsl = rgbToHsl(r, g, b);
      const chroma = Math.max(rf, gf, bf) - Math.min(rf, gf, bf);
      if (hsl.s < 0.32 || chroma < 0.16) continue;
      if (hsl.l < 0.22 || hsl.l > 0.86) continue;
      const bucket = buckets[Math.floor(hsl.h / 15) % 24];
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.n += 1;
      bucket.chroma += chroma;
      bucket.sat += hsl.s;
      bucket.y += y;
    }
    let best = -1;
    let bestScore = 0;
    const minCount = Math.max(8, Math.round(size * size * 0.002));
    for (let i = 0; i < buckets.length; i += 1) {
      const bucket = buckets[i];
      if (bucket.n < minCount) continue;
      const presence = bucket.n + 0.5 * buckets[(i + 1) % 24].n + 0.5 * buckets[(i + 23) % 24].n;
      const chroma = bucket.chroma / bucket.n;
      const sat = bucket.sat / bucket.n;
      const y = bucket.y / bucket.n;
      const score = Math.pow(chroma, 1.2) * Math.pow(sat, 1.1) * (0.4 + y) * Math.log(1 + presence);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0 || bestScore <= 0) return null;
    let r = 0;
    let g = 0;
    let b = 0;
    let weight = 0;
    [best, (best + 1) % 24, (best + 23) % 24].forEach((index, order) => {
      const bucket = buckets[index];
      if (bucket.n < 1) return;
      const share = order === 0 ? 1 : 0.35;
      r += bucket.r * share;
      g += bucket.g * share;
      b += bucket.b * share;
      weight += bucket.n * share;
    });
    if (weight <= 0) return null;
    return liftGlow({ r: r / weight, g: g / weight, b: b / weight });
  }

  function loadCoverImage(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("cover"));
      image.src = url;
    });
  }

  async function resolveAlbumGlow(album) {
    const forced = parseAccent(album && album.accent);
    if (forced) return forced;
    if (!album || !album.cover) return { r: DEFAULT_GLOW.r, g: DEFAULT_GLOW.g, b: DEFAULT_GLOW.b };
    try {
      const image = await loadCoverImage(album.cover);
      return dominantCoverColor(image) || { r: DEFAULT_GLOW.r, g: DEFAULT_GLOW.g, b: DEFAULT_GLOW.b };
    } catch {
      return { r: DEFAULT_GLOW.r, g: DEFAULT_GLOW.g, b: DEFAULT_GLOW.b };
    }
  }

  function syncAlbumGlow(instant) {
    const album = currentAlbum();
    const color = album && album._glow ? album._glow : DEFAULT_GLOW;
    setAlbumGlow(color, instant);
  }

  async function prepareAlbumGlows() {
    await Promise.all(albums.map(async (album) => {
      album._glow = await resolveAlbumGlow(album);
    }));
    syncAlbumGlow(false);
  }

  function coverPicture(album, alt) {
    const jpg = album.cover || "";
    const webp = album.coverWebp || "";
    const avif = album.coverAvif || "";
    return "<picture>" +
      (avif ? '<source type="image/avif" srcset="' + escapeHtml(avif) + '">' : "") +
      (webp ? '<source type="image/webp" srcset="' + escapeHtml(webp) + '">' : "") +
      '<img src="' + escapeHtml(jpg) + '" alt="' + escapeHtml(alt || "") + '">' +
      "</picture>";
  }

  function mergeAlbumTracks(album) {
    const listed = (album.tracks || []).map((track) => Object.assign({ source: track.source || "catalogue" }, track));
    const extra = (album.extra_tracks || []).map((track) => Object.assign({ source: "manuel", prompt: "", ideation: "" }, track));
    const combined = listed.slice();
    const placed = extra.filter((track) => Number.isInteger(Number(track.position)) && Number(track.position) >= 1)
      .sort((a, b) => Number(a.position) - Number(b.position));
    const tail = extra.filter((track) => !(Number.isInteger(Number(track.position)) && Number(track.position) >= 1));
    placed.forEach((track) => {
      const index = Math.min(Number(track.position) - 1, combined.length);
      combined.splice(index, 0, track);
    });
    return combined.concat(tail);
  }

  function audioCount(album) {
    return (album.tracks || []).filter(hasAudio).length;
  }

  function visibleAlbums(list, hideWithoutAudio) {
    const prepared = list.map((album) => {
      album.extra_tracks = Array.isArray(album.extra_tracks) ? album.extra_tracks : [];
      album.tracks = mergeAlbumTracks(album);
      return album;
    });
    if (!hideWithoutAudio) return prepared;
    return prepared
      .map((album) => {
        album.tracks = album.tracks.filter(hasAudio);
        return album;
      })
      .filter((album) => album.tracks.length > 0);
  }

  function audioIcon() {
    return '<span class="audio-ico" title="Audio disponible" aria-label="Audio disponible"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h1.4l1.2-3.2L6.4 12l1.6-6.4L9.6 10l1.2-2H14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
  }

  function nextPlayableIndex(fromIndex, direction) {
    const album = currentAlbum();
    if (!album) return -1;
    const n = album.tracks.length;
    for (let step = 1; step <= n; step += 1) {
      const index = wrap(fromIndex + direction * step, n);
      if (hasAudio(album.tracks[index])) return index;
    }
    return -1;
  }

  function ensureAnalyser() {
    if (analyser) return analyser;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      audioCtx = audioCtx || new AC();
      sourceNode = sourceNode || audioCtx.createMediaElementSource(player);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      sourceNode.connect(analyser);
      analyser.connect(audioCtx.destination);
      waveData = new Uint8Array(analyser.frequencyBinCount);
    } catch {
      analyser = null;
    }
    return analyser;
  }

  function setPlayingUi(playing) {
    document.body.classList.toggle("is-playing", playing);
  }

  function globeIsOn() {
    return Boolean(window.HoloGlobe && window.HoloGlobe.isActive());
  }

  function renderStack() {
    if (globeIsOn()) {
      const album = currentAlbum();
      if (album) {
        stack.setAttribute("aria-label", album.title);
        window.HoloGlobe.setAlbum(album, false);
      }
      return;
    }
    stack.innerHTML = "";
    if (!albums.length) return;
    const order = albums.length < 2 ? [0] : [0, -1, 1, -2, 2];
    const shown = new Set();
    order.forEach((slot) => {
      const index = wrap(albumIndex + slot, albums.length);
      if (shown.has(index)) return;
      shown.add(index);
      const album = albums[index];
      const card = document.createElement("div");
      card.className = "holo-card" + (slot === 0 ? " is-active" : "");
      const y = slot * 46;
      const scale = slot === 0 ? 1 : 0.7 - Math.abs(slot) * 0.08;
      const rot = slot === 0 ? 8 : slot * -16;
      // Keep stacked covers behind the spinning front case. A small negative Z
      // lets the rotated front face cross them, so their artwork ghosts over it.
      const zFactor = slot === 0 ? 0 : -(1.15 + Math.abs(slot) * 0.28);
      card.style.zIndex = String(10 - Math.abs(slot));
      if (slot === 0) {
        card.style.transform = "translate(-50%, -50%)";
        card.innerHTML =
          '<div class="holo-case" id="holoCase">' +
          '<div class="holo-face holo-front">' +
          '<button class="cover-hit" type="button" aria-label="' + escapeHtml(album.title) + '">' +
          coverPicture(album, album.title) +
          '<span class="scan" aria-hidden="true"></span></button>' +
          '<span class="holo-spec" aria-hidden="true"></span></div>' +
          '<div class="holo-face holo-back" aria-hidden="true">' +
          coverPicture(album, "") +
          "</div>" +
          '<i class="holo-edge holo-edge-left" aria-hidden="true"></i>' +
          '<i class="holo-edge holo-edge-right" aria-hidden="true"></i>' +
          '<i class="holo-edge holo-edge-top" aria-hidden="true"></i>' +
          '<i class="holo-edge holo-edge-bottom" aria-hidden="true"></i>' +
          "</div>";
      } else {
        card.style.transform = "translate(-50%, -50%) translateY(" + y + "%) translateZ(calc(var(--cover-size, 280px) * " + zFactor + ")) rotateX(" + rot + "deg) scale(" + scale + ")";
        card.innerHTML =
          '<button class="cover-hit" type="button" aria-label="' + escapeHtml(album.title) + '">' +
          coverPicture(album, album.title) +
          '<span class="scan" aria-hidden="true"></span></button>';
      }
      card.querySelector("button").addEventListener("click", () => {
        if (holoDragged) {
          holoDragged = false;
          return;
        }
        if (slot === 0) openDetail();
        else changeAlbum(index - albumIndex > albums.length / 2 ? index - albumIndex - albums.length : index - albumIndex);
      });
      stack.appendChild(card);
    });
    bindHoloCase();
    applyHoloPose();
  }

  function applyHoloPose() {
    const holoCase = document.getElementById("holoCase");
    if (!holoCase) return;
    holoCase.style.setProperty("--yaw", holoYaw.toFixed(2) + "deg");
    holoCase.style.setProperty("--tilt", holoTilt.toFixed(2) + "deg");
    const spec = Math.sin(holoYaw * Math.PI / 180) * 46;
    holoCase.style.setProperty("--spec", spec.toFixed(2) + "%");
  }

  function bindHoloCase() {
    const holoCase = document.getElementById("holoCase");
    if (!holoCase || holoCase.dataset.bound === "1") return;
    holoCase.dataset.bound = "1";
    holoCase.addEventListener("pointerdown", (event) => {
      if (event.button != null && event.button !== 0) return;
      holoDragging = true;
      holoDragged = false;
      holoLastX = event.clientX;
      holoLastY = event.clientY;
      holoCase.classList.add("is-dragging");
      event.preventDefault();
    });
  }

  function moveHoloDrag(event) {
    if (!holoDragging) return;
    const dx = event.clientX - holoLastX;
    const dy = event.clientY - holoLastY;
    if (Math.abs(dx) + Math.abs(dy) > 3) holoDragged = true;
    holoYaw += dx * 0.45;
    holoTilt = Math.max(-28, Math.min(28, holoTilt - dy * 0.28));
    holoLastX = event.clientX;
    holoLastY = event.clientY;
    applyHoloPose();
  }

  function endHoloDrag() {
    if (!holoDragging) return;
    holoDragging = false;
    const holoCase = document.getElementById("holoCase");
    if (holoCase) holoCase.classList.remove("is-dragging");
    holoSpinAt = performance.now() + 700;
  }

  function spinHolo(now) {
    if (!holoSpinPrev) holoSpinPrev = now;
    const dt = Math.min(0.05, (now - holoSpinPrev) / 1000);
    holoSpinPrev = now;
    if (!holoDragging && !reduceMotion && now >= holoSpinAt) {
      holoYaw += dt * 14;
      applyHoloPose();
    }
    holoSpinRaf = requestAnimationFrame(spinHolo);
  }

  function renderTracks() {
    const album = currentAlbum();
    if (!album) return;
    document.getElementById("trackAlbumCode").textContent = album.slot || ("ALBUM " + String(albumIndex + 1).padStart(2, "0"));
    trackList.innerHTML = "";
    album.tracks.forEach((track, i) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = (i === trackIndex ? "is-active" : "") + (hasAudio(track) ? " has-audio" : " no-audio");
      btn.innerHTML = "<span>" + String(i + 1).padStart(2, "0") + "</span><span>" + escapeHtml(track.title) + "</span>" + (hasAudio(track) ? audioIcon() : "");
      btn.addEventListener("click", () => playTrack(i, true));
      li.appendChild(btn);
      trackList.appendChild(li);
    });
    const active = trackList.querySelector(".is-active");
    if (active && !catalogOpen && !detailOpen) active.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
    updateNowPlaying();
  }

  function updateNowPlaying() {
    const track = currentTrack();
    const album = currentAlbum();
    document.getElementById("nowTitle").textContent = track ? track.title : "Choisis une piste";
    document.getElementById("timeDuration").textContent = track ? (track.duration || formatTime(track.seconds)) : "0:00";
  }

  function endOfStack() {
    showToast("Fin de la pile.");
    const card = stack.querySelector(".holo-card.is-active");
    if (!card || reduceMotion) return;
    card.classList.remove("is-end");
    void card.offsetWidth;
    card.classList.add("is-end");
    setTimeout(() => card.classList.remove("is-end"), 520);
  }

  function flashCassette() {
    if (reduceMotion) return;
    const flash = document.getElementById("cassetteFlash");
    if (!flash) return;
    flash.classList.remove("is-flash");
    void flash.offsetWidth;
    flash.classList.add("is-flash");
    clearTimeout(cassetteFlashTimer);
    cassetteFlashTimer = setTimeout(() => flash.classList.remove("is-flash"), 360);
  }

  function changeAlbum(delta) {
    if (!albums.length || spinning || detailOpen || catalogOpen) return;
    if (albums.length < 2) {
      endOfStack();
      return;
    }
    const next = wrap(albumIndex + delta, albums.length);
    if (next === albumIndex) return;
    spinning = true;
    const wasPlaying = !player.paused && !player.ended;
    albumIndex = next;
    trackIndex = 0;
    flashCassette();
    syncAlbumGlow(false);
    renderStack();
    renderTracks();
    stopPlayback(false);
    if (wasPlaying) {
      const first = hasAudio(currentAlbum().tracks[0]) ? 0 : nextPlayableIndex(-1, 1);
      if (first >= 0) playTrack(first, true);
    }
    setTimeout(() => { spinning = false; }, reduceMotion ? 40 : 720);
  }

  function stopPlayback(resetTime) {
    player.pause();
    if (resetTime) player.removeAttribute("src");
    setPlayingUi(false);
  }

  function playTrack(index, autoplay, fromSkip) {
    const album = currentAlbum();
    if (!album || !album.tracks.length) return;
    trackIndex = wrap(index, album.tracks.length);
    const track = album.tracks[trackIndex];
    if (!fromSkip) failSkips = 0;
    renderTracks();
    if (!hasAudio(track)) {
      stopPlayback(true);
      updateNowPlaying();
      showToast(missingAudioMessage());
      if (fromSkip) {
        const next = nextPlayableIndex(trackIndex, 1);
        if (next >= 0 && next !== trackIndex) playTrack(next, true, true);
      }
      return;
    }
    loadLocalAudio(track, autoplay);
  }

  function loadLocalAudio(track, autoplay) {
    const token = ++loadToken;
    wantPlay = Boolean(autoplay);
    player.dataset.token = String(token);
    player.src = track.audio_url;
    player.dataset.track = track.id;
    if (!autoplay) {
      setPlayingUi(false);
      return;
    }
    ensureAnalyser();
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    player.play().then(() => {
      if (token !== loadToken) return;
      setPlayingUi(true);
    }).catch((error) => {
      if (token !== loadToken) return;
      if (error && error.name === "NotAllowedError") {
        showToast("Touche une piste pour lancer la lecture.");
        setPlayingUi(false);
        return;
      }
      if (error && error.name === "AbortError") return;
      showToast(unreadableMessage(track));
      setPlayingUi(false);
    });
  }

  function togglePlay() {
    if (detailOpen || catalogOpen) return;
    const track = currentTrack();
    if (!track || !hasAudio(track) || !player.getAttribute("src") || player.dataset.track !== track.id) {
      const start = track && hasAudio(track) ? trackIndex : nextPlayableIndex(trackIndex - 1, 1);
      if (start < 0) {
        showToast("Bientôt disponible");
        return;
      }
      playTrack(start, true);
      return;
    }
    if (player.paused) {
      ensureAnalyser();
      if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      player.play().then(() => setPlayingUi(true)).catch(() => {
        showToast("La lecture n'a pas pu reprendre.");
      });
    } else {
      player.pause();
      setPlayingUi(false);
    }
  }

  function renderParagraphs(container, text) {
    container.innerHTML = "";
    String(text || "")
      .split(/\n\s*\n/)
      .map((part) => part.trim())
      .filter(Boolean)
      .forEach((part) => {
        const p = document.createElement("p");
        p.textContent = part;
        container.appendChild(p);
      });
  }

  function renderDetail() {
    const album = currentAlbum();
    const track = album.tracks[detailTrack] || album.tracks[0];
    document.getElementById("detailCover").src = album.cover;
    document.getElementById("detailCover").alt = "Pochette de " + album.title;
    document.getElementById("detailCoverWebp").srcset = album.coverWebp || "";
    document.getElementById("detailCoverAvif").srcset = album.coverAvif || "";
    document.getElementById("detailSlot").textContent = album.slot || "ALBUM";
    document.getElementById("detailTitle").textContent = album.title;
    document.getElementById("detailMeta").textContent = album.tracks.length + " pistes · Token Sound Waves";
    const about = String(album.about || "").trim();
    const aboutSection = document.getElementById("detailAboutSection");
    aboutSection.hidden = !about;
    renderParagraphs(document.getElementById("detailAbout"), about);
    const songs = document.getElementById("songGlyphs");
    songs.innerHTML = "";
    album.tracks.forEach((item, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = (i === detailTrack ? "is-on" : "") + (hasAudio(item) ? " has-audio" : " no-audio");
      btn.innerHTML = escapeHtml(String(i + 1).padStart(2, "0") + " " + item.title) + (hasAudio(item) ? audioIcon() : "");
      btn.addEventListener("click", () => {
        detailTrack = i;
        renderDetail();
      });
      songs.appendChild(btn);
    });
    document.querySelectorAll(".tab-glyph").forEach((btn) => {
      const on = btn.dataset.tab === activeTab;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    const readout = document.getElementById("tabReadout");
    if (activeTab === "ideation") readout.textContent = track.ideation || "Texte à venir.";
    else readout.textContent = track.prompt || "Prompt indisponible pour cette piste.";
    document.getElementById("detailScroll").scrollTop = 0;
  }

  function syncProjecting() {
    const on = detailOpen || catalogOpen;
    scene.classList.toggle("is-projecting", on);
    document.body.classList.toggle("is-projecting", on);
    if (window.HoloGlobe) window.HoloGlobe.setPaused(on || document.hidden);
  }

  function openProjection(el) {
    el.hidden = false;
    syncProjecting();
  }

  function closeProjection(el, done) {
    const panel = el.querySelector(".holo-panel");
    if (!panel || reduceMotion) {
      el.hidden = true;
      syncProjecting();
      if (done) done();
      return;
    }
    panel.classList.add("is-leaving");
    setTimeout(() => {
      panel.classList.remove("is-leaving");
      el.hidden = true;
      syncProjecting();
      if (done) done();
    }, 520);
  }

  function openDetail() {
    if (!albums.length) return;
    closeCatalog(true);
    detailOpen = true;
    detailTrack = trackIndex;
    activeTab = "prompt";
    renderDetail();
    openProjection(document.getElementById("detailProjection"));
  }

  function closeDetail() {
    if (!detailOpen) return;
    detailOpen = false;
    closeProjection(document.getElementById("detailProjection"));
  }

  function renderCatalog() {
    const grid = document.getElementById("catalogGrid");
    grid.innerHTML = "";
    albums.forEach((album, index) => {
      const card = document.createElement("div");
      card.className = "catalog-card";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.innerHTML = coverPicture(album, "") + "<span>" + escapeHtml(album.title) + " · " + audioCount(album) + "/" + album.tracks.length + " audio</span>";
      btn.addEventListener("click", () => {
        closeCatalog();
        const delta = index - albumIndex;
        if (delta) changeAlbum(delta);
      });
      const list = document.createElement("ul");
      list.className = "catalog-tracks";
      album.tracks.forEach((track, trackIdx) => {
        const li = document.createElement("li");
        const trackBtn = document.createElement("button");
        trackBtn.type = "button";
        trackBtn.className = "catalog-track" + (hasAudio(track) ? " has-audio" : " no-audio");
        trackBtn.innerHTML = "<span>" + String(trackIdx + 1).padStart(2, "0") + " " + escapeHtml(track.title) + "</span>" + (hasAudio(track) ? audioIcon() : "");
        trackBtn.addEventListener("click", () => {
          closeCatalog();
          const delta = index - albumIndex;
          if (delta) {
            albumIndex = index;
            trackIndex = trackIdx;
            flashCassette();
            syncAlbumGlow(false);
            renderStack();
            renderTracks();
          }
          playTrack(trackIdx, true);
        });
        li.appendChild(trackBtn);
        list.appendChild(li);
      });
      card.appendChild(btn);
      card.appendChild(list);
      grid.appendChild(card);
    });
  }

  function resetCatalogScroll() {
    const grid = document.getElementById("catalogGrid");
    if (!grid) return;
    grid.scrollTop = 0;
    grid.querySelectorAll(".catalog-tracks").forEach((list) => {
      list.scrollTop = 0;
    });
  }

  function openCatalog() {
    closeDetail();
    catalogOpen = true;
    renderCatalog();
    openProjection(document.getElementById("catalogProjection"));
    resetCatalogScroll();
    requestAnimationFrame(() => {
      resetCatalogScroll();
      requestAnimationFrame(resetCatalogScroll);
    });
  }

  function closeCatalog(immediate) {
    if (!catalogOpen && !immediate) return;
    catalogOpen = false;
    const el = document.getElementById("catalogProjection");
    if (immediate) {
      el.hidden = true;
      syncProjecting();
    } else closeProjection(el);
  }

  function closeTop() {
    if (detailOpen) closeDetail();
    else if (catalogOpen) closeCatalog();
  }

  function resizeCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function drawWave(now) {
    resizeCanvas(waveCanvas);
    const ctx = waveCanvas.getContext("2d");
    const w = waveCanvas.width;
    const h = waveCanvas.height;
    ctx.clearRect(0, 0, w, h);
    const playing = !player.paused && !player.ended;
    const bars = 42;
    ctx.fillStyle = "rgba(150, 235, 255, 0.9)";
    for (let i = 0; i < bars; i += 1) {
      let amp = 0.12;
      if (playing && analyser && waveData) {
        analyser.getByteFrequencyData(waveData);
        amp = (waveData[i % waveData.length] || 0) / 255;
      } else if (playing) {
        amp = 0.25 + 0.55 * Math.abs(Math.sin(now / 180 + i * 0.45));
      }
      const bh = Math.max(2, amp * h * 0.9);
      const x = (i + 0.2) * (w / bars);
      ctx.globalAlpha = 0.45 + amp * 0.55;
      ctx.fillRect(x, (h - bh) / 2, Math.max(2, w / bars - 3), bh);
    }
    ctx.globalAlpha = 1;
  }

  function seedParticles() {
    particles = Array.from({ length: reduceMotion ? 0 : 36 }, () => ({
      x: 0.42 + Math.random() * 0.28,
      y: 0.18 + Math.random() * 0.42,
      r: 0.6 + Math.random() * 1.6,
      s: 0.0004 + Math.random() * 0.0008,
      a: Math.random() * Math.PI * 2,
    }));
  }

  function drawFx(now) {
    resizeCanvas(fxCanvas);
    const ctx = fxCanvas.getContext("2d");
    const w = fxCanvas.width;
    const h = fxCanvas.height;
    ctx.clearRect(0, 0, w, h);
    if (reduceMotion) return;
    const cx = w * 0.49;
    const cy = h * 0.33;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(now / 4000);
    ctx.strokeStyle = "rgba(" + glowNow.r + ", " + glowNow.g + ", " + glowNow.b + ", 0.28)";
    ctx.lineWidth = Math.max(1, w * 0.0012);
    for (let i = 0; i < 3; i += 1) {
      ctx.beginPath();
      ctx.ellipse(0, 0, w * (0.08 + i * 0.025), h * (0.16 + i * 0.03), 0.4, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    particles.forEach((p) => {
      p.y -= p.s;
      p.a += 0.01;
      if (p.y < 0.12) p.y = 0.58;
      const x = (p.x + Math.sin(p.a) * 0.01) * w;
      const y = p.y * h;
      const hi = lightenGlow(glowNow, 0.42);
      ctx.fillStyle = "rgba(" + hi.r + ", " + hi.g + ", " + hi.b + ", 0.75)";
      ctx.beginPath();
      ctx.arc(x, y, p.r * (w / 1280), 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function loop(now) {
    drawFx(now);
    drawWave(now);
    raf = requestAnimationFrame(loop);
  }

  function keepMachineControlsVisible() {
    const knob = document.getElementById("btnKnob");
    if (!knob) return;
    const margin = 10;
    const overflow = knob.getBoundingClientRect().right - (window.innerWidth - margin);
    if (overflow > 0) {
      scene.style.setProperty("--shift-x", "calc(-2% - " + overflow.toFixed(2) + "px)");
    }
  }

  function layoutShift() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (vw / vh < 0.85) {
      scene.style.setProperty("--shift-x", "-2%");
      scene.style.setProperty("--shift-y", "0%");
      keepMachineControlsVisible();
    } else {
      const sceneW = Math.max(vw, vh * 16 / 9);
      const margin = Math.max(16, Math.round(Math.min(vw, vh) * 0.018));
      const sceneLeft = (vw - sceneW) / 2;
      // Keep the left edge, where the sign and its glow sit, inside the viewport.
      const shiftX = Math.max(0, margin - sceneLeft);
      scene.style.setProperty("--shift-x", shiftX.toFixed(2) + "px");
      scene.style.setProperty("--shift-y", "0px");
    }
    layoutOverlays();
    if (window.HoloGlobe) window.HoloGlobe.resize();
  }

  function place(el, box, left, top, width, height) {
    if (!el) return;
    el.style.left = (box.left + box.width * left) + "px";
    el.style.top = (box.top + box.height * top) + "px";
    if (width != null) el.style.width = (box.width * width) + "px";
    if (height != null) el.style.height = (box.height * height) + "px";
  }

  function layoutOverlays() {
    const box = scene.getBoundingClientRect();
    const mobile = window.innerWidth / window.innerHeight < 0.85 || window.innerWidth <= 820;
    place(document.querySelector(".holo-halo"), box, 0.36, 0.42, 0.28, 0.28);
    place(document.querySelector(".holo-beam"), box, 0.462, 0.18, 0.08, 0.42);
    if (mobile) {
      const panel = document.querySelector(".track-panel");
      if (panel) {
        panel.style.left = "";
        panel.style.top = "";
        panel.style.width = "";
        panel.style.height = "";
      }
    } else {
      place(document.querySelector(".track-panel"), box, 0.612, 0.165, 0.176, 0.34);
    }
    fitHoloStack(box, mobile);
  }

  function aimHoloCamera(holoStack, centerX, centerY) {
    const stackRect = holoStack.getBoundingClientRect();
    const originX = centerX - stackRect.left;
    const originY = centerY - stackRect.top;
    holoStack.style.setProperty("--holo-origin-x", originX.toFixed(2) + "px");
    holoStack.style.setProperty("--holo-origin-y", originY.toFixed(2) + "px");
    const holoCase = document.getElementById("holoCase");
    if (holoCase) holoCase.style.transformOrigin = "50% 50%";
  }

  function fitHoloStack(box, mobile) {
    const holoStack = document.querySelector(".holo-stack");
    if (!holoStack) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = Math.max(10, Math.round(vh * 0.016));
    const emitterY = box.top + box.height * 0.598;
    const gap = Math.max(10, box.height * 0.018);
    const topLimit = Math.max(margin, box.top + margin);
    const panel = document.querySelector(".track-panel");
    const panelTop = mobile && panel ? panel.getBoundingClientRect().top : vh;
    const bottomLimit = Math.min(vh - margin, emitterY - gap, mobile ? panelTop - gap : vh);
    const avail = Math.max(120, bottomLimit - topLimit);
    const beam = document.querySelector(".holo-beam");
    const beamRect = beam ? beam.getBoundingClientRect() : null;
    const centerX = beamRect ? beamRect.left + beamRect.width / 2 : box.left + box.width * 0.502;
    const panelLeft = !mobile && panel ? panel.getBoundingClientRect().left : vw;
    const maxByPanel = Math.max(140, (panelLeft - margin - centerX) * 2 - 16);
    let size = mobile
      ? Math.min(vw * 0.62, avail * 0.78, 320)
      : Math.min(box.width * 0.205, avail * 0.72, vw * 0.34, maxByPanel);
    size = Math.max(128, size);

    const placeCover = (coverSize) => {
      const half = coverSize / 2;
      let centerY = (topLimit + bottomLimit) / 2;
      centerY = Math.max(topLimit + half, Math.min(bottomLimit - half, centerY));
      const stackW = coverSize;
      const stackH = Math.max(coverSize * 1.15, avail);
      holoStack.style.width = stackW + "px";
      holoStack.style.height = stackH + "px";
      holoStack.style.left = (centerX - stackW / 2) + "px";
      holoStack.style.top = (centerY - stackH / 2) + "px";
      holoStack.style.transform = "none";
      holoStack.style.setProperty("--cover-size", coverSize + "px");
      holoStack.style.setProperty("--holo-perspective", Math.round(coverSize * 5.4) + "px");
      aimHoloCamera(holoStack, centerX, centerY);
    };

    placeCover(size);
    holoStack.style.setProperty("--depth", Math.max(12, Math.round(size * 0.07)) + "px");
    holoStack.style.setProperty("--cover-size", size + "px");
    const hit = holoStack.querySelector(".holo-globe") || holoStack.querySelector(".holo-card.is-active");
    if (!hit) return;
    let rect = hit.getBoundingClientRect();
    // WebKit can report a transformed cover box far outside the viewport.
    // Correcting against that measurement throws the stack off-screen.
    const rectLooksReal = rect.width > 40 && rect.height > 40 && rect.height < size * 2.4 && rect.bottom > -vh && rect.top < vh * 2;
    if (!rectLooksReal) return;
    const overflow = Math.max(0, topLimit - rect.top, rect.bottom - bottomLimit, margin - rect.left, rect.right - (vw - margin));
    if (overflow > 0.5) {
      const scale = Math.min(
        (bottomLimit - topLimit) / Math.max(rect.height, 1),
        (Math.min(vw, panelLeft) - margin * 2) / Math.max(rect.width, 1),
        1
      );
      size = Math.max(112, size * Math.min(scale, 0.98));
      placeCover(size);
      rect = hit.getBoundingClientRect();
    }
    holoStack.style.setProperty("--depth", Math.max(12, Math.round(size * 0.07)) + "px");
    holoStack.style.setProperty("--cover-size", size + "px");
    let dy = 0;
    if (rect.top < topLimit) dy += topLimit - rect.top;
    if (rect.bottom + dy > bottomLimit) dy -= rect.bottom + dy - bottomLimit;
    if (dy) holoStack.style.top = (parseFloat(holoStack.style.top) + dy) + "px";
    const placed = holoStack.getBoundingClientRect();
    aimHoloCamera(holoStack, centerX, placed.top + placed.height / 2);
  }

  function setLights(dimmed) {
    lightsDimmed = dimmed;
    document.body.classList.toggle("is-dimmed", dimmed);
    const btn = document.getElementById("btnAmbience");
    btn.textContent = dimmed ? "Lumières : tamisées" : "Lumières : allumées";
    btn.setAttribute("aria-pressed", dimmed ? "true" : "false");
  }

  function waitForGlobe() {
    if (window.HoloGlobe) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 8000);
      window.addEventListener("hologlobe-ready", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });
  }

  async function init() {
    layoutShift();
    seedParticles();
    await waitForGlobe();
    try {
      const [catalogRes, siteRes] = await Promise.all([
        fetch("data/albums.json", { cache: "no-store" }),
        fetch("data/site.json", { cache: "no-store" }),
      ]);
      if (!catalogRes.ok) throw new Error("catalogue");
      const catalog = await catalogRes.json();
      const site = siteRes.ok ? await siteRes.json() : {};
      const hideWithoutAudio = site.hide_without_audio === true;
      albums = visibleAlbums(Array.isArray(catalog.albums) ? catalog.albums : [], hideWithoutAudio);
    } catch {
      showToast("Le catalogue n'a pas pu être chargé.");
      return;
    }
    if (window.HoloGlobe) {
      const started = await window.HoloGlobe.start(stack, {
        reduceMotion,
        label: currentAlbum() ? currentAlbum().title : "Globe holographique",
        onActivate: () => openDetail(),
        onFallback: () => renderStack(),
      });
      if (started) {
        if (holoSpinRaf) cancelAnimationFrame(holoSpinRaf);
        holoSpinRaf = 0;
        window.HoloGlobe.preload(albums);
        window.HoloGlobe.setPaused(document.hidden);
      }
    }
    renderStack();
    renderTracks();
    layoutOverlays();
    if (window.HoloGlobe) window.HoloGlobe.resize();
    syncAlbumGlow(true);
    prepareAlbumGlows();
    if (!reduceMotion) raf = requestAnimationFrame(loop);
    else {
      drawFx(0);
      drawWave(0);
    }
  }

  player.addEventListener("timeupdate", () => {
    const duration = player.duration && isFinite(player.duration) ? player.duration : (currentTrack() && currentTrack().seconds) || 0;
    const ratio = duration ? Math.min(1, player.currentTime / duration) : 0;
    document.getElementById("progressFill").style.width = (ratio * 100).toFixed(2) + "%";
    document.getElementById("timeElapsed").textContent = formatTime(player.currentTime);
    if (player.duration && isFinite(player.duration)) {
      document.getElementById("timeDuration").textContent = formatTime(player.duration);
    }
  });
  player.addEventListener("ended", () => {
    const album = currentAlbum();
    if (!album) return;
    const next = nextPlayableIndex(trackIndex, 1);
    if (next >= 0) playTrack(next, true, true);
    else setPlayingUi(false);
  });
  player.addEventListener("error", () => {
    if (!player.getAttribute("src")) return;
    const track = currentTrack();
    if (!track || player.dataset.track !== track.id) return;
    if (player.dataset.token !== String(loadToken)) return;
    showToast(unreadableMessage(track));
    setPlayingUi(false);
  });

  document.getElementById("btnKnob").addEventListener("click", () => changeAlbum(1));
  document.getElementById("btnMachine").addEventListener("click", closeTop);
  document.getElementById("btnCloseDetail").addEventListener("click", closeDetail);
  document.getElementById("btnCatalog").addEventListener("click", () => (catalogOpen ? closeCatalog() : openCatalog()));
  document.getElementById("btnCloseCatalog").addEventListener("click", () => closeCatalog());
  document.getElementById("btnAmbience").addEventListener("click", () => setLights(!lightsDimmed));
  document.querySelectorAll(".tab-glyph").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.tab;
      renderDetail();
    });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeTop();
      return;
    }
    if (detailOpen || catalogOpen) return;
    if (event.key === "ArrowUp") { event.preventDefault(); changeAlbum(-1); }
    else if (event.key === "ArrowDown") { event.preventDefault(); changeAlbum(1); }
    else if (event.key === " " || event.key === "Enter") {
      if (event.target && (event.target.tagName === "INPUT" || event.target.tagName === "BUTTON" || event.target.tagName === "A")) return;
      event.preventDefault();
      if (event.key === "Enter") openDetail();
      else togglePlay();
    }
  });

  window.addEventListener("pointermove", moveHoloDrag);
  window.addEventListener("pointerup", endHoloDrag);
  window.addEventListener("pointercancel", endHoloDrag);
  window.addEventListener("resize", () => {
    layoutShift();
    if (window.HoloGlobe) window.HoloGlobe.resize();
  });
  window.addEventListener("load", layoutShift);
  if (window.ResizeObserver) {
    const sceneResize = new ResizeObserver(() => layoutShift());
    sceneResize.observe(scene);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cancelAnimationFrame(raf);
    else if (!reduceMotion) raf = requestAnimationFrame(loop);
    if (window.HoloGlobe) window.HoloGlobe.setPaused(document.hidden || detailOpen || catalogOpen);
  });

  function clerkAllowed() {
    return !reduceMotion && !window.matchMedia("(max-width: 820px), (max-aspect-ratio: 3/4)").matches;
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function setClerk(mover, x, facingRight, peek) {
    mover.style.left = x + "%";
    mover.classList.toggle("is-flipped", facingRight);
    mover.classList.toggle("is-peek", Boolean(peek));
  }

  function walkClerk(mover, fromX, toX) {
    const facingRight = toX > fromX;
    const distance = Math.abs(toX - fromX);
    const duration = Math.max(5200, distance * 380);
    mover.classList.add("is-walking");
    mover.style.opacity = "1";
    setClerk(mover, fromX, facingRight, false);
    const started = performance.now();
    return new Promise((resolve) => {
      function frame(now) {
        const t = Math.min(1, (now - started) / duration);
        setClerk(mover, fromX + (toX - fromX) * t, facingRight, false);
        if (t < 1) requestAnimationFrame(frame);
        else {
          mover.classList.remove("is-walking");
          resolve();
        }
      }
      requestAnimationFrame(frame);
    });
  }

  async function runClerkSequence(mover) {
    const kind = Math.floor(Math.random() * 4);
    const right = 102;
    const left = 61;
    if (kind === 0) {
      mover.style.opacity = "1";
      await walkClerk(mover, right, left);
    } else if (kind === 1) {
      mover.style.opacity = "1";
      await walkClerk(mover, left, right);
    } else if (kind === 2) {
      const stopAt = 72 + Math.random() * 10;
      const fromRight = Math.random() < 0.5;
      mover.style.opacity = "1";
      await walkClerk(mover, fromRight ? right : left, stopAt);
      await wait(3000 + Math.random() * 5000);
      await walkClerk(mover, stopAt, fromRight ? left : right);
    } else {
      const shelf = 68 + Math.random() * 4;
      mover.style.opacity = "1";
      setClerk(mover, shelf, false, true);
      await wait(2800 + Math.random() * 2200);
      await walkClerk(mover, shelf, left);
    }
    mover.style.opacity = "0";
    mover.classList.remove("is-walking", "is-peek");
  }

  function startClerk() {
    const mover = document.getElementById("clerkMover");
    if (!mover || !clerkAllowed()) return;
    const loop = () => {
      const delay = 20000 + Math.random() * 40000;
      setTimeout(async () => {
        if (!clerkAllowed() || document.hidden) {
          loop();
          return;
        }
        await runClerkSequence(mover);
        loop();
      }, delay);
    };
    loop();
  }

  function setNeon(level) {
    scene.style.setProperty("--neon-level", String(level));
  }

  function startNeon() {
    setNeon(1);
    if (reduceMotion) return;
    const loopNeon = () => {
      const delay = 1800 + Math.random() * 4600;
      setTimeout(async () => {
        if (document.hidden) {
          loopNeon();
          return;
        }
        const dips = Math.random() < 0.4 ? 3 : 1 + Math.floor(Math.random() * 2);
        const dimBoost = lightsDimmed ? 0.08 : 0;
        for (let i = 0; i < dips; i += 1) {
          setNeon(0.22 + Math.random() * 0.28 - dimBoost);
          await wait(35 + Math.random() * 80);
          setNeon(0.62 + Math.random() * 0.3);
          await wait(28 + Math.random() * 60);
        }
        setNeon(1);
        loopNeon();
      }, delay);
    };
    loopNeon();
  }

  init();
  startClerk();
  startNeon();
  if (!reduceMotion && !globeIsOn()) holoSpinRaf = requestAnimationFrame(spinHolo);
})();
