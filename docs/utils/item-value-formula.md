# Item value formula

`utils/item-value-formula.js` exports `FORMULA_PATH`, `resolveItemValueFormula`,
`normalizeItemValueAnchor`, `evaluateItemValue` and `validateItemValueFormula`.

Required configuration `formulas.items.value` accepts `base_price` (observed
per-unit value), `base_level` (that observation's positive absolute level), and
`level` (the target item's positive absolute level). Native
[FormulaEvaluator](../classes/FormulaEvaluator.md) arithmetic/functions apply.
Compiled expressions are cached by expression text.

`evaluateItemValue({basePrice,baseLevel,level},config)` returns `Math.round` of
the final result, without intermediate rounding or clamping. Floating anchors
and explicit zero survive. Invalid levels, malformed formulas, unknown variables,
negative/nonfinite values and unsafe rounded prices throw explicit field/formula
errors with evaluator causes preserved. Startup checks sample inputs; each
materialization checks its actual inputs. Reload preflights affected copies
before changing live configuration.
