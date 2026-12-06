# Singapura 4X (cloned copy)

A static copy of the published site at https://singapura-4x.alyoechosys.dev/ , cloned on 6 December 2026 by downloading the site's published files (HTML, JS, CSS, JSON data, CSVs and assets). Nothing here was rebuilt from source; this is the site's own release bundle, kept intact.

## Attribution and licence

Singapura 4X is a fork of **usaciv** by **Andrej Karpathy**, released under the **MIT License**. Original usaciv: https://karpathy.ai/usaciv

The MIT licence text ships with the site and is kept in `LICENSE.txt` (both at the repo root and inside `_release/28d940b03d89fdec81105bdd2f373ac0bdff438f/`).

## Contents

- `index.html` - the site's entry page
- `_release/28d940b03d89fdec81105bdd2f373ac0bdff438f/` - the published release bundle: `js/` modules, `css/`, `data/` JSON, and the CSV / ZIP downloads the site offers

## Running it

Serve the folder over any static file server (ES modules need http, not file://):

    python3 -m http.server

then open http://localhost:8000/ .
