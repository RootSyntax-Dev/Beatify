(() => {
  "use strict";

  const THEME_STORAGE_KEY = "beatify-theme";
  const LIKED_STORAGE_KEY = "beatify-liked-v2";
  const SAVED_PLAYLISTS_KEY = "beatify-playlists-v2";
  const VOLUME_STORAGE_KEY = "beatify-volume";
  const MUTED_STORAGE_KEY = "beatify-muted";
  const SEARCH_DEBOUNCE_MS = 300;
  const SUGGEST_DEBOUNCE_MS = 180;
  const REPEAT_MODES = ["off", "all", "one"];

  // DOM Elements
  const htmlEl = document.documentElement;
  const themeToggleBtn = document.getElementById("theme-toggle");
  const navTabs = Array.from(document.querySelectorAll(".nav-tab[data-view]"));
  const filterPills = Array.from(document.querySelectorAll(".filter-pill[data-category]"));
  const likedCountBadge = document.getElementById("liked-count");
  const playlistsCountBadge = document.getElementById("playlists-count");

  const searchBox = document.querySelector(".search-box");
  const searchInput = document.getElementById("search-input");
  const searchClearBtn = document.getElementById("search-clear");
  const searchSuggestions = document.getElementById("search-suggestions");

  const sectionHeader = document.querySelector(".section-header");
  const sectionTitle = document.getElementById("section-title");
  const sectionSubtitle = document.getElementById("section-subtitle");
  const mobileFilterBar = document.getElementById("mobile-category-pills");
  const artistHero = document.getElementById("artist-hero");
  const playlistBanner = document.getElementById("playlist-banner");
  const playlistTracklist = document.getElementById("playlist-tracklist");
  const feedSections = document.getElementById("feed-sections");
  const trackGrid = document.getElementById("track-grid");
  const emptyState = document.getElementById("empty-state");
  const emptyTitle = document.getElementById("empty-title");
  const emptyDescription = document.getElementById("empty-description");
  const contentArea = document.querySelector(".content-area");

  const audio = document.getElementById("audio-player");
  audio.preload = "auto";
  const preloadAudio = new Audio();
  preloadAudio.preload = "auto";
  preloadAudio.muted = true;

  const playerBar = document.getElementById("player-bar");
  const playerCoverTrigger = document.getElementById("player-cover-trigger");
  const playerCover = document.getElementById("player-cover");
  const playerTitleMask = document.querySelector(".player-title-mask");
  const playerTitle = document.getElementById("player-title");
  const playerArtist = document.getElementById("player-artist");
  const playerLikeBtn = document.getElementById("player-like-btn");

  const fullscreenPlayer = document.getElementById("fullscreen-player");
  const closeFullscreenBtn = document.getElementById("close-fullscreen-player");
  const fsCover = document.getElementById("fs-cover");
  const fsTitle = document.getElementById("fs-title");
  const fsArtist = document.getElementById("fs-artist");
  const fsLikeBtn = document.getElementById("fs-like-btn");
  const fsShuffleBtn = document.getElementById("fs-shuffle-btn");
  const fsRepeatBtn = document.getElementById("fs-repeat-btn");
  const fsSeekBar = document.getElementById("fs-seek-bar");
  const fsTimeCurrent = document.getElementById("fs-time-current");
  const fsTimeTotal = document.getElementById("fs-time-total");
  const fsPrevBtn = document.getElementById("fs-prev-btn");
  const fsPlayBtn = document.getElementById("fs-play-btn");
  const fsNextBtn = document.getElementById("fs-next-btn");

  const btnShuffle = document.getElementById("btn-shuffle");
  const btnPrev = document.getElementById("btn-prev");
  const btnPlay = document.getElementById("btn-play");
  const btnNext = document.getElementById("btn-next");
  const btnRepeat = document.getElementById("btn-repeat");

  const seekBar = document.getElementById("seek-bar");
  const timeCurrent = document.getElementById("time-current");
  const timeTotal = document.getElementById("time-total");

  const volumeWrap = document.querySelector(".player-volume");
  const btnMute = document.getElementById("btn-mute");
  const volumeBar = document.getElementById("volume-bar");

  // Application State
  const trendingCache = new Map();
  const searchCache = new Map();
  const suggestCache = new Map();
  const playlistCache = new Map();
  const resolvedStreamCache = new Map();

  let activeView = "discover"; // "discover" | "search" | "liked" | "playlists" | "playlist-detail"
  let previousView = "discover";
  let activeCategory = "all"; // "all" | "hindi" | "punjabi" | "bhojpuri" | "romantic" | "lofi" | "workout" | "global"
  let displayedTracks = [];
  let queue = [];
  let currentIndex = -1;
  let currentTrack = null;
  let activePlaylistDetail = null;

  let isShuffle = false;
  let repeatIndex = 0; // 0: off, 1: all, 2: one
  let isSeeking = false;
  let preloadedForTrackId = null;
  let queuedShuffleNextIndex = null;
  let consecutiveSkipCount = 0;
  let toastTimer = null;

  let searchDebounceTimer = null;
  let suggestDebounceTimer = null;
  let searchAbortController = null;
  let suggestAbortController = null;
  let trendingAbortController = null;
  let playlistAbortController = null;
  let playAbortController = null;

  let likedTracks = loadJsonArray(LIKED_STORAGE_KEY, (t) => t && t.id && t.title).map((t) => {
    const rawStream = String(t.stream_url || "");
    const isDirectSaavn = rawStream.startsWith("https://aac.saavncdn.com/");
    return isDirectSaavn
      ? t
      : { ...t, stream_url: buildPlayEndpointUrl(t) };
  });
  let savedPlaylists = loadJsonArray(SAVED_PLAYLISTS_KEY, (p) => p && p.id && p.query);

  // =========================================================================
  // Utilities
  // =========================================================================

  function buildPlayEndpointUrl(track) {
    const params = new URLSearchParams();
    if (track?.id) params.set("id", String(track.id));
    if (track?.title) params.set("title", String(track.title));
    if (track?.artist) params.set("artist", String(track.artist));
    const q = `${track?.title || ""} ${track?.artist || ""}`.trim();
    if (q) params.set("q", q);
    return `/api/play?${params.toString()}`;
  }

  function showToast(message) {
    let toast = document.getElementById("beatify-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "beatify-toast";
      toast.className = "beatify-toast";
      toast.setAttribute("role", "status");
      toast.setAttribute("aria-live", "polite");
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove("is-visible");
    }, 3000);
  }

  function safeStorageGet(key, fallback = null) {
    try {
      const value = localStorage.getItem(key);
      return value !== null ? value : fallback;
    } catch {
      return fallback;
    }
  }

  function safeStorageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Ignore storage quota or privacy mode errors.
    }
  }

  function loadJsonArray(key, predicate) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(predicate) : [];
    } catch {
      return [];
    }
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
    const totalSec = Math.floor(seconds);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  }

  function sanitizeUrl(url, fallback = "/favicon.ico") {
    if (typeof url !== "string" || !url.trim()) return fallback;
    if (url.startsWith("/")) return url;
    try {
      const parsed = new URL(url, window.location.origin);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.href;
      }
    } catch {
      return fallback;
    }
    return fallback;
  }

  function updateSliderVisual(slider, percent) {
    const clamped = Math.max(0, Math.min(100, percent));
    slider.style.setProperty("--progress", `${clamped}%`);
  }

  function createSvgElement(tag, attrs = {}) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }

  function createBookmarkSvg() {
    const svg = createSvgElement("svg", {
      viewBox: "0 0 24 24",
      width: "16",
      height: "16",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    });
    svg.appendChild(
      createSvgElement("path", {
        d: "M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z",
      })
    );
    return svg;
  }

  function createPlayTriangleSvg() {
    const svg = createSvgElement("svg", {
      viewBox: "0 0 24 24",
      width: "16",
      height: "16",
      fill: "currentColor",
      "aria-hidden": "true",
    });
    svg.appendChild(createSvgElement("polygon", { points: "7 4 20 12 7 20 7 4" }));
    return svg;
  }

  // =========================================================================
  // Theme Toggle
  // =========================================================================

  function applyTheme(theme) {
    const normalized = theme === "light" ? "light" : "dark";
    htmlEl.setAttribute("data-theme", normalized);
    safeStorageSet(THEME_STORAGE_KEY, normalized);
  }

  function initTheme() {
    const saved = safeStorageGet(THEME_STORAGE_KEY, "dark");
    applyTheme(saved);

    themeToggleBtn?.addEventListener("click", () => {
      const current = htmlEl.getAttribute("data-theme") === "light" ? "light" : "dark";
      applyTheme(current === "dark" ? "light" : "dark");
    });
  }

  // =========================================================================
  // Liked Songs & Saved Playlists Persistence
  // =========================================================================

  function updateLikedBadge() {
    if (!likedCountBadge) return;
    const count = likedTracks.length;
    likedCountBadge.textContent = String(count);
    likedCountBadge.hidden = count === 0;
  }

  function updatePlaylistsBadge() {
    if (!playlistsCountBadge) return;
    const count = savedPlaylists.length;
    playlistsCountBadge.textContent = String(count);
    playlistsCountBadge.hidden = count === 0;
  }

  function saveLikedTracks() {
    const sanitized = likedTracks.map((t) => {
      const idStr = String(t.id || "");
      const isDirectSaavn =
        idStr.startsWith("saavn-") &&
        String(t.stream_url || "").startsWith("https://aac.saavncdn.com/");
      return isDirectSaavn ? t : { ...t, stream_url: buildPlayEndpointUrl(t) };
    });
    safeStorageSet(LIKED_STORAGE_KEY, JSON.stringify(sanitized));
    updateLikedBadge();
  }

  function savePlaylistsToStorage() {
    safeStorageSet(SAVED_PLAYLISTS_KEY, JSON.stringify(savedPlaylists));
    updatePlaylistsBadge();
  }

  function isTrackLiked(trackId) {
    return likedTracks.some((t) => t.id === trackId);
  }

  function isPlaylistSaved(playlistId) {
    return savedPlaylists.some((p) => p.id === playlistId);
  }

  function syncPlayerLikeButton() {
    const liked = currentTrack ? isTrackLiked(currentTrack.id) : false;
    [playerLikeBtn, fsLikeBtn].forEach((btn) => {
      if (!btn) return;
      btn.classList.toggle("is-liked", liked);
      btn.setAttribute("aria-pressed", String(liked));
    });
  }

  function getPrimaryArtistName(artistText) {
    return String(artistText || "").split(",")[0].trim();
  }

  function openFullscreenPlayer() {
    if (!fullscreenPlayer) return;
    fullscreenPlayer.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeFullscreenPlayer() {
    if (!fullscreenPlayer || fullscreenPlayer.hidden) return;
    fullscreenPlayer.hidden = true;
    document.body.style.overflow = "";
  }

  function openArtistProfile(rawArtistName) {
    const cleanName = getPrimaryArtistName(rawArtistName);
    if (!cleanName || cleanName === "Unknown Artist" || cleanName === "Beatify Ad-Free Radio") {
      return;
    }
    closeFullscreenPlayer();
    hideSuggestions();
    clearTimeout(searchDebounceTimer);
    clearTimeout(suggestDebounceTimer);
    if (searchAbortController) searchAbortController.abort();
    if (suggestAbortController) suggestAbortController.abort();

    searchInput.value = cleanName;
    searchClearBtn.hidden = false;
    previousView = "search";
    setActiveNavTab("search");
    performSearch(cleanName);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function toggleTrackLike(track) {
    if (!track || !track.id) return;
    const idx = likedTracks.findIndex((t) => t.id === track.id);
    if (idx >= 0) {
      likedTracks.splice(idx, 1);
    } else {
      likedTracks.unshift(track);
    }
    saveLikedTracks();
    syncPlayerLikeButton();

    if (activeView === "liked") {
      renderLikedView();
      return;
    }

    const safeId = CSS.escape(String(track.id));
    contentArea
      ?.querySelectorAll(`.track-card[data-track-id="${safeId}"], .tracklist-row[data-track-id="${safeId}"]`)
      .forEach((itemEl) => {
        const btn = itemEl.querySelector(".card-like-btn");
        if (btn) {
          const nowLiked = isTrackLiked(track.id);
          btn.classList.toggle("is-liked", nowLiked);
          btn.setAttribute("aria-pressed", String(nowLiked));
        }
      });
  }

  function toggleSavePlaylist(playlist) {
    if (!playlist || !playlist.id) return;
    const idx = savedPlaylists.findIndex((p) => p.id === playlist.id);
    if (idx >= 0) {
      savedPlaylists.splice(idx, 1);
    } else {
      savedPlaylists.unshift({
        id: playlist.id,
        title: playlist.title,
        subtitle: playlist.subtitle || "Curated Beatify Playlist",
        cover_url: playlist.cover_url || "/favicon.ico",
        query: playlist.query,
        track_count: playlist.track_count || 15,
      });
    }
    savePlaylistsToStorage();

    const nowSaved = isPlaylistSaved(playlist.id);
    const safeId = CSS.escape(String(playlist.id));
    contentArea?.querySelectorAll(`.playlist-save-btn[data-playlist-id="${safeId}"]`).forEach((btn) => {
      btn.classList.toggle("is-saved", nowSaved);
      btn.setAttribute("aria-pressed", String(nowSaved));
      btn.title = nowSaved ? "Remove from Saved Playlists" : "Save Playlist";
    });

    const bannerSaveBtn = playlistBanner?.querySelector(".playlist-banner-save-btn");
    if (bannerSaveBtn && activePlaylistDetail?.id === playlist.id) {
      bannerSaveBtn.classList.toggle("is-saved", nowSaved);
      bannerSaveBtn.setAttribute("aria-pressed", String(nowSaved));
      const label = bannerSaveBtn.querySelector("span");
      if (label) label.textContent = nowSaved ? "Saved" : "Save Playlist";
    }

    if (activeView === "playlists") {
      renderSavedPlaylistsView();
    }
  }

  // =========================================================================
  // View Containers & Skeleton Helpers
  // =========================================================================

  function clearDynamicSlots() {
    artistHero.replaceChildren();
    artistHero.hidden = true;
    playlistBanner.replaceChildren();
    playlistBanner.hidden = true;
    if (playlistTracklist) {
      playlistTracklist.replaceChildren();
      playlistTracklist.hidden = true;
    }
    feedSections.replaceChildren();
    feedSections.hidden = true;
    emptyState.hidden = true;
  }

  function showSkeletons(count = 8) {
    clearDynamicSlots();
    sectionHeader.hidden = false;
    trackGrid.hidden = false;
    const fragment = document.createDocumentFragment();

    for (let i = 0; i < count; i += 1) {
      const card = document.createElement("article");
      card.className = "skeleton-card";
      card.setAttribute("aria-hidden", "true");

      const art = document.createElement("div");
      art.className = "skeleton-art shimmer";

      const title = document.createElement("div");
      title.className = "skeleton-line skeleton-line--title shimmer";

      const artist = document.createElement("div");
      artist.className = "skeleton-line skeleton-line--artist shimmer";

      card.append(art, title, artist);
      fragment.appendChild(card);
    }

    trackGrid.replaceChildren(fragment);
  }

  function showEmptyState(title, description) {
    trackGrid.replaceChildren();
    trackGrid.hidden = true;
    emptyTitle.textContent = title;
    emptyDescription.textContent = description;
    emptyState.hidden = false;
  }

  // =========================================================================
  // Card Builders (Tracks, Playlists, Artist Hero, Playlist Banner)
  // =========================================================================

  function buildTrackCard(track, index, queueContext) {
    const isCurrent = currentTrack && currentTrack.id === track.id;
    const isPlayingNow = isCurrent && !audio.paused;
    const liked = isTrackLiked(track.id);

    const card = document.createElement("article");
    card.className = "track-card";
    if (isCurrent) card.classList.add("is-active");
    if (isPlayingNow) card.classList.add("is-playing");
    card.dataset.trackId = String(track.id);
    card.tabIndex = 0;

    const artWrap = document.createElement("div");
    artWrap.className = "card-art-wrap";

    const img = document.createElement("img");
    img.className = "card-art";
    img.src = sanitizeUrl(track.cover_url);
    img.alt = `${track.title} by ${track.artist}`;
    img.loading = "lazy";
    img.addEventListener("error", () => {
      if (img.src !== `${window.location.origin}/favicon.ico`) {
        img.src = "/favicon.ico";
      }
    });

    const eqBars = document.createElement("div");
    eqBars.className = "eq-bars";
    eqBars.setAttribute("aria-hidden", "true");
    for (let b = 0; b < 4; b += 1) {
      const bar = document.createElement("span");
      bar.className = "eq-bar";
      eqBars.appendChild(bar);
    }

    const overlay = document.createElement("div");
    overlay.className = "card-play-overlay";

    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "card-play-btn";
    playBtn.setAttribute("aria-label", `Play ${track.title}`);

    const playSvg = createSvgElement("svg", {
      class: "icon-play",
      viewBox: "0 0 24 24",
      fill: "currentColor",
      "aria-hidden": "true",
    });
    playSvg.appendChild(createSvgElement("polygon", { points: "7 4 20 12 7 20 7 4" }));

    const pauseSvg = createSvgElement("svg", {
      class: "icon-pause",
      viewBox: "0 0 24 24",
      fill: "currentColor",
      "aria-hidden": "true",
    });
    pauseSvg.appendChild(createSvgElement("rect", { x: "6", y: "4", width: "4", height: "16", rx: "1" }));
    pauseSvg.appendChild(createSvgElement("rect", { x: "14", y: "4", width: "4", height: "16", rx: "1" }));

    playBtn.append(playSvg, pauseSvg);
    overlay.appendChild(playBtn);
    artWrap.append(img, eqBars, overlay);

    const body = document.createElement("div");
    body.className = "card-body";

    const textWrap = document.createElement("div");
    textWrap.className = "card-text";

    const titleEl = document.createElement("h3");
    titleEl.className = "card-title";
    titleEl.textContent = track.title;
    titleEl.title = track.title;

    const artistEl = document.createElement("p");
    artistEl.className = "card-artist artist-link";
    artistEl.textContent = track.artist;
    artistEl.title = `View ${getPrimaryArtistName(track.artist)} profile`;
    artistEl.tabIndex = 0;
    artistEl.setAttribute("role", "link");
    artistEl.addEventListener("click", (e) => {
      e.stopPropagation();
      openArtistProfile(track.artist);
    });
    artistEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        openArtistProfile(track.artist);
      }
    });

    textWrap.append(titleEl, artistEl);

    const likeBtn = document.createElement("button");
    likeBtn.type = "button";
    likeBtn.className = `card-like-btn${liked ? " is-liked" : ""}`;
    likeBtn.setAttribute("aria-label", `Like ${track.title}`);
    likeBtn.setAttribute("aria-pressed", String(liked));

    const heartSvg = createSvgElement("svg", {
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    });
    heartSvg.appendChild(
      createSvgElement("path", {
        d: "M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z",
      })
    );
    likeBtn.appendChild(heartSvg);

    likeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleTrackLike(track);
    });

    playBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      handleCardPlay(track, index, queueContext);
    });

    card.addEventListener("click", () => {
      handleCardPlay(track, index, queueContext);
    });

    card.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target === card) {
        e.preventDefault();
        handleCardPlay(track, index, queueContext);
      }
    });

    body.append(textWrap, likeBtn);
    card.append(artWrap, body);
    return card;
  }

  function buildPlaylistCard(playlist) {
    const saved = isPlaylistSaved(playlist.id);

    const card = document.createElement("article");
    card.className = "playlist-card";
    card.tabIndex = 0;

    const artWrap = document.createElement("div");
    artWrap.className = "card-art-wrap";

    const img = document.createElement("img");
    img.className = "card-art";
    img.src = sanitizeUrl(playlist.cover_url);
    img.alt = playlist.title;
    img.loading = "lazy";
    img.addEventListener("error", () => {
      if (img.src !== `${window.location.origin}/favicon.ico`) {
        img.src = "/favicon.ico";
      }
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = `playlist-save-btn${saved ? " is-saved" : ""}`;
    saveBtn.dataset.playlistId = String(playlist.id);
    saveBtn.setAttribute("aria-label", `Save ${playlist.title}`);
    saveBtn.setAttribute("aria-pressed", String(saved));
    saveBtn.title = saved ? "Remove from Saved Playlists" : "Save Playlist";
    saveBtn.appendChild(createBookmarkSvg());
    saveBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleSavePlaylist(playlist);
    });

    const overlay = document.createElement("div");
    overlay.className = "card-play-overlay";
    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "card-play-btn";
    playBtn.setAttribute("aria-label", `Open and play ${playlist.title}`);
    const playSvg = createSvgElement("svg", {
      class: "icon-play",
      viewBox: "0 0 24 24",
      fill: "currentColor",
      "aria-hidden": "true",
    });
    playSvg.appendChild(createSvgElement("polygon", { points: "7 4 20 12 7 20 7 4" }));
    playBtn.appendChild(playSvg);
    playBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openPlaylist(playlist, true);
    });
    overlay.appendChild(playBtn);

    artWrap.append(img, saveBtn, overlay);

    const footer = document.createElement("div");
    footer.className = "playlist-card-footer";

    const titleEl = document.createElement("h3");
    titleEl.className = "card-title";
    titleEl.textContent = playlist.title;
    titleEl.title = playlist.title;

    const metaEl = document.createElement("span");
    metaEl.className = "playlist-card-meta";
    metaEl.textContent = `${playlist.track_count || 15} Tracks`;

    const subEl = document.createElement("p");
    subEl.className = "playlist-card-subtitle";
    subEl.textContent = playlist.subtitle || "Curated Full-Length Mix";

    footer.append(titleEl, metaEl, subEl);
    card.append(artWrap, footer);

    card.addEventListener("click", () => openPlaylist(playlist, false));
    card.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target === card) {
        e.preventDefault();
        openPlaylist(playlist, false);
      }
    });

    return card;
  }

  function createTrackGridSection(title, metaText, tracks, queueContext) {
    const section = document.createElement("section");
    section.className = "feed-section";

    const header = document.createElement("div");
    header.className = "feed-section-header";

    const h2 = document.createElement("h2");
    h2.className = "feed-section-title";
    h2.textContent = title;

    const meta = document.createElement("span");
    meta.className = "feed-section-meta";
    meta.textContent = metaText;

    header.append(h2, meta);

    const grid = document.createElement("div");
    grid.className = "track-grid";
    tracks.forEach((track, idx) => {
      grid.appendChild(buildTrackCard(track, idx, queueContext));
    });

    section.append(header, grid);
    return section;
  }

  function createPlaylistSection(title, metaText, playlists, layout = "row") {
    const section = document.createElement("section");
    section.className = "feed-section";

    const header = document.createElement("div");
    header.className = "feed-section-header";

    const h2 = document.createElement("h2");
    h2.className = "feed-section-title";
    h2.textContent = title;

    const meta = document.createElement("span");
    meta.className = "feed-section-meta";
    meta.textContent = metaText;

    header.append(h2, meta);

    const container = document.createElement("div");
    container.className = layout === "grid" ? "playlist-grid" : "playlist-row";
    playlists.forEach((pl) => container.appendChild(buildPlaylistCard(pl)));

    section.append(header, container);
    return section;
  }

  function renderArtistHero(profile, songs) {
    if (!profile) {
      artistHero.replaceChildren();
      artistHero.hidden = true;
      return;
    }

    const avatar = document.createElement("img");
    avatar.className = "artist-hero-avatar";
    avatar.src = sanitizeUrl(profile.image);
    avatar.alt = profile.name;
    avatar.addEventListener("error", () => {
      if (avatar.src !== `${window.location.origin}/favicon.ico`) {
        avatar.src = "/favicon.ico";
      }
    });

    const info = document.createElement("div");
    info.className = "hero-info";

    const badge = document.createElement("span");
    badge.className = "hero-badge";
    const checkSvg = createSvgElement("svg", {
      class: "verified-icon",
      viewBox: "0 0 24 24",
      fill: "currentColor",
      "aria-hidden": "true",
    });
    checkSvg.appendChild(
      createSvgElement("path", {
        d: "M12 2l2.9 2.1 3.5-.3 1.1 3.4 2.9 2.1-1.1 3.4 1.1 3.4-2.9 2.1-1.1 3.4-3.5-.3L12 22l-2.9-2.1-3.5.3-1.1-3.4-2.9-2.1 1.1-3.4-1.1-3.4 2.9-2.1 1.1-3.4 3.5.3z",
      })
    );
    const badgeText = document.createElement("span");
    badgeText.textContent = profile.followers_label
      ? `Verified Artist • ${profile.followers_label}`
      : "Verified Artist";
    badge.append(checkSvg, badgeText);

    const nameEl = document.createElement("h2");
    nameEl.className = "hero-title";
    nameEl.textContent = profile.name;

    const bioEl = document.createElement("p");
    bioEl.className = "hero-bio";
    bioEl.textContent = profile.bio || "";

    const actions = document.createElement("div");
    actions.className = "hero-actions playlist-actions";

    if (songs && songs.length > 0) {
      const playTopBtn = document.createElement("button");
      playTopBtn.type = "button";
      playTopBtn.className = "btn-primary-pill";
      playTopBtn.appendChild(createPlayTriangleSvg());
      const btnText = document.createElement("span");
      btnText.textContent = "Play Top Hits";
      playTopBtn.appendChild(btnText);
      playTopBtn.addEventListener("click", () => {
        queue = [...songs];
        loadAndPlayTrack(queue[0], 0);
      });
      actions.appendChild(playTopBtn);
    }

    info.append(badge, nameEl, bioEl, actions);
    artistHero.replaceChildren(avatar, info);
    artistHero.hidden = false;
  }

  function renderPlaylistBanner(playlist, tracks) {
    activePlaylistDetail = playlist;
    const saved = isPlaylistSaved(playlist.id);

    const cover = document.createElement("img");
    cover.className = "playlist-banner-cover";
    cover.src = sanitizeUrl(playlist.cover_url);
    cover.alt = playlist.title;
    cover.addEventListener("error", () => {
      if (cover.src !== `${window.location.origin}/favicon.ico`) {
        cover.src = "/favicon.ico";
      }
    });

    const info = document.createElement("div");
    info.className = "hero-info";

    const badge = document.createElement("span");
    badge.className = "hero-badge";
    badge.textContent = `Playlist • ${tracks.length} Full-Length Tracks`;

    const titleEl = document.createElement("h2");
    titleEl.className = "hero-title";
    titleEl.textContent = playlist.title;

    const subEl = document.createElement("p");
    subEl.className = "hero-bio";
    subEl.textContent = playlist.subtitle || "Curated ad-free full-length stream mix";

    const actions = document.createElement("div");
    actions.className = "hero-actions playlist-actions";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "btn-secondary-pill";
    backBtn.textContent = "Back";
    backBtn.addEventListener("click", () => {
      switchView(previousView === "playlist-detail" ? "discover" : previousView);
    });

    const playAllBtn = document.createElement("button");
    playAllBtn.type = "button";
    playAllBtn.className = "btn-primary-pill";
    playAllBtn.appendChild(createPlayTriangleSvg());
    const playAllLabel = document.createElement("span");
    playAllLabel.textContent = "Play All";
    playAllBtn.appendChild(playAllLabel);
    playAllBtn.disabled = tracks.length === 0;
    playAllBtn.addEventListener("click", () => {
      if (tracks.length > 0) {
        queue = [...tracks];
        loadAndPlayTrack(queue[0], 0);
      }
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = `btn-secondary-pill btn-save-playlist playlist-banner-save-btn${saved ? " is-saved" : ""}`;
    saveBtn.setAttribute("aria-pressed", String(saved));
    saveBtn.appendChild(createBookmarkSvg());
    const saveLabel = document.createElement("span");
    saveLabel.textContent = saved ? "Saved" : "Save Playlist";
    saveBtn.appendChild(saveLabel);
    saveBtn.addEventListener("click", () => {
      toggleSavePlaylist({
        ...playlist,
        track_count: tracks.length || playlist.track_count || 15,
      });
    });

    actions.append(backBtn, playAllBtn, saveBtn);
    info.append(badge, titleEl, subEl, actions);
    playlistBanner.replaceChildren(cover, info);
    playlistBanner.hidden = false;
  }

  function renderPlaylistTracklist(tracks) {
    displayedTracks = tracks;
    trackGrid.replaceChildren();
    trackGrid.hidden = true;

    if (!tracks || tracks.length === 0) {
      if (playlistTracklist) {
        playlistTracklist.replaceChildren();
        playlistTracklist.hidden = true;
      }
      showEmptyState(
        "No tracks found in playlist",
        "Try another playlist or search directly above."
      );
      return;
    }

    emptyState.hidden = true;
    const header = document.createElement("div");
    header.className = "tracklist-header";

    const hNum = document.createElement("span");
    hNum.className = "tracklist-header-num";
    hNum.textContent = "#";

    const hArt = document.createElement("span");
    hArt.setAttribute("aria-hidden", "true");

    const hTitle = document.createElement("span");
    hTitle.textContent = "Title";

    const hArtist = document.createElement("span");
    hArtist.textContent = "Artist";

    const hDur = document.createElement("span");
    hDur.className = "tracklist-header-dur";
    hDur.textContent = "Duration";

    const hActions = document.createElement("span");
    hActions.setAttribute("aria-hidden", "true");

    header.append(hNum, hArt, hTitle, hArtist, hDur, hActions);

    const rowsWrap = document.createElement("div");
    rowsWrap.className = "tracklist-rows";

    tracks.forEach((track, idx) => {
      const isCurrent = currentTrack && currentTrack.id === track.id;
      const isPlayingNow = isCurrent && !audio.paused;
      const liked = isTrackLiked(track.id);

      const row = document.createElement("div");
      row.className = "tracklist-row";
      if (isCurrent) row.classList.add("is-active");
      if (isPlayingNow) row.classList.add("is-playing");
      row.dataset.trackId = String(track.id);
      row.tabIndex = 0;

      const indexCell = document.createElement("div");
      indexCell.className = "tracklist-index-cell";
      const numEl = document.createElement("span");
      numEl.className = "tracklist-num";
      numEl.textContent = String(idx + 1);

      const eqEl = document.createElement("div");
      eqEl.className = "tracklist-eq";
      eqEl.setAttribute("aria-hidden", "true");
      for (let b = 0; b < 4; b += 1) {
        const bar = document.createElement("span");
        bar.className = "eq-bar";
        eqEl.appendChild(bar);
      }
      indexCell.append(numEl, eqEl);

      const cover = document.createElement("img");
      cover.className = "tracklist-cover";
      cover.src = sanitizeUrl(track.cover_url);
      cover.alt = track.title;
      cover.loading = "lazy";
      cover.addEventListener("error", () => {
        if (cover.src !== `${window.location.origin}/favicon.ico`) {
          cover.src = "/favicon.ico";
        }
      });

      const titleWrap = document.createElement("div");
      titleWrap.className = "tracklist-title-wrap";
      const titleEl = document.createElement("span");
      titleEl.className = "tracklist-title";
      titleEl.textContent = track.title;
      titleEl.title = track.title;

      const inlineArtist = document.createElement("span");
      inlineArtist.className = "tracklist-artist-inline artist-link";
      inlineArtist.textContent = track.artist;
      inlineArtist.addEventListener("click", (e) => {
        e.stopPropagation();
        openArtistProfile(track.artist);
      });
      titleWrap.append(titleEl, inlineArtist);

      const artistEl = document.createElement("span");
      artistEl.className = "tracklist-artist artist-link";
      artistEl.textContent = track.artist;
      artistEl.title = `View ${getPrimaryArtistName(track.artist)} profile`;
      artistEl.tabIndex = 0;
      artistEl.setAttribute("role", "link");
      artistEl.addEventListener("click", (e) => {
        e.stopPropagation();
        openArtistProfile(track.artist);
      });
      artistEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          openArtistProfile(track.artist);
        }
      });

      const durEl = document.createElement("span");
      durEl.className = "tracklist-duration";
      durEl.textContent = formatTime(track.duration_sec || 0);

      const actions = document.createElement("div");
      actions.className = "tracklist-actions";

      const likeBtn = document.createElement("button");
      likeBtn.type = "button";
      likeBtn.className = `card-like-btn${liked ? " is-liked" : ""}`;
      likeBtn.setAttribute("aria-label", `Like ${track.title}`);
      likeBtn.setAttribute("aria-pressed", String(liked));
      const heartSvg = createSvgElement("svg", {
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
      });
      heartSvg.appendChild(
        createSvgElement("path", {
          d: "M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z",
        })
      );
      likeBtn.appendChild(heartSvg);
      likeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleTrackLike(track);
      });

      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "tracklist-play-btn";
      playBtn.setAttribute("aria-label", `Play ${track.title}`);
      const playSvg = createSvgElement("svg", {
        class: "icon-play",
        viewBox: "0 0 24 24",
        fill: "currentColor",
        "aria-hidden": "true",
      });
      playSvg.appendChild(createSvgElement("polygon", { points: "7 4 20 12 7 20 7 4" }));
      const pauseSvg = createSvgElement("svg", {
        class: "icon-pause",
        viewBox: "0 0 24 24",
        fill: "currentColor",
        "aria-hidden": "true",
      });
      pauseSvg.appendChild(createSvgElement("rect", { x: "6", y: "4", width: "4", height: "16", rx: "1" }));
      pauseSvg.appendChild(createSvgElement("rect", { x: "14", y: "4", width: "4", height: "16", rx: "1" }));
      playBtn.append(playSvg, pauseSvg);
      playBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        handleCardPlay(track, idx, tracks);
      });

      actions.append(likeBtn, playBtn);

      row.addEventListener("click", () => handleCardPlay(track, idx, tracks));
      row.addEventListener("keydown", (e) => {
        if ((e.key === "Enter" || e.key === " ") && e.target === row) {
          e.preventDefault();
          handleCardPlay(track, idx, tracks);
        }
      });

      row.append(indexCell, cover, titleWrap, artistEl, durEl, actions);
      rowsWrap.appendChild(row);
    });

    playlistTracklist.replaceChildren(header, rowsWrap);
    playlistTracklist.hidden = false;
  }

  function renderFlatTracks(tracks, emptyHeading, emptySubtext) {
    displayedTracks = tracks;
    if (!tracks || tracks.length === 0) {
      showEmptyState(emptyHeading, emptySubtext);
      return;
    }

    emptyState.hidden = true;
    trackGrid.hidden = false;

    const fragment = document.createDocumentFragment();
    tracks.forEach((track, idx) => {
      fragment.appendChild(buildTrackCard(track, idx, tracks));
    });
    trackGrid.replaceChildren(fragment);
  }

  function syncActiveCardStates() {
    const isPlayingNow = !audio.paused;
    const items = contentArea
      ? contentArea.querySelectorAll(".track-card, .tracklist-row")
      : [];
    items.forEach((itemEl) => {
      const isActive = Boolean(currentTrack && itemEl.dataset.trackId === String(currentTrack.id));
      itemEl.classList.toggle("is-active", isActive);
      itemEl.classList.toggle("is-playing", isActive && isPlayingNow);
    });
  }

  // =========================================================================
  // Navigation, Structured Discover, Search & Playlist Detail
  // =========================================================================

  function setActiveNavTab(view) {
    activeView = view;
    const navHighlightView = view === "playlist-detail" ? previousView : view;
    navTabs.forEach((tab) => {
      const match = tab.dataset.view === navHighlightView;
      tab.classList.toggle("is-active", match);
      if (match) {
        tab.setAttribute("aria-current", "page");
      } else {
        tab.removeAttribute("aria-current");
      }
    });
    if (mobileFilterBar) {
      mobileFilterBar.hidden = view !== "discover";
    }
  }

  function setActiveCategoryPill(category) {
    activeCategory = category;
    filterPills.forEach((pill) => {
      pill.classList.toggle("is-active", pill.dataset.category === category);
    });
  }

  function getCategoryHeading(category) {
    const map = {
      all: ["Discover Music", "Curated playlists, popular hits, and latest full-length releases"],
      hindi: ["Hindi Hits", "Top Hindi playlists, chartbusters, and newest Bollywood tracks"],
      punjabi: ["Punjabi Vibes", "Curated Punjabi mixes, street anthems, and fresh drops"],
      bhojpuri: ["Bhojpuri Hits", "Trending Bhojpuri dance, folk & romantic studio tracks"],
      romantic: ["Romantic Mood", "Heartfelt love ballads & soulful melodies"],
      lofi: ["Chill & Lo-Fi", "Mellow acoustic, slowed reverb & midnight beats"],
      workout: ["Workout Energy", "High-tempo hip-hop, gym anthems & pump tracks"],
      global: ["Global Charts", "International playlists, pop icons, and new releases"],
    };
    return map[category] || map.all;
  }

  function renderDiscoverSections(data) {
    clearDynamicSlots();
    trackGrid.replaceChildren();
    trackGrid.hidden = true;
    sectionHeader.hidden = false;

    const featured = Array.isArray(data.featured_playlists) ? data.featured_playlists : [];
    const popular = Array.isArray(data.popular_songs) ? data.popular_songs : [];
    const latest = Array.isArray(data.latest_songs) ? data.latest_songs : [];

    const combinedQueue = [...popular];
    const seenIds = new Set(popular.map((t) => t.id));
    latest.forEach((t) => {
      if (!seenIds.has(t.id)) {
        combinedQueue.push(t);
        seenIds.add(t.id);
      }
    });
    displayedTracks = combinedQueue;

    if (featured.length === 0 && popular.length === 0 && latest.length === 0) {
      showEmptyState(
        "Unable to load trending tracks",
        "Please check your connection or search for a song above."
      );
      return;
    }

    const fragment = document.createDocumentFragment();
    if (featured.length > 0) {
      fragment.appendChild(
        createPlaylistSection("Curated Playlists", `${featured.length} handpicked mixes`, featured, "row")
      );
    }
    if (popular.length > 0) {
      fragment.appendChild(
        createTrackGridSection("Popular Hits", `${popular.length} full-length tracks`, popular, combinedQueue)
      );
    }
    if (latest.length > 0) {
      fragment.appendChild(
        createTrackGridSection("Latest Releases", `${latest.length} fresh tracks`, latest, combinedQueue)
      );
    }

    feedSections.replaceChildren(fragment);
    feedSections.hidden = false;
  }

  async function loadTrending(category = activeCategory) {
    setActiveCategoryPill(category);
    const [heading, subheading] = getCategoryHeading(category);
    sectionTitle.textContent = heading;
    sectionSubtitle.textContent = subheading;

    if (trendingCache.has(category)) {
      renderDiscoverSections(trendingCache.get(category));
      return;
    }

    if (trendingAbortController) {
      trendingAbortController.abort();
    }
    trendingAbortController = new AbortController();

    showSkeletons(8);

    try {
      const res = await fetch(`/api/trending?category=${encodeURIComponent(category)}`, {
        signal: trendingAbortController.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const hasContent =
        (data.popular_songs && data.popular_songs.length > 0) ||
        (data.latest_songs && data.latest_songs.length > 0);
      if (hasContent) {
        trendingCache.set(category, data);
      }
      if (activeView === "discover" && activeCategory === category) {
        renderDiscoverSections(data);
      }
    } catch (err) {
      if (err.name === "AbortError") return;
      if (activeView === "discover" && activeCategory === category) {
        showEmptyState(
          "Could not reach music catalog",
          "Please check your network connection and try again."
        );
      }
    }
  }

  function renderSearchResults(cleanQuery, data) {
    clearDynamicSlots();
    trackGrid.replaceChildren();
    trackGrid.hidden = true;
    sectionHeader.hidden = false;

    const profile = data.artist_profile || null;
    const playlists = Array.isArray(data.playlists) ? data.playlists : [];
    const songs = Array.isArray(data.songs) ? data.songs : Array.isArray(data.tracks) ? data.tracks : [];
    displayedTracks = songs;

    if (!profile && songs.length === 0) {
      showEmptyState(
        `No results for "${cleanQuery}"`,
        "Try checking the spelling or searching for a different artist or song."
      );
      return;
    }

    renderArtistHero(profile, songs);

    const fragment = document.createDocumentFragment();
    if (playlists.length > 0) {
      fragment.appendChild(
        createPlaylistSection(
          profile ? "Artist Playlists" : "Matching Playlists",
          `${playlists.length} curated mixes`,
          playlists,
          "row"
        )
      );
    }
    if (songs.length > 0) {
      fragment.appendChild(
        createTrackGridSection("Popular & Latest Songs", `${songs.length} full-length tracks`, songs, songs)
      );
    }

    feedSections.replaceChildren(fragment);
    feedSections.hidden = false;
  }

  async function performSearch(query) {
    const clean = query.trim();
    if (!clean) {
      clearDynamicSlots();
      sectionHeader.hidden = false;
      sectionTitle.textContent = "Search Beatify";
      sectionSubtitle.textContent = "Discover artists, full-length songs, and curated playlists";
      showEmptyState(
        "Start typing to search",
        "Search for any singer (e.g. Arijit Singh, Karan Aujla), song title, or album."
      );
      return;
    }

    sectionTitle.textContent = `Search results for "${clean}"`;
    sectionSubtitle.textContent = "Artist profiles, playlists, and full-length streams";

    const cacheKey = clean.toLowerCase();
    if (searchCache.has(cacheKey)) {
      renderSearchResults(clean, searchCache.get(cacheKey));
      return;
    }

    if (searchAbortController) {
      searchAbortController.abort();
    }
    searchAbortController = new AbortController();

    showSkeletons(8);

    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(clean)}`, {
        signal: searchAbortController.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      searchCache.set(cacheKey, data);

      if (activeView === "search" && searchInput.value.trim() === clean) {
        renderSearchResults(clean, data);
      }
    } catch (err) {
      if (err.name === "AbortError") return;
      if (activeView === "search") {
        showEmptyState(
          "Search temporarily unavailable",
          "Could not fetch results right now. Please try again in a moment."
        );
      }
    }
  }

  async function openPlaylist(playlist, autoPlay = false) {
    if (!playlist || !playlist.query) return;

    if (activeView !== "playlist-detail") {
      previousView = activeView;
    }
    setActiveNavTab("playlist-detail");

    sectionHeader.hidden = true;
    showSkeletons(8);
    sectionHeader.hidden = true;

    const cacheKey = `${playlist.query.toLowerCase()}::${playlist.title}`;
    if (playlistCache.has(cacheKey)) {
      const cached = playlistCache.get(cacheKey);
      const tracks = cached.tracks || [];
      renderPlaylistBanner(
        { ...playlist, cover_url: playlist.cover_url || cached.cover_url },
        tracks
      );
      renderPlaylistTracklist(tracks);
      if (autoPlay && tracks.length > 0) {
        queue = [...tracks];
        loadAndPlayTrack(queue[0], 0);
      }
      return;
    }

    if (playlistAbortController) {
      playlistAbortController.abort();
    }
    playlistAbortController = new AbortController();

    try {
      const url = `/api/playlist?query=${encodeURIComponent(playlist.query)}&title=${encodeURIComponent(playlist.title)}`;
      const res = await fetch(url, { signal: playlistAbortController.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const tracks = Array.isArray(data.tracks) ? data.tracks : [];
      playlistCache.set(cacheKey, data);

      if (activeView === "playlist-detail") {
        renderPlaylistBanner(
          { ...playlist, cover_url: playlist.cover_url || data.cover_url },
          tracks
        );
        renderPlaylistTracklist(tracks);
        if (autoPlay && tracks.length > 0) {
          queue = [...tracks];
          loadAndPlayTrack(queue[0], 0);
        }
      }
    } catch (err) {
      if (err.name === "AbortError") return;
      if (activeView === "playlist-detail") {
        trackGrid.replaceChildren();
        trackGrid.hidden = true;
        renderPlaylistBanner(playlist, []);
        showEmptyState(
          "Could not load playlist",
          "Please check your connection and try again."
        );
      }
    }
  }

  function renderLikedView() {
    clearDynamicSlots();
    sectionHeader.hidden = false;
    sectionTitle.textContent = "Liked Songs";
    sectionSubtitle.textContent =
      likedTracks.length === 1
        ? "1 saved favorite ready to play anytime"
        : `${likedTracks.length} saved favorites ready to play anytime`;

    renderFlatTracks(
      likedTracks,
      "No liked songs yet",
      "Tap the heart icon on any track or in the player bar to save your favorites here."
    );
  }

  function renderSavedPlaylistsView() {
    clearDynamicSlots();
    trackGrid.replaceChildren();
    trackGrid.hidden = true;
    sectionHeader.hidden = false;
    sectionTitle.textContent = "Saved Playlists";
    sectionSubtitle.textContent =
      savedPlaylists.length === 1
        ? "1 saved playlist in your collection"
        : `${savedPlaylists.length} saved playlists in your collection`;

    if (savedPlaylists.length === 0) {
      showEmptyState(
        "No saved playlists yet",
        "Bookmark any curated or artist playlist to access its full tracklist here anytime."
      );
      return;
    }

    feedSections.replaceChildren(
      createPlaylistSection("Your Library", `${savedPlaylists.length} playlists`, savedPlaylists, "grid")
    );
    feedSections.hidden = false;
  }

  function switchView(view) {
    previousView = view;
    setActiveNavTab(view);
    sectionHeader.hidden = false;

    if (view === "discover") {
      loadTrending(activeCategory);
    } else if (view === "search") {
      performSearch(searchInput.value);
      searchInput.focus();
    } else if (view === "liked") {
      renderLikedView();
    } else if (view === "playlists") {
      renderSavedPlaylistsView();
    }
  }

  function hideSuggestions() {
    if (!searchSuggestions) return;
    searchSuggestions.hidden = true;
  }

  function renderSuggestions(data) {
    if (!searchSuggestions) return;
    const artists = Array.isArray(data.artists) ? data.artists : [];
    const songs = Array.isArray(data.songs) ? data.songs : [];

    if (artists.length === 0 && songs.length === 0) {
      hideSuggestions();
      return;
    }

    const fragment = document.createDocumentFragment();

    if (artists.length > 0) {
      const group = document.createElement("div");
      group.className = "suggest-group";
      const label = document.createElement("p");
      label.className = "suggest-group-label";
      label.textContent = "Artists";
      group.appendChild(label);

      artists.forEach((artist) => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "suggest-item";
        item.setAttribute("role", "option");

        const thumb = document.createElement("img");
        thumb.className = "suggest-thumb suggest-thumb--artist";
        thumb.src = sanitizeUrl(artist.image);
        thumb.alt = artist.name;
        thumb.addEventListener("error", () => {
          if (thumb.src !== `${window.location.origin}/favicon.ico`) {
            thumb.src = "/favicon.ico";
          }
        });

        const meta = document.createElement("div");
        meta.className = "suggest-meta";
        const nameEl = document.createElement("span");
        nameEl.className = "suggest-title";
        nameEl.textContent = artist.name;
        const subEl = document.createElement("span");
        subEl.className = "suggest-sub";
        subEl.textContent = artist.followers_label || "Verified Singer";
        meta.append(nameEl, subEl);

        const pill = document.createElement("span");
        pill.className = "suggest-pill";
        pill.textContent = "Artist";

        item.append(thumb, meta, pill);
        item.addEventListener("click", () => {
          const targetQuery = artist.query || artist.name;
          searchInput.value = targetQuery;
          searchClearBtn.hidden = false;
          hideSuggestions();
          clearTimeout(searchDebounceTimer);
          previousView = "search";
          setActiveNavTab("search");
          performSearch(targetQuery);
        });
        group.appendChild(item);
      });
      fragment.appendChild(group);
    }

    if (songs.length > 0) {
      const group = document.createElement("div");
      group.className = "suggest-group";
      const label = document.createElement("p");
      label.className = "suggest-group-label";
      label.textContent = "Songs";
      group.appendChild(label);

      songs.forEach((song, idx) => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "suggest-item";
        item.setAttribute("role", "option");

        const thumb = document.createElement("img");
        thumb.className = "suggest-thumb suggest-thumb--song";
        thumb.src = sanitizeUrl(song.cover_url);
        thumb.alt = song.title;
        thumb.addEventListener("error", () => {
          if (thumb.src !== `${window.location.origin}/favicon.ico`) {
            thumb.src = "/favicon.ico";
          }
        });

        const meta = document.createElement("div");
        meta.className = "suggest-meta";
        const titleEl = document.createElement("span");
        titleEl.className = "suggest-title";
        titleEl.textContent = song.title;
        const artistEl = document.createElement("span");
        artistEl.className = "suggest-sub";
        artistEl.textContent = song.artist;
        meta.append(titleEl, artistEl);

        const durEl = document.createElement("span");
        durEl.className = "suggest-duration";
        durEl.textContent = formatTime(song.duration_sec || 0);

        item.append(thumb, meta, durEl);
        item.addEventListener("click", () => {
          hideSuggestions();
          queue = [...songs];
          loadAndPlayTrack(song, idx);
        });
        group.appendChild(item);
      });
      fragment.appendChild(group);
    }

    searchSuggestions.replaceChildren(fragment);
    searchSuggestions.hidden = false;
  }

  async function fetchSuggestions(query) {
    const clean = query.trim();
    if (clean.length < 2) {
      hideSuggestions();
      return;
    }

    const cacheKey = clean.toLowerCase();
    if (suggestCache.has(cacheKey)) {
      renderSuggestions(suggestCache.get(cacheKey));
      return;
    }

    if (suggestAbortController) {
      suggestAbortController.abort();
    }
    suggestAbortController = new AbortController();

    try {
      const res = await fetch(`/api/suggest?q=${encodeURIComponent(clean)}`, {
        signal: suggestAbortController.signal,
      });
      if (!res.ok) return;
      const data = await res.json();
      suggestCache.set(cacheKey, data);
      if (searchInput.value.trim().toLowerCase() === cacheKey && document.activeElement === searchInput) {
        renderSuggestions(data);
      }
    } catch (err) {
      if (err.name === "AbortError") return;
      hideSuggestions();
    }
  }

  function initNavigationAndSearch() {
    navTabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        hideSuggestions();
        const view = tab.dataset.view;
        if (view) switchView(view);
      });
    });

    filterPills.forEach((pill) => {
      pill.addEventListener("click", () => {
        hideSuggestions();
        const category = pill.dataset.category || "all";
        previousView = "discover";
        setActiveNavTab("discover");
        loadTrending(category);
      });
    });

    searchInput?.addEventListener("input", () => {
      const value = searchInput.value;
      const trimmed = value.trim();
      searchClearBtn.hidden = value.length === 0;

      clearTimeout(searchDebounceTimer);
      clearTimeout(suggestDebounceTimer);
      if (searchAbortController) {
        searchAbortController.abort();
      }
      if (suggestAbortController) {
        suggestAbortController.abort();
      }

      if (trimmed.length >= 2) {
        suggestDebounceTimer = setTimeout(() => {
          fetchSuggestions(trimmed);
        }, SUGGEST_DEBOUNCE_MS);
      } else {
        hideSuggestions();
      }

      if (trimmed.length > 0 && activeView !== "search") {
        previousView = "search";
        setActiveNavTab("search");
      }

      searchDebounceTimer = setTimeout(() => {
        if (activeView === "search" || trimmed.length > 0) {
          previousView = "search";
          setActiveNavTab("search");
          performSearch(trimmed);
        }
      }, SEARCH_DEBOUNCE_MS);
    });

    searchInput?.addEventListener("focus", () => {
      const trimmed = searchInput.value.trim();
      if (trimmed.length >= 2) {
        const cached = suggestCache.get(trimmed.toLowerCase());
        if (cached) {
          renderSuggestions(cached);
        } else {
          fetchSuggestions(trimmed);
        }
      }
    });

    searchInput?.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        hideSuggestions();
      } else if (e.key === "Enter") {
        const trimmed = searchInput.value.trim();
        hideSuggestions();
        clearTimeout(searchDebounceTimer);
        if (trimmed) {
          previousView = "search";
          setActiveNavTab("search");
          performSearch(trimmed);
        }
      }
    });

    document.addEventListener("click", (e) => {
      if (searchBox && !searchBox.contains(e.target)) {
        hideSuggestions();
      }
    });

    searchClearBtn?.addEventListener("click", () => {
      clearTimeout(searchDebounceTimer);
      clearTimeout(suggestDebounceTimer);
      if (searchAbortController) {
        searchAbortController.abort();
      }
      if (suggestAbortController) {
        suggestAbortController.abort();
      }
      searchInput.value = "";
      searchClearBtn.hidden = true;
      hideSuggestions();
      searchInput.focus();
      if (activeView === "search") {
        performSearch("");
      }
    });
  }

  // =========================================================================
  // Audio Engine, Queue, Preload & Player Controls
  // =========================================================================

  function updateTitleMarquee() {
    if (!playerTitle || !playerTitleMask) return;
    playerTitle.classList.remove("is-scrolling");
    requestAnimationFrame(() => {
      if (playerTitle.scrollWidth > playerTitleMask.clientWidth + 4) {
        playerTitle.classList.add("is-scrolling");
      }
    });
  }

  function updatePlayStateUI() {
    const playing = !audio.paused && Boolean(audio.src);
    playerBar.classList.toggle("is-playing", playing);
    btnPlay.setAttribute("aria-label", playing ? "Pause" : "Play");
    if (fullscreenPlayer) {
      fullscreenPlayer.classList.toggle("is-playing", playing);
    }
    if (fsPlayBtn) {
      fsPlayBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
    }
    syncActiveCardStates();
  }

  function resetPreload() {
    preloadedForTrackId = null;
    queuedShuffleNextIndex = null;
    if (preloadAudio.getAttribute("src")) {
      preloadAudio.removeAttribute("src");
      preloadAudio.load();
    }
  }

  function pickShuffleNextIndex() {
    if (queue.length === 0) return -1;
    let nextIdx = Math.floor(Math.random() * queue.length);
    if (queue.length > 1 && nextIdx === currentIndex) {
      nextIdx = (currentIndex + 1) % queue.length;
    }
    return nextIdx;
  }

  function resolveNextIndex(autoAdvance = false) {
    if (queue.length === 0) return -1;
    const repeatMode = REPEAT_MODES[repeatIndex];

    if (autoAdvance && repeatMode === "one") {
      return currentIndex;
    }

    if (isShuffle) {
      if (
        queuedShuffleNextIndex === null ||
        queuedShuffleNextIndex < 0 ||
        queuedShuffleNextIndex >= queue.length ||
        (queue.length > 1 && queuedShuffleNextIndex === currentIndex)
      ) {
        queuedShuffleNextIndex = pickShuffleNextIndex();
      }
      return queuedShuffleNextIndex;
    }

    const nextIdx = currentIndex + 1;
    if (nextIdx >= queue.length) {
      if (autoAdvance && repeatMode === "off") {
        return -1;
      }
      return 0;
    }
    return nextIdx;
  }

  async function resolvePlayableUrl(track, signal) {
    if (!track) return "";

    if (resolvedStreamCache.has(track.id)) {
      return resolvedStreamCache.get(track.id);
    }

    const raw = String(track.stream_url || "").trim();
    if (raw.startsWith("/api/stream?")) {
      try {
        const parsed = new URL(raw, window.location.origin);
        const direct = sanitizeUrl(parsed.searchParams.get("url") || "", "");
        if (direct) {
          resolvedStreamCache.set(track.id, direct);
          return direct;
        }
      } catch {
        // Fall through to /api/play resolution.
      }
    }

    if (!raw || raw.startsWith("/api/play")) {
      const playEndpoint = buildPlayEndpointUrl(track);
      const res = await fetch(playEndpoint, { signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      const directUrl = sanitizeUrl(data?.stream_url || "", "");
      if (!directUrl) {
        throw new Error("Empty stream_url");
      }
      resolvedStreamCache.set(track.id, directUrl);
      track.stream_url = directUrl;
      track.is_preview = Boolean(data?.is_preview);
      return directUrl;
    }

    const sanitized = sanitizeUrl(raw, "");
    if (sanitized) {
      resolvedStreamCache.set(track.id, sanitized);
    }
    return sanitized;
  }

  async function preloadNextTrack() {
    if (!currentTrack || queue.length === 0) return;
    if (preloadedForTrackId === currentTrack.id) return;

    preloadedForTrackId = currentTrack.id;
    const repeatMode = REPEAT_MODES[repeatIndex];
    if (repeatMode === "one") return;

    const nextIdx = resolveNextIndex(true);
    if (nextIdx < 0 || nextIdx === currentIndex) return;

    const nextTrack = queue[nextIdx];
    try {
      const nextUrl = await resolvePlayableUrl(nextTrack);
      if (!nextUrl || currentTrack?.id !== preloadedForTrackId) return;
      preloadAudio.src = nextUrl;
      preloadAudio.load();
    } catch {
      // Ignore silent preload failures.
    }
  }

  function handleTrackResolutionFailure(failedTrackId) {
    if (currentTrack?.id !== failedTrackId) return;
    showToast("Exact audio unavailable — skipping...");
    updatePlayStateUI();
    if (queue.length > 1 && consecutiveSkipCount < Math.min(queue.length, 5)) {
      playNext(true, true);
    } else {
      consecutiveSkipCount = 0;
    }
  }

  async function loadAndPlayTrack(track, indexInQueue) {
    if (!track) return;

    if (playAbortController) {
      playAbortController.abort();
    }
    playAbortController = new AbortController();

    resetPreload();
    currentTrack = track;
    currentIndex = indexInQueue;

    const coverSrc = sanitizeUrl(track.cover_url);
    playerCover.src = coverSrc;
    playerCover.alt = `${track.title} artwork`;
    playerTitle.textContent = track.title;
    playerArtist.textContent = track.artist;
    playerArtist.disabled = false;
    playerArtist.title = `View ${getPrimaryArtistName(track.artist)} profile`;

    if (fsCover) {
      fsCover.src = coverSrc;
      fsCover.alt = `${track.title} artwork`;
    }
    if (fsTitle) fsTitle.textContent = track.title;
    if (fsArtist) {
      fsArtist.textContent = track.artist;
      fsArtist.disabled = false;
      fsArtist.title = `View ${getPrimaryArtistName(track.artist)} profile`;
    }

    updateTitleMarquee();
    syncPlayerLikeButton();

    document.title = `${track.title} — Beatify`;

    const totalFormatted = formatTime(track.duration_sec || 0);
    seekBar.value = "0";
    updateSliderVisual(seekBar, 0);
    timeCurrent.textContent = "0:00";
    timeTotal.textContent = totalFormatted;

    if (fsSeekBar) {
      fsSeekBar.value = "0";
      updateSliderVisual(fsSeekBar, 0);
    }
    if (fsTimeCurrent) fsTimeCurrent.textContent = "0:00";
    if (fsTimeTotal) fsTimeTotal.textContent = totalFormatted;

    // Fast synchronous path when direct CDN URL is already available (preserves iOS/mobile autoplay).
    const rawUrl = String(track.stream_url || "").trim();
    if (rawUrl && !rawUrl.startsWith("/api/play")) {
      let directUrl = "";
      if (rawUrl.startsWith("/api/stream?")) {
        try {
          const parsed = new URL(rawUrl, window.location.origin);
          directUrl = sanitizeUrl(parsed.searchParams.get("url") || "", "");
        } catch {
          directUrl = "";
        }
      } else {
        directUrl = sanitizeUrl(rawUrl, "");
      }
      if (directUrl) {
        resolvedStreamCache.set(track.id, directUrl);
        audio.src = directUrl;
        audio.play().catch(() => {
          updatePlayStateUI();
        });
        updatePlayStateUI();
        return;
      }
    }

    try {
      audio.pause();
      const resolvedUrl = await resolvePlayableUrl(track, playAbortController.signal);
      if (!resolvedUrl || currentTrack?.id !== track.id) return;
      audio.src = resolvedUrl;
      audio.play().catch(() => {
        updatePlayStateUI();
      });
      updatePlayStateUI();
    } catch (err) {
      if (err?.name === "AbortError") return;
      handleTrackResolutionFailure(track.id);
    }
  }

  function handleCardPlay(track, index, queueContext = displayedTracks) {
    if (currentTrack && currentTrack.id === track.id) {
      togglePlayPause();
      return;
    }
    consecutiveSkipCount = 0;
    const sourceList = Array.isArray(queueContext) && queueContext.length > 0 ? queueContext : displayedTracks;
    queue = [...sourceList];
    const resolvedIndex = queue.findIndex((t) => t.id === track.id);
    loadAndPlayTrack(track, resolvedIndex >= 0 ? resolvedIndex : index);
  }

  function togglePlayPause() {
    if (!currentTrack) {
      if (displayedTracks.length > 0) {
        consecutiveSkipCount = 0;
        queue = [...displayedTracks];
        loadAndPlayTrack(queue[0], 0);
      }
      return;
    }
    if (audio.paused) {
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }

  function playNext(autoAdvance = false, fromError = false) {
    if (queue.length === 0) return;
    if (fromError) {
      consecutiveSkipCount += 1;
    } else {
      consecutiveSkipCount = 0;
    }
    const repeatMode = REPEAT_MODES[repeatIndex];

    if (autoAdvance && repeatMode === "one" && !fromError) {
      audio.currentTime = 0;
      audio.play().catch(() => {});
      return;
    }

    const nextIdx = resolveNextIndex(autoAdvance);
    if (nextIdx < 0) {
      audio.pause();
      audio.currentTime = 0;
      updatePlayStateUI();
      return;
    }

    loadAndPlayTrack(queue[nextIdx], nextIdx);
  }

  function playPrev() {
    if (queue.length === 0) return;
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    const prevIdx = currentIndex <= 0 ? queue.length - 1 : currentIndex - 1;
    loadAndPlayTrack(queue[prevIdx], prevIdx);
  }

  function updateShuffleButtonUI() {
    [btnShuffle, fsShuffleBtn].forEach((btn) => {
      if (!btn) return;
      btn.classList.toggle("is-active", isShuffle);
      btn.setAttribute("aria-pressed", String(isShuffle));
    });
  }

  function updateRepeatButtonUI() {
    const mode = REPEAT_MODES[repeatIndex];
    const isActive = mode !== "off";
    const labels = {
      off: "Repeat: Off",
      all: "Repeat: All",
      one: "Repeat: One",
    };

    [btnRepeat, fsRepeatBtn].forEach((btn) => {
      if (!btn) return;
      btn.classList.toggle("is-active", isActive);
      btn.dataset.repeat = mode;
      btn.setAttribute("aria-pressed", String(isActive));
      btn.title = labels[mode];
      btn.setAttribute("aria-label", labels[mode]);

      const svg = btn.querySelector("svg");
      if (!svg) return;
      let oneBadge = svg.querySelector(".repeat-one-mark");
      if (mode === "one") {
        if (!oneBadge) {
          oneBadge = createSvgElement("text", {
            class: "repeat-one-mark",
            x: "12",
            y: "15",
            "text-anchor": "middle",
            "font-size": "8.5",
            "font-weight": "800",
            fill: "currentColor",
            stroke: "none",
          });
          oneBadge.textContent = "1";
          svg.appendChild(oneBadge);
        }
      } else if (oneBadge) {
        oneBadge.remove();
      }
    });
  }

  function updateVolumeUI() {
    const volPercent = Math.round((audio.muted ? 0 : audio.volume) * 100);
    volumeBar.value = String(volPercent);
    updateSliderVisual(volumeBar, volPercent);
    const mutedState = audio.muted || audio.volume === 0;
    volumeWrap?.classList.toggle("is-muted", mutedState);
    btnMute?.setAttribute("aria-pressed", String(mutedState));
  }

  function initVolume() {
    const savedVol = Number.parseFloat(safeStorageGet(VOLUME_STORAGE_KEY, "0.8"));
    const validVol = Number.isFinite(savedVol) ? Math.max(0, Math.min(1, savedVol)) : 0.8;
    const savedMuted = safeStorageGet(MUTED_STORAGE_KEY, "false") === "true";

    audio.volume = validVol;
    audio.muted = savedMuted;
    updateVolumeUI();

    volumeBar?.addEventListener("input", () => {
      const value = Number(volumeBar.value) / 100;
      audio.volume = Math.max(0, Math.min(1, value));
      audio.muted = audio.volume === 0;
      safeStorageSet(VOLUME_STORAGE_KEY, String(audio.volume));
      safeStorageSet(MUTED_STORAGE_KEY, String(audio.muted));
      updateVolumeUI();
    });

    btnMute?.addEventListener("click", toggleMute);
  }

  function toggleMute() {
    if (audio.muted || audio.volume === 0) {
      audio.muted = false;
      if (audio.volume === 0) {
        audio.volume = 0.8;
        safeStorageSet(VOLUME_STORAGE_KEY, "0.8");
      }
    } else {
      audio.muted = true;
    }
    safeStorageSet(MUTED_STORAGE_KEY, String(audio.muted));
    updateVolumeUI();
  }

  function handleToggleShuffle() {
    isShuffle = !isShuffle;
    updateShuffleButtonUI();
    resetPreload();
  }

  function handleCycleRepeat() {
    repeatIndex = (repeatIndex + 1) % REPEAT_MODES.length;
    updateRepeatButtonUI();
    resetPreload();
  }

  function attachSeekHandlers(slider) {
    if (!slider) return;
    slider.addEventListener("input", () => {
      isSeeking = true;
      const pct = Number(slider.value);
      [seekBar, fsSeekBar].forEach((el) => {
        if (!el) return;
        el.value = String(pct);
        updateSliderVisual(el, pct);
      });
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      if (dur > 0) {
        const formatted = formatTime((pct / 100) * dur);
        timeCurrent.textContent = formatted;
        if (fsTimeCurrent) fsTimeCurrent.textContent = formatted;
      }
    });

    slider.addEventListener("change", () => {
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      if (dur > 0) {
        audio.currentTime = (Number(slider.value) / 100) * dur;
      }
      isSeeking = false;
    });
  }

  function initPlayerEvents() {
    [playerCover, fsCover].forEach((imgEl) => {
      imgEl?.addEventListener("error", () => {
        if (imgEl.src !== `${window.location.origin}/favicon.ico`) {
          imgEl.src = "/favicon.ico";
        }
      });
    });

    // Full-screen Now Playing triggers
    playerCoverTrigger?.addEventListener("click", openFullscreenPlayer);
    playerCoverTrigger?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openFullscreenPlayer();
      }
    });
    playerTitle?.addEventListener("click", openFullscreenPlayer);
    playerTitle?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openFullscreenPlayer();
      }
    });
    closeFullscreenBtn?.addEventListener("click", closeFullscreenPlayer);

    // Clickable Artist Links on Mini-Player & Full-Screen Player
    playerArtist?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (currentTrack) openArtistProfile(currentTrack.artist);
    });
    fsArtist?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (currentTrack) openArtistProfile(currentTrack.artist);
    });

    [playerLikeBtn, fsLikeBtn].forEach((btn) => {
      btn?.addEventListener("click", () => {
        if (currentTrack) toggleTrackLike(currentTrack);
      });
    });

    [btnPlay, fsPlayBtn].forEach((btn) => btn?.addEventListener("click", togglePlayPause));
    [btnPrev, fsPrevBtn].forEach((btn) => btn?.addEventListener("click", playPrev));
    [btnNext, fsNextBtn].forEach((btn) => btn?.addEventListener("click", () => playNext(false)));
    [btnShuffle, fsShuffleBtn].forEach((btn) => btn?.addEventListener("click", handleToggleShuffle));
    [btnRepeat, fsRepeatBtn].forEach((btn) => btn?.addEventListener("click", handleCycleRepeat));

    attachSeekHandlers(seekBar);
    attachSeekHandlers(fsSeekBar);

    audio.addEventListener("play", () => {
      consecutiveSkipCount = 0;
      updatePlayStateUI();
    });
    audio.addEventListener("pause", updatePlayStateUI);
    audio.addEventListener("error", () => {
      if (currentTrack && audio.getAttribute("src")) {
        handleTrackResolutionFailure(currentTrack.id);
      }
    });

    audio.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        const totalFormatted = formatTime(audio.duration);
        timeTotal.textContent = totalFormatted;
        if (fsTimeTotal) fsTimeTotal.textContent = totalFormatted;
      }
    });

    audio.addEventListener("timeupdate", () => {
      if (isSeeking) return;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      const curFormatted = formatTime(audio.currentTime);
      timeCurrent.textContent = curFormatted;
      if (fsTimeCurrent) fsTimeCurrent.textContent = curFormatted;

      if (dur > 0) {
        const pct = (audio.currentTime / dur) * 100;
        const pctStr = pct.toFixed(2);
        seekBar.value = pctStr;
        updateSliderVisual(seekBar, pct);
        if (fsSeekBar) {
          fsSeekBar.value = pctStr;
          updateSliderVisual(fsSeekBar, pct);
        }
        if (pct >= 50) {
          preloadNextTrack();
        }
      }
    });

    audio.addEventListener("ended", () => {
      playNext(true);
    });

    window.addEventListener("resize", updateTitleMarquee);
  }

  // =========================================================================
  // Keyboard Shortcuts
  // =========================================================================

  function initKeyboardShortcuts() {
    document.addEventListener("keydown", (e) => {
      const target = e.target;
      const tag = target?.tagName;
      const isTextInput =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        Boolean(target?.isContentEditable);

      if (e.key === "Escape" && fullscreenPlayer && !fullscreenPlayer.hidden) {
        closeFullscreenPlayer();
        return;
      }

      if (e.code === "Space") {
        if (isTextInput || tag === "BUTTON") return;
        e.preventDefault();
        togglePlayPause();
        return;
      }

      if (isTextInput) return;

      if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
        if (!audio.src || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
        e.preventDefault();
        const delta = e.code === "ArrowRight" ? 5 : -5;
        audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + delta));
        return;
      }

      if (e.key.toLowerCase() === "m" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggleMute();
      }
    });
  }

  // =========================================================================
  // Bootstrap
  // =========================================================================

  function init() {
    initTheme();
    updateLikedBadge();
    updatePlaylistsBadge();
    updateShuffleButtonUI();
    updateRepeatButtonUI();
    initVolume();
    initNavigationAndSearch();
    initPlayerEvents();
    initKeyboardShortcuts();
    loadTrending("all");
  }

  init();
})();
