// What people may change in an app, decided in one place. The same rule as builder/src/edit-rule-core.ts, which decides what the
// screen offers (server/test/editrule.test.mjs runs the same cases through both, so the two can never say different things).

const PLAIN = ['SingleLineText', 'LongText', 'Email', 'URL', 'PhoneNumber', 'Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year', 'Checkbox', 'Date', 'DateTime', 'Time', 'SingleSelect', 'MultiSelect']
const TYPES = new Set([...PLAIN, 'Attachment', 'LinkToAnotherRecord', 'Links'])

/** Can a field of this kind be changed by people at all? (People fields, formulas, ids and times NocoDB keeps itself cannot.) */
export const canChange = (col) => !col.pk && TYPES.has(col.uidt)

/** The fields the builder ticked for this place, or undefined in older apps that have no such list. */
export const chosenFields = (cfg, where) => (where === 'popup' ? cfg.popupEditFields ?? cfg.editFields : cfg.editFields)

/**
 * May this field be changed here? Only when it was ticked. Older apps without a list: every field except the columns marked
 * read-only, and not the fields with several choices, which could not be changed when those apps were made.
 */
export const mayEdit = (name, col, chosen, locked) => canChange(col) && (Array.isArray(chosen) ? chosen.includes(name) : !locked.has(name) && col.uidt !== 'MultiSelect')
