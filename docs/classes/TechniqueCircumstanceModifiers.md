# Technique circumstance modifiers

Standard native tools, TinyBrain plans, explicit UI Use, and scheduled NPC
techniques all gather modifiers for their rolled attack, unopposed skill, and
opposed checks before applying effects or paying costs. The assessment uses the
selected mechanics, the acting character, actual targets, current location and
recent scene context. It uses the same circumstance guidance and signed modifier
validation as ordinary attacks. Existing changes from gear, statuses, and
need levels already contribute through the native resolvers.

An assessment returns ordered XML with one check entry per distinct roll and
target. An empty entry explicitly means no modifier applies. An unopposed check
uses acting character modifiers. An attack or opposed check can also include
defender or opponent modifiers. Positive defender or opponent amounts work
against the actor. Each modifier has a reason and an integer amount from -10
through 10. The game retries invalid XML or amounts before rolling. In a
TinyBrain player action plan, the assessment uses the parent conversation and
the prior committed results in that plan. It uses the existing scene and the
character descriptions, status, needs, and equipment from that context. The
assessment supplies live health and binds each check to the acting character and
target by ID, with one record per character even for self-targeted techniques.
Standalone assessments and characters outside the supplied roster receive compact
descriptions, current need sentences, status summaries, and equipped item names.
The assessment includes scene details when that location is outside the supplied
context.

When an ordinary single or area attack names a known technique that can target its defender, the routing
preserves the ordinary modifiers for the target's one unambiguous saved
attack check. Routed area attacks also preserve the ordinary positional defense
modifier. Extra or ambiguous checks receive their own assessment. Damage
effectiveness remains a separate target assessment.

The technique service batches modifier gathering before rolling. Shared effects
reuse their common check, and area attacks share a die while each target keeps
its own modifiers. Automatic checks, insufficient-resource attempts, and
committed replays require no assessment. The signed values and reasons are
stored in the ordinary roll data inside the technique receipt.
