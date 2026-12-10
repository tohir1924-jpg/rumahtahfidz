---
title: "Auto-Update Logic"
last_synced: "2026-12-10T00:00:00Z"
---

# Auto-Update Logic (Algorithm)

- Step 1: Scan repository tree for code modules with public exports (via static analysis of source files).
- Step 2: For each module with new/removed exports, locate or create corresponding docs/knowledge_base/template/module.md entry.
- Step 3: Compute a lightweight hash of exports surface and last commit hash; store as Last Synced and hash.
- Step 4: If mismatch detected, run update to MD files and commit a patch with updated Last Synced and hash.
- Step 5: Update manifest/index to reflect new/removed modules.
- Step 6: Schedule re-scan on file system change events or PR events.
