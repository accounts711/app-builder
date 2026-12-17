# Handoff: redesigning a record popup with the popup designer (for an agent using Claude in Chrome)

Goal: make a record popup look clean and grouped, using the app builder's own designer. No code, no database changes.

## Open it
1. Sign in to the app builder as an admin (the person signs in; never type passwords yourself).
2. Apps → the app → **Edit**. Go to the page, click the element (grid / kanban / gallery / calendar table / record review table).
3. Right panel → **Record popup layout** (open the section) → **Edit layout (drag & drop)**. A full-screen editor opens.

## The editor
- **Left:** `＋ Design elements` (menu), `Find a field…`, the field list (click = add; ✓ = already placed, click selects it),
  `More fields (n)` (NocoDB system columns: leave them out), Buttons (`＋ Button` makes a new pop-out-only button; select a placed
  button to change its label and colour; what it does is set afterwards in the block's Buttons section).
- **Middle:** the popup as it will look (12 columns, rows 52 px). Drag an element to move it, drag its bottom-right corner to resize.
  Overlapping elements are pushed down. Round `＋` under the canvas = same design menu.
- **Right:** the selected element: Label/Title/Text, **Look** presets, `＋ Colours and styling`, Width/Height, Duplicate, Remove.
- Keys (focus on the canvas, not in a text box): Delete removes · arrows move one cell · ⌘D duplicates · ⌘Z / ⌘⇧Z undo/redo.

## A good recipe
1. **Heading row:** a big field (Look → Text size "Extra large"; or the popup heading field is set outside the editor in "Heading field").
2. **Group boxes** for each topic (`＋ Design elements` → *Group box*, set **Title**, Look → *Banner* or *Card*). Make each box
   12 wide (or 6 + 6 side by side). The box's top row is its title; elements go below it.
3. **Drag fields into the boxes** (left_click_drag from the field to an empty cell inside the box; dropping on the title row
   puts it just below; the box grows to fit). Two fields per row: Width 6 each. Moving a box moves everything in it; drag a
   field outside the box to take it out.
4. **Highlight a few values:** a number or total → *Big number* (it grows to 2 rows); a status → *Pill*; a key date → *Soft blue*;
   a warning or instruction → `＋ Design elements` → *Note*.
   A list of another table's records (attendees of an event) → `＋ Design elements` → *Related records*, then on the right
   pick the link field(s) to follow and tick the columns; set the section's *Popup width* to *Wide* for room.
5. Labels: in `＋ Colours and styling`, **AA** makes small-caps labels (looks tidy in cards). Keep colours to 1–2 accents.
6. Leave out system fields and empty/rarely-used fields; put long text fields full width (12) and 2–3 rows tall.
7. **Save layout**, then the top bar **Preview** → click a record to check the real popup (scroll it). Then **Publish**.

## Practical tips for Chrome automation
- Sizes are easiest via the Width / Height number boxes on the right; moving side by side needs a real drag (left_click_drag).
- Take a screenshot after each drag: positions are on a grid, so aim for the middle of the target cell.
- Useful selectors: `.editor.lay` (editor), `.pal-add .plus` (design menu), `.design-menu button`, `.palette-col button.fld`
  (field rows, name in `.nm`), `.ed-item` (canvas elements; `.sel` = selected, `.grp` = group box), `.preset` (look buttons),
  `.more-style` (colours toggle), `.swatches` (aria-label = "Text colour" / "Background" / …), header buttons "Save layout" / "Cancel".
- The editor lives inside the "Record popup layout" section: if that section is folded shut, the editor is invisible — open it.
- Nothing is saved until **Save layout**; nothing is live until **Publish**. Cancel throws the changes away.
