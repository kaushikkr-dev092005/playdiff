# Nexus build log

This log is meant to hold dated, sanitized records of development work done through a coding agent connected to Fireworks Nexus.

## Status: no Nexus-assisted development recorded

| Date (UTC) | Agent | Connected to Nexus? | Work | Evidence |
|---|---|---|---|---|
| 2026-12-14 → 2026-12-15 | Kiro CLI (session `sess_c8934288…`) | **No.** The agent's model was not routed through Fireworks Nexus, and no Nexus quickstart configuration was present in the workspace (`.kiro/settings/mcp.json` absent). | The original build of this repository | Local git history and the files themselves |
| 2026-12-17 → 2026-12-18 | A second AI coding assistant (not Kiro), directed by Praveen Kumar Pranjal | **No.** The assistant's model was not routed through Fireworks Nexus. | The hardening pass: server and studio fixes, validation of imported decisions, the ambiguity check, the live smoke test, the submission notes and the demo script | Pull request 1 on the original repository |

PlayDiff makes no claim of Nexus-assisted development for this work.

To record real Nexus use, follow https://docs.fireworks.ai/nexus/quickstart, then add one row per substantive task with these columns:

- date
- task
- changed modules
- the verifiable output (test name or command)
- commit SHA

Keep dashboards, emails and raw requests out of this file.

## Runtime (product) use of Nexus

Product runtime use is separate from coding-agent use. The server's propose and repair routes call `https://api.fireworks.ai/inference/v1` with model `auto`. This path is **unverified**: no `FIREWORKS_API_KEY` was available, so `npm run smoke:live` printed `UNVERIFIED` and made no call.
