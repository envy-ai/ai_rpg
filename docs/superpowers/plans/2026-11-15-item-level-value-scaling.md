# Item value scaling from saved price anchors

## Approved behavior

Add a configurable formula for per-unit item value in addition to the existing
model-authored rarity variants. The approved default is:

```yaml
formulas:
  items:
    value: "base_price * (5 + level) / (5 + base_level)"
```

`base_price` is the observed price at `base_level`; `level` is the concrete item's
absolute target level. This is the pre-solved form of the proposed growth curve
`coefficient + coefficient * level / 5`. It reproduces the anchor price at its
source level. For an anchor of 100 at level 5, level 1 costs 60 and level 10 costs
150. Preserve floating point intermediate values and round only the final
per-unit value to the nearest integer. Multiply stack quantities afterward.

Anchors belong to each canonical family and rarity. Existing items use the
lowest-level valid copy in that group; ties resolve deterministically through
the existing canonical design and stable identity. Do not infer a raw price by
reversing already rounded derived values. Store the anchor and provenance so
copying, splitting, hydration, repeated migration and level changes cannot
compound the multiplier or introduce rounding drift.

An old rarity tier with no extant copy remains unanchored until its first real
known-level materialization establishes an observed price at that level. This
does not claim an unknown historic level-1 value. Unbound legacy records remain
usable and must not require migration solely because value scaling was added.

## Integration

Use the native FormulaEvaluator and configuration validation lifecycle. Permit
`base_price`, `base_level` and `level`; retain explicit zero. Reject malformed
expressions, unknown variables, invalid levels, negative or nonfinite results,
and unsafe integer final prices with useful field paths and preserved causes.
No clamping or silent replacement formula is permitted.

Persist per-rarity anchors separately from immutable intrinsic variant mechanics,
with enough instance provenance for canonical validation and save/copy behavior.
New family authoring returns a value appropriate to its already-known absolute
generation level; bind that level locally and do not ask the model to repeat it.
Both standard and TinyBrain generation must follow the same contract. No new
LLM calls or runtime symbolic equation solver are needed.

Materialization, level/rarity alterations, legacy conversion, persistence and
configuration reload must derive prices coherently from anchors. Repricing is a
state-change boundary, not a recurring full-world scan during reads or rendering.
Benign derived-price changes must not create new migration conflicts.

Merchant stock needs explicit integration: its existing value overwrite and
independent asking-price quote must not bypass level scaling. Preserve the
merchant's chosen markup while scaling only once. Existing inventory pricing and
haggling consume the final item value and must not apply the level formula again.
Preserve the existing per-rarity authored values; activating the currently unused
rarity-definition value multiplier is outside this change.

## Implementation and verification

1. Add the formula helper and default configuration; validate through native
   startup/reload/save configuration boundaries.
2. Persist anchors and wire canonical family materialization, legacy conversion,
   copies, saves, level/rarity changes and explicit repricing.
3. Update shared standard/TinyBrain authoring and new merchant-stock valuation.
4. Verify arithmetic and invalid formulas, zero/fractional anchors, round-trip
   persistence, lowest-copy selection, separate rarity anchors, idempotent level
   changes, canonical/migration compatibility, reload and merchant price paths.
5. Update relevant class/configuration documentation and the documentation index;
   syntax-check changed code and run affected tests inside the required memory
   containment. Fix real failures and update stale expectations.

Do not restart, reload or mutate the running game, load/save a game, or perform git
operations as part of implementation. Activation remains a separate user action.

Status: implemented and verified. The broader affected run passed 191/191 tests.
After the final saved-review ordering and rollback fixes, the affected migration,
catalogue and value run passed 88/88 tests. All tests ran inside the required
16 GiB/no-swap transient scopes. Final syntax checks passed for 12 production
JavaScript files, and the default plus merged IQ3 YAML formula validated. See
`tmp/item-value-focused-tests-final.log` and
`tmp/item-value-migration-final.log` for results. The running server has not been
restarted or reloaded; activation remains separately authorized.
