(() => {
  const CARD_SIZE = 158;
  const CARD_GAP = 20;
  const CARD_STEP = CARD_SIZE + CARD_GAP;
  const LOOP_COPIES = 7;

  const stage = document.getElementById("stage");
  const holoFrame = document.getElementById("holoFrame");
  const reelViewport = document.getElementById("reelViewport");
  const reelStrip = document.getElementById("reelStrip");
  const machineChassis = document.getElementById("machineChassis");
  const wheelRidges = document.getElementById("wheelRidges");
  const rotaryWheel = document.getElementById("rotaryWheel");
  const wallGrid = document.getElementById("wallGrid");
  const wallLayer = document.getElementById("albumWall");
  const toastEl = document.getElementById("toast");
  const vuMeter = document.getElementById("vuMeter");
  const modalBackdrop = document.getElementById("albumModalBackdrop");

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let albums = [];
  let currentIndex = 0;
  let visualOffset = 0;
  let spinning = false;
  let wheelOffset = 0;
  let soundEnabled = true;
  let audioCtx = null;
  let modalOpen = false;
  let wallOpen = false;
  let activeTrackIdx = 0;
  let activeTab = "prompt";
  let toastTimer = null;
  let playAllArmed = false;

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function isProvisional(text) {
    const value = String(text || "");
    return !value.trim() || /à venir|à compléter|provisoire|prochainement|sera publié ici/i.test(value);
  }

  function ensureAudio() {
    if (!soundEnabled) return null;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function tone(freq, duration, type, gainValue, delay = 0) {
    const ctx = ensureAudio();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(gainValue, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playClick(pitch = 620) {
    const ctx = ensureAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.045);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  function playInsertChime() {
    [330, 495, 660].forEach((freq, i) => tone(freq, 0.26, "sine", 0.055, i * 0.055));
  }

  function playPowerOn() {
    tone(90, 0.4, "sawtooth", 0.03);
    tone(180, 0.35, "triangle", 0.04, 0.12);
    tone(420, 0.28, "sine", 0.05, 0.28);
  }

  function hideToast() {
    toastEl.classList.remove("show");
    clearTimeout(toastTimer);
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.toggle("in-modal", modalOpen);
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2800);
  }

  function albumCount() {
    return albums.length;
  }

  function wrapIndex(index) {
    const n = albumCount();
    return ((index % n) + n) % n;
  }

  function updateCatalogCounters() {
    const totalTracks = albums.reduce((sum, album) => sum + (album.tracks ? album.tracks.length : 0), 0);
    document.getElementById("catalogPill").textContent = albums.length + " albums · " + totalTracks + " pistes";
    document.getElementById("wallTitle").textContent = "Mur des albums · " + albums.length + " albums Suno";
    document.getElementById("btnToggleWall").textContent = "Mur d'albums (" + albums.length + ")";
    rotaryWheel.setAttribute("aria-valuemax", String(Math.max(1, albums.length)));
  }

  function reelCenterOffset() {
    return reelViewport.clientHeight / 2 - CARD_SIZE / 2;
  }

  function applyReelTransform(offsetPx, withTransition) {
    const y = reelCenterOffset() - offsetPx;
    reelStrip.style.transition = withTransition ? "none" : "none";
    reelStrip.style.transform = "translateY(" + y + "px)";
  }

  function rebuildReel() {
    reelStrip.innerHTML = "";
    if (!albums.length) return;
    const copies = Math.max(LOOP_COPIES, 3);
    for (let copy = 0; copy < copies; copy += 1) {
      albums.forEach((album, idx) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "reel-card";
        card.dataset.idx = String(idx);
        card.dataset.copy = String(copy);
        card.setAttribute("aria-label", album.title);
        card.innerHTML = '<img src="' + escapeHtml(album.cover) + '" alt="" />';
        card.addEventListener("click", () => {
          if (spinning) return;
          if (idx === currentIndex) openAlbumModal();
          else spinTo(idx, true);
        });
        reelStrip.appendChild(card);
      });
    }
    const middleCopy = Math.floor(copies / 2);
    visualOffset = (middleCopy * albums.length + currentIndex) * CARD_STEP;
    applyReelTransform(visualOffset, false);
    markCenterCard();
  }

  function markCenterCard() {
    const cards = [...reelStrip.querySelectorAll(".reel-card")];
    cards.forEach((card) => card.classList.remove("is-center"));
    const target = visualOffset / CARD_STEP;
    const nearest = cards[Math.round(target)];
    if (nearest) nearest.classList.add("is-center");
  }

  function rebuildWall() {
    wallGrid.innerHTML = "";
    albums.forEach((album, index) => {
      const slot = document.createElement("button");
      slot.type = "button";
      slot.className = "wall-slot" + (index === currentIndex ? " is-loaded" : "");
      slot.dataset.albumIdx = String(index);
      slot.innerHTML =
        '<img src="' + escapeHtml(album.cover) + '" alt="" />' +
        '<span class="wall-slot-badge">' + escapeHtml(album.slot || ("ALBUM " + String(index + 1).padStart(2, "0"))) + "</span>" +
        '<span class="wall-slot-label">' + escapeHtml(album.title) + "</span>";
      slot.addEventListener("click", () => {
        closeWall();
        spinTo(index, true);
        showToast("« " + album.title + " » branché dans la machine TSW-2500");
      });
      wallGrid.appendChild(slot);
    });
  }

  function renderMachine(triggerInsert = false) {
    if (!albums.length) return;
    const album = albums[currentIndex];
    const n = albums.length;
    document.getElementById("holoSlotCode").textContent =
      "ALBUM " + String(currentIndex + 1).padStart(2, "0") + " / " + String(n).padStart(2, "0");
    document.getElementById("holoTitle").textContent = album.title;
    document.getElementById("holoSub").textContent = (album.subtitle || "") + " · " + album.tracks.length + " pistes";
    document.getElementById("holoDesc").textContent = album.description || "";

    const preview = document.getElementById("holoTracksPreview");
    const shown = album.tracks.slice(0, 3);
    const extra = album.tracks.length > 3
      ? '<span class="holo-track-chip">+' + (album.tracks.length - 3) + " autres</span>"
      : "";
    preview.innerHTML = shown
      .map((track, i) => '<span class="holo-track-chip">' + String(i + 1).padStart(2, "0") + " " + escapeHtml(track.title) + "</span>")
      .join("") + extra;

    document.getElementById("readoutCode").textContent = "PRÊT · " + album.tracks.length + " PISTES SUNO";
    document.getElementById("readoutName").textContent = album.title;
    rotaryWheel.setAttribute("aria-valuenow", String(currentIndex + 1));

    wallGrid.querySelectorAll(".wall-slot").forEach((el) => {
      el.classList.toggle("is-loaded", Number(el.dataset.albumIdx) === currentIndex);
    });

    if (triggerInsert) {
      holoFrame.classList.remove("inserting");
      machineChassis.classList.remove("inserting");
      void holoFrame.offsetWidth;
      holoFrame.classList.add("inserting");
      machineChassis.classList.add("inserting");
      playInsertChime();
    }
  }

  function moveWheel(delta) {
    wheelOffset += delta * 26;
    if (wheelOffset > 90) wheelOffset -= 90;
    if (wheelOffset < -90) wheelOffset += 90;
    wheelRidges.style.transform = "translateY(" + wheelOffset + "px)";
  }

  function spinTo(targetIndex, withInsert) {
    if (!albums.length || spinning) return;
    const n = albums.length;
    const dest = wrapIndex(targetIndex);
    if (dest === currentIndex && !withInsert) {
      renderMachine(false);
      return;
    }

    let delta = dest - currentIndex;
    if (delta > n / 2) delta -= n;
    if (delta < -n / 2) delta += n;
    if (delta === 0) {
      renderMachine(withInsert);
      return;
    }

    const start = visualOffset;
    const extraTurns = reduceMotion ? 0 : Math.max(1, Math.min(3, Math.abs(delta) + 1));
    const travel = (delta + Math.sign(delta) * extraTurns * n) * CARD_STEP;
    const end = start + travel;
    const duration = reduceMotion ? 80 : 780 + Math.abs(delta) * 90 + extraTurns * 160;

    spinning = true;
    reelViewport.classList.add("is-spinning");
    const started = performance.now();
    let lastTick = 0;

    function frame(now) {
      const t = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      visualOffset = start + (end - start) * eased;
      applyReelTransform(visualOffset, false);
      if (!reduceMotion && now - lastTick > 70 + t * 90) {
        playClick(delta > 0 ? 520 : 680);
        lastTick = now;
      }
      if (t < 1) {
        requestAnimationFrame(frame);
        return;
      }
      currentIndex = dest;
      const middleCopy = Math.floor(LOOP_COPIES / 2);
      visualOffset = (middleCopy * n + currentIndex) * CARD_STEP;
      applyReelTransform(visualOffset, false);
      markCenterCard();
      reelViewport.classList.remove("is-spinning");
      spinning = false;
      moveWheel(delta);
      renderMachine(withInsert);
    }

    requestAnimationFrame(frame);
  }

  function stepAlbum(delta) {
    if (!albums.length || spinning || modalOpen) return;
    spinTo(currentIndex + delta, false);
  }

  function openWall() {
    wallOpen = true;
    wallLayer.hidden = false;
    stage.classList.add("show-wall");
    document.getElementById("btnToggleWall").classList.add("active-toggle");
    playClick(700);
  }

  function closeWall() {
    wallOpen = false;
    wallLayer.hidden = true;
    stage.classList.remove("show-wall");
    document.getElementById("btnToggleWall").classList.remove("active-toggle");
  }

  function openAlbumModal() {
    if (!albums.length) return;
    const album = albums[currentIndex];
    modalOpen = true;
    playAllArmed = false;
    activeTrackIdx = 0;
    activeTab = "prompt";
    playInsertChime();
    vuMeter.classList.add("is-live");

    document.getElementById("modalCover").src = album.cover;
    document.getElementById("modalCover").alt = "Pochette de " + album.title;
    document.getElementById("modalTitle").textContent = album.title;
    document.getElementById("modalSub").textContent = "Token Sound Waves · " + album.tracks.length + " pistes Suno";
    document.getElementById("btnOpenSunoAlbum").href = album.sunoAlbumUrl || "https://suno.com/@tokensoundwaves";
    document.getElementById("tracklistHeading").textContent = "Pistes de l'album (" + album.tracks.length + ")";
    renderParagraphs(document.getElementById("aboutText"), album.about || "Le texte « À propos de l'album » sera publié ici prochainement.");
    document.getElementById("aboutBadge").hidden = !isProvisional(album.about);
    hideToast();

    renderTracklist();
    loadTrack(0, false);
    modalBackdrop.hidden = false;
    document.getElementById("btnCloseModal").focus();
  }

  function closeAlbumModal() {
    modalOpen = false;
    playAllArmed = false;
    modalBackdrop.hidden = true;
    document.getElementById("sunoIframe").src = "about:blank";
    vuMeter.classList.remove("is-live");
    playClick(420);
  }

  function renderTracklist() {
    const album = albums[currentIndex];
    const container = document.getElementById("tracklistContainer");
    container.innerHTML = "";
    album.tracks.forEach((track, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "track-item" + (i === activeTrackIdx ? " active" : "");
      btn.innerHTML =
        '<div class="track-num">' + String(i + 1).padStart(2, "0") + "</div>" +
        '<div class="track-info"><div class="track-name">' + escapeHtml(track.title) + "</div></div>" +
        '<div class="track-dur">' + escapeHtml(track.duration || "—") + "</div>";
      btn.addEventListener("click", () => {
        playClick(640);
        loadTrack(i, false);
      });
      container.appendChild(btn);
    });
  }

  function embedUrl(track, autoplay) {
    const base = track.embedUrl || ("https://suno.com/embed/" + track.id);
    return autoplay ? base + (base.includes("?") ? "&" : "?") + "autoplay=1" : base;
  }

  function loadTrack(idx, autoplay) {
    const album = albums[currentIndex];
    if (!album.tracks.length) return;
    activeTrackIdx = wrapTrack(idx, album.tracks.length);
    const track = album.tracks[activeTrackIdx];
    document.getElementById("sunoTrackBadge").textContent =
      "Piste " + String(activeTrackIdx + 1).padStart(2, "0") + " / " + String(album.tracks.length).padStart(2, "0") + " · " + track.title;
    document.getElementById("btnOpenSunoSong").href = track.sunoUrl || ("https://suno.com/song/" + track.id);
    document.getElementById("sunoIframe").src = embedUrl(track, autoplay || playAllArmed);
    renderTracklist();
    renderTabContent();
  }

  function wrapTrack(index, length) {
    return ((index % length) + length) % length;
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

  function renderTabContent() {
    const track = albums[currentIndex].tracks[activeTrackIdx];
    const storyTab = document.querySelector('.tab-btn[data-tab="story"]');
    const hasStory = Boolean(track.story && track.story.trim() && !isProvisional(track.story));
    if (storyTab) storyTab.hidden = !hasStory;
    if (activeTab === "story" && !hasStory) activeTab = "ideation";

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const on = btn.dataset.tab === activeTab;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    const panel = document.getElementById("tabPanel");

    if (activeTab === "prompt") {
      const editorial = track.promptSource === "editorial";
      const badge = editorial
        ? '<span style="color:var(--ice-bright);font-size:12px;">(prompt de style final)</span>'
        : (track.promptIsReal
          ? '<span style="color:var(--ice-bright);font-size:12px;">(tags de style exposés par Suno)</span>'
          : '<span class="provisional-badge">Contenu provisoire</span>');
      panel.innerHTML =
        "<div><strong>Prompt</strong> " + badge +
        '<button class="btn-copy-prompt" id="btnCopyPrompt" type="button">Copier</button></div>' +
        '<div class="prompt-block" id="promptText"></div>';
      document.getElementById("promptText").textContent = track.prompt || "Prompt indisponible pour cette piste.";
      document.getElementById("btnCopyPrompt").addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(track.prompt || "");
          const button = document.getElementById("btnCopyPrompt");
          button.textContent = "✓ Copié";
          playClick(820);
          setTimeout(() => { if (button) button.textContent = "Copier"; }, 1800);
        } catch {
          showToast("Impossible de copier le prompt dans ce navigateur.");
        }
      });
    } else if (activeTab === "style") {
      const tags = track.styleTags || [];
      panel.innerHTML =
        "<strong>Style musical (Suno)</strong>" +
        '<p style="margin-top:8px;">' + escapeHtml(track.style || "Style à confirmer.") + "</p>" +
        (tags.length ? '<div class="style-tags">' + tags.map((tag) => '<span class="style-tag">' + escapeHtml(tag) + "</span>").join("") + "</div>" : "");
    } else if (activeTab === "ideation") {
      panel.innerHTML =
        "<strong>Idéation</strong>" +
        (isProvisional(track.ideation) ? '<span class="provisional-badge">Contenu provisoire</span>' : "") +
        '<p style="margin-top:8px;">' + escapeHtml(track.ideation || "Texte à venir — David et Richie préparent cette note.") + "</p>";
    } else {
      panel.innerHTML =
        "<strong>Histoire de la pièce</strong>" +
        (isProvisional(track.story) ? '<span class="provisional-badge">Contenu provisoire</span>' : "") +
        '<p style="margin-top:8px;">' + escapeHtml(track.story || "Texte à venir — David et Richie préparent cette note.") + "</p>";
    }
  }

  async function bootMachine() {
    if (reduceMotion) {
      stage.classList.remove("is-booting");
      renderMachine(false);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 420));
    stage.classList.remove("is-booting");
    stage.classList.add("is-powering");
    playPowerOn();
    document.getElementById("readoutCode").textContent = "MISE SOUS TENSION";
    await new Promise((resolve) => setTimeout(resolve, 1100));
    stage.classList.remove("is-powering");
    renderMachine(true);
  }

  function applyHash() {
    const hash = location.hash.replace("#", "");
    if (!hash) return;
    if (hash === "mur") openWall();
    if (hash === "album" || hash.startsWith("album-")) {
      const slug = hash.replace(/^album-?/, "");
      if (slug && slug !== "album") {
        const found = albums.findIndex((album) => album.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") === slug);
        if (found >= 0) currentIndex = found;
      }
      renderMachine(false);
      openAlbumModal();
    }
  }

  async function init() {
    try {
      const response = await fetch("data/albums.json", { cache: "no-store" });
      if (!response.ok) throw new Error("catalogue");
      const catalog = await response.json();
      albums = Array.isArray(catalog.albums) ? catalog.albums : [];
    } catch {
      showToast("Le catalogue n'a pas pu être chargé.");
      return;
    }

    updateCatalogCounters();
    rebuildReel();
    rebuildWall();
    renderMachine(false);
    await bootMachine();
    applyHash();
  }

  document.getElementById("btnPrev").addEventListener("click", () => stepAlbum(-1));
  document.getElementById("btnNext").addEventListener("click", () => stepAlbum(1));
  document.getElementById("btnOpenAlbum").addEventListener("click", openAlbumModal);
  document.getElementById("btnCloseModal").addEventListener("click", closeAlbumModal);
  document.getElementById("btnCloseWall").addEventListener("click", () => {
    closeWall();
    playClick(520);
  });
  document.getElementById("btnToggleWall").addEventListener("click", () => {
    if (wallOpen) closeWall();
    else openWall();
  });

  modalBackdrop.addEventListener("click", (event) => {
    if (event.target === modalBackdrop) closeAlbumModal();
  });

  document.getElementById("btnPlayAll").addEventListener("click", () => {
    playAllArmed = true;
    loadTrack(0, true);
    showToast("Piste 1 lancée. Utilise Suivante pour enchaîner, le lecteur Suno reste maître de la lecture.");
  });

  document.getElementById("btnNextTrack").addEventListener("click", () => {
    playClick(700);
    loadTrack(activeTrackIdx + 1, playAllArmed);
  });

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.tab;
      playClick(660);
      renderTabContent();
    });
  });

  document.getElementById("btnSound").addEventListener("click", (event) => {
    soundEnabled = !soundEnabled;
    event.currentTarget.textContent = soundEnabled ? "Son : ON" : "Son : OFF";
    event.currentTarget.classList.toggle("active-toggle", soundEnabled);
    event.currentTarget.setAttribute("aria-pressed", soundEnabled ? "true" : "false");
    if (soundEnabled) playClick(680);
  });

  document.getElementById("btnFullscreen").addEventListener("click", async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      showToast("Le plein écran n'est pas autorisé dans cette fenêtre.");
    }
  });

  document.addEventListener("fullscreenchange", () => {
    document.getElementById("btnFullscreen").textContent = document.fullscreenElement ? "Quitter plein écran" : "Plein écran";
  });

  let wheelCooldown = 0;
  [holoFrame, machineChassis, reelViewport].forEach((el) => {
    el.addEventListener("wheel", (event) => {
      if (modalOpen || wallOpen) return;
      event.preventDefault();
      const now = Date.now();
      if (now - wheelCooldown < 220) return;
      wheelCooldown = now;
      stepAlbum(event.deltaY > 0 ? 1 : -1);
    }, { passive: false });
  });

  let draggingWheel = false;
  let lastY = 0;
  let dragAccum = 0;
  rotaryWheel.addEventListener("pointerdown", (event) => {
    draggingWheel = true;
    lastY = event.clientY;
    dragAccum = 0;
    rotaryWheel.setPointerCapture(event.pointerId);
  });
  rotaryWheel.addEventListener("pointermove", (event) => {
    if (!draggingWheel) return;
    const dy = event.clientY - lastY;
    lastY = event.clientY;
    dragAccum += dy;
    if (Math.abs(dragAccum) >= 26) {
      stepAlbum(dragAccum > 0 ? 1 : -1);
      dragAccum = 0;
    }
  });
  rotaryWheel.addEventListener("pointerup", () => { draggingWheel = false; });
  rotaryWheel.addEventListener("pointercancel", () => { draggingWheel = false; });

  let reelDrag = false;
  let reelLastY = 0;
  let reelAccum = 0;
  reelViewport.addEventListener("pointerdown", (event) => {
    reelDrag = true;
    reelLastY = event.clientY;
    reelAccum = 0;
    reelViewport.setPointerCapture(event.pointerId);
  });
  reelViewport.addEventListener("pointermove", (event) => {
    if (!reelDrag) return;
    const dy = event.clientY - reelLastY;
    reelLastY = event.clientY;
    reelAccum += dy;
    if (Math.abs(reelAccum) >= 36) {
      stepAlbum(reelAccum < 0 ? 1 : -1);
      reelAccum = 0;
    }
  });
  reelViewport.addEventListener("pointerup", () => { reelDrag = false; });
  reelViewport.addEventListener("pointercancel", () => { reelDrag = false; });

  document.addEventListener("keydown", (event) => {
    if (modalOpen) {
      if (event.key === "Escape") closeAlbumModal();
      else if (event.key === "ArrowRight") loadTrack(activeTrackIdx + 1, playAllArmed);
      else if (event.key === "ArrowLeft") loadTrack(activeTrackIdx - 1, playAllArmed);
      return;
    }
    if (wallOpen && event.key === "Escape") {
      closeWall();
      return;
    }
    if (event.key === "ArrowUp") { event.preventDefault(); stepAlbum(-1); }
    else if (event.key === "ArrowDown") { event.preventDefault(); stepAlbum(1); }
    else if (event.key === "Enter") { event.preventDefault(); openAlbumModal(); }
  });

  window.addEventListener("resize", () => applyReelTransform(visualOffset, false));

  init();
})();
