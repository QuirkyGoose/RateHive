# RateHive

A multi-option Twitch predictions overlay for OBS, with a settings dashboard,
live preview, and a generated Browser Source URL.

Dynamic outcome bars are tinted by your top bettors' Twitch chat colors,
animated bettor popups show who is betting and how much, and results are
celebrated with sparkle confetti.

## Features

- 2–10 option predictions with proportional live bars, percentages, voter counts, and countdown timer
- Live "who is betting" popups with viewer avatar, name, points, and backed option
- Top-predictor chat-color tinting, or curated color themes (Neon Cyber, Sunset Gold, Royal Amethyst, Emerald Mint)
- Lock and result animations with confetti (paid / refunded states)
- Extensive dashboard customization: layout, fonts, corner radius, popups, and confetti — every setting updates the preview and OBS URL in real time

## Quick start

1. Host this folder on any static host (for example GitHub Pages) and open `index.html`.
2. Try the interactive sandbox on the dashboard — no login needed to preview predictions and change settings.
3. Click **Connect with Twitch** and authorize.
4. Customize your overlay in the dashboard, then copy the generated **OBS Browser Source URL** (keep it private — it contains your access token).
5. In OBS Studio add a Browser Source with width `1920` and height `1080`, paste the URL, and uncheck **"Shutdown source when not visible"** so the connection stays alive across scene switches.

## Local preview

Serve the folder with any static file server (opening via `file://` will not work for Twitch login), for example:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000/index.html`. The sandbox preview works without logging in.

## Deployment

This is a plain static site (`index.html` at the root, plus `css/` and `js/`).
For GitHub Pages: push these files to a branch and select **Settings → Pages → Deploy from a branch → `(root)`**.
The included `.nojekyll` file keeps Pages serving the files exactly as-is.

## Setup guide

See `README.html` (linked as **Setup Tutorial & Features Guide** in the dashboard) for full OBS setup instructions.
