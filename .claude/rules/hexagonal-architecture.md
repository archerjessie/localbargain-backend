---
paths:
  - "src/**"
---

# Hexagonal architecture (ports and adapters)

Decision: `src/` follows hexagonal architecture. New code goes into this structure. Existing code moves into it when touched or during the dedicated refactor.

## Layers

```
src/
  domain/              Pure business model: types, value objects, rules, domain errors, reference data.
  application/         Use cases, one per user action, plus the ports they need.
    ports/             Interfaces for everything outside the core (repositories, image storage, identity, key store, clock).
  adapters/
    inbound/http/      Lambda handlers, router, request parsing and validation, HTTP response mapping.
    outbound/          Port implementations: dynamodb/, s3/, cognito/, ssm/, fixture/ (local mode).
  main/                Composition root: one entry file per Lambda that builds adapters and passes them into use cases.
```

## Dependency rule

Imports point inward only: `adapters` and `main` import from `application` and `domain`. `application` imports from `domain`. Nothing else.

- `domain/` imports only from `domain/`. No AWS SDK, no `process.env`, no I/O, no HTTP types.
- `application/` imports only from `domain/` and `application/`. Use cases depend on port interfaces, never on a concrete adapter.
- `adapters/` never import from other adapters. Inbound adapters call use cases. Outbound adapters implement ports.
- `main/` is the only place that knows which adapter implements which port.

## Placement rules

- AWS SDK clients (`@aws-sdk/*`) live only in `adapters/outbound/`.
- HTTP concepts (status codes, `APIGatewayProxyEvent`, JSON response shape, request body parsing) live only in `adapters/inbound/http/`.
- Business invariants (price rules, snapshot immutability, QR signing rules, discovery ranking) live in `domain/`. Input format checks on raw requests live in the inbound adapter.
- Local mode is a choice of adapters in `main/`, for example the fixture identity adapter instead of Cognito. Do not branch on `isLocalMode()` inside `domain/` or `application/`.
- Read environment variables and config in `main/` and pass them into adapters as plain values.
- Unit-test use cases with in-memory fakes of the ports. Do not mock the AWS SDK in use case tests.

## Migration from the current layout

Delete this section once the refactor is complete.

| Current | Target |
| --- | --- |
| `src/handlers/*.ts` (Lambda entry points) | `src/main/<lambda>.ts` for wiring, `src/adapters/inbound/http/` for routes and handlers, use cases in `src/application/` |
| `src/handlers/router.ts`, `historyRoute.ts` | `src/adapters/inbound/http/` |
| `src/data/*.ts` | Ports in `src/application/ports/`, implementations in `src/adapters/outbound/dynamodb/` and `s3/` |
| `src/data/qrKey.ts` | Port plus `src/adapters/outbound/ssm/` |
| `src/identity/identity.ts`, `caller.ts` | Identity port plus `adapters/outbound/cognito/`. Caller extraction from the request goes to `adapters/inbound/http/` |
| `src/identity/fixture.ts`, `localMode.ts` | `src/adapters/outbound/fixture/`, selected in `src/main/` |
| `src/domain/responses.ts` | `src/adapters/inbound/http/` |
| `src/domain/validation.ts` | Request parsing goes to `adapters/inbound/http/`. Business rules stay in `domain/` |
| `src/domain/snapshot.ts` importing `identity/identity.js` | Remove that import. The domain must not depend on identity infrastructure |
| `src/reference/` | `src/domain/reference/` |

When you move a Lambda entry file, update its `EntryPoints` and `Handler` in `template.yaml` in the same change. Keep `npm test` and `npm run lint` passing after each step.
