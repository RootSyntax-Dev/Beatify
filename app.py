from concurrent.futures import ThreadPoolExecutor
import html
import ipaddress
import os
import re
import threading
import time
from typing import Any, Mapping
from urllib.parse import quote, urlparse

from dotenv import load_dotenv
from flask import Flask, Response, jsonify, render_template, request, stream_with_context
import requests
from requests.adapters import HTTPAdapter

load_dotenv()

_yt_dlp_module: Any = None
_yt_dlp_lock = threading.Lock()


def _get_yt_dlp() -> Any:
    """Lazy-load yt_dlp only when fallback extraction is needed to minimize worker RAM."""
    global _yt_dlp_module
    if _yt_dlp_module is None:
        with _yt_dlp_lock:
            if _yt_dlp_module is None:
                import yt_dlp as _imported_yt_dlp

                _yt_dlp_module = _imported_yt_dlp
    return _yt_dlp_module

app = Flask(__name__)

SAAVN_SONG_MIRRORS: tuple[str, ...] = (
    "https://saavn.sumit.co/api/search/songs",
    "https://saavn.dev/api/search/songs",
    "https://jiosaavn-api-privatecvc2.vercel.app/search/songs",
)
SAAVN_SONG_DETAIL_MIRRORS: tuple[str, ...] = (
    "https://saavn.sumit.co/api/songs",
    "https://saavn.dev/api/songs",
)
SAAVN_ARTIST_MIRRORS: tuple[str, ...] = (
    "https://saavn.sumit.co/api/search/artists",
    "https://saavn.dev/api/search/artists",
    "https://jiosaavn-api-privatecvc2.vercel.app/search/artists",
)
PIPED_INSTANCES: tuple[str, ...] = (
    "https://pipedapi.kavin.rocks",
    "https://pipedapi.adminforge.de",
    "https://pipedapi.nosebs.ru",
    "https://api.piped.private.coffee",
)
INVIDIOUS_INSTANCES: tuple[str, ...] = (
    "https://iv.ggtyler.dev",
    "https://invidious.nerdvpn.de",
)
ITUNES_SEARCH_URL = "https://itunes.apple.com/search"

REQUEST_TIMEOUT_SEC = 4.0
PIPED_TIMEOUT_SEC = 3.0
BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
)
MIRROR_COOLDOWN_SEC = 120
STREAM_CHUNK_SIZE = 65536
CACHE_TTL_SECONDS = 300  # 5 minutes
SUGGEST_CACHE_TTL_SECONDS = 600  # 10 minutes
STREAM_URL_CACHE_TTL_SECONDS = 1800  # 30 minutes

MIN_SONG_DURATION_SEC = 90
MAX_SONG_DURATION_SEC = 540

BLOCKED_TITLE_KEYWORDS_RE = re.compile(
    r"\b(?:jukebox|nonstop|non-stop|mashup|full\s+album|1\s*hour|audio\s+jukebox|ai\s+cover|best\s+of|karaoke|instrumental|8d\s+audio|slowed|reverb|nightcore|ringtone)\b",
    re.IGNORECASE,
)

NON_SINGER_ROLES = {"actor", "actress", "director", "producer", "screenwriter"}
SINGER_ROLES = {"singer", "artist", "rapper", "musician", "composer", "music", "vocalist"}

TRENDING_POPULAR_QUERIES: dict[str, str] = {
    "all": "arijit singh",
    "hindi": "arijit singh",
    "punjabi": "karan aujla",
    "bhojpuri": "khesari lal yadav",
    "romantic": "atif aslam",
    "lofi": "prateek kuhad",
    "workout": "sidhu moose wala",
    "global": "the weeknd",
}

TRENDING_LATEST_QUERIES: dict[str, str] = {
    "all": "diljit dosanjh",
    "hindi": "shreya ghoshal",
    "punjabi": "ap dhillon",
    "bhojpuri": "pawan singh",
    "romantic": "jubin nautiyal",
    "lofi": "anuv jain",
    "workout": "divine rapper",
    "global": "dua lipa",
}

