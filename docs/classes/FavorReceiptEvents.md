# FavorReceiptEvents

`suppress(node,tagName)` recognizes only exact committed favor healing notifications on healRecover. `favorReceipt` contains operationId, mutationId, actorId and amount equal to the activation's actual health delta. The target must match the exact committed beneficiary. Mismatches reject with corrective guidance. Unrelated events remain eligible.

`parseGrouped(raw,parseLegacy)` adds the same child-only healing XML/receipt verification to grouped extraction while preserving ordinary independent legacy healing rows. Charge/refill uses native ItemChargeEvents chargeReceipt validation instead of a second charge journal. Standard and TinyBrain paths invoke these receipt checks before event mutation.

Refill results expose both the exact native charge-ledger `operationId` and its `mutationId`, plus actor/item/result facts. The latter is the native ledger operation plus `:charge:` and the exact item ID. Prompt context copies these known references; event suppression validates actor, item and exact amount rather than suppressing another independent adjustment or an entire turn.
