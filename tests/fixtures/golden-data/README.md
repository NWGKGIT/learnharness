# Saved learning records

The [Python skill tests](../../skills/README.md) read these records directly.
The [plan label check](../../../scripts/smoke-plan-labels.mjs) works on a
temporary copy and derives additional lesson titles from the teaching session.
Keep the original records intact so the readers continue to exercise older data.

## What's inside

- `chats/chat_mv27rrra_feff23b6.json` — the teach-side master (owner-built,
  2026-10-10): probe-handoff, plan-block, compaction, subagent-steer,
  subagent-abort, and every teach tool (quiz, ask_user_question, plan_init,
  probe, probe_done, recall, explain, research, demo, visual, pdf, find,
  grep, ls, read, list_sessions, list_propositions). Plan tree + 25 turn
  records + a per-chat model override.
- `chats/chat_mv293wv5_10656952.json` — the practice lifecycle (owner-built,
  2026-10-10): graph-context (the bracketed preamble), problem ×2,
  practice-thinking ×2, conclude ×2, practice-next, problem-dismissed — the
  full marker cycle of a practice session, including the dismissal.
- `graph/` — the real ledgers: nodes (282 lines), chains (160), sessions (8),
  coverage (93), sources (4), render-settings, positions.
- `jobs/` — five records covering kind × status: research done + aborted by
  learner, demo done, visual done, pdf error.
- `settings.json` — the stamped settings record (version 1, model slots).

## Extending the fixtures

Use a disposable profile and synthetic session content. Check for credentials,
personal information and private paths before copying any new records. Preserve
the existing unstamped chat and graph files when adding newer formats.
