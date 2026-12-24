# Layout design guide for AI models

For an AI (Claude, ChatGPT, Gemini…) that is asked to redesign screens made with the NocoDB App Builder. Give the AI **this file and the exported app**, and say what you want changed. It answers with a new file that you import next to the old one.

- Part 1 is for the person. Parts 2 to 10 are for the AI.
- For charts over time there is a longer guide: [mockups/TIME-CHARTS-GUIDE.md](mockups/TIME-CHARTS-GUIDE.md).

---

## 1. For you: how to play around safely

1. In the list of apps, press “Export” on the app's card (or “⬇ Export all” at the top). You get a file ending in `.app-builder.json`. It holds the design only: no rows, no passwords. It does name your tables, fields and people, and it can hold text you typed on pages and the web addresses of n8n workflows, so treat it as private.
2. Give the AI that file and this guide. Ask for something like the prompts below.
3. Save its answer as a `.json` file and press **“⬆ Import”** in the list of apps. It is added as a **new, unpublished app**. Your current app is not touched, and staff can't see the new one.
4. Open it in the builder, press “Preview”, and try it. Don't like it? Delete the copy.
5. To use it: publish the copy, or carry one page across (“📄 Page” → “Copy page as text”, then in the other app “📄 Page” → “Add from a file or text…”).

**One warning:** the copy is a new look at the **same tables**. If you edit a record or press a button in it, the real record changes and real workflows run.

Prompts that work well:

- “Here is my app and the design guide. Redesign the page ‘Orders’ for a tablet standing upright. Keep every table, field, button and permission. Return the full file.”
- “Give me three versions of the page ‘Dashboard’: calm, dense, and big-number. Return each as a page I can paste.”
- “Which pages have too much on them? List the problems first. Change nothing yet.”

---

## 2. For the AI: the rules

**Return**
1. Return valid JSON only in the file: no comments, no trailing commas, no “…” in place of parts you left out. Say what you changed outside the file.
2. For a whole app, return the **whole export file** with the same outer wrapper (Part 3). For one page or one element, the short form in Part 9 is enough.
3. Start from the file you were given and edit it. Never rebuild an app from memory.

**Keep exactly as they are, unless you are told to change them**
4. `connectionId`, `tableId`, `viewId`, every `linkField`, every field name, and the `refs` list. Field names are the column titles in the database and must match **letter for letter**, including capitals, spaces and emoji.
5. `id` values of pages, elements, buttons, popup layouts and figures. Other parts point at them (`recordViewId`, `sendFrom`, `goto.pageId`, `buttonId`, `group`). New parts need new ids: any short text that is used once.
6. Who may do what: `access`, `roles`, `editRoles`, `editable`, `editFields`, `popupEditFields`, `sensitive`, `sensitiveSections`. A new look must never give anyone more access. If you move a page or an element, its protection moves with it.
7. What buttons do: `webhook`, `set`, `onlyWhen`, `conditions`, `confirm`, `kind`.
8. `filters`. They are often what keeps other people's records off a screen. Only add filters; don't loosen them.
9. Any setting you don't recognise. Newer builders add settings.

**Never**
10. Never invent a field, table, view, workflow or number. If you need one you can't find in the file, leave the part out and say what is missing.
11. Never write passwords, keys or personal details into text, HTML or CSS.
12. Never store `locked`. The server adds it while sending.

---

## 3. The file

```json
{
  "format": "app-builder-export",
  "formatVersion": 1,
  "exportedAt": "2026-12-24T09:00:00.000Z",
  "generator": { "name": "nocodb-app-builder", "layoutVersion": 2 },
  "apps": [
    {
      "name": "Studio",
      "published": false,
      "layout": { "version": 2, "name": "Studio", "pages": [] },
      "refs": { "connections": [], "tables": [], "views": [] }
    }
  ]
}
```

`refs` gives the names of the connections, tables and views behind the ids. **Read it first**: it tells you which table each element shows. Field names appear in the elements themselves (`columns`, `fields`, `filters`, `titleField`…); those are the only fields you can be sure exist.

### The app (`layout`)

