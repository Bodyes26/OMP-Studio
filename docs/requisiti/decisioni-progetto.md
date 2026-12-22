# Decisioni di progetto - registro dei requisiti

**Origine:** task S91 (schede M927, M933, M938). **Approvazione:** questionario del 2026-12-22, scelta «Tutta la proposta».

| ID | Stato | Requisito | Scenario |
| --- | --- | --- | --- |
| DEC-001 | Attivo, 2026-12-22 | `project_docs search` e «Chiedi al diario» coprono anche decisioni e requisiti del progetto, non solo diario e documenti tematici. | Una decisione presente solo in `docs/DECISIONS.md` viene trovata. |
| DEC-002 | Attivo, 2026-12-22 | Elenco dei nomi precedenti, versionato e modificabile a mano (`nomi.md`). La ricerca vale nei due sensi e dice quale nome ha prodotto il risultato. | Cercando «corsia» si trova una voce che dice solo «worktree», con l'indicazione del nome. |
| DEC-003 | Attivo, 2026-12-22 | Una decisione può indicare dove vale, quando riesaminarla e da quale è superata. La ricerca lo mostra accanto al risultato; una data passata risulta da riesaminare. Il testo storico non cambia. | Deroga solo Windows con data scaduta: ambito e avviso compaiono insieme al testo originale. |
| DEC-004 | Attivo, 2026-12-22 | Agli agenti viene chiesto di cercare prima di proporre o riaprire una scelta. | La riga nel prompt nomina la ricerca. |
| DEC-005 | Attivo, 2026-12-22 | Nessuna regola viene cancellata o dichiarata inutile in automatico. | Decisione scaduta: resta, con l'avviso. |

Esclusi per scelta: postille automatiche sulle vecchie consegne (M929), segnalazione delle regole poco usate (M930).

## Verifica

| Data | ID | Scenario ed esito |
| --- | --- | --- |
| 2026-12-22 | DEC-001…003, DEC-005 | `test/studio-docs.test.ts` e `test/project-docs.test.ts` superati: registri esterni, nomi nei due sensi, data scaduta, annotazione senza riscrittura, casi ambigui rifiutati. |
| 2026-12-22 | DEC-001 | Ricerca sui documenti di questo repository in 14-33 ms: il Gate R13 compare con la nota «superato da S11-R1». |
| 2026-12-22 | DEC-004 | La riga nel prompt nomina la ricerca. L'effetto sul comportamento degli agenti si osserva solo con l'uso. |
| — | Tutti | Da provare nell'app sulla Nightly, anche «Chiedi al diario». |
