set shell := ["bash", "-euo", "pipefail", "-c"]

# Void project slug on ASU Vibe Hosting
app := "scrum-poker"

# List recipes
default:
    @just --list

# Run the app locally with the Void dev server (http://localhost:5173/)
local:
    pnpm dev

# Deploy to ASU Vibe Hosting (always --platform void, never a personal Cloudflare account)
deploy:
    pnpm exec void deploy --platform void --project {{ app }}
