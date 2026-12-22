---
paths:
  - "src/**"
---

# Hexagonal architecture (ports and adapters)

Decision: `src/` follows hexagonal architecture. All code goes into this structure.

## Layers

```
src/
  domain/              Pure business model: types, value objects, rules, domain errors.
    reference/         Static reference data: categories, shop types, localities.
  application/         Use cases, one function per user action, grouped in one file per Lambda, plus the ports they need.
    ports/             Interfaces for everything outside the core (repositories, history, image storage, identity, QR key store).
  adapters/
    inbound/http/      Route handlers per Lambda, router, caller extraction, request parsing and validation, HTTP response mapping.
    outbound/          Port implementations: dynamodb/, s3/, cognito/, ssm/, fixture/ (local mode).
  main/                Composition root: one entry file per Lambda, plus adapters.ts, which reads the environment and builds the adapters.
```

## Dependency rule

Imports point inward only: `adapters` and `main` import from `application` and `domain`. `application` imports from `domain`. Nothing else.

- `domain/` imports only from `domain/`. No AWS SDK, no `process.env`, no I/O, no HTTP types.
- `application/` imports only from `domain/` and `application/`. Use cases depend on port interfaces, never on a concrete adapter.
- `adapters/` never import from other adapters. Inbound adapters call use cases. Outbound adapters implement ports.
- `main/` is the only place that knows which adapter implements which port.
- ESLint enforces this rule (`no-restricted-imports` per layer, plus bans on `process.env` and `isLocalMode()` in `domain/` and `application/`) in `eslint.config.js`. Run `npm run lint` to check.

## Placement rules

- AWS SDK clients (`@aws-sdk/*`) live only in `adapters/outbound/`.
- HTTP concepts (status codes, `APIGatewayProxyEvent`, JSON response shape, request body parsing) live only in `adapters/inbound/http/`.
- Business invariants (price rules, snapshot immutability, QR signing rules, discovery ranking) live in `domain/`. Input format checks on raw requests live in the inbound adapter.
- Local mode is a choice of adapters in `main/`, for example the fixture identity adapter instead of Cognito. Do not branch on `isLocalMode()` inside `domain/` or `application/`.
- Read environment variables and config in `main/` and pass them into adapters as plain values.
- Unit-test use cases with in-memory fakes of the ports. Do not mock the AWS SDK in use case tests.
- When you add or move a Lambda entry file in `main/`, update its `EntryPoints` and `Handler` in `template.yaml` in the same change.
