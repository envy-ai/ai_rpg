# ActionItemDetails

For an ordinary player action, the frozen shared context summarizes visible
bound item families by exact family ID, rarity, absolute level, and total
quantity per variant and holder. Unbound items retain exact instance rows. A
populated container retains its own exact row so each contents ledger stays
addressable. Hidden holders use their existing exact representation.

An early `player_action_item_selection` request uses the same shared base before
standard or TinyBrain action resolution. It asks the model to account for direct
and indirect references in the intended action. The item-family search index
supplies a shortlist of matching families for the task message. A family can
show remote matches only when it has no visible local copy. Remote results must
have a resolved location, which appears at the end of each result heading as
`(Location: …)`. Local results stay in the shared context without the suffix.
The XML response is
`<itemFamilySelection>` with zero to ten distinct `<familyId>` children, all
drawn from the displayed local and remote summaries. The named live schema
`item-family-selection.schema.xml` rejects unexpected child tags as they are
generated. The final parser checks the count, uniqueness, and list membership
through the completion's normal validation retry. The request
is skipped when there are no eligible local or remote families. Adventure exit
buttons also skip item-family selection for their automatic movement message.
Typed player actions and custom actions entered during map fast travel remain
eligible for selection.

After acceptance the turn owner appends one native `item-details` notification.
The projection renders an `<expandedItemDetails>` block with the selected
families' existing exact Markdown outlines, grouped by holder. Selected remote
details retain their location suffix. The block includes
instance IDs, rarity, absolute level, counts, and recorded values, and uses the
same index that validated the selection. The frozen base stays byte-identical.
Subsequent prompts receive the expansion through the ordinary `<contextUpdate>`
envelope along with later committed changes. The expansion is transient and
belongs only to that turn.
