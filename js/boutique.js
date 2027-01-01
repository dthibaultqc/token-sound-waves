(() => {
  const scene = document.getElementById("scene");
  const stack = document.getElementById("holoStack");
  const trackList = document.getElementById("trackList");
  const player = document.getElementById("player");
  const toastEl = document.getElementById("toast");
  const cartridge = document.getElementById("cartridgeGlow");
  const waveCanvas = document.getElementById("waveCanvas");
  const fxCanvas = document.getElementById("fxCanvas");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let albums = [];
  let sources = [];
  let albumIndex = 0;
  let trackIndex = 0;
  let detailTrack = 0;
  let activeTab = "prompt";
  let spinning = false;
  let detailOpen = false;
  let catalogOpen = false;
  let addOpen = false;
  let toastTimer = null;
  let failSkips = 0;
  let loadToken = 0;
  let wantPlay = false;
  let audioCtx = null;
  let analyser = null;
  let sourceNode = null;
  let ambienceOn = false;
  let ambienceNodes = null;
  let waveData = null;
  let particles = [];
  let raf = 0;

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

  function audioCandidates(track) {
    const urls = [];
    if (track.audio_url) urls.push(track.audio_url);
    const mp3 = "https://cdn1.suno.ai/" + track.id + ".mp3";
    if (!urls.includes(mp3)) urls.push(mp3);
    if (track.audio_fallback && !urls.includes(track.audio_fallback)) urls.push(track.audio_fallback);
    return urls;
  }

  function ensureAnalyser() {
    if (analyser || reduceMotion) return analyser;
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
    document.getElementById("btnPlay").classList.toggle("is-live", playing);
    document.getElementById("btnPlay").setAttribute("aria-pressed", playing ? "true" : "false");
  }

  function renderStack() {
    stack.innerHTML = "";
    if (!albums.length) return;
    const slots = [-2, -1, 0, 1, 2];
    slots.forEach((slot) => {
      const index = wrap(albumIndex + slot, albums.length);
      const album = albums[index];
      const card = document.createElement("div");
      card.className = "holo-card" + (slot === 0 ? " is-active" : "");
      const y = slot * 46;
      const scale = slot === 0 ? 1 : 0.7 - Math.abs(slot) * 0.08;
      const rot = slot === 0 ? 8 : slot * -16;
      const z = slot === 0 ? 60 : -30 - Math.abs(slot) * 24;
      card.style.transform = "translate(-50%, -50%) translateY(" + y + "%) translateZ(" + z + "px) rotateX(" + rot + "deg) scale(" + scale + ")";
      card.style.zIndex = String(10 - Math.abs(slot));
      card.innerHTML =
        '<button class="cover-hit" type="button" aria-label="' + escapeHtml(album.title) + '">' +
        '<img src="' + escapeHtml(album.cover) + '" alt="" />' +
        '<span class="scan" aria-hidden="true"></span>' +
        '<span class="card-caption"><strong>' + escapeHtml(album.title) + "</strong><span>" +
        album.tracks.length + " PISTES</span></span></button>";
      card.querySelector("button").addEventListener("click", () => {
        if (slot === 0) openDetail();
        else changeAlbum(index - albumIndex > albums.length / 2 ? index - albumIndex - albums.length : index - albumIndex);
      });
      stack.appendChild(card);
    });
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
      btn.className = i === trackIndex ? "is-active" : "";
      btn.innerHTML = "<span>" + String(i + 1).padStart(2, "0") + "</span><span>" + escapeHtml(track.title) + "</span>";
      btn.addEventListener("click", () => playTrack(i, true));
      li.appendChild(btn);
      trackList.appendChild(li);
    });
    const active = trackList.querySelector(".is-active");
    if (active) active.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
    updateNowPlaying();
  }

  function updateNowPlaying() {
    const track = currentTrack();
    const album = currentAlbum();
    document.getElementById("nowTitle").textContent = track ? track.title : "Choisis une piste";
    document.getElementById("timeDuration").textContent = track ? (track.duration || formatTime(track.seconds)) : "0:00";
    const link = document.getElementById("sunoLink");
    link.href = track ? (track.sunoUrl || ("https://suno.com/song/" + track.id)) : (album && album.sunoAlbumUrl) || "https://suno.com/@tokensoundwaves";
  }

  function pulseCartridge() {
    if (reduceMotion) return;
    cartridge.classList.remove("is-insert");
    cartridge.classList.add("is-eject");
    setTimeout(() => {
      cartridge.classList.remove("is-eject");
      cartridge.classList.add("is-insert");
      setTimeout(() => cartridge.classList.remove("is-insert"), 520);
    }, 280);
  }

  function changeAlbum(delta) {
    if (!albums.length || spinning || detailOpen || catalogOpen || addOpen) return;
    const next = wrap(albumIndex + delta, albums.length);
    if (next === albumIndex) return;
    spinning = true;
    const wasPlaying = !player.paused && !player.ended;
    albumIndex = next;
    trackIndex = 0;
    pulseCartridge();
    renderStack();
    renderTracks();
    stopPlayback(false);
    if (wasPlaying) playTrack(0, true);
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
    loadCandidate(track, 0, autoplay);
  }

  function loadCandidate(track, attempt, autoplay) {
    const urls = audioCandidates(track);
    if (attempt >= urls.length) {
      showToast("« " + track.title + " » est indisponible. Passage à la piste suivante.");
      failSkips += 1;
      if (failSkips >= currentAlbum().tracks.length) {
        showToast("Aucune piste de cet album n'a pu être lue. Le lien Écouter sur Suno reste disponible.");
        setPlayingUi(false);
        return;
      }
      const nextIndex = trackIndex + 1;
      setTimeout(() => playTrack(nextIndex, true, true), reduceMotion ? 80 : 900);
      return;
    }
    const token = ++loadToken;
    wantPlay = Boolean(autoplay);
    player.dataset.token = String(token);
    player.src = urls[attempt];
    player.dataset.attempt = String(attempt);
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
        showToast("Touche le bouton doré pour lancer la lecture.");
        setPlayingUi(false);
        return;
      }
      if (error && error.name === "AbortError") return;
      loadCandidate(track, attempt + 1, true);
    });
  }

  function togglePlay() {
    if (detailOpen || catalogOpen || addOpen) return;
    if (!player.getAttribute("src")) {
      playTrack(trackIndex, true);
      return;
    }
    if (player.paused) {
      ensureAnalyser();
      if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      player.play().then(() => setPlayingUi(true)).catch(() => {
        const track = currentTrack();
        if (track) loadCandidate(track, Number(player.dataset.attempt || 0) + 1, true);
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
    document.getElementById("detailSlot").textContent = album.slot || "ALBUM";
    document.getElementById("detailTitle").textContent = album.title;
    document.getElementById("detailMeta").textContent = album.tracks.length + " pistes · Token Sound Waves";
    renderParagraphs(document.getElementById("detailAbout"), album.about || "");
    const songs = document.getElementById("songGlyphs");
    songs.innerHTML = "";
    album.tracks.forEach((item, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = i === detailTrack ? "is-on" : "";
      btn.textContent = String(i + 1).padStart(2, "0") + " " + item.title;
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
    if (activeTab === "prompt") readout.textContent = track.prompt || "Prompt indisponible pour cette piste.";
    else if (activeTab === "ideation") readout.textContent = track.ideation || "Texte à venir.";
    else readout.textContent = track.style || "Style à confirmer.";
    document.getElementById("detailScroll").scrollTop = 0;
  }

  function openProjection(el) {
    el.hidden = false;
    scene.classList.add("is-projecting");
  }

  function closeProjection(el, done) {
    const panel = el.querySelector(".holo-panel");
    if (!panel || reduceMotion) {
      el.hidden = true;
      if (!detailOpen && !catalogOpen && !addOpen) scene.classList.remove("is-projecting");
      if (done) done();
      return;
    }
    panel.classList.add("is-leaving");
    setTimeout(() => {
      panel.classList.remove("is-leaving");
      el.hidden = true;
      if (!detailOpen && !catalogOpen && !addOpen) scene.classList.remove("is-projecting");
      if (done) done();
    }, 520);
  }

  function openDetail() {
    if (!albums.length) return;
    closeCatalog(true);
    closeAdd(true);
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
      const btn = document.createElement("button");
      btn.type = "button";
      btn.innerHTML = '<img src="' + escapeHtml(album.cover) + '" alt="" /><span>' + escapeHtml(album.title) + "</span>";
      btn.addEventListener("click", () => {
        closeCatalog();
        const delta = index - albumIndex;
        if (delta) changeAlbum(delta);
      });
      grid.appendChild(btn);
    });
  }

  function openCatalog() {
    closeDetail();
    closeAdd(true);
    catalogOpen = true;
    renderCatalog();
    openProjection(document.getElementById("catalogProjection"));
  }

  function closeCatalog(immediate) {
    if (!catalogOpen && !immediate) return;
    catalogOpen = false;
    const el = document.getElementById("catalogProjection");
    if (immediate) el.hidden = true;
    else closeProjection(el);
  }

  function openAdd() {
    closeDetail();
    closeCatalog(true);
    addOpen = true;
    const list = document.getElementById("sourceList");
    list.innerHTML = sources.map((url) => "<li>" + escapeHtml(url) + "</li>").join("");
    openProjection(document.getElementById("addProjection"));
  }

  function closeAdd(immediate) {
    if (!addOpen && !immediate) return;
    addOpen = false;
    const el = document.getElementById("addProjection");
    if (immediate) el.hidden = true;
    else closeProjection(el);
  }

  function closeTop() {
    if (detailOpen) closeDetail();
    else if (catalogOpen) closeCatalog();
    else if (addOpen) closeAdd();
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
    ctx.strokeStyle = "rgba(150, 230, 255, 0.28)";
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
      ctx.fillStyle = "rgba(190, 245, 255, 0.75)";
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

  function layoutShift() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (vw / vh < 0.85) {
      scene.style.setProperty("--shift-x", "-2%");
      scene.style.setProperty("--shift-y", "-16%");
    } else {
      scene.style.setProperty("--shift-x", "0%");
      scene.style.setProperty("--shift-y", "0%");
    }
    layoutOverlays();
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
    if (mobile) {
      ["holo-beam", "holo-stack", "track-panel"].forEach((cls) => {
        const el = document.querySelector("." + cls);
        if (!el) return;
        el.style.left = "";
        el.style.top = "";
        el.style.width = "";
        el.style.height = "";
      });
      return;
    }
    place(document.querySelector(".holo-beam"), box, 0.462, 0.18, 0.08, 0.42);
    place(document.querySelector(".holo-stack"), box, 0.358, 0.015, 0.26, 0.58);
    place(document.querySelector(".track-panel"), box, 0.612, 0.165, 0.176, 0.34);
  }

  function setAmbience(on) {
    ambienceOn = on;
    const btn = document.getElementById("btnAmbience");
    btn.textContent = on ? "Ambiance : on" : "Ambiance : off";
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    if (!on) {
      if (ambienceNodes) {
        ambienceNodes.gain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.05);
      }
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = audioCtx || new AC();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    if (!ambienceNodes) {
      const buffer = audioCtx.createBuffer(1, audioCtx.sampleRate * 2, audioCtx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * 0.04;
      const src = audioCtx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = audioCtx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 420;
      const gain = audioCtx.createGain();
      gain.gain.value = 0;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(audioCtx.destination);
      src.start();
      ambienceNodes = { gain };
    }
    ambienceNodes.gain.gain.setTargetAtTime(0.035, audioCtx.currentTime, 0.08);
  }

  async function init() {
    layoutShift();
    seedParticles();
    try {
      const [catalogRes, sourceRes] = await Promise.all([
        fetch("data/albums.json", { cache: "no-store" }),
        fetch("data/albums-source.json", { cache: "no-store" }),
      ]);
      if (!catalogRes.ok) throw new Error("catalogue");
      const catalog = await catalogRes.json();
      albums = Array.isArray(catalog.albums) ? catalog.albums : [];
      if (sourceRes.ok) {
        const source = await sourceRes.json();
        sources = Array.isArray(source.albums) ? source.albums : [];
      }
    } catch {
      showToast("Le catalogue n'a pas pu être chargé.");
      return;
    }
    renderStack();
    renderTracks();
    layoutOverlays();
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
    playTrack(trackIndex + 1, true);
  });
  player.addEventListener("error", () => {
    if (!player.getAttribute("src")) return;
    const track = currentTrack();
    if (!track || player.dataset.track !== track.id) return;
    if (player.dataset.token !== String(loadToken)) return;
    const attempt = Number(player.dataset.attempt || 0);
    loadCandidate(track, attempt + 1, wantPlay);
  });

  document.getElementById("btnPlay").addEventListener("click", togglePlay);
  document.getElementById("btnPrev").addEventListener("click", () => changeAlbum(-1));
  document.getElementById("btnNext").addEventListener("click", () => changeAlbum(1));
  document.getElementById("btnMachine").addEventListener("click", closeTop);
  document.getElementById("btnCloseDetail").addEventListener("click", closeDetail);
  document.getElementById("btnCatalog").addEventListener("click", () => (catalogOpen ? closeCatalog() : openCatalog()));
  document.getElementById("btnCloseCatalog").addEventListener("click", () => closeCatalog());
  document.getElementById("btnAdd").addEventListener("click", () => (addOpen ? closeAdd() : openAdd()));
  document.getElementById("btnCloseAdd").addEventListener("click", () => closeAdd());
  document.getElementById("btnAmbience").addEventListener("click", () => setAmbience(!ambienceOn));
  document.querySelectorAll(".tab-glyph").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.tab;
      renderDetail();
    });
  });
  document.getElementById("btnCopyAlbumUrl").addEventListener("click", async () => {
    const value = document.getElementById("albumUrlInput").value.trim();
    if (!/^https:\/\/suno\.com\/album\/[0-9a-f-]{36}$/i.test(value)) {
      showToast("Colle une adresse d'album Suno valide.");
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      showToast("Adresse copiée. Ajoute-la dans data/albums-source.json.");
    } catch {
      showToast("Copie impossible dans ce navigateur.");
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeTop();
      return;
    }
    if (detailOpen || catalogOpen || addOpen) return;
    if (event.key === "ArrowUp") { event.preventDefault(); changeAlbum(-1); }
    else if (event.key === "ArrowDown") { event.preventDefault(); changeAlbum(1); }
    else if (event.key === " " || event.key === "Enter") {
      if (event.target && (event.target.tagName === "INPUT" || event.target.tagName === "BUTTON" || event.target.tagName === "A")) return;
      event.preventDefault();
      if (event.key === "Enter") openDetail();
      else togglePlay();
    }
  });

  if (!reduceMotion) {
    window.addEventListener("pointermove", (event) => {
      const x = (event.clientX / window.innerWidth - 0.5) * 10;
      const y = (event.clientY / window.innerHeight - 0.5) * 8;
      scene.style.setProperty("--px", x.toFixed(2) + "px");
      scene.style.setProperty("--py", y.toFixed(2) + "px");
      layoutOverlays();
    });
  }

  window.addEventListener("resize", layoutShift);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cancelAnimationFrame(raf);
    else if (!reduceMotion) raf = requestAnimationFrame(loop);
  });

  init();
})();
