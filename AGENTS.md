# AGENTS.md — 4-Hour Coding Interview Harness

## Operating Mode
This workspace is set up for a time-boxed (4-hour) engineering interview, likely involving a web application. Optimize for **correctness, clarity, working vertical slices, and fast verification**.

## Environment & Tooling
All core tools are pre-installed via `mise` (`~/.local/share/mise/shims` is on `PATH`):
- **JS/TS:** `node` 22, `npm`, `npx`, `pnpm`, `bun`, `tsx`, `typescript`
- **Python:** `python` 3.12, `uv`, `ruff`
- **Browser Automation:** `playwright-mcp` (Chromium pre-installed), `chrome-devtools` MCP, and Antigravity's built-in browser subagent

## Core Engineering Rules
1. **Plan before coding:** For any new feature or repo, align on a brief architecture + data model + ordered vertical slices before writing implementation code.
2. **Vertical slices over horizontal layers:** Build the riskiest / most core end-to-end flow first (UI -> API -> state/DB -> test) before polishing secondary pages.
3. **Boring, standard tech:** Prefer standard, well-known patterns and minimal dependencies. Do not introduce unnecessary frameworks or abstractions.
4. **Always verify after each slice:**
   - Run typecheck, lint, and tests after every meaningful change.
   - For web UI changes, verify in a real browser (check rendered UI, console errors, and failed network requests).
5. **Doom-loop breaker:** If the same bug fails twice in a row, STOP guessing. Read the exact stack trace, browser console, and network response; isolate the failing layer; form a 2-sentence root-cause hypothesis before editing again.
6. **Clean git checkpoints:** Commit working milestones frequently with short, clear messages so any bad experiment can be reverted instantly.
7. **Keep diffs focused:** Avoid unrelated refactors or dead code. Keep components and functions small and readable so the candidate can explain every line in a review.
