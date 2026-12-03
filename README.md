# Mesh403 DevOps Interview Demo

[![Zero-Trust SSDLC CI & Live Smoke Test](https://github.com/rafiimafif/mesh403-demo/actions/workflows/ssdlc-ci.yml/badge.svg)](https://github.com/rafiimafif/mesh403-demo/actions/workflows/ssdlc-ci.yml)

Simple, easy-to-present 8-slide deck + live 6-container Zero-Trust Docker demo with Prometheus, Grafana, and production Kubernetes, ArgoCD, Terraform, and CI/CD blueprints.

- **Repository:** https://github.com/rafiimafif/mesh403-demo
- **End-to-End Architecture & Flow Guide:** [ARCHITECTURE_AND_FLOW.md](./ARCHITECTURE_AND_FLOW.md)

## Quick Start

```bash
git clone https://github.com/rafiimafif/mesh403-demo.git
cd mesh403-demo
docker compose up -d --build
```

Check all 6 containers are healthy:
```bash
docker compose ps
```

Stop and clean up:
```bash
docker compose down -v
```

## Live Demo URLs

- **Presentation Deck (Slides + Live Demo + Code):** http://localhost:8080
- **Live Grafana Dashboard:** http://localhost:3000
- **Prometheus Scrape Targets:** http://localhost:9090/targets

## Presentation Keyboard Shortcuts

- `Left` / `Right` : Back / Next slide
- `1` to `8` : Jump directly to a slide
- `N` : Show / Hide easy English speaking script (hide before sharing screen)
- `G` : Open slide list (`Esc` to close)
- `T` : Light / Dark mode