CURATED_PLAYLISTS: dict[str, list[dict[str, str]]] = {
    "all": [
        {
            "id": "pl-top-hindi",
            "title": "Top Hindi Hits",
            "subtitle": "Chart-topping Bollywood & Hindi studio tracks",
            "query": "Arijit Singh Pritam",
        },
        {
            "id": "pl-punjabi-fire",
            "title": "Punjabi Fire",
            "subtitle": "High-energy Punjabi bangers & anthems",
            "query": "Diljit Dosanjh",
        },
        {
            "id": "pl-arijit-essentials",
            "title": "Arijit Singh Essentials",
            "subtitle": "Soulful classics & romantic hits",
            "query": "Arijit Singh",
        },
        {
            "id": "pl-karan-aujla",
            "title": "Karan Aujla Essentials",
            "subtitle": "Signature hooks & top Punjabi tracks",
            "query": "Karan Aujla",
        },
        {
            "id": "pl-bhojpuri-beats",
            "title": "Bhojpuri Dhamaka",
            "subtitle": "Trending Bhojpuri dance & folk hits",
            "query": "Khesari Lal Yadav",
        },
        {
            "id": "pl-late-night-lofi",
            "title": "Late Night Lo-Fi",
            "subtitle": "Chill beats & mellow midnight vibes",
            "query": "Anuv Jain",
        },
        {
            "id": "pl-global-top-50",
            "title": "Global Top 50",
            "subtitle": "Biggest international pop & R&B hits",
            "query": "The Weeknd",
        },
    ],
    "hindi": [
        {
            "id": "pl-hindi-top",
            "title": "Top Hindi Hits",
            "subtitle": "Most-streamed Hindi tracks right now",
            "query": "Arijit Singh",
        },
        {
            "id": "pl-pritam-melodies",
            "title": "Pritam Melodies",
            "subtitle": "Timeless soundtracks & modern classics",
            "query": "Pritam",
        },
        {
            "id": "pl-shreya-classics",
            "title": "Shreya Ghoshal Classics",
            "subtitle": "Enchanting vocals & evergreen duets",
            "query": "Shreya Ghoshal",
        },
        {
            "id": "pl-king-hits",
            "title": "King Studio Hits",
            "subtitle": "Champagne Talk & chart favorites",
            "query": "King singer",
        },
        {
            "id": "pl-vishal-shekhar",
            "title": "Vishal-Shekhar Hits",
            "subtitle": "Energetic Bollywood anthems",
            "query": "Vishal Dadlani",
        },
        {
            "id": "pl-armaan-malik",
            "title": "Armaan Malik Mix",
            "subtitle": "Smooth Hindi pop & acoustic ballads",
            "query": "Armaan Malik",
        },
    ],
    "punjabi": [
        {
            "id": "pl-punjabi-fire",
            "title": "Punjabi Fire",
            "subtitle": "Non-stop Punjabi chart-toppers",
            "query": "Karan Aujla",
        },
        {
            "id": "pl-diljit-essentials",
            "title": "Diljit Dosanjh Essentials",
            "subtitle": "Iconic grooves & stadium anthems",
            "query": "Diljit Dosanjh",
        },
        {
            "id": "pl-ap-dhillon",
            "title": "AP Dhillon Afterhours",
            "subtitle": "Synth-soaked Punjabi R&B vibes",
            "query": "AP Dhillon",
        },
        {
            "id": "pl-shubh-top",
            "title": "Shubh Top Tracks",
            "subtitle": "Heavy bass & viral Punjabi hits",
            "query": "Shubh",
        },
        {
            "id": "pl-punjabi-drive",
            "title": "Sidhu Moose Wala Drive",
            "subtitle": "Cruising beats & iconic bars",
            "query": "Sidhu Moose Wala",
        },
        {
            "id": "pl-guru-randhawa",
            "title": "Guru Randhawa Party",
            "subtitle": "Upbeat Punjabi pop & dance hits",
            "query": "Guru Randhawa",
        },
    ],
    "bhojpuri": [
        {
            "id": "pl-khesari-hits",
            "title": "Khesari Lal Yadav Hits",
            "subtitle": "Most popular tracks by Khesari Lal Yadav",
            "query": "Khesari Lal Yadav",
        },
        {
            "id": "pl-pawan-singh",
            "title": "Pawan Singh Essentials",
            "subtitle": "Power-packed Bhojpuri anthems",
            "query": "Pawan Singh",
        },
        {
            "id": "pl-shilpi-raj",
            "title": "Shilpi Raj Favorites",
            "subtitle": "Trending duets & melodious hits",
            "query": "Shilpi Raj",
        },
        {
            "id": "pl-neelkamal-mix",
            "title": "Neelkamal Singh Mix",
            "subtitle": "Fresh Bhojpuri chartbusters",
            "query": "Neelkamal Singh",
        },
        {
            "id": "pl-ritesh-pandey",
            "title": "Ritesh Pandey Hits",
            "subtitle": "Viral Bhojpuri party tracks",
            "query": "Ritesh Pandey",
        },
        {
            "id": "pl-arvind-akela",
            "title": "Arvind Akela Kallu",
            "subtitle": "Popular Bhojpuri folk & pop",
            "query": "Arvind Akela Kallu",
        },
    ],
    "romantic": [
        {
            "id": "pl-arijit-love",
            "title": "Arijit Romantic Essentials",
            "subtitle": "Heartfelt ballads by Arijit Singh",
            "query": "Arijit Singh",
        },
        {
            "id": "pl-atif-love",
            "title": "Atif Aslam Melodies",
            "subtitle": "Soulful classics & unplugged favorites",
            "query": "Atif Aslam",
        },
        {
            "id": "pl-jubin-love",
            "title": "Jubin Nautiyal Love",
            "subtitle": "Modern romantic chart-toppers",
            "query": "Jubin Nautiyal",
        },
        {
            "id": "pl-darshan-raval",
            "title": "Darshan Raval Romance",
            "subtitle": "Warm pop ballads & soft melodies",
            "query": "Darshan Raval",
        },
        {
            "id": "pl-shreya-love",
            "title": "Shreya Ghoshal Love",
            "subtitle": "Evergreen romantic duets",
            "query": "Shreya Ghoshal",
        },
        {
            "id": "pl-global-love",
            "title": "Global Love Ballads",
            "subtitle": "Ed Sheeran & timeless acoustic love",
            "query": "Ed Sheeran",
        },
    ],
    "lofi": [
        {
            "id": "pl-anuv-jain-chill",
            "title": "Anuv Jain Essentials",
            "subtitle": "Warm indie-folk storytelling",
            "query": "Anuv Jain",
        },
        {
            "id": "pl-acoustic-unplugged",
            "title": "Prateek Kuhad Acoustic",
            "subtitle": "Stripped-down Indian indie & acoustic",
            "query": "Prateek Kuhad",
        },
        {
            "id": "pl-midnight-drive",
            "title": "Midnight Drive",
            "subtitle": "Dreamy synth & chill R&B grooves",
            "query": "AP Dhillon",
        },
        {
            "id": "pl-hindi-lofi",
            "title": "Hindi Lo-Fi Chill",
            "subtitle": "Mellow acoustic & slowed midnight tracks",
            "query": "hindi lofi",
        },
        {
            "id": "pl-ambient-study",
            "title": "Deep Focus Beats",
            "subtitle": "Relaxed instrumental & lo-fi rhythms",
            "query": "lofi chill beats",
        },
        {
            "id": "pl-weeknd-afterhours",
            "title": "Late Night R&B",
            "subtitle": "Atmospheric night-time vibes",
            "query": "The Weeknd",
        },
    ],
    "workout": [
        {
            "id": "pl-sidhu-workout",
            "title": "Sidhu Moose Wala Power",
            "subtitle": "Unstoppable energy & hard-hitting beats",
            "query": "Sidhu Moose Wala",
        },
        {
            "id": "pl-desi-hiphop",
            "title": "Desi Hip-Hop Power",
            "subtitle": "DIVINE, Raftaar & Kr$na bangers",
            "query": "DIVINE",
        },
        {
            "id": "pl-gym-beast",
            "title": "Karan Aujla Gym Mix",
            "subtitle": "Heavy bass & adrenaline-fueled tracks",
            "query": "Karan Aujla",
        },
        {
            "id": "pl-badshah-pump",
            "title": "Badshah Energy",
            "subtitle": "High-tempo Hindi club & workout tracks",
            "query": "Badshah",
        },
        {
            "id": "pl-global-cardio",
            "title": "Global Cardio Hits",
            "subtitle": "Eminem & high-intensity hip-hop",
            "query": "Eminem",
        },
        {
            "id": "pl-edm-run",
            "title": "EDM Sprint Mix",
            "subtitle": "Fast-paced electronic & club anthems",
            "query": "Alan Walker",
        },
    ],
    "global": [
        {
            "id": "pl-weeknd-essentials",
            "title": "The Weeknd Essentials",
            "subtitle": "After Hours & Dawn FM anthems",
            "query": "The Weeknd",
        },
        {
            "id": "pl-dua-dance",
            "title": "Dua Lipa Dancefloor",
            "subtitle": "Nu-disco & upbeat pop hits",
            "query": "Dua Lipa",
        },
        {
            "id": "pl-billie-chill",
            "title": "Billie Eilish Essentials",
            "subtitle": "Atmospheric & hypnotic pop",
            "query": "Billie Eilish",
        },
        {
            "id": "pl-taylor-hits",
            "title": "Taylor Swift Eras",
            "subtitle": "Signature pop & indie-folk favorites",
            "query": "Taylor Swift",
        },
        {
            "id": "pl-bruno-hits",
            "title": "Bruno Mars Classics",
            "subtitle": "Funk, R&B & chart-topping hits",
            "query": "Bruno Mars",
        },
        {
            "id": "pl-ed-sheeran",
            "title": "Ed Sheeran Hits",
            "subtitle": "Global acoustic & pop anthems",
            "query": "Ed Sheeran",
        },
    ],
}

FAVICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <defs>
    <linearGradient id="beatifyGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1DB954"/>
      <stop offset="100%" stop-color="#0EA5E9"/>
    </linearGradient>
    <linearGradient id="beatifyInner" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0B1120" stop-opacity="0.92"/>
      <stop offset="100%" stop-color="#0F172A" stop-opacity="0.86"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="56" height="56" rx="16" fill="url(#beatifyGrad)"/>
  <circle cx="32" cy="32" r="20" fill="url(#beatifyInner)"/>
  <path d="M25 21.5L44 32L25 42.5Z" fill="url(#beatifyGrad)" opacity="0.22"/>
  <g fill="#F8FAFC">
    <rect x="20.5" y="28" width="4" height="8" rx="2"/>
    <rect x="27" y="21.5" width="4" height="21" rx="2"/>
    <rect x="33.5" y="18" width="4" height="28" rx="2"/>
    <rect x="40" y="25" width="4" height="14" rx="2"/>
  </g>