| Setting | What it is |
| --- | --- |
| `version` | Leave as it is (2) |
| `name`, `icon` (an emoji), `color` (hex) | How the app shows in the list and the menu |
| `theme` | Colours, fonts, corners (Part 7) |
| `pages` | The pages, in menu order |
| `popupViews` | Saved popup layouts that several elements share |
| `access` | Who can open the app. Missing = as set for each person in Settings; `[]` = admins only |
| `sensitiveSections` | Names (lower case) of menu sections that ask for a PIN on every visit |
| `idleMinutes` | Minutes untouched before the screen times out (missing = 5) |
| `fieldMap` | “Matching fields” for charts over time. Leave it alone |

### A page

| Setting | What it is |
| --- | --- |
| `id`, `name` | Keep the id. Names are short: one or two words |
| `group` | The menu section it sits under. Same words = same section |
| `roles` | Who sees it. Missing = everyone in the app; `[]` = admins only |
| `sensitive` | `true` = asks for the person's PIN every time they open it |
| `dateRange` | One date choice at the top that elements can follow (Part 5) |
| `blocks` | The elements, in reading order |
| `portal` | Set = the page is your own HTML instead of elements. Don't add elements to it |

### An element (called a block in the file)

```json
{ "id": "b1", "type": "grid", "title": "Orders to make", "span": 12, "tableId": "tbl_orders", "config": {} }
```

| Setting | What it is |
| --- | --- |
| `type` | One of the kinds in Part 5 |
| `title` | Shown above it. `""` = no title |
| `span` | Width, 1 to 12 (Part 4) |
| `newRow` | `true` = starts a new row |
| `connectionId`, `tableId`, `viewId` | Where the rows come from |
| `sensitive` | `true` = only its title shows until the person enters their PIN |
| `config` | Everything else |

---

## 4. How a page is laid out

- A page is **12 columns wide**. Elements fill it left to right, then wrap: `span` 6 + 6 is two halves, 4 + 4 + 4 thirds, 3 × 4 quarters, 8 + 4 a main part and a side part.
- An element that doesn't fit in what is left of a row goes to the next row and leaves a gap. **Make each row add up to 12**, or put `"newRow": true` on the first element of the next row.
- Elements in one row share its height, so a short tile beside a tall list has empty space under it. Give tiles a `height` or put them in a row of their own.
- **Narrower than 800 px, every element takes the full width**, one under the other, in the order of the list. That covers phones **and most tablets held upright**. So the order in `blocks` matters more than the widths: put the thing people came for first. (`theme.stackOnPhone: false` keeps the widths. Rarely a good idea.)

### Heights

Leave them out unless there is a reason: automatic is usually right.

| Kind | Where | Range in px |
| --- | --- | --- |
| Grid | `config.style.maxHeight` (or `config.style.fillHeight: true`) | 120–1600, standard 360 |
| Record review | `config.review.height` (or `config.review.fill: true`) | 320–1400, standard 560 |
| Kanban, gallery, timeline | `config.height` | from 160 (kanban 200) to 1200 |
| Bar chart | `config.height` | 120–1000 |
| Chart over time | `config.height` | 160–700 |
| Calendar (one day of the month) | `config.height` | 60–300, standard 104 |
| Number, super sum | `config.height` | 60–600, 60–800 |
| Text, summary, button, form, divider | `config.height` | 40–1200, 40–600, 40–400, 160–1600, 8–300 |

A page that is one list: give the grid `fillHeight: true`, so the page itself doesn't scroll.

---

## 5. The elements

Pick by the question the screen answers:

| The person asks… | Use |
| --- | --- |
| “Which ones, and what about each?” | `grid` |
| “What stage is everything at?” | `kanban` |
| “What does it look like?” | `gallery` |
| “When is it?” | `calendar`; for bars across days `timeline` |
| “How many / how much?” | `number`; with a formula or a comparison `supersum` |
| “How is it going over time?” | `timechart` |
| “How does it split?” | `bar` |
| “Work through these one by one” | `review` |
| “Add a new one” | `form` |
| “What happened, in a sentence?” | `summary` |

