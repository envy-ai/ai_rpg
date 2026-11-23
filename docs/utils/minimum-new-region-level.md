# Minimum new region level

`utils/minimum-new-region-level.js` shares root `minimum_new_region_level`
formula validation and application across fresh region creation. The shipped
default is `"1"`; `"level - 2"` sets the floor relative to the current player.
The native [FormulaEvaluator](../classes/FormulaEvaluator.md) supplies arithmetic
and functions, with `level` as the only variable.

- `resolveMinimumNewRegionLevelFormula(config)` requires and trims the formula
  string; there is no hidden runtime default.
- `evaluateMinimumNewRegionLevel(config, level, { formulaEvaluator })` accepts a
  positive integer current player level and returns a finite integer minimum.
  Zero and negative integer minima are valid. Fractional results require an
  explicit `floor`, `ceil` or `round` in the formula. Invalid formulas, variables,
  functions, input levels or results throw with the config path and repair
  guidance; evaluator failures retain their cause.
- `validateMinimumNewRegionLevelFormula(config, options)` evaluates at level 1
  for startup/reload and returns the normalized expression. Actual calculations
  validate at their current level, since a formula can fail elsewhere.
- `applyMinimumNewRegionLevel(absoluteLevel, config, level, options)` requires the
  native positive integer absolute result and returns the greater of that
  result and the evaluated minimum, without rounding.

`server.js` applies the helper at direct region generation, pending region
materialization, event/manual/tool entry-stub creation and generated connected
region entry-stub creation. Huge vehicles use the shared event-stub path.
Starting and origin-free generation use their ordinary initial average of 1
before applying the floor. Each call supplies the current player's level at
the calculation, or the existing native level-1 context when no player exists;
invalid levels on an existing player are rejected.

Source-region anchors and selected relative offsets remain saved unchanged.
Pending expansion adds the saved offset once and evaluates the floor again
against the player at expansion time, independently of its provisional
doorway level. The accepted regional average is installed before location
instantiation and population. Existing regions, save hydration, region level
edits, and independent location/NPC offsets do not use this helper. Normal
merged configuration/reloads are read at each calculation.