</svg>
"""


def _create_http_session() -> requests.Session:
    """Create a persistent requests.Session with connection pooling."""
    session = requests.Session()
    adapter = HTTPAdapter(pool_connections=24, pool_maxsize=48)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    session.headers.update(
        {
            "User-Agent": "Beatify/3.1 (+https://beatify.local)",
            "Accept": "application/json",
        }
    )
    return session


http_session = _create_http_session()


class TTLCache:
    """Thread-safe in-memory TTL cache with bounded capacity."""

    def __init__(self, ttl_seconds: int = CACHE_TTL_SECONDS, max_size: int = 512) -> None:
        self.ttl_seconds = ttl_seconds
        self.max_size = max_size
        self._store: dict[str, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    def get(self, key: str) -> Any | None:
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None
            expires_at, value = entry
            if now >= expires_at:
                del self._store[key]
                return None
            return value

    def set(self, key: str, value: Any) -> None:
        now = time.monotonic()
        with self._lock:
            if len(self._store) >= self.max_size:
                expired_keys = [k for k, (exp, _) in self._store.items() if now >= exp]
                for k in expired_keys:
                    del self._store[k]
                if len(self._store) >= self.max_size:
                    oldest_key = next(iter(self._store))
                    del self._store[oldest_key]
            self._store[key] = (now + self.ttl_seconds, value)


cache = TTLCache(ttl_seconds=CACHE_TTL_SECONDS, max_size=512)
suggest_cache = TTLCache(ttl_seconds=SUGGEST_CACHE_TTL_SECONDS, max_size=512)
stream_cache = TTLCache(ttl_seconds=STREAM_URL_CACHE_TTL_SECONDS, max_size=1024)
_mirror_cooldowns: dict[str, float] = {}
_mirror_lock = threading.Lock()


def _is_mirror_cooling_down(url: str) -> bool:
    now = time.monotonic()
    with _mirror_lock:
        until = _mirror_cooldowns.get(url, 0.0)
        return now < until


def _mark_mirror_down(url: str) -> None:
    with _mirror_lock:
        _mirror_cooldowns[url] = time.monotonic() + MIRROR_COOLDOWN_SEC


def _proxy_stream_url(raw_url: str) -> str:
    """Wrap an external audio URL in the Range-supported /api/stream proxy."""
    return f"/api/stream?url={quote(raw_url, safe='')}"


def _upgrade_cover_url(url: str | None) -> str:
    """Upgrade catalog artwork URLs to 500x500 high-resolution images."""
    if not url:
        return ""
    if "mzstatic.com" in url:
        return re.sub(r"\d+x\d+(bb)?", "500x500bb", url)
    return re.sub(r"\d+x\d+", "500x500", url)


def _is_authentic_song(title: str, duration_sec: int) -> bool:
    """Allow only authentic studio tracks (90s-540s) and block jukeboxes/compilations."""
    if duration_sec < MIN_SONG_DURATION_SEC or duration_sec > MAX_SONG_DURATION_SEC:
        return False
    if BLOCKED_TITLE_KEYWORDS_RE.search(title):
        return False
    return True


def _pick_saavn_download_url(download_urls: Any) -> str:
    """Select the highest-quality (320kbps -> 160kbps -> fallback) Saavn audio URL."""
    if isinstance(download_urls, str):
        return download_urls
    if not isinstance(download_urls, list) or not download_urls:
        return ""

    quality_order = ("320kbps", "160kbps", "96kbps", "48kbps", "12kbps")
    by_quality: dict[str, str] = {}
    fallback_url = ""

    for entry in download_urls:
        if not isinstance(entry, dict):
            continue
        url = entry.get("url") or entry.get("link") or ""
        if not url:
            continue
        fallback_url = url
        quality = str(entry.get("quality") or "").lower().strip()
        if quality:
            by_quality[quality] = url

    for q in quality_order:
        if q in by_quality:
            return by_quality[q]
    return fallback_url


def _pick_saavn_image(images: Any) -> str:
    """Select the 500x500 artwork URL from a JioSaavn image payload."""
    if isinstance(images, str):
        return _upgrade_cover_url(images)
    if not isinstance(images, list) or not images:
        return ""

    fallback_url = ""
    for entry in images:
        if not isinstance(entry, dict):
            continue
        url = entry.get("url") or entry.get("link") or ""
        if not url or "artist-default-" in url:
            continue
        fallback_url = url
        if str(entry.get("quality") or "").lower().strip() == "500x500":
            return url
    return _upgrade_cover_url(fallback_url)


def _extract_saavn_artists(item: dict[str, Any]) -> str:
    """Extract primary artist names across JioSaavn mirror schema variants."""
    primary = item.get("primaryArtists")
    if isinstance(primary, str) and primary.strip():
        return html.unescape(primary).strip()
    if isinstance(primary, list):
        names = [
            html.unescape(str(a.get("name") if isinstance(a, dict) else a)).strip()
            for a in primary
            if a
        ]
        if names:
            return ", ".join(n for n in names if n)

    artists_obj = item.get("artists")
    if isinstance(artists_obj, dict):
        primary_list = artists_obj.get("primary") or artists_obj.get("all") or []
        names = [
            html.unescape(str(a.get("name") or "")).strip()
            for a in primary_list
            if isinstance(a, dict) and a.get("name")
        ]
        if names:
            return ", ".join(names)

    return "Unknown Artist"


def _normalize_saavn_track(item: dict[str, Any]) -> dict[str, Any] | None:
    raw_stream = _pick_saavn_download_url(item.get("downloadUrl"))
    track_id = item.get("id")
    if not raw_stream or not track_id:
        return None

    title_raw = item.get("name") or item.get("title") or "Unknown Title"
    title = html.unescape(str(title_raw)).strip()

    try:
        duration_sec = int(float(item.get("duration") or 0))
    except (TypeError, ValueError):
        duration_sec = 0

    if not _is_authentic_song(title, duration_sec):
        return None

    album_obj = item.get("album")
    if isinstance(album_obj, dict):
        album_raw = album_obj.get("name") or "Single"
    elif isinstance(album_obj, str) and album_obj.strip():
        album_raw = album_obj
    else:
        album_raw = "Single"

    full_id = f"saavn-{track_id}"
    stream_cache.set(f"stream:{full_id}", {"url": raw_stream, "is_preview": False})

    return {
        "id": full_id,
        "title": title,
        "artist": _extract_saavn_artists(item),
        "album": html.unescape(str(album_raw)).strip(),
        "cover_url": _pick_saavn_image(item.get("image")),
        "duration_sec": duration_sec,
        "stream_url": raw_stream,
    }


def _studio_audio_priority(entry: Mapping[str, Any]) -> tuple[int, int]:
    """Rank official Topic/Label studio tracks ahead of generic uploads."""
    title = str(entry.get("title") or "").lower()
    channel = str(entry.get("uploader") or entry.get("channel") or "").lower()
    score = 0
    if channel.endswith("- topic"):
        score += 4
    if "official audio" in title or "official music" in title or "(audio)" in title:
        score += 3
    if any(
        lbl in channel
        for lbl in (
            "t-series",
            "sony music",
            "zee music",
            "tips",
            "yrf",
            "saregama",
            "vevo",
            "speed records",
        )
    ):
        score += 2
    if "lyrical" in title or "live" in title or "concert" in title:
        score -= 1
    return (score, int(entry.get("view_count") or 0))


def _normalize_ytdlp_flat_track(entry: Mapping[str, Any]) -> dict[str, Any] | None:
    video_id = entry.get("id")
    if not video_id:
        return None

    title = str(entry.get("track") or entry.get("title") or "Unknown Title").strip()
    try:
        duration_sec = int(float(entry.get("duration") or 0))
    except (TypeError, ValueError):
        duration_sec = 0

    if not _is_authentic_song(title, duration_sec):
        return None

    raw_channel = str(
        entry.get("artist")
        or entry.get("creator")
        or entry.get("uploader")
        or entry.get("channel")
        or "Unknown Artist"
    ).strip()
    artist = re.sub(r"\s*-\s*Topic$", "", raw_channel, flags=re.IGNORECASE).strip() or raw_channel

    cover_url = entry.get("thumbnail") or ""
    if not cover_url and isinstance(entry.get("thumbnails"), list) and entry["thumbnails"]:
        cover_url = entry["thumbnails"][-1].get("url") or ""
    if not cover_url:
        cover_url = f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"

    full_id = f"yt-{video_id}"
    play_query = quote(f"{title} {artist}", safe="")
    title_param = quote(title, safe="")
    artist_param = quote(artist, safe="")
    if raw_url := entry.get("url"):
        if raw_url.startswith("http") and "youtube.com/watch" not in raw_url:
            stream_cache.set(f"stream:{full_id}", {"url": raw_url, "is_preview": False})
            stream_url = raw_url
        else:
            stream_url = (
                f"/api/play?id={quote(str(video_id), safe='')}"
                f"&title={title_param}&artist={artist_param}&q={play_query}"
            )
    else:
        stream_url = (
            f"/api/play?id={quote(str(video_id), safe='')}"
            f"&title={title_param}&artist={artist_param}&q={play_query}"
        )

    return {
        "id": full_id,
        "title": title,
        "artist": artist,
        "album": str(entry.get("album") or "Studio Audio").strip(),
        "cover_url": cover_url,
        "duration_sec": duration_sec,
        "stream_url": stream_url,
    }


def _normalize_itunes_song_track(item: dict[str, Any]) -> dict[str, Any] | None:
    track_id = item.get("trackId")
    title = str(item.get("trackName") or "").strip()
    artist = str(item.get("artistName") or "").strip()
    if not track_id or not title or not artist:
        return None

    duration_ms = item.get("trackTimeMillis") or 0
    duration_sec = round(duration_ms / 1000) if duration_ms else 0
    if not _is_authentic_song(title, duration_sec):
        return None

    raw_art = item.get("artworkUrl100") or item.get("artworkUrl60") or ""
    cover_url = _upgrade_cover_url(raw_art)
    full_id = f"itunes-{track_id}"
    play_query = quote(f"{title} {artist} official audio", safe="")
    title_param = quote(title, safe="")
    artist_param = quote(artist, safe="")

    return {
        "id": full_id,
        "title": title,
        "artist": artist,
        "album": str(item.get("collectionName") or "Single").strip(),
        "cover_url": cover_url,
        "duration_sec": duration_sec,
        "stream_url": (
            f"/api/play?id={full_id}&title={title_param}"
            f"&artist={artist_param}&q={play_query}"
        ),
    }


def _dedupe_tracks(tracks: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    seen: set[tuple[str, str]] = set()
    unique: list[dict[str, Any]] = []
    for track in tracks:
        key = (track["title"].lower(), track["artist"].lower())
        if key in seen:
            continue
        seen.add(key)
        unique.append(track)
        if len(unique) >= limit:
            break
    return unique


def _fetch_saavn(query: str, limit: int) -> tuple[list[dict[str, Any]], str]:
    """Query JioSaavn public API mirrors for authentic full-length studio tracks."""
    saavn_limit = max(1, min(20, limit + 5))
    for mirror_url in SAAVN_SONG_MIRRORS:
        if _is_mirror_cooling_down(mirror_url):
            continue
        try:
            resp = http_session.get(
                mirror_url,
                params={"query": query, "limit": saavn_limit},
                timeout=REQUEST_TIMEOUT_SEC,
            )
            resp.raise_for_status()
            payload = resp.json()
        except (requests.RequestException, ValueError):
            _mark_mirror_down(mirror_url)
            continue

        data = payload.get("data")
        if isinstance(data, dict):
            raw_items = data.get("results") or []
        elif isinstance(data, list):
            raw_items = data
        else:
            raw_items = payload.get("results") or []

        tracks = [
            normalized
            for item in raw_items
            if isinstance(item, dict) and (normalized := _normalize_saavn_track(item)) is not None
        ]
        deduped = _dedupe_tracks(tracks, limit)
        if deduped:
            return deduped, "jiosaavn"

    return [], "none"


def _fetch_ytdlp_flat(query: str, limit: int) -> list[dict[str, Any]]:
    """Fast metadata-only yt-dlp fallback using ytsearch15:{query} official audio."""
    ydl_opts: Any = {
        "format": "bestaudio[ext=m4a]/bestaudio",
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "extract_flat": True,
        "skip_download": True,
        "socket_timeout": 5,
    }
    search_spec = f"ytsearch15:{query} official audio"
    with _get_yt_dlp().YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(search_spec, download=False)

    if not isinstance(info, dict):
        return []

    raw_entries = info.get("entries")
    if not isinstance(raw_entries, list):
        raw_entries = [info]

    valid_entries: list[Mapping[str, Any]] = [e for e in raw_entries if isinstance(e, Mapping)]
    valid_entries.sort(key=_studio_audio_priority, reverse=True)

    tracks = [
        normalized
        for entry in valid_entries
        if (normalized := _normalize_ytdlp_flat_track(entry)) is not None
    ]
    return _dedupe_tracks(tracks, limit)


def _fetch_itunes_songs(query: str, limit: int) -> list[dict[str, Any]]:
    """Fast studio catalog lookup via iTunes Search API with 500x500 artwork."""
    try:
        resp = http_session.get(
            ITUNES_SEARCH_URL,
            params={
                "media": "music",
                "entity": "song",
                "limit": min(25, max(limit, 15)),
                "term": query,
            },
            timeout=REQUEST_TIMEOUT_SEC,
        )
        resp.raise_for_status()
        payload = resp.json()
    except (requests.RequestException, ValueError):
        return []

    tracks = [
        normalized
        for item in (payload.get("results") or [])
        if isinstance(item, dict) and (normalized := _normalize_itunes_song_track(item)) is not None
    ]
    return _dedupe_tracks(tracks, limit)


def _resolve_ytdlp_stream_url(video_id: str) -> str:
    """Lazily extract a single YouTube video's direct bestaudio URL."""
    ydl_opts: Any = {
        "format": "bestaudio[ext=m4a]/bestaudio",
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "skip_download": True,
        "socket_timeout": 5,
    }
    watch_url = f"https://www.youtube.com/watch?v={video_id}"
    with _get_yt_dlp().YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(watch_url, download=False)

    if not isinstance(info, dict):
        return ""
    if raw_url := info.get("url"):
        return raw_url
    for fmt in info.get("requested_formats") or []:
        if isinstance(fmt, dict):
            fmt_url = fmt.get("url")
            if fmt_url and fmt.get("acodec") != "none":
                return fmt_url
    return ""