These settings work on any element with rows: `filters`, `sort` (`{ "field": "Due", "dir": "asc" }`), `limit`, `filterBar`, `allowFilters`, `record` or `recordViewId`, `actions`, `editable`.

**`grid`**: `columns` (in order: `field`, `label`, `width` in px, `align`, `format` = text / number / currency / percent / date / badge / checkbox, `bold`, `hidden`, `readOnly`), `style` (`density` = compact / normal / comfortable, `striped`, `borders` = none / rows / all, `pageSize`, `search`, `freezeFirst`, `stickyHeader`), `rules` (colour rows: `{ "field": "Status", "op": "eq", "value": "Late", "bg": "#fef2f2", "wholeRow": true }`), `groupBy`.

**`kanban`**: `groupBy` (a single-choice field), `titleField`, `subtitleFields` (two at most reads well), `imageField`, `laneOrder`, `hiddenLanes`.

**`gallery`**: `imageField`, `titleField`, `subtitleFields`, `imageFit` = cover / contain.

**`number`**: `agg` = count / sum / avg / min / max, `field` (not for count), `tile` (`caption`, `icon`, `format`, `prefix`, `decimals`, `colors`, `goto` = `{ "pageId": "…" }` opens a page on a click).

**`bar`**: `groupBy`, `agg`, `field`.

**`calendar`**: `calendar.sources` (one per table: `id`, `label`, `tableId`, `startField`, `endField`, `titleField` or `titleTemplate` like `"{Customer} · {Item}"`, `fill`, `border`, `text`), `calendar.view` = month / week / agenda, `calendar.weekStart` (1 = Monday). A colour is `{ "mode": "fixed", "color": "#2563eb" }` or `{ "mode": "option", "field": "Status", "map": { "Ready": "#16a34a" } }`; for text use `{ "mode": "auto" }`.

**`timeline`**: `timeline.startField`, `endField`, `titleField`, `groupField`, `colorField`, `days` = 7 / 14 / 30.

**`supersum`**: `supersum.figures` (`id`, `name`, `tableId`, `agg`, `field`, `filters`), `supersum.mode: "code"` with `supersum.code` such as `"(income - costs) / income * 100"`, `format`, `caption`, `delta` (`{ "against": "prev", "goodWhen": "up" }`), `spark`, `breakdown` (`{ "by": "Department", "rest": "Everything else" }` lists under the number what each department adds; leave the figures unfiltered by department).

**`summary`**: `summary.figures` like super sum's, and `summary.template`: `"Orders are {dir(orders)} {pct(orders)} on {before}."` The marks are `{name}`, `{prev(name)}`, `{dir(name)}`, `{pct(name)}`, `{change(name)}`, `{before}` and `{dates}`.

**`review`**: `review.sources` (`id`, `label`, `tableId`, `titleField`, `subtitleFields`, `imageField`, `badges`, `record`), `review.fill`, `review.listWidth`.

**`form`**: `form.fields` (`id`, `field`, `label`, `help`, `placeholder`, `required`, `default`, `span` 1 or 2, `hidden`), `form.columns` 1 or 2, `form.submitLabel`, `form.successMessage`, `form.roles`.

**`button`**: `button` (`id`, `label`, `webhook`, `color`, `confirm`), `align`.

**`text`**: `text` with `markdown: true`, `callout` = info / warning / success. **`divider`** is a line. **`notes`** shows only in the builder: a good place to explain your design.

**`timechart`**: see the charts guide. To restyle, change only `chartType` (auto / line / bars / stacked / table), `period`, `compare`, `lines`, `headline`, `targets`, `maxGroups`, `splitExclude`, `labels`, `legendOrder`, `startShown`, `autoSummary`, `gapFill` inside `config.timechart` (part 6 of the charts guide). Department colours are app-wide: `departmentColours` beside `pages`. Leave `sources` and `measures` alone.

### Filters

A list where every entry must match: `{ "field": "Status", "op": "neq", "value": "Collected" }`.

