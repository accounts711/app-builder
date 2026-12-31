// A stand-in for NocoDB 0.26x (API v2) in front of a real Postgres: it makes the tables the way NocoDB makes them, and serves the
// metadata and the rows as NocoDB does. Everything in it is made up. Records can be added and changed as
// NocoDB does it (`hooks` lists the webhooks it would have sent); any other change is refused.
import { createServer } from 'node:http'

const BASE_ID = 'pbase00mockpottery', SOURCE = 'bmock000source01', TOKEN = 'mock-token-1'
const PHOTO = '[{"path":"download/noco/pbase/wrk/mug.png","title":"mug.png","mimetype":"image/png","size":10,"id":"atmock1"}]'
const qi = (n) => '"' + String(n).replace(/"/g, '""') + '"'

/** [id, title, column_name (none = worked out by NocoDB, so not in the database), uidt, more]. Titles were often changed after the column was made. */
const SYSTEM = (t) => [
  [`c${t}_made`, 'CreatedAt', 'created_at', 'CreatedTime', { system: true }], [`c${t}_changed`, 'UpdatedAt', 'updated_at', 'LastModifiedTime', { system: true }],
  [`c${t}_by`, 'nc_created_by', 'created_by', 'CreatedBy', { system: true }], [`c${t}_upby`, 'nc_updated_by', 'updated_by', 'LastModifiedBy', { system: true }],
  [`c${t}_order`, 'nc_order', 'nc_order', 'Order', { system: true }]]
const choices = (...list) => ({ colOptions: { options: list.map(([title, color], i) => ({ id: 's' + title.toLowerCase().replace(/\W/g, ''), title, color, order: i + 1 })) } })
const TABLES = {
  workshops: { id: 'mwrk00000000001', title: 'Workshops', table_name: 'nc_ab12___Workshops', physical: 'nc_ab12___Workshops', columns: [
    ['cwrk_id', 'Id', 'id', 'ID', { pk: true, ai: true, rqd: true }],
    ['cwrk_title', 'Title', 'title', 'SingleLineText', { pv: true }],
    ['cwrk_start', 'Start time', 'start_time', 'DateTime'],
    ['cwrk_place', 'Where it happens', 'field_7', 'SingleLineText'],             // renamed: nothing alike
    ['cwrk_seats', 'Max seats', 'max_seats', 'Number'], ['cwrk_seats2', 'Max-Seats', 'max_seats1', 'Number'], // alike but for case and punctuation
    ['cwrk_price', 'Price', 'cost', 'Decimal'], ['cwrk_old', 'Old price', 'price', 'Decimal'],               // a title that is another field's column name
    ['cwrk_status', 'Status', 'status', 'SingleSelect', choices(['Open', '#d1f7c4'], ['Full', '#ffdce5'])],
    ['cwrk_tags', 'Tags', 'tags', 'MultiSelect', choices(['Kids', '#cfdffe'], ['Evening', '#fee2d5'])],
    ['cwrk_photos', 'Photos', 'photos', 'Attachment'],
    ['cwrk_public', 'Shown on site', 'open', 'Checkbox'],
    ['cwrk_teacher', 'Teacher', 'teacher', 'User'],
    ['cwrk_takings', 'Total price', null, 'Rollup', { colOptions: { fk_relation_column_id: 'cwrk_links', fk_rollup_column_id: 'cbkg_id', rollup_function: 'sum' } }],
    ['cwrk_label', 'Label', null, 'Formula', { colOptions: { formula: "ARRAYCOMPACT({{cwrk_title}})", formula_raw: "ARRAYCOMPACT({Title})", error: null } }],
    ['cwrk_links', 'Bookings', null, 'Links', { colOptions: { type: 'hm', fk_related_model_id: 'mbkg00000000002', fk_child_column_id: 'cbkg_parent', fk_parent_column_id: 'cwrk_id' } }],
    ['cwrk_guests', 'Guest names', null, 'Lookup', { colOptions: { fk_relation_column_id: 'cwrk_links', fk_lookup_column_id: 'cbkg_guest' } }],
    ['cwrk_sum', 'Guests in all', null, 'Rollup', { colOptions: { fk_relation_column_id: 'cwrk_links', fk_rollup_column_id: 'cbkg_id', rollup_function: 'count' } }],
    ...SYSTEM('wrk')] },
  bookings: { id: 'mbkg00000000002', title: 'Bookings', table_name: 'nc_ab12___Bookings', physical: 'nc_ab12___Bookings', columns: [
    ['cbkg_id', 'Id', 'id', 'ID', { pk: true, ai: true, rqd: true }], ['cbkg_guest', 'Guest', 'guest', 'SingleLineText', { pv: true }], ['cbkg_paid', 'Paid?', 'paid', 'Checkbox'],
    ['cbkg_parent', 'nc_ab12___Workshops_id', 'workshops_id', 'ForeignKey', { system: true }], ...SYSTEM('bkg')] },
  closed: { id: 'mcls00000000003', title: 'Closed days', table_name: 'nc_ab12___Closed_days', physical: 'nc_ab12___Closed_days', columns: [
    ['ccls_id', 'Id', 'id', 'ID', { pk: true, ai: true, rqd: true }], ['ccls_day', 'On day', 'date', 'Date'],
    ['ccls_times', 'Blocked times', 'slots', 'MultiSelect', choices(['10:00', '#cfdffe'], ['11:00', '#d0f1fd'], ['14:00', '#fee2d5'])], ...SYSTEM('cls')] },
  weekly: { id: 'mwky00000000004', title: 'Weekly times', table_name: 'nc_ab12___Weekly_times', physical: 'nc_ab12___Weekly_times', columns: [
    ['cwky_id', 'Id', 'id', 'ID', { pk: true, ai: true, rqd: true }], ['cwky_day', 'Weekday', 'title', 'SingleLineText', { pv: true }], ['cwky_times', 'Times', 'times', 'LongText'], ...SYSTEM('wky')] },
  staff: { id: 'mstf00000000005', title: 'Staff notes', table_name: 'nc_ab12___Staff_notes', physical: 'nc_ab12___Staff_notes', columns: [
    ['cstf_id', 'Id', 'id', 'ID', { pk: true, ai: true, rqd: true }], ['cstf_note', 'Note', 'note', 'LongText', { pv: true }], ...SYSTEM('stf')] },
  // known to NocoDB, not in this database
  kiln: { id: 'mkln00000000006', title: 'Kiln log', table_name: 'nc_ab12___Kiln_log', physical: null, columns: [
    ['ckln_id', 'Id', 'id', 'ID', { pk: true, ai: true, rqd: true }], ['ckln_cone', 'Cone', 'cone', 'SingleLineText', { pv: true }], ...SYSTEM('kln')] },
}

/** Views: filters are [column id, op, value, sub op] or { any: [...] } / { all: [...] }; `any` or `all` says how the ones on one level are joined. */
const VIEWS = {
  all: { table: 'workshops', title: 'Workshops', is_default: true },
  // Open AND (more than 5 seats OR (a glaze class AND shown on the site)), latest first
  nested: { table: 'workshops', title: 'Open now', filters: { all: [['cwrk_status', 'eq', 'Open'], { any: [['cwrk_seats', 'gt', '5'], { all: [['cwrk_title', 'like', 'Glaze'], ['cwrk_public', 'checked']] }] }] }, sorts: [['cwrk_start', 'desc']] },
  // no status OR (Full AND fewer than 5 seats)
  either: { table: 'workshops', title: 'Look at these', filters: { any: [['cwrk_status', 'blank'], { all: [['cwrk_status', 'eq', 'Full'], ['cwrk_seats', 'lt', '5']] }] } },
  // the part that cannot be worked out in Postgres sits inside a group
  formula: { table: 'workshops', title: 'By label', filters: { all: [['cwrk_status', 'eq', 'Open'], { any: [['cwrk_seats', 'gt', '5'], ['cwrk_label', 'like', 'Glaze']] }] } },
  unknown: { table: 'workshops', title: 'From a newer NocoDB', filters: { all: [['cwrk_title', 'soundsLike', 'Weel']] } },
  staff: { table: 'staff', title: 'Staff notes', is_default: true },
}
const TYPE = { ID: 'serial PRIMARY KEY', Number: 'bigint', Decimal: 'numeric', Checkbox: 'boolean', Date: 'date', DateTime: 'timestamp', CreatedTime: 'timestamp', LastModifiedTime: 'timestamp', CreatedBy: 'varchar', LastModifiedBy: 'varchar', Order: 'numeric', ForeignKey: 'integer' }

async function makeTables(db, schema) {
  const at = (t) => `${qi(schema)}.${qi(t)}`
  for (const t of Object.values(TABLES)) if (t.physical) await db.query(`CREATE TABLE ${at(t.physical)} (${t.columns.filter((c) => c[2]).map((c) => `${qi(c[2])} ${TYPE[c[3]] ?? 'text'}`).join(', ')})`)
  await db.query(`
    INSERT INTO ${at(TABLES.workshops.physical)} (title, start_time, field_7, max_seats, max_seats1, cost, price, status, tags, photos, open, created_at, updated_at, created_by, nc_order) VALUES
      ('Wheel basics', '2026-06-01 23:30', 'Blue room', 8, 1, 45.5, 99, 'Open', 'Kids,Evening', '${PHOTO}', true, '2026-01-01', '2026-01-01', 'usmock1', 1),
      ('Glaze night', '2026-06-02 09:00', 'Shed', 4, 2, 30, 10, 'Open', NULL, NULL, true, '2026-01-01', '2026-01-01', 'usmock1', 2),
      ('Glaze chat', '2026-06-03 09:00', 'Shed', 3, 3, 20, 20, 'Open', 'Kids', NULL, false, '2026-01-01', '2026-01-01', 'usmock1', 3),
      ('Raku day', '2026-06-04 09:00', 'Yard', 12, 4, 80, 5, 'Full', NULL, NULL, true, '2026-01-01', '2026-01-01', 'usmock1', 4),
      ('Kids clay', '2026-06-05 09:00', 'Blue room', 2, 5, 15, 40, 'Full', 'Kids', NULL, false, '2026-01-01', '2026-01-01', 'usmock1', 5),
      ('Hand building', '2026-06-06 09:00', NULL, 10, 6, 25, 30, NULL, NULL, NULL, NULL, '2026-01-01', '2026-01-01', 'usmock1', 6);
    UPDATE ${at(TABLES.workshops.physical)} SET teacher = CASE id WHEN 1 THEN 'us_z' WHEN 2 THEN 'us_a' WHEN 3 THEN 'us_z,us_a' END, updated_by = 'us_a';
    INSERT INTO ${at(TABLES.bookings.physical)} (guest, paid, workshops_id, nc_order) VALUES ('Ada Example', true, 1, 1), ('Ben Example', false, 1, 2), ('Cat Example', NULL, 2, 3);
    INSERT INTO ${at(TABLES.weekly.physical)} (title, times, nc_order) VALUES ('Every day', '10:00, 11:00, 14:00', 1);
    INSERT INTO ${at(TABLES.staff.physical)} (note, nc_order) VALUES ('Private note', 1);
    -- left over from another base: the same name behind another prefix, with other columns. NocoDB does not mention it.
    CREATE TABLE ${at('nc_zz99___Bookings')} (id serial PRIMARY KEY, guest text, room text); INSERT INTO ${at('nc_zz99___Bookings')} (guest) VALUES ('Decoy');`)
}

/**
 * Makes the tables in `schema` (which must exist and be empty) through `db`, a connected pg client, and starts the server.
 * Besides what the tests read: rename(columnId, title) is somebody renaming a field in NocoDB (the database column keeps its name);
 * counts[tableId] = n makes NocoDB report another number of rows; down() cuts every request off, up() brings it back.
 */
export async function mockNoco({ db, schema }) {
  await makeTables(db, schema)
  const tables = structuredClone(TABLES), byId = Object.fromEntries(Object.values(tables).map((t) => [t.id, t]))
  const requests = [], counts = { [tables.kiln.id]: 4 }
  const hooks = [] // { event: 'after.insert' | 'after.update', table, ids }
  let off = false

  const column = (t, [id, title, column_name, uidt, more = {}], i) => ({ id, source_id: SOURCE, base_id: BASE_ID, fk_model_id: t.id, title, column_name, uidt, dt: column_name ? (TYPE[uidt] ?? 'text').split(' ')[0] : null, pk: null, pv: null, rqd: false, system: false, order: i + 1, meta: null, ...more })
  const table = (t, i = 0) => ({ id: t.id, source_id: SOURCE, base_id: BASE_ID, table_name: t.table_name, title: t.title, type: 'table', enabled: true, deleted: null, order: i + 1, meta: null })

  // every filter is a row of its own that names its parent, as NocoDB keeps them
  const views = {}, filters = [], sorts = []
  for (const [k, v] of Object.entries(VIEWS)) {
    const id = `vw${k}000mock`; views[k] = { ...v, id }
    const add = (group, parent) => { for (const f of group.any ?? group.all ?? []) {
      const isGroup = !Array.isArray(f), me = `fi${filters.length + 1}mock`, [col, op, value = null, sub = null] = isGroup ? [null, null] : f
      filters.push({ id: me, fk_view_id: id, fk_parent_id: parent, fk_column_id: col, comparison_op: op, comparison_sub_op: sub, value, is_group: isGroup || null, logical_op: group.any ? 'or' : 'and', order: filters.length + 1, base_id: BASE_ID, source_id: SOURCE })
      if (isGroup) add(f, me)
    } }
    add(v.filters ?? {}, null)
    for (const [col, direction] of v.sorts ?? []) sorts.push({ id: `so${sorts.length + 1}mock`, fk_view_id: id, fk_column_id: col, direction, order: 1, base_id: BASE_ID, source_id: SOURCE })
  }
  const where = (t) => `${qi(schema)}.${qi(t.physical)}`
  async function records(t, q) {
    const limit = Math.min(1000, Number(q.get('limit')) || 25), offset = Number(q.get('offset')) || 0
    const real = t.columns.filter((c) => c[2] && (!c[4]?.system || ['CreatedTime', 'LastModifiedTime'].includes(c[3])))
    const pick = real.map(([, title, name, uidt]) => `${TYPE[uidt] === 'timestamp' ? `to_char(${qi(name)}, 'YYYY-MM-DD HH24:MI:SS"+00:00"')` : uidt === 'Date' ? `${qi(name)}::text` : uidt === 'Number' || uidt === 'Decimal' ? `${qi(name)}::float8` : qi(name)} AS ${qi(title)}`)
    const { rows } = await db.query(`SELECT ${pick.join(', ')} FROM ${where(t)} ORDER BY id LIMIT ${limit} OFFSET ${offset}`)
    for (const r of rows) for (const [, title, , uidt] of real) if (uidt === 'Attachment' && r[title]) r[title] = JSON.parse(r[title])
    const totalRows = (await db.query(`SELECT count(*)::int AS n FROM ${where(t)}`)).rows[0].n
    return { list: rows, pageInfo: { totalRows, page: Math.floor(offset / limit) + 1, pageSize: limit, isFirstPage: offset === 0, isLastPage: offset + rows.length >= totalRows } }
  }

  const list = (x) => ({ list: x, pageInfo: { totalRows: x.length, page: 1, pageSize: 25, isFirstPage: true, isLastPage: true } })
  /** One record or a list of them, by title: as NocoDB, unknown titles are left out and its own columns filled in. */
  async function save(t, body, method) {
    const ids = []
    for (const r of [].concat(body)) {
      const cells = t.columns.filter((c) => c[2] && !c[4]?.system && !c[4]?.pk && c[1] in r).map((c) => [c[2], r[c[1]] !== null && typeof r[c[1]] === 'object' ? (c[3] === 'User' ? [].concat(r[c[1]]).map((u) => u.id).join(',') : JSON.stringify(r[c[1]])) : r[c[1]]])
      const vals = cells.map((c) => c[1])
      if (method === 'PATCH') { vals.push(r.Id); await db.query(`UPDATE ${where(t)} SET ${[...cells.map((c, i) => `${qi(c[0])} = $${i + 1}`), 'updated_at = now()', "updated_by = 'ustoken'"].join(', ')} WHERE id = $${vals.length}`, vals); ids.push(r.Id) }
      else ids.push((await db.query(`INSERT INTO ${where(t)} (${[...cells.map((c) => qi(c[0])), 'created_at', 'created_by', 'nc_order'].join(', ')}) VALUES (${[...cells.map((c, i) => `$${i + 1}`), 'now()', "'ustoken'", `(SELECT coalesce(max(nc_order), 0) + 1 FROM ${where(t)})`].join(', ')}) RETURNING id`, vals)).rows[0].id)
    }
    hooks.push({ event: method === 'PATCH' ? 'after.update' : 'after.insert', table: t.title, ids })
    return Array.isArray(body) ? ids.map((Id) => ({ Id })) : { Id: ids[0] }
  }

  async function answer(path, q) {
    let m
    if (path === '/api/v1/health') return { ok: true }
    if ((m = path.match(/^\/api\/v2\/tables\/([^/]+)\/records\/(\d+)$/)) && byId[m[1]]) return (await records(byId[m[1]], new URLSearchParams('limit=1000'))).list.find((r) => String(r.Id) === m[2])
    if ((m = path.match(/^\/api\/v2\/tables\/([^/]+)\/links\/cwrk_links\/records\/(\d+)$/)) && byId[m[1]]) return list((await records(tables.bookings, new URLSearchParams('limit=1000'))).list.filter((r) => ({ 1: [1, 2], 2: [3] })[m[2]]?.includes(r.Id)).map((r) => ({ Id: r.Id, Guest: r.Guest })))
    if (path === '/api/v2/meta/bases' || path === '/api/v2/meta/bases/') return list([{ id: BASE_ID, title: 'Mock pottery', type: 'database', sources: [{ id: SOURCE, base_id: BASE_ID, type: 'pg', is_meta: true, enabled: true }] }])
    if (path === `/api/v2/meta/bases/${BASE_ID}/users`) return { users: list([{ id: 'us_z', email: 'ann@example.com', display_name: 'Ann' }, { id: 'us_a', email: 'zoe@example.com', display_name: 'Zoe' }]) }
    if ((m = path.match(/^\/api\/v2\/meta\/bases\/([^/]+)\/tables$/))) return m[1] === BASE_ID ? list(Object.values(tables).map(table)) : undefined
    if ((m = path.match(/^\/api\/v2\/meta\/tables\/([^/]+)\/views$/))) return byId[m[1]] && list(Object.values(views).filter((v) => tables[v.table].id === m[1]).map((v, i) => ({ id: v.id, base_id: BASE_ID, source_id: SOURCE, fk_model_id: m[1], title: v.title, type: 3, is_default: v.is_default || null, show: true, lock_type: 'collaborative', order: i + 1 })))
    if ((m = path.match(/^\/api\/v2\/meta\/tables\/([^/]+)$/))) return byId[m[1]] && { ...table(byId[m[1]]), columns: byId[m[1]].columns.map((c, i) => column(byId[m[1]], c, i)) }
    if ((m = path.match(/^\/api\/v2\/meta\/views\/([^/]+)\/filters$/))) return list(filters.filter((f) => f.fk_view_id === m[1] && !f.fk_parent_id)) // (the ones inside a group are asked for by the group)
    if ((m = path.match(/^\/api\/v2\/meta\/filters\/([^/]+)\/children$/))) return list(filters.filter((f) => f.fk_parent_id === m[1]))
    if ((m = path.match(/^\/api\/v2\/meta\/views\/([^/]+)\/sorts$/))) return list(sorts.filter((s) => s.fk_view_id === m[1]))
    if ((m = path.match(/^\/api\/v2\/tables\/([^/]+)\/records(\/count)?$/)) && byId[m[1]]) {
      const t = byId[m[1]]
      if (m[2]) return { count: counts[t.id] ?? (await db.query(`SELECT count(*)::int AS n FROM ${where(t)}`)).rows[0].n }
      return t.physical ? records(t, q) : list([])
    }
  }

  const server = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://mock')
    requests.push({ method: req.method, path: u.pathname + u.search })
    if (off) return req.socket.destroy()
    if (req.method === 'GET') req.resume()
    const send = (status, o) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
    if (req.headers['xc-token'] !== TOKEN) return send(401, { error: 'AUTHENTICATION_REQUIRED', message: 'Authentication required - Invalid token' })
    const w = u.pathname.match(/^\/api\/v2\/tables\/([^/]+)\/records$/)
    if (req.method !== 'GET' && (!['POST', 'PATCH'].includes(req.method) || !byId[w?.[1]])) return send(405, { msg: 'the mock does not do that' })
    if (req.method !== 'GET') { let text = ''; for await (const d of req) text += d; try { return send(200, await save(byId[w[1]], JSON.parse(text), req.method)) } catch (e) { return send(422, { msg: e.message }) } }
    try { const out = await answer(u.pathname, u.searchParams); send(out ? 200 : 404, out ?? { error: 'NOT_FOUND', message: 'Not found: ' + u.pathname }) } catch (e) { send(500, { msg: e.message }) }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${server.address().port}`, token: TOKEN, requests, counts, hooks,
    ids: { base: BASE_ID, ...Object.fromEntries(Object.entries(tables).map(([k, t]) => [k, t.id])), views: Object.fromEntries(Object.entries(views).map(([k, v]) => [k, v.id])) },
    physical: Object.fromEntries(Object.entries(TABLES).map(([k, t]) => [k, t.physical])),
    rename(columnId, title) { for (const t of Object.values(tables)) for (const c of t.columns) if (c[0] === columnId) { c[1] = title; return } throw new Error('no such column: ' + columnId) },
    has: (title) => tables.workshops.columns.some((c) => c[1] === title),
    down() { off = true; server.closeAllConnections() }, up() { off = false },
    close: () => new Promise((r) => { server.close(r); server.closeAllConnections() }),
  }
}
