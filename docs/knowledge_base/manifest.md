---
title: "Knowledge Base Manifest"
last_synced: "2026-12-10T00:00:00Z"
version: "0.1.0"
---

# Manifest Index

- entrypoints:
- path: "modules/"  # root directory for modules
- path: "functions/" # api surface
- path: "scripts/"   # tooling that touches public API

- required_files:
- README.md
- package.json
- docs/knowledge_base/index.md
- docs/knowledge_base/template/module.md

- dependencies:
- knowledge_base_tools: true
- mdgen: 1.0.0