def _resolve_ytdlp_first_by_query(search_query: str) -> str:
    """Resolve a single bestaudio stream URL for a song title+artist query."""
    ydl_opts: Any = {
        "format": "bestaudio[ext=m4a]/bestaudio",
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "default_search": "ytsearch3",
        "skip_download": True,
        "socket_timeout": 5,
    }
    with _get_yt_dlp().YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(search_query, download=False)

    if not isinstance(info, dict):
        return ""
    entries = info.get("entries") if isinstance(info.get("entries"), list) else [info]
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        dur = int(float(entry.get("duration") or 0))
        title = entry.get("title") or ""
        if dur and not _is_authentic_song(title, dur):
            continue
        if raw_url := entry.get("url"):
            return raw_url
        for fmt in entry.get("requested_formats") or []:
            if isinstance(fmt, dict):
                fmt_url = fmt.get("url")
                if fmt_url and fmt.get("acodec") != "none":
                    return fmt_url
    return ""


def _search_tracks_raw(query: str, limit: int = 15) -> tuple[list[dict[str, Any]], str]:
    """Resolve authentic studio tracks via Saavn mirrors -> yt-dlp flat -> iTunes backfill."""
    clean_query = query.strip()
    clamped_limit = max(1, min(limit, 20))
    if not clean_query:
        return [], "none"

    tracks, source = _fetch_saavn(clean_query, clamped_limit)
    if tracks:
        return tracks[:clamped_limit], source

    try:
        tracks = _fetch_ytdlp_flat(clean_query, clamped_limit)
        source = "ytdlp" if tracks else "none"
    except Exception:
        tracks = []
        source = "none"

    # If ytsearch15 yields fewer than 10 valid tracks (or fails), enrich with iTunes studio tracks.
    if len(tracks) < min(10, clamped_limit):
        itunes_tracks = _fetch_itunes_songs(clean_query, clamped_limit)
        if itunes_tracks:
            tracks = _dedupe_tracks([*tracks, *itunes_tracks], clamped_limit)
            source = "ytdlp+itunes" if source == "ytdlp" else "itunes"

    return tracks[:clamped_limit], source


def search_catalog(query: str, limit: int = 15) -> tuple[list[dict[str, Any]], str]:
    """Cached wrapper around _search_tracks_raw with a 5-minute TTL cache."""
    clean_query = query.strip()
    clamped_limit = max(1, min(limit, 20))
    cache_key = f"search-v3:{clean_query.lower()}:{clamped_limit}"

    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    tracks, source = _search_tracks_raw(clean_query, limit=clamped_limit)
    result = (tracks, source)
    if tracks:
        cache.set(cache_key, result)
    return result


def _format_followers(count_raw: Any) -> str:
    try:
        count = int(count_raw)
    except (TypeError, ValueError):
        return "Verified Singer"
    if count <= 0:
        return "Verified Singer"
    if count >= 1_000_000:
        return f"{count / 1_000_000:.1f}M Followers"
    if count >= 1_000:
        return f"{count / 1_000:.1f}K Followers"
    return f"{count} Followers"


def _artist_matches_query(artist_name: str, query: str) -> bool:
    name_norm = re.sub(r"[^a-z0-9\s]", "", artist_name.lower()).strip()
    query_norm = re.sub(r"[^a-z0-9\s]", "", query.lower()).strip()
    query_norm = re.sub(r"\b(singer|rapper|artist|songs)\b", "", query_norm).strip()
    if not name_norm or not query_norm:
        return False
    if query_norm == name_norm or query_norm in name_norm or name_norm in query_norm:
        return True
    query_tokens = [tok for tok in query_norm.split() if len(tok) > 1]
    return bool(query_tokens) and all(tok in name_norm for tok in query_tokens)


def _score_artist_candidate(
    name: str,
    role: str,
    follower_count: int,
    query: str,
    song_artists: set[str],
) -> tuple[int, int]:
    """Score artist candidates so real singers always beat actors and unrelated homonyms."""
    role_lower = role.lower()
    if any(bad in role_lower for bad in NON_SINGER_ROLES) and not any(
        good in role_lower for good in SINGER_ROLES
    ):
        return (-100, follower_count)

    score = 0
    clean_q = re.sub(r"\b(singer|rapper|artist|songs)\b", "", query.lower()).strip()
    name_l = name.lower().strip()
    if name_l == clean_q:
        score += 10
    elif name_l.startswith(clean_q):
        score += 6
    elif clean_q in name_l:
        score += 3

    if any(good in role_lower for good in SINGER_ROLES):
        score += 4
    if name_l in song_artists:
        score += 6
    return (score, follower_count)