- `op`: `eq` `neq` `like` (contains) `gt` `lt` `gte` `lte` `blank` `notblank` `checked` `unchecked` `anyof` `noneof` (these two use `values`, a list) `within` (a date).
- `within` takes one of: `today` `tomorrow` `yesterday` `this_week` `next_week` `last_week` `this_month` `last_month` `past_week` `next_wk` `past_or_today` (overdue) `future_or_today`.
- “Either… or”: `{ "field": "", "op": "eq", "any": [ …filters… ] }`.

### Dates for a whole page

`"dateRange": { "enabled": true, "default": "last28", "compare": "prev" }` on the page (‹ › arrows to step a week or month back come with it; `"step": false` takes them away), and `"dateScope": { "mode": "page", "field": "Due" }` in the `config` of each element that should follow it. Ranges: `today` `last7` `last28` `last30` `thisWeek` `lastWeek` `last12w` `thisMonth` `lastMonth` `last3m` `thisYear` `ytd` `last12m`.

### Buttons on records (`config.actions`)

Each has `id`, `label`, `color`, and where it shows: `inGrid`, `inRecord`, `inBulk`. You may change the label, colour, order and place. Leave what it does alone (rule 7).

---

## 6. The record popup

What opens when someone taps a row. It lives in `config.record`, or in `popupViews` when `config.recordViewId` is set (then `record` is ignored).

`items` are placed on their own **12-column grid**: `x` 0–11, `y` the row from 0, `w` 1–12, `h` in rows of about 52 px. Items must not overlap, and `x + w` must not go past 12.

| `kind` | Needs |
| --- | --- |
| `field` | `field`; `label`, `hideLabel`, `size` (small / normal / large / title / xl), `bold` |
| `button` | `buttonId` of one of the element's `actions` |
| `text` | `text`; `{Field name}` is replaced by the record's value |
| `group` | A box with a `label`. Items inside have `"group": "<its id>"` and sit within its area |
| `related` | Rows of a linked table. Copy an existing one; don't write one from nothing |
| `image`, `divider`, `spacer`, `history` | Nothing more |

Looks: `frame` = none / line / card / accent / top / pill, `fill`, `accent`, `color`, `labelColor`, `align`, `valign`.

A good popup: the name of the thing as `titleField`; what people act on (status, date due) at the top; contact details in a group; notes full width; history last. Set `"width": "wide"` when there is a related list.

---

## 7. Colours and fonts (`layout.theme`)

`bg`, `panel`, `border`, `primary`, `accent`, `text`, `muted` (hex), `headingFont`, `bodyFont`, `radius` (px), `logo` (a web address), `mode` = light / dark / auto, `stackOnPhone`.

Fonts known to work: system, Grandstander, DM Sans, Inter, Nunito, Poppins, Roboto, Open Sans, Montserrat, Source Sans 3, Work Sans, Lora, Playfair Display, Fraunces. Any other Google font name works too.

- Set colours in the theme, not on every element, so the whole app changes together.
- `text` on `panel`, and white on `primary`, need a contrast of at least **4.5 to 1**.
- If you set `bg`, `panel` or `text`, use `mode: "light"` or `"dark"` to match. `auto` swaps the background with the device.
- One strong colour for things to press. Colour in the data (statuses) should be the brightest thing on the page.

`config.css` adds CSS to one element, written as if inside it (`.grid th { … }`). Use it last: it can break when the builder is updated. Never use it to hide a button or a field. Remove the part or use `hidden`, because CSS hides it from the eye only.

---

## 8. Designing for a tablet in the studio

The finished app adapts by itself on touch screens. Design with that in mind; don't try to rebuild it with CSS.

**What happens by itself on a touch screen**
- Rows, buttons and boxes grow to a finger's size, and a tap answers at once.
- Tapping a value that can be changed opens a big choice list. Tapping elsewhere on the row opens the record in a side panel (from the bottom when upright).
- Board cards get a “Move to…” button. Filters collapse into one “Filters” button.
- Held upright, the menu becomes a bar at the bottom with the **first four pages** and “All pages”.

