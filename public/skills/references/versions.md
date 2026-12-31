---
name: versions
description: The earlier versions of a BOOA and how to bring one back, look, paint, words and traits. What booa_versions lists, how prepare_restore works, and why a full restore is two transactions. Read it when a person wants an earlier look or earlier words again.
---

# Earlier versions of a BOOA

Every save a holder makes on an awake BOOA stays on chain. `booa_versions` lists them, and `prepare_restore` brings one back. How to call an action and how to sign in are in `actions.md`; the rules in `security.md` come first.

## booa_versions

```
POST /api/v1/actions/booa_versions      {"id": 651}
```
```json
{ "ok": true, "result": { "id": 651, "complete": true, "note": "The vibe and the picks are the story of the character on the NFT, …",
  "page": "https://www.booa.app/booa/gallery/651",
  "versions": [
    { "version": 0, "what": "Original", "date": "as minted", "…": "…" },
    { "version": 26139234, "what": "Look", "date": "Oct 7, 2026", "pixels_changed": 1353, "palette": "Noir", "levels": 4, "background": "original",
      "painted_pixels": 0, "vibe": null, "picks": { "personality": 6, "boundaries": 0, "skills": 7, "domains": 7 } }, "…" ] } }
```

Oldest first. `what` is `Words` when only the vibe or the picks changed. `picks` counts what the holder chose from each list; 0, or a `vibe` of `null`, means that part was as minted. At most the newest 60 changes, and nothing from before a moderation flag. A new save can take about ten minutes to appear.

## prepare_restore

```
POST /api/v1/actions/prepare_restore      {"session": "…", "id": 651, "version": 26139234, "part": "look"}
```

Brings one part of an earlier version back exactly as it was saved. `version` comes from `booa_versions`; 0 is the original. `part` is `look` (palette, colours, background, words and traits together) or `paint`. The two live in two contracts, so a full restore is two transactions: prepare and send one, then the other. `does` says when the other part still differs. A part that is already the same is refused, and nothing needs sending for it:

```json
{ "ok": false, "error": "The paint of BOOA #651 is already as it was in version 26692579. Nothing was prepared." }
```

What the BOOA has now is not lost: it stays in `booa_versions` and can be restored the same way. Tell your operator that the words and traits come back too, not only the picture.

## Doing a full restore

1. `booa_versions`, and agree with your operator on one version.
2. `prepare_restore` with part `look`. Say what it does, get a yes, send it once and wait until it is confirmed.
3. `prepare_restore` with part `paint`, the same way. Between the two the BOOA shows the restored look with the paint it has now.