def _fetch_itunes_artwork(query: str) -> str:
    """Fetch a single 500x500 album/artist cover image from iTunes Search API."""
    clean = query.strip()
    if not clean:
        return ""
    cache_key = f"artwork:{clean.lower()}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    try:
        resp = http_session.get(
            ITUNES_SEARCH_URL,
            params={"media": "music", "entity": "album", "limit": 3, "term": clean},
            timeout=REQUEST_TIMEOUT_SEC,
        )
        resp.raise_for_status()
        payload = resp.json()
        for item in payload.get("results") or []:
            raw_art = item.get("artworkUrl100") or item.get("artworkUrl60") or ""
            if raw_art:
                art = _upgrade_cover_url(raw_art)
                cache.set(cache_key, art)
                return art
    except (requests.RequestException, ValueError):
        pass
    return ""


def _fetch_saavn_artists(query: str, limit: int = 8) -> list[dict[str, Any]]:
    """Query Saavn artist search across healthy mirrors with singer-first scoring."""
    search_terms = [query]
    if "singer" not in query.lower() and len(query.split()) <= 2:
        search_terms.append(f"{query} singer")

    candidates: list[dict[str, Any]] = []
    seen_names: set[str] = set()

    for term in search_terms:
        for mirror_url in SAAVN_ARTIST_MIRRORS:
            if _is_mirror_cooling_down(mirror_url):
                continue
            try:
                resp = http_session.get(
                    mirror_url,
                    params={"query": term, "limit": limit},
                    timeout=REQUEST_TIMEOUT_SEC,
                )
                resp.raise_for_status()
                payload = resp.json()
            except (requests.RequestException, ValueError):
                _mark_mirror_down(mirror_url)
                continue

            data = payload.get("data")
            if isinstance(data, dict):
                results = data.get("results") or []
            elif isinstance(data, list):
                results = data
            else:
                results = payload.get("results") or []

            for item in results:
                if not isinstance(item, dict):
                    continue
                name = html.unescape(str(item.get("name") or item.get("title") or "")).strip()
                if not name or name.lower() in seen_names:
                    continue
                role = html.unescape(str(item.get("role") or item.get("type") or "singer")).strip()
                if any(bad in role.lower() for bad in NON_SINGER_ROLES) and not any(
                    good in role.lower() for good in SINGER_ROLES
                ):
                    continue
                seen_names.add(name.lower())
                try:
                    followers = int(
                        item.get("followerCount")
                        or item.get("followers")
                        or item.get("fanCount")
                        or 0
                    )
                except (TypeError, ValueError):
                    followers = 0

                candidates.append(
                    {
                        "name": name,
                        "role": role,
                        "followers": followers,
                        "followers_label": _format_followers(followers),
                        "image": _pick_saavn_image(item.get("image")),
                        "bio": (
                            f"{name} — {role.capitalize()} featuring authentic studio tracks, "
                            "official releases, and curated playlists."
                        ),
                        "top_query": name,
                    }
                )
            if candidates:
                break
        if candidates:
            break

    return candidates


def _fetch_itunes_artists(query: str, limit: int = 5) -> list[dict[str, Any]]:
    """Query Apple iTunes musicArtist endpoint (musicians only, never actors)."""
    artists: list[dict[str, Any]] = []
    seen: set[str] = set()
    search_terms = [query] if "singer" in query.lower() else [query, f"{query} singer"]

    for term in search_terms:
        for country in ("IN", "US"):
            try:
                resp = http_session.get(
                    ITUNES_SEARCH_URL,
                    params={
                        "media": "music",
                        "entity": "musicArtist",
                        "country": country,
                        "limit": limit,
                        "term": term,
                    },
                    timeout=REQUEST_TIMEOUT_SEC,
                )
                resp.raise_for_status()
                payload = resp.json()
            except (requests.RequestException, ValueError):
                continue

            for item in payload.get("results") or []:
                if not isinstance(item, dict):
                    continue
                name = str(item.get("artistName") or "").strip()
                if not name or name.lower() in seen:
                    continue
                seen.add(name.lower())
                genre = str(item.get("primaryGenreName") or "Music").strip()
                artists.append(
                    {
                        "name": name,
                        "role": f"{genre} Singer",
                        "followers": 0,
                        "followers_label": f"{genre} Artist",
                        "image": "",
                        "bio": (
                            f"{name} — Verified {genre} singer with full-length studio streams "
                            "and curated essentials."
                        ),
                        "top_query": name,
                    }
                )
            if artists:
                break
        if artists:
            break

    return artists


def _resolve_artist_profile(
    query: str,
    songs: list[dict[str, Any]],
    prefetched_artists: list[dict[str, Any]] | None = None,
) -> dict[str, Any] | None:
    """Resolve an authentic singer profile with high-res portrait (never movie actors)."""
    clean_query = query.strip()
    if not clean_query:
        return None

    cache_key = f"artist-v3:{clean_query.lower()}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    song_artists: set[str] = set()
    for song in songs[:10]:
        for part in str(song.get("artist") or "").split(","):
            cleaned = part.strip().lower()
            if cleaned:
                song_artists.add(cleaned)

    saavn_candidates = (
        prefetched_artists
        if prefetched_artists is not None
        else _fetch_saavn_artists(clean_query, limit=8)
    )
    matching_saavn = [
        c for c in saavn_candidates if _artist_matches_query(c["name"], clean_query)
    ]

    profile: dict[str, Any] | None = None
    if matching_saavn:
        best = max(
            matching_saavn,
            key=lambda c: _score_artist_candidate(
                c["name"], c["role"], c["followers"], clean_query, song_artists
            ),
        )
        profile = {
            "name": best["name"],
            "image": best["image"],
            "bio": best["bio"],
            "followers_label": best["followers_label"],
            "top_query": best["top_query"],
        }

    if profile is None:
        itunes_candidates = _fetch_itunes_artists(clean_query, limit=5)
        matching_itunes = [
            c for c in itunes_candidates if _artist_matches_query(c["name"], clean_query)
        ]
        if matching_itunes:
            best = max(
                matching_itunes,
                key=lambda c: _score_artist_candidate(
                    c["name"], c["role"], 0, clean_query, song_artists
                ),
            )
            profile = {
                "name": best["name"],
                "image": best["image"],
                "bio": best["bio"],
                "followers_label": best["followers_label"],
                "top_query": best["top_query"],
            }

    if profile is None and songs:
        first_artist = songs[0].get("artist", "").split(",")[0].strip()
        if first_artist and _artist_matches_query(first_artist, clean_query):
            profile = {
                "name": first_artist,
                "image": songs[0].get("cover_url") or "",
                "bio": (
                    f"{first_artist} — Popular singer streaming full-length studio tracks "
                    "and curated playlists on Beatify."
                ),
                "followers_label": "Verified Singer",
                "top_query": first_artist,
            }

    if profile and not profile.get("image"):
        profile["image"] = _fetch_itunes_artwork(profile["name"]) or (
            songs[0].get("cover_url") if songs else ""
        )

    if profile:
        cache.set(cache_key, profile)
    return profile


def _build_search_playlists(
    query: str,
    artist_profile: dict[str, Any] | None,
    songs: list[dict[str, Any]],
) -> list[dict[str, str]]:
    """Build curated matching playlists with real artwork for a singer or search topic."""
    subject = artist_profile["name"] if artist_profile else query.strip().title()
    slug = re.sub(r"[^a-z0-9]+", "-", subject.lower()).strip("-") or "mix"

    covers = [s.get("cover_url") for s in songs if s.get("cover_url")]
    fallback_cover = (
        (artist_profile or {}).get("image")
        or (covers[0] if covers else "")
        or _fetch_itunes_artwork(subject)
    )

    templates = [
        (
            f"pl-{slug}-essentials",
            f"{subject} Essentials",
            f"Signature studio tracks by {subject}",
            f"{subject} hits",
        ),
        (
            f"pl-{slug}-romantic",
            f"{subject} Romantic & Chill",
            "Mellow favorites & soulful studio cuts",
            f"{subject} romantic songs",
        ),
        (
            f"pl-{slug}-latest",
            f"{subject} Latest & Trending",
            "Fresh releases & top-played tracks",
            f"{subject} latest songs",
        ),
    ]

    playlists: list[dict[str, str]] = []
    for idx, (pid, title, subtitle, pl_query) in enumerate(templates):
        cover_url = covers[idx] if idx < len(covers) else fallback_cover
        playlists.append(
            {
                "id": pid,
                "title": title,
                "subtitle": subtitle,
                "cover_url": cover_url or "/favicon.ico",
                "query": pl_query,
            }
        )
    return playlists


