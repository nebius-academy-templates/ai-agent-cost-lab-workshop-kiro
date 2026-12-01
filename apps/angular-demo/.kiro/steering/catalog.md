---
inclusion: fileMatch
fileMatchPattern: "src/app/catalog/**"
---

# Catalog feature

- Edit only `src/app/catalog/`. The fix goes in `catalog.controller.ts`.
- `catalog.types.ts` already has the types and constants you need: import them, don't redefine or
  edit them. Don't edit `catalog.controller.spec.ts`; read it to see the exact expected behaviour.
- Keep the `GET /api/products` contract and the controller's public surface (`state$`, `init`,
  `setQuery`, …). No new dependencies.
- The controller holds state in a `BehaviorSubject` exposed as `state$`; tests build it with a fake
  API and assert on its public fields, so the behaviour must be reachable through them.
