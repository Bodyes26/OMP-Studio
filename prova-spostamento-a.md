# Revisione spostamento chat e modifiche non committate (2.1.0)

Ambito: diff `v2.0.2..HEAD` su `src-tauri/src/session_move.rs`, `src/lib/agent/sessionMove.ts` e moduli collegati (chiamanti e chiamati). Requisiti: R-MI-14, R-MI-63, R-MI-101, con precisazioni R-MI-62, R-MI-28, F29/F32/F42.

## File da esaminare

- [ ] src-tauri/src/session_move.rs
- [ ] src/lib/agent/sessionMove.ts
- [ ] src/lib/agent/machineSwitch.ts
- [ ] src/lib/agent/machineTransit.ts
- [ ] src/lib/agent/components/MoveDecisionCard.svelte
- [ ] src/lib/agent/components/MovedSessionDialog.svelte
- [ ] src/lib/stores/copyMove.ts
- [ ] src/lib/stores/copySync.svelte.ts
- [ ] src/lib/agent/session.svelte.ts (ripresa dopo trasferimento)
- [ ] src/lib/agent/components/composer e Chat.svelte (indicatore, Ctrl+Alt, annulla)
- [ ] src/routes/+page.svelte e src/lib/stores/github.svelte.ts (chiamanti)
- [ ] src-tauri/src/rpc/mod.rs, session_index.rs, link/access.rs, lib.rs, pty/mod.rs (chiamanti Rust)
- [ ] test/session-move-safety.test.ts

## Difetti

_(in aggiornamento)_

## Esiti per file

_(in aggiornamento)_
