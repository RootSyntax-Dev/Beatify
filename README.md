# Beatify — Ad-Free Full-Stack Music Streaming Web App

Beatify is a lightweight, ad-free full-stack music streaming web application built with Python Flask, the HTML5 Audio API, JioSaavn and iTunes Catalog APIs, yt-dlp, HTML5, CSS3, and Vanilla JavaScript. It resolves and streams full-length studio tracks directly from cloud audio sources with zero local MP3 storage, HTTP byte-range seeking, artist profile disambiguation, and responsive multi-device playback.

> **Live Demo:** [https://beatify.onrender.com](https://beatify-bd4m.onrender.com)

---

## Key Features

- **Zero-Storage Full-Length Cloud Streaming**
  - Resolves full-length 3–5+ minute studio tracks via JioSaavn catalog endpoints with automatic `yt-dlp` and iTunes metadata fallback.
  - Enforces duration bounds (`90s–540s`) and negative keyword filtering (`jukebox`, `nonstop`, `mashup`, `full album`, `1 hour`, `ai cover`) so every track is an authentic studio recording with zero local audio storage.
- **HTTP Range-Supported Audio Proxy & Pooled Caching**
  - Streams audio through `/api/stream` and `/api/play` with `206 Partial Content` `Range` header forwarding for near-instant playback start and stutter-free scrub-seeking.
  - Combines a persistent `requests.Session()` connection pool, thread-safe 5-minute server-side TTL caching (`10m` for autocomplete, `30m` for resolved stream URLs), client-side in-memory `Map` caching, and silent 50% next-track preloading.
- **Singer Profiles, Curated Playlists & Live Autocomplete Search**
  - Provides a `180ms` debounced `/api/suggest` live dropdown returning up to 4 matching singers and 6 songs as soon as 2+ characters are typed.
  - Performs singer-first disambiguation to render verified artist profile hero banners, clickable artist links across track cards, tracklist rows, and players, and numbered Spotify/JioSaavn-style playlist views with Play All.
- **Multi-Mood & Language Discovery Feed**
  - Pre-warms and serves structured `featured_playlists`, `popular_songs`, and `latest_songs` sections across eight categories: `All`, `Hindi`, `Punjabi`, `Bhojpuri`, `Romantic`, `Lo-Fi`, `Workout`, and `Global`.
- **Responsive Mobile Player, Full-Screen Now Playing Sheet & Dual Themes**
  - Docks a Spotify-style mobile navigation bar flush at the bottom beneath a compact floating mini-player, expanding into a frosted-glass full-screen Now Playing modal (`#fullscreen-player`).
  - Persists Liked Songs and Saved Playlists in `localStorage`, supports keyboard shortcuts (`Space` to play/pause, `ArrowLeft`/`ArrowRight` to seek ±5s, `M` to mute), and includes an icon-only Sun/Moon Light/Dark theme toggle.

---

## Tech Stack

- **Backend**: Python, Flask, Requests, Gunicorn, python-dotenv
- **Frontend**: HTML5, CSS3 (Dual-Theme Glassmorphism & Responsive Grid), Vanilla JavaScript (ES6+), HTML5 Audio API
- **Streaming & Metadata APIs**: JioSaavn Public Catalog Mirrors, iTunes Search API, `yt-dlp`

---

## Project Structure

```text
Beatify/
├── static/
│   ├── css/
│   │   └── style.css
│   └── js/
│       └── app.js
├── templates/
│   └── index.html
├── .gitignore
├── app.py
├── README.md
└── requirements.txt
```

---

## Local Setup

1. Clone the repository:

```bash
git clone https://github.com/RootSyntax-Dev/Beatify.git
cd Beatify
```

2. Create and activate a virtual environment:

Windows PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

macOS / Linux:

```bash
python3 -m venv .venv
source .venv/bin/activate
```

3. Install dependencies:

```bash
pip install -r requirements.txt
```

4. Run the application:

```bash
python app.py
```

Open `http://127.0.0.1:5000` in your browser.

---

## Production Deployment on Render

- **Repository**: [https://github.com/RootSyntax-Dev/Beatify](https://github.com/RootSyntax-Dev/Beatify)
- **Environment**: Python 3
- **Build Command**: `pip install -r requirements.txt`
- **Start Command**: `gunicorn app:app`
- **Health Check Path**: `/api/health`

---

## API Endpoints

| Method | Endpoint | Query Parameters | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/` | — | Serves the main web application UI (`templates/index.html`). |
| `GET` | `/api/health` | — | Health check endpoint returning `{"status": "ok"}`. |
| `GET` | `/api/trending` | `category` (`all`, `hindi`, `punjabi`, `bhojpuri`, `romantic`, `lofi`, `workout`, `global`) | Returns structured `featured_playlists`, `popular_songs`, and `latest_songs` feeds with background pre-warming and 5-minute TTL caching. |
| `GET` | `/api/search` | `q` (search term), `limit` (optional, 1–20) | Returns disambiguated `artist_profile`, matching `playlists`, and authentic full-length `songs`. |
| `GET` | `/api/suggest` | `q` (2+ characters) | Fast autocomplete endpoint returning top 4 singers and 6 songs with 10-minute TTL caching. |
| `GET` | `/api/playlist` | `query` (search query), `title` (optional) | Resolves up to 15 full-length playable tracks for a selected curated or artist playlist. |
| `GET` | `/api/play` | `id` (track or video ID), `q` (optional fallback query) | Lazily resolves and streams full-length audio with `206 Partial Content` `Range` support. |
| `GET` | `/api/stream` | `url` (encoded public audio URL) | Range-supported audio proxy forwarding `206 Partial Content` byte ranges for instant playback and seeking. |

---

Built by **Vinay Kumar Shah** ([@RootSyntax-Dev](https://github.com/RootSyntax-Dev))
