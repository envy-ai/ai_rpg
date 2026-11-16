# FavorApi

`FavorApi.register(app,{runtime,runMutation,includePlayerList:true})` registers focused favor HTTP adapters. Supply a [FavorRuntime](FavorRuntime.md) instance and `runMutation({actorIds},work)` using the host's shared admission/runtime/player exclusion boundary. Set `includePlayerList:false` when the host retains its existing `/api/player/favors` registration and delegates its response to `runtime.listPayload`.

Routes:

- `GET /api/player/favors`: mixed faction/individual rows, independent provider enable flags, exact IDs and unavailable reasons. `includeLocked=true` retains locked faction rows.
- `GET /api/favors/:providerKind/:providerId/:favorId/targets`: exact owned charged-item choices for a refill guarantee, with native pool/usage display and eligibility reasons.
- `GET /api/favors/individual/:providerId`: provider's definitions; hidden providers are omitted.
- `PUT /api/favors/individual/:providerId`: replace a provider's full definition list with `{favors:[...]}`, preserving existing identities/icons and retiring removed entries. All definitions validate before installation.
- `POST /api/favors/individual/:providerId`: create an ordinary definition for a living canonical provider. The server assigns ID and provider identity snapshot. Creation alone grants nobody access.
- `PUT /api/favors/individual/:providerId/:favorId`: edit the exact definition without changing its provider/ID.
- `DELETE /api/favors/individual/:providerId/:favorId`: retire the exact definition and clean all active grants/usage, preserving historical receipts/reservations.
- `DELETE /api/favors/individual/:providerId/:favorId/grants/:beneficiaryId`: explicitly revoke one entitlement, preserving cooldown and historical receipts.

Definition bodies cannot supply server-owned source/history/operation/provider fields. Authoritative model normalizers validate effects, presence and target rules before mutation. Mutations emit `favors_updated` through the supplied host callback. Errors include their original message and stack for the native persistent error UI. Activation remains on the existing chat turn rather than introducing a second action endpoint.

The host favor subsection also registers `POST /api/favors/individual/:providerId/:favorId/regenerate` with optional `{notes}`. It reuses the base-context native prompt/correction/log lifecycle, versioned individual-favor schema, shared effect parser and exact runtime/provider/favor freshness checks. ID/provider and per-recipient cooldown histories remain unchanged; definitions use the newly reviewed generated content. Faction backfill and regeneration use the versioned v2 include/schema, canonical availability and append-only reputation installation.