**So**
- Put the four pages staff use most **first**, with names of one short word: “Orders”, “Today”, “Board”.
- **Four to six columns** in a grid. The rest belongs in the popup. First the name, then the status, then the date.
- Mark only what changes daily as editable in the grid (`editFields`). The rest can be edited in the popup (`popupEditFields`). Only narrow these lists, never widen them (rule 6).
- One or two buttons per row, with a verb and a noun: “Mark ready”, not “Update”.
- One job per page. A page needs at most one list plus a row of tiles.
- Nothing important below the first screen. Upright that is roughly one row of tiles and eight rows of a list.
- Don't rely on hovering or double-clicks, and don't let colour alone carry the meaning.

**Sensitive pages.** Wages, takings and personal details should be on a page with `"sensitive": true`, or in a section in `sensitiveSections`. People enter their PIN on every visit, so don't put a page they need every five minutes there, and don't show the same table on an open page: it can be read there without a PIN. Never remove the setting.

---

## 9. One page or one element

Paste this in “📄 Page” → “Add from a file or text…”:

```json
{
  "id": "today",
  "name": "Today",
  "blocks": [
    { "id": "t1", "type": "number", "title": "", "span": 4, "tableId": "tbl_orders",
      "config": { "agg": "count", "filters": [{ "field": "Status", "op": "eq", "value": "To make" }], "tile": { "caption": "To make", "icon": "🏺" }, "height": 120 } },
    { "id": "t2", "type": "number", "title": "", "span": 4, "tableId": "tbl_orders",
      "config": { "agg": "count", "filters": [{ "field": "Due", "op": "within", "value": "today" }], "tile": { "caption": "Due today", "icon": "📅" }, "height": 120 } },
    { "id": "t3", "type": "number", "title": "", "span": 4, "tableId": "tbl_orders",
      "config": { "agg": "count", "filters": [{ "field": "Due", "op": "within", "value": "past_or_today" }, { "field": "Status", "op": "neq", "value": "Collected" }], "tile": { "caption": "Overdue", "icon": "⏰", "colors": [{ "op": "gt", "value": 0, "color": "#dc2626" }] }, "height": 120 } },
    { "id": "t4", "type": "grid", "title": "Next up", "span": 12, "tableId": "tbl_orders",
      "config": {
        "columns": [
          { "field": "Item", "bold": true },
          { "field": "Status", "format": "badge" },
          { "field": "Customer" },
          { "field": "Due", "format": "date" }
        ],
        "filters": [{ "field": "Status", "op": "neq", "value": "Collected" }],
        "sort": { "field": "Due", "dir": "asc" },
        "style": { "density": "comfortable", "borders": "rows", "pageSize": 25 },
        "record": {
          "titleField": "Item",
          "items": [
            { "id": "r1", "kind": "field", "field": "Status", "size": "large", "x": 0, "y": 0, "w": 6, "h": 1 },
            { "id": "r2", "kind": "field", "field": "Due", "size": "large", "x": 6, "y": 0, "w": 6, "h": 1 },
            { "id": "r3", "kind": "group", "label": "Customer", "x": 0, "y": 1, "w": 12, "h": 2 },
            { "id": "r4", "kind": "field", "field": "Customer", "group": "r3", "x": 0, "y": 2, "w": 12, "h": 1 }
          ]
        }
      } }
  ]
}
```

The table and field names above are examples. Use the ones in the file you were given. A single element is one entry of `blocks` on its own.

---

## 10. Check before you answer

- [ ] The JSON parses, and the outer wrapper is as it was.
- [ ] Every `tableId`, `connectionId`, `viewId` and field name you used is in the original file, spelled the same.
- [ ] Every page and element has an `id`, and no two elements on a page share one.
- [ ] Every `recordViewId`, `buttonId`, `group`, `sendFrom` and `goto.pageId` still points at something that exists.
- [ ] Each row of elements adds up to 12.
- [ ] Popup items don't overlap or go past column 12.
- [ ] Compared with the original: nobody can see, edit or press more than before, no filter was loosened, and `sensitive` is still everywhere it was.
- [ ] No element, button or field was dropped without saying so.

Then tell the person, in a few lines: what you changed and why, what you left out, and anything you need from them (a field that doesn't exist yet, for example).

When a file has a setting of the wrong kind (a word where a list belongs), the builder refuses to save it and names the page, the element and the setting. Pass that message back to the AI: it is enough to fix it.
