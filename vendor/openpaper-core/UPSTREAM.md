# OpenPaper core — copia non modificata

<!-- Riga letta da scripts/openpaper-sync.mjs: non cambiarne il formato. -->
repo: https://github.com/arshit09/OpenPaper
commit: e67942199c314871a0f75d7e979b5bbcc73c5013
date: 2026-12-06T04:55:53-05:00

- **Origine:** `packages/core/` di [OpenPaper](https://github.com/arshit09/OpenPaper) al commit
  [`e679421`](https://github.com/arshit09/OpenPaper/commit/e67942199c314871a0f75d7e979b5bbcc73c5013) del 2026-12-06 («Drop npm's peer flags from the lockfile»).
- **Copiato:** l'intera cartella `packages/core/` (63 file, 11585 righe, di cui 9 file di test
  per 1347 righe) e la `LICENSE` MIT della radice del repository. Nient'altro.
- **Licenza:** MIT, Copyright (c) 2026 OpenPaper contributors (vedi `LICENSE`).
  `src/shaders/presets.generated.ts` contiene valori di preset di Paper Shaders (Apache-2.0, Copyright 2026 Paper):
  vedi `THIRD-PARTY-NOTICES.md` di Studio.

## Regole

- Questa cartella **non si modifica a mano**. Gli adattamenti di Studio vivono in `src/lib/design/`.
- Si aggiorna solo con lo script, che prima mostra cosa cambia:

  ```
  git -C ricerca/OpenPaper pull
  node scripts/openpaper-sync.mjs ricerca/OpenPaper           # prova a secco
  node scripts/openpaper-sync.mjs ricerca/OpenPaper --apply   # sostituisce la copia e questo file
  ```

- I test di OpenPaper (`*.test.ts`, Vitest) restano nella copia per confronto ma non girano in Studio:
  le prove di Studio sul nucleo stanno in `test/design-*.test.ts`.
- `tsconfig.json` della copia estende `../../tsconfig.base.json` di OpenPaper e non si usa: il nucleo si
  compila con la configurazione di Studio.
