# Solution branch

This branch is the state the workshop works toward. Compare it with `main`: `git diff main solution`.

| Area | Change | Workshop block |
|---|---|---|
| `apps/angular-demo/src/app/catalog/catalog.controller.ts` | The ticket fix. The URL drives the grid, filters reset the page to 1, `switchMap` cancels stale requests, results are cached by query, previous results stay visible while a new query loads, and empty results are classified as `no-products`, `no-match` or `out-of-range`. | The task |
| `apps/angular-demo/AGENTS.md` | Cut to 5 lines. | 2 |
| `apps/angular-demo/.kiro/steering/catalog.md` | Catalog rules, loaded only for `src/app/catalog/**` (`inclusion: fileMatch`). | 2 |
| `servers/proxy/src/index.ts` | `DROP_FIELDS` filled in. The Jira response for JIRA-0321 goes from 37,040 to 9,411 characters and keeps the summary and the Definition of Done. | 3 |
| `apps/angular-demo/.kiro/settings/mcp.json` | Kiro points at the proxy (port 9100). GitHub is off, and the search and results tools of the other servers are hidden. | 3 and 4 |

Check it:

```bash
npm install
npm run gate            # reference tests, typecheck and lint
npm run proxy:rebuild   # only if you want to run the proxy from this branch
```

`npm run kiro:run` restores the buggy catalog code before every run, so run it on `main`, not here.
Block 5 (model and effort) and the optional sub-agent have no files to commit: use
`npm run kiro:run -- --model claude-haiku-5.5` and `npm run subagent:solution`.
