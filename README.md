# Singapura 4X (cloned copy)

A static copy of the published site at https://singapura-4x.alyoechosys.dev/ , cloned on 6 December 2026 by downloading the site's published files (HTML, JS, CSS, JSON data, CSVs and assets). Nothing here was rebuilt from source; this is the site's own release bundle, kept intact.

## Attribution and licence

Singapura 4X is a fork of **usaciv** by **Andrej Karpathy**, released under the **MIT License**. Original usaciv: https://karpathy.ai/usaciv

The MIT licence text ships with the site and is kept in `LICENSE.txt` (both at the repo root and inside `_release/28d940b03d89fdec81105bdd2f373ac0bdff438f/`).

## Contents

- `index.html` - the site's entry page
- `_release/28d940b03d89fdec81105bdd2f373ac0bdff438f/` - the published release bundle: `js/` modules, `css/`, `data/` JSON, and the CSV / ZIP downloads the site offers

## Known quirk

`_release/28d940b03d89fdec81105bdd2f373ac0bdff438f/js/ui/2-walking-network.zip` is the site's `walking-network.zip` (byte-identical to the original). It has this odd name because GitHub's web uploader added a `2-` prefix and GitHub's web editor cannot rename a binary without corrupting it. The site's "Download the walking network" link points to `walking-network.zip`, so that one download link does not work in this copy; rename the file to `walking-network.zip` in any git client to fix it. Everything else is a faithful copy (the nine `data/*.json` files only gained a trailing newline from the web editor).

## Running it

Serve the folder over any static file server (ES modules need http, not file://):

    python3 -m http.server

then open http://localhost:8000/ .