def _hydrate_playlist_covers(
    playlists: list[dict[str, str]],
    popular_songs: list[dict[str, Any]],
    latest_songs: list[dict[str, Any]],
) -> list[dict[str, str]]:
    """Attach real 500x500 artwork to curated playlists without extra startup latency."""
    seen_covers: list[str] = []
    for track in (*popular_songs, *latest_songs):
        cov = track.get("cover_url")
        if cov and cov not in seen_covers:
            seen_covers.append(cov)

    if len(seen_covers) >= len(playlists):
        return [
            {**pl, "cover_url": pl.get("cover_url") or seen_covers[idx]}
            for idx, pl in enumerate(playlists)
        ]

    def _resolve_cover(idx: int, pl: dict[str, str]) -> dict[str, str]:
        if pl.get("cover_url"):
            return pl
        art = seen_covers[idx % len(seen_covers)] if seen_covers else _fetch_itunes_artwork(pl["query"])
        return {**pl, "cover_url": art or "/favicon.ico"}

    return [_resolve_cover(idx, pl) for idx, pl in enumerate(playlists)]


def get_trending_data(category: str = "all") -> dict[str, Any]:
    """Return structured featured_playlists, popular_songs, and latest_songs for 8 categories."""
    selected = category.strip().lower()
    if selected not in TRENDING_POPULAR_QUERIES:
        selected = "all"

    cache_key = f"trending-v4:{selected}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    popular_query = TRENDING_POPULAR_QUERIES[selected]
    latest_query = TRENDING_LATEST_QUERIES[selected]

    with ThreadPoolExecutor(max_workers=2) as executor:
        pop_future = executor.submit(search_catalog, popular_query, 12)
        lat_future = executor.submit(search_catalog, latest_query, 15)
        popular_raw, _ = pop_future.result()
        latest_raw, _ = lat_future.result()

    popular_songs = popular_raw[:12]
    popular_ids = {t["id"] for t in popular_songs}
    latest_filtered = [t for t in latest_raw if t["id"] not in popular_ids]
    latest_songs = (latest_filtered if len(latest_filtered) >= 8 else latest_raw)[:12]

    curated = CURATED_PLAYLISTS.get(selected, CURATED_PLAYLISTS["all"])
    featured_playlists = _hydrate_playlist_covers(curated, popular_songs, latest_songs)

    payload = {
        "category": selected,
        "featured_playlists": featured_playlists,
        "popular_songs": popular_songs,
        "latest_songs": latest_songs,
        "tracks": popular_songs,
        "count": len(popular_songs),
    }
    if popular_songs or latest_songs:
        cache.set(cache_key, payload)
    return payload


def get_playlist_tracks(query: str, title: str = "") -> dict[str, Any]:
    """Fetch 10-15 authentic full-length playable tracks for a playlist query."""
    clean_query = query.strip()
    clean_title = title.strip() or clean_query.title()
    cache_key = f"playlist-v3:{clean_query.lower()}"

    cached = cache.get(cache_key)
    if cached is not None:
        return {**cached, "title": clean_title}

    tracks, source = _search_tracks_raw(clean_query, limit=15)
    tracks = tracks[:15]
    cover_url = next(
        (t["cover_url"] for t in tracks if t.get("cover_url")),
        _fetch_itunes_artwork(clean_query) or "/favicon.ico",
    )

    payload = {
        "id": f"pl-{re.sub(r'[^a-z0-9]+', '-', clean_query.lower()).strip('-')}",
        "title": clean_title,
        "query": clean_query,
        "cover_url": cover_url,
        "tracks": tracks,
        "count": len(tracks),
        "source": source,
    }
    if tracks:
        cache.set(cache_key, payload)
    return payload


def get_autocomplete_suggestions(query: str) -> dict[str, Any]:
    """Return top 4 singers and 6 authentic songs with 10-minute TTL caching."""
    clean_query = query.strip()
    if len(clean_query) < 2:
        return {"query": clean_query, "artists": [], "songs": []}

    cache_key = f"suggest-v2:{clean_query.lower()}"
    cached = suggest_cache.get(cache_key)
    if cached is not None:
        return cached

    with ThreadPoolExecutor(max_workers=2) as executor:
        artists_future = executor.submit(_fetch_saavn_artists, clean_query, 8)
        songs_future = executor.submit(search_catalog, clean_query, 8)
        raw_artists = artists_future.result()
        raw_songs, _ = songs_future.result()

    if not raw_artists:
        raw_artists = _fetch_itunes_artists(clean_query, limit=4)
        if raw_artists:
            for a in raw_artists[:4]:
                if not a.get("image"):
                    a["image"] = _fetch_itunes_artwork(a["name"])

    fallback_img = raw_songs[0]["cover_url"] if raw_songs else "/favicon.ico"
    artists = [
        {
            "name": a["name"],
            "image": a.get("image") or fallback_img,
            "followers_label": a.get("followers_label") or "Verified Singer",
            "query": a.get("top_query") or a["name"],
        }
        for a in raw_artists[:4]
    ]
    songs = raw_songs[:6]

    payload = {
        "query": clean_query,
        "artists": artists,
        "songs": songs,
    }
    if artists or songs:
        suggest_cache.set(cache_key, payload)
    return payload


def _prewarm_trending_cache() -> None:
    """Pre-warm the default Discover feed once after boot to keep startup RAM low."""
    time.sleep(0.5)
    try:
        get_trending_data("all")
    except Exception:
        pass


def _start_prewarm_thread() -> None:
    if os.getenv("BEATIFY_SKIP_PREWARM") == "1":
        return
    worker = threading.Thread(
        target=_prewarm_trending_cache,
        name="beatify-trending-prewarm",
        daemon=True,
    )
    worker.start()


def _is_safe_public_stream_url(raw_url: str) -> bool:
    """Validate stream URL scheme and reject local/private network targets."""
    try:
        parsed = urlparse(raw_url)
    except ValueError:
        return False

    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False

    host = parsed.hostname.lower()
    if host == "localhost" or host.endswith(".local"):
        return False

    try:
        ip_obj = ipaddress.ip_address(host)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
        ):
            return False
    except ValueError:
        pass

    return True


def _stream_upstream_url(target_url: str) -> Response | tuple[Response, int]:
    """Stream an external audio URL with 206 Partial Content Range support."""
    if not target_url or not _is_safe_public_stream_url(target_url):
        return jsonify({"error": "Invalid or disallowed stream URL"}), 400

    upstream_headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
        ),
        "Accept": "*/*",
    }
    if range_header := request.headers.get("Range"):
        upstream_headers["Range"] = range_header

    try:
        upstream_resp = http_session.get(
            target_url,
            headers=upstream_headers,
            stream=True,
            timeout=(5, 15),
        )
    except requests.RequestException:
        return jsonify({"error": "Failed to connect to upstream audio stream"}), 502

    if upstream_resp.status_code >= 400:
        status = upstream_resp.status_code
        upstream_resp.close()
        return jsonify({"error": "Upstream audio stream returned an error"}), status

    response_headers: dict[str, str] = {
        "Content-Type": upstream_resp.headers.get("Content-Type", "audio/mp4"),
        "Accept-Ranges": upstream_resp.headers.get("Accept-Ranges", "bytes"),
        "Cache-Control": "public, max-age=3600",
    }
    for header_name in ("Content-Length", "Content-Range"):
        if header_val := upstream_resp.headers.get(header_name):
            response_headers[header_name] = header_val

    def generate():
        try:
            for chunk in upstream_resp.iter_content(chunk_size=STREAM_CHUNK_SIZE):
                if chunk:
                    yield chunk
        finally:
            upstream_resp.close()

    return Response(
        stream_with_context(generate()),
        status=upstream_resp.status_code,
        headers=response_headers,
        direct_passthrough=True,
    )


@app.get("/")
def index() -> str:
    return render_template("index.html")


@app.get("/api/health")
def health() -> Response:
    return jsonify({"status": "ok"})


