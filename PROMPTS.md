# 4-Hour Coding Interview Prompt Playbook

Quick copy-paste prompts for an AI-assisted 4-hour build interview. Fill in `[brackets]` and paste directly into chat.

---

## Time Budget Cheat Sheet
- **0:00 – 0:20 (Scope & Plan):** Read prompt, clarify requirements, write `PLAN.md`, pick stack.
- **0:20 – 0:50 (Walking Skeleton):** Scaffold app, types/schema, base layout, green build + dev server.
- **0:50 – 2:30 (Core Vertical Slices):** Build the hardest/most valuable user flows end-to-end first.
- **2:30 – 3:20 (Secondary Features + Browser E2E):** Fill gaps, test real flows in browser, handle edge cases.
- **3:20 – 4:00 (Hardening & Demo Prep):** Fix rough edges, verify clean build/tests, write concise `README.md` with trade-offs.

> **Tip (Antigravity slash commands):** Use `/plan` for Phase 0, `/grill-me` if requirements are ambiguous, `/browser` to visually test your running app, and `/compact` if the conversation gets long mid-interview.

---

## Phase 0: Spec Breakdown & Architecture Blueprint (0:00 – 0:20)

```text
Here is the interview prompt:
[PASTE PROMPT HERE]

We have a strict 4-hour budget. Do NOT write implementation code yet.
Produce a concise PLAN.md covering:
1. Clarifying assumptions & explicit non-goals (what we will skip to stay focused).
2. Stack choice (boring, fast to iterate, minimal dependencies).
3. Data model / API contract (exact types & endpoints).
4. 4–6 ordered vertical slices, starting with the riskiest/most core end-to-end path.
5. Verification strategy (unit/API tests + browser E2E checks).

Flag any ambiguities or edge cases I should clarify with the interviewer before we start.
```

---

## Phase 1: Walking Skeleton / Scaffold (0:20 – 0:50)

```text
Implement Slice 0 (walking skeleton) from PLAN.md:
- Initialize the project structure, dependencies, and config.
- Define shared TypeScript types / Pydantic schemas and the persistence layer (or in-memory store if specified).
- Add a working health endpoint / sample route and base UI shell.
- Initialize git and verify typecheck, lint, and dev server startup.

Keep dependencies minimal. Report the exact commands to run dev, test, and build.
```

---

## Phase 2: Vertical Slice Implementation (0:50 – 2:30)

```text
Implement Slice [N]: [SHORT DESCRIPTION].

Requirements:
- End-to-end: backend/API + state/persistence + UI + error/loading/empty states.
- Keep code modular and easy for me to explain line-by-line.
- Add focused tests for the core logic and edge cases.
- Run typecheck, lint, and tests before finishing.

When done, give me a 5-bullet summary of the files touched and key design choices.
```

---

## Phase 3: Browser E2E Verification & Edge-Case Audit (2:30 – 3:20)

```text
Start the dev server (if not running) and verify the live app at http://localhost:[PORT] in the browser:
1. Walk through the primary user journey end-to-end: [FLOW 1, FLOW 2].
2. Check for any browser console errors, uncaught exceptions, or failed (4xx/5xx) network requests.
3. Test edge cases: empty input, invalid input, rapid clicks, page refresh persistence, and narrow viewport.
4. Fix any bugs found and re-verify until the flow is completely clean.
```

---

## Phase 4: Polish, Review & Finish Line (3:20 – 4:00)

```text
We have [30] minutes left. Do NOT add new features. Do a hardening & submission pass:
1. Audit `git diff` for dead code, console.logs, hardcoded secrets, unhandled errors, or race conditions.
2. Run full lint, typecheck, build, and test suite and ensure everything passes cleanly from a fresh state.
3. Update README.md with:
   - Setup & run instructions (copy-pasteable)
   - Architecture overview & key trade-offs made for the 4-hour scope
   - What I would improve next with more time
```

---

## Emergency & Utility Prompts

### 1. Doom-Loop Breaker (use after 2 failed fix attempts)
```text
STOP editing. We're looping on this bug.
Error / symptom:
[PASTE EXACT STACK TRACE OR CONSOLE ERROR]

Inspect only the directly relevant files. In 3 sentences max:
1. State the exact root cause (with file + line).
2. State why the previous fix didn't address it.
3. Propose the smallest possible fix and how we'll verify it.
Wait for my go-ahead before editing.
```

### 2. Scope-Cut Triage (when running behind schedule)
```text
We have [X] minutes left and still have these items: [LIST].
Rank them by demo impact vs. implementation risk. Tell me what to cut, what to stub cleanly, and the exact order to finish the rest so we end with a rock-solid, shippable app.
```

### 3. Pre-Demo Walkthrough Prep (so you own every line of code)
```text
Give me a 2-minute engineering walkthrough of our codebase I can present to the interviewer:
- High-level architecture & data flow
- Most interesting technical decision + trade-off
- Any known limitations and how we'd scale/harden them in production
```

### 4. Strict Diff Review
```text
Review our current `git diff` as a staff engineer. Flag only real issues: bugs, race conditions, security holes, missing edge cases, or confusing code. Skip nitpicks.
```