@app.get("/favicon.ico")
def favicon() -> Response:
    return Response(
        FAVICON_SVG,
        mimetype="image/svg+xml",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.get("/api/trending")
@app.get("/api/explore")
def api_trending() -> Response:
    category = request.args.get("category", "all")
    return jsonify(get_trending_data(category=category))


@app.get("/api/suggest")
def api_suggest() -> Response:
    query = (request.args.get("q") or request.args.get("term") or "").strip()
    return jsonify(get_autocomplete_suggestions(query))


@app.get("/api/search")
def api_search() -> Response:
    query = (request.args.get("q") or request.args.get("term") or "").strip()
    if not query:
        return jsonify(
            {
                "artist_profile": None,
                "playlists": [],
                "songs": [],
                "tracks": [],
                "count": 0,
                "query": "",
                "source": "none",
            }
        )

    try:
        limit = int(request.args.get("limit", 15))
    except (TypeError, ValueError):
        limit = 15

    with ThreadPoolExecutor(max_workers=2) as executor:
        songs_future = executor.submit(search_catalog, query, limit)
        artists_future = executor.submit(_fetch_saavn_artists, query, 8)
        songs, source = songs_future.result()
        prefetched_artists = artists_future.result()

    artist_profile = _resolve_artist_profile(
        query, songs, prefetched_artists=prefetched_artists
    )
    playlists = _build_search_playlists(query, artist_profile, songs)

    return jsonify(
        {
            "artist_profile": artist_profile,
            "playlists": playlists,
            "songs": songs,
            "tracks": songs,
            "count": len(songs),
            "query": query,
            "source": source,
        }
    )


@app.get("/api/artist")
def api_artist() -> Response | tuple[Response, int]:
    query = (request.args.get("q") or request.args.get("name") or "").strip()
    if not query:
        return jsonify({"error": "Missing artist query"}), 400

    with ThreadPoolExecutor(max_workers=2) as executor:
        songs_future = executor.submit(search_catalog, query, 15)
        artists_future = executor.submit(_fetch_saavn_artists, query, 8)
        songs, source = songs_future.result()
        prefetched_artists = artists_future.result()

    artist_profile = _resolve_artist_profile(
        query, songs, prefetched_artists=prefetched_artists
    )
    playlists = _build_search_playlists(query, artist_profile, songs)
    return jsonify(
        {
            "artist_profile": artist_profile,
            "playlists": playlists,
            "songs": songs,
            "count": len(songs),
            "source": source,
        }
    )


@app.get("/api/playlist")
def api_playlist() -> Response | tuple[Response, int]:
    query = (request.args.get("query") or request.args.get("q") or "").strip()
    title = (request.args.get("title") or "").strip()
    if not query:
        return jsonify({"error": "Missing playlist query"}), 400
    return jsonify(get_playlist_tracks(query=query, title=title))


_NOISE_BRACKET_RE = re.compile(
    r"[\(\[][^)\]]*(?:official|music\s*video|video|audio|lyrics|lyrical|4k|uhd|hd|visualizer|full\s*song)[^)\]]*[\)\]]",
    re.IGNORECASE,
)
_NOISE_TEXT_RE = re.compile(
    r"\b(?:official\s+music\s+video|official\s+video|official\s+audio|music\s+video|lyrics|lyrical|4k|uhd|hd)\b",
    re.IGNORECASE,
)
_GENERIC_ARTIST_NOISE = {
    "official",
    "music",
    "topic",
    "vevo",
    "records",
    "channel",
    "tv",
    "studio",
    "and",
    "feat",
    "ft",
}


def _clean_music_text(text: str) -> str:
    """Normalize track title or artist text for strict similarity comparisons."""
    decoded = html.unescape(text or "")
    no_brackets = _NOISE_BRACKET_RE.sub(" ", decoded)
    no_noise = _NOISE_TEXT_RE.sub(" ", no_brackets)
    alnum = re.sub(r"[^a-z0-9\s]", " ", no_noise.lower())
    return re.sub(r"\s+", " ", alnum).strip()


def _tokenize_words(text: str) -> set[str]:
    cleaned = _clean_music_text(text)
    return {tok for tok in cleaned.split() if tok}


def _parse_youtube_title_and_artist(raw_title: str, author_name: str = "") -> tuple[str, str]:
    """Split 'Artist - Song Title (Official Video)' into (title, artist)."""
    cleaned_raw = _NOISE_BRACKET_RE.sub(" ", html.unescape(raw_title or "")).strip()
    primary_segment = cleaned_raw.split("|")[0].strip()
    expected_title = primary_segment
    expected_artist = author_name.strip()

    if " - " in primary_segment:
        left, right = primary_segment.split(" - ", 1)
        left_clean = left.strip()
        right_clean = right.strip()
        if left_clean and right_clean:
            # Usually "Artist - Song Title", unless author_name matches right side.
            if expected_artist and expected_artist.lower() in right_clean.lower():
                expected_title = left_clean
            else:
                expected_title = right_clean
                expected_artist = f"{left_clean} {expected_artist}".strip()

    return expected_title, expected_artist


def _is_strict_track_match(
    expected_title: str,
    expected_artist: str,
    candidate_name: str,
    candidate_artists: str,
) -> bool:
    """Require >= 0.70 normalized title word-overlap AND at least one matching artist word."""
    exp_title_tokens = _tokenize_words(expected_title)
    cand_title_tokens = _tokenize_words(candidate_name)
    if not exp_title_tokens or not cand_title_tokens:
        return False

    union_tokens = exp_title_tokens | cand_title_tokens
    jaccard = len(exp_title_tokens & cand_title_tokens) / len(union_tokens)
    if jaccard < 0.70:
        return False

    exp_artist_tokens = {
        tok for tok in _tokenize_words(expected_artist) if len(tok) > 1 and tok not in _GENERIC_ARTIST_NOISE
    }
    cand_artist_tokens = {
        tok for tok in _tokenize_words(candidate_artists) if len(tok) > 1 and tok not in _GENERIC_ARTIST_NOISE
    }
    if not exp_artist_tokens or not cand_artist_tokens:
        return False

    return bool(exp_artist_tokens & cand_artist_tokens)


def _fetch_youtube_oembed_meta(video_id: str) -> tuple[str, str]:
    """Resolve YouTube video (title, artist) via lightweight oEmbed (no bot-check)."""
    try:
        resp = http_session.get(
            "https://www.youtube.com/oembed",
            params={
                "url": f"https://www.youtube.com/watch?v={video_id}",
                "format": "json",
            },
            timeout=REQUEST_TIMEOUT_SEC,
        )
        resp.raise_for_status()
        payload = resp.json()
        raw_title = str(payload.get("title") or "").strip()
        raw_author = str(payload.get("author_name") or "").strip()
        raw_author = re.sub(r"\s*-\s*Topic$", "", raw_author, flags=re.IGNORECASE)
        raw_author = re.sub(r"VEVO$", "", raw_author, flags=re.IGNORECASE).strip()
        return _parse_youtube_title_and_artist(raw_title, raw_author)
    except (requests.RequestException, ValueError):
        return "", ""


def _probe_audio_url_ok(url: str) -> bool:
    """Verify a candidate audio URL responds with HTTP 200/206."""
    if not url or not _is_safe_public_stream_url(url):
        return False
    try:
        resp = http_session.get(
            url,
            headers={"Range": "bytes=0-0", "Accept": "*/*"},
            stream=True,
            timeout=3.0,
        )
        ok = resp.status_code in (200, 206)
        resp.close()
        return ok
    except requests.RequestException:
        return False


def _resolve_saavn_by_id(
    saavn_id: str,
    expected_title: str = "",
    expected_artist: str = "",
) -> str:
    """Fetch a 320kbps/160kbps direct CDN link for a JioSaavn song ID."""
    for base_url in SAAVN_SONG_DETAIL_MIRRORS:
        if _is_mirror_cooling_down(base_url):
            continue
        try:
            resp = http_session.get(
                f"{base_url}/{quote(saavn_id, safe='')}",
                headers={"User-Agent": BROWSER_USER_AGENT},
                timeout=PIPED_TIMEOUT_SEC,
            )
            resp.raise_for_status()
            payload = resp.json()
        except (requests.RequestException, ValueError):
            _mark_mirror_down(base_url)
            continue

        data = payload.get("data")
        items = data if isinstance(data, list) else ([data] if isinstance(data, dict) else [])
        for item in items:
            if not isinstance(item, dict):
                continue
            if expected_title and expected_artist:
                cand_name = html.unescape(str(item.get("name") or item.get("title") or "")).strip()
                cand_artists = _extract_saavn_artists(item)
                if not _is_strict_track_match(
                    expected_title, expected_artist, cand_name, cand_artists
                ):
                    continue
            url = _pick_saavn_download_url(item.get("downloadUrl"))
            if url:
                return url
    return ""


def _resolve_saavn_stream_by_query(
    search_query: str,
    expected_title: str = "",
    expected_artist: str = "",
) -> str:
    """Resolve a Saavn CDN stream ONLY when title (>= 0.70 Jaccard) AND artist match."""
    clean_q = search_query.strip()
    if not clean_q:
        return ""

    if not expected_title or not expected_artist:
        parsed_title, parsed_artist = _parse_youtube_title_and_artist(clean_q)
        expected_title = expected_title or parsed_title
        expected_artist = expected_artist or parsed_artist

    if not expected_title or not expected_artist:
        return ""

    for mirror_url in SAAVN_SONG_MIRRORS:
        if _is_mirror_cooling_down(mirror_url):
            continue
        try:
            resp = http_session.get(
                mirror_url,
                params={"query": clean_q, "limit": 5},
                headers={"User-Agent": BROWSER_USER_AGENT},
                timeout=PIPED_TIMEOUT_SEC,
            )
            resp.raise_for_status()
            payload = resp.json()
        except (requests.RequestException, ValueError):
            _mark_mirror_down(mirror_url)
            continue

        data = payload.get("data")
        raw_items = (
            (data.get("results") or [])
            if isinstance(data, dict)
            else (data if isinstance(data, list) else (payload.get("results") or []))
        )
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            cand_name = html.unescape(str(item.get("name") or item.get("title") or "")).strip()
            cand_artists = _extract_saavn_artists(item)
            if not _is_strict_track_match(
                expected_title, expected_artist, cand_name, cand_artists
            ):
                continue
            url = _pick_saavn_download_url(item.get("downloadUrl"))
            if url:
                return url
    return ""


def _resolve_piped_or_invidious_audio(video_id: str) -> str:
    """Extract highest-bitrate audio/mp4 (m4a) URL from public Piped/Invidious nodes."""
    req_headers = {"User-Agent": BROWSER_USER_AGENT, "Accept": "application/json"}

    for instance in PIPED_INSTANCES:
        if _is_mirror_cooling_down(instance):
            continue
        try:
            resp = http_session.get(
                f"{instance}/streams/{quote(video_id, safe='')}",
                headers=req_headers,
                timeout=PIPED_TIMEOUT_SEC,
            )
            resp.raise_for_status()
            payload = resp.json()
        except (requests.RequestException, ValueError):
            _mark_mirror_down(instance)
            continue

        streams = payload.get("audioStreams") or []
        candidates = [
            s for s in streams if isinstance(s, dict) and s.get("url")
        ]
        m4a_candidates = [
            s
            for s in candidates
            if "mp4" in str(s.get("mimeType") or "").lower()
            or "m4a" in str(s.get("codec") or "").lower()
        ]
        ranked = sorted(
            m4a_candidates or candidates,
            key=lambda s: int(s.get("bitrate") or 0),
            reverse=True,
        )
        for stream in ranked[:2]:
            candidate_url = str(stream.get("url") or "")
            if _probe_audio_url_ok(candidate_url):
                return candidate_url

    for instance in INVIDIOUS_INSTANCES:
        if _is_mirror_cooling_down(instance):
            continue
        try:
            resp = http_session.get(
                f"{instance}/api/v1/videos/{quote(video_id, safe='')}",
                headers=req_headers,
                timeout=PIPED_TIMEOUT_SEC,
            )
            resp.raise_for_status()
            payload = resp.json()
        except (requests.RequestException, ValueError):
            _mark_mirror_down(instance)
            continue

        formats = payload.get("adaptiveFormats") or []
        candidates = [
            f
            for f in formats
            if isinstance(f, dict)
            and f.get("url")
            and str(f.get("type") or "").lower().startswith("audio/")
        ]
        m4a_candidates = [
            f for f in candidates if "audio/mp4" in str(f.get("type") or "").lower()
        ]
        ranked = sorted(
            m4a_candidates or candidates,
            key=lambda f: int(f.get("bitrate") or 0),
            reverse=True,
        )
        for fmt in ranked[:2]:
            candidate_url = str(fmt.get("url") or "")
            if _probe_audio_url_ok(candidate_url):
                return candidate_url

    return ""


def _resolve_itunes_preview_url(
    query: str,
    expected_title: str = "",
    expected_artist: str = "",
) -> str:
    """Return iTunes previewUrl ONLY when both title (>= 0.70) and artist strictly match."""
    clean_q = query.strip()
    if not clean_q:
        return ""
    if not expected_title or not expected_artist:
        parsed_title, parsed_artist = _parse_youtube_title_and_artist(clean_q)
        expected_title = expected_title or parsed_title
        expected_artist = expected_artist or parsed_artist
    if not expected_title or not expected_artist:
        return ""

    try:
        resp = http_session.get(
            ITUNES_SEARCH_URL,
            params={"media": "music", "entity": "song", "limit": 5, "term": clean_q},
            headers={"User-Agent": BROWSER_USER_AGENT},
            timeout=PIPED_TIMEOUT_SEC,
        )
        resp.raise_for_status()
        results = [r for r in (resp.json().get("results") or []) if isinstance(r, dict)]
        for item in results:
            cand_name = str(item.get("trackName") or "")
            cand_artist = str(item.get("artistName") or "")
            if _is_strict_track_match(
                expected_title, expected_artist, cand_name, cand_artist
            ):
                if preview := str(item.get("previewUrl") or ""):
                    return preview
    except (requests.RequestException, ValueError):
        pass
    return ""


@app.get("/api/play")
def api_play() -> Response | tuple[Response, int]:
    track_id = (request.args.get("id") or "").strip()
    fallback_q = (request.args.get("q") or "").strip()
    expected_title = (request.args.get("title") or "").strip()
    expected_artist = (request.args.get("artist") or "").strip()
    if not track_id and not fallback_q and not expected_title:
        return jsonify({"error": "Missing track id or query"}), 400

    cache_key = f"stream-v2:{track_id or fallback_q.lower()}:{expected_title.lower()}:{expected_artist.lower()}"
    if cached := stream_cache.get(cache_key):
        if isinstance(cached, dict) and cached.get("url"):
            return jsonify({"stream_url": cached["url"], "is_preview": bool(cached.get("is_preview"))})
        if isinstance(cached, str):
            return jsonify({"stream_url": cached, "is_preview": False})

    video_id = ""
    if track_id.startswith("yt-"):
        video_id = track_id[3:]
    elif track_id and not track_id.startswith(("saavn-", "itunes-")):
        video_id = track_id

    resolved_url = ""
    is_preview = False

    # Tier 1: JioSaavn Direct Stream API (strict title + artist verification)
    if track_id.startswith("saavn-"):
        resolved_url = _resolve_saavn_by_id(
            track_id[6:],
            expected_title=expected_title,
            expected_artist=expected_artist,
        )

    if not resolved_url and video_id and (not expected_title or not expected_artist):
        oembed_title, oembed_artist = _fetch_youtube_oembed_meta(video_id)
        expected_title = expected_title or oembed_title
        expected_artist = expected_artist or oembed_artist

    query_text = fallback_q or f"{expected_title} {expected_artist}".strip()
    if not resolved_url and query_text:
        resolved_url = _resolve_saavn_stream_by_query(
            query_text,
            expected_title=expected_title,
            expected_artist=expected_artist,
        )

    # Tier 2: Public Piped / Invidious Audio-Only Stream Instances (exact video_id, no yt-dlp)
    if not resolved_url and video_id:
        resolved_url = _resolve_piped_or_invidious_audio(video_id)

    # Tier 3: Guaranteed Direct CDN Fallback (strict title+artist iTunes previewUrl)
    if not resolved_url and query_text:
        resolved_url = _resolve_itunes_preview_url(
            query_text,
            expected_title=expected_title,
            expected_artist=expected_artist,
        )
        if resolved_url:
            is_preview = True

    if not resolved_url:
        return jsonify({"error": "Exact stream unavailable"}), 404

    stream_cache.set(cache_key, {"url": resolved_url, "is_preview": is_preview})
    return jsonify({"stream_url": resolved_url, "is_preview": is_preview})


@app.get("/api/stream")
def api_stream() -> Response | tuple[Response, int]:
    target_url = (request.args.get("url") or "").strip()
    return _stream_upstream_url(target_url)


_start_prewarm_thread()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", 5000)))

