import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { BOOTSTRAP } from '../src/embedded.js';
import { applyMigrations } from '../src/migrate.js';

/** A database migrated as far as `until`, as an older version left it. */
async function databaseAt(until: string) {
  const pg = new PGlite();
  await pg.waitReady;
  await pg.exec(BOOTSTRAP);
  await pg.exec('SET ROLE flow_ea_owner');
  const query = async (sql: string, params?: unknown[]) => {
    const r = await pg.query<Record<string, any>>(sql, params as unknown[] | undefined); // eslint-disable-line @typescript-eslint/no-explicit-any
    return { rows: r.rows };
  };
  const runner = { query, exec: async (sql: string) => { await pg.exec(sql); } };
  await applyMigrations(runner, () => undefined, until);
  const one = async (sql: string, params: unknown[] = []) => (await query(sql, params)).rows[0]!;
  return { pg, query, one, migrateRest: () => applyMigrations(runner, () => undefined) };
}

describe('019: one diagram per subject (3.33)', () => {
  it('keeps the default drill-down, or the latest edited, unsets the rest, keeps an initiative\'s scope, and draws every subject', async () => {
    const db = await databaseAt('018_user_language.sql');
    const org = (await db.one(`INSERT INTO app.organisations (name) VALUES ('Org') RETURNING id`)).id;
    const ws = (await db.one('INSERT INTO app.workspaces (org_id, name) VALUES ($1, $2) RETURNING id', [org, 'Main'])).id;
    const type = async (name: string, carriesChange = false) => (await db.one(
      `INSERT INTO app.object_types (org_id, name, plural_name, icon, colour, shape, carries_change) VALUES ($1, $2, $2, 'box', '#000000', 'rounded', $3) RETURNING id`,
      [org, name, carriesChange],
    )).id;
    const app = await type('Application');
    const initiativeType = await type('Initiative', true);
    const object = async (typeId: string, name: string) => (await db.one('INSERT INTO app.objects (org_id, workspace_id, object_type_id, name) VALUES ($1, $2, $3, $4) RETURNING id', [org, ws, typeId, name])).id;
    const crm = await object(app, 'CRM');
    const erp = await object(app, 'ERP');
    const billing = await object(app, 'Billing');
    const change = await object(initiativeType, 'Change');
    const dt = (await db.one(`INSERT INTO app.diagram_types (org_id, name, renderer, default_layout) VALUES ($1, 'Landscape', 'graph', 'manual') RETURNING id`, [org])).id;
    const diagram = async (name: string, subject: string | null, editedDaysAgo: number) => (await db.one(
      `INSERT INTO app.diagrams (org_id, workspace_id, diagram_type_id, subject_object_id, name, updated_at) VALUES ($1, $2, $3, $4, $5, now() - make_interval(days => $6)) RETURNING id`,
      [org, ws, dt, subject, name, editedDaysAgo],
    )).id;
    const place = (d: string, objectId: string, x = 0) => db.query(
      'INSERT INTO app.diagram_elements (org_id, diagram_id, object_id, x, y, width, height) VALUES ($1, $2, $3, $4, 0, 220, 100)', [org, d, objectId, x],
    );
    // CRM has three diagrams and a default, which keeps it although it is the oldest.
    const crmDefault = await diagram('CRM default', crm, 30);
    const crmRecent = await diagram('CRM recent', crm, 1);
    const crmOld = await diagram('CRM old', crm, 10);
    await db.query('UPDATE app.objects SET default_diagram_id = $2 WHERE id = $1', [crm, crmDefault]);
    // ERP has two and no default, so the latest edited keeps it.
    const erpOld = await diagram('ERP old', erp, 5);
    const erpRecent = await diagram('ERP recent', erp, 2);
    // An initiative with a current and a target state: what the one losing it drew joins its scope directly.
    const current = await diagram('Change current', change, 3);
    const target = await diagram('Change target', change, 9);
    await place(target, billing, 500);
    await place(target, erp, 900);
    await place(current, crm, 100);
    const untouched = await diagram('Untouched', null, 4);

    await db.migrateRest();

    const subjectOf = async (id: string) => (await db.one('SELECT subject_object_id FROM app.diagrams WHERE id = $1', [id])).subject_object_id;
    expect(await subjectOf(crmDefault)).toBe(crm);
    expect(await subjectOf(crmRecent)).toBeNull();
    expect(await subjectOf(crmOld)).toBeNull();
    expect(await subjectOf(erpRecent)).toBe(erp);
    expect(await subjectOf(erpOld)).toBeNull();
    expect(await subjectOf(current)).toBe(change);
    expect(await subjectOf(target)).toBeNull();
    expect(await subjectOf(untouched)).toBeNull();

    const items = (await db.query('SELECT object_id FROM app.initiative_items WHERE initiative_id = $1 ORDER BY object_id', [change])).rows.map((r) => r.object_id);
    expect(items).toEqual([billing, erp].sort());

    const logged = (await db.query(`SELECT entity_id, before_state, after_state FROM app.change_log WHERE route = 'migration' ORDER BY entity_id`)).rows;
    expect(logged.map((r) => r.entity_id).sort()).toEqual([crmRecent, crmOld, erpOld, target].sort());
    expect(logged.find((r) => r.entity_id === target)).toMatchObject({ before_state: { subjectObjectId: change }, after_state: { subjectObjectId: null } });

    // Each subject now has its boundary on its diagram, left of what was there; one already placed keeps its place.
    const elements = async (d: string) => (await db.query('SELECT object_id, x FROM app.diagram_elements WHERE diagram_id = $1 ORDER BY x', [d])).rows;
    expect(await elements(crmDefault)).toEqual([{ object_id: crm, x: -600 }]);
    expect(await elements(current)).toEqual([{ object_id: change, x: -500 }, { object_id: crm, x: 100 }]);
    expect(await elements(target)).toHaveLength(2);

    // The rule holds from now on, and the default drill-down is gone.
    await expect(db.query('UPDATE app.diagrams SET subject_object_id = $2 WHERE id = $1', [crmRecent, crm])).rejects.toThrow();
    expect((await db.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'objects' AND column_name = 'default_diagram_id'`)).rows).toEqual([]);
    await db.pg.close();
  });
});

describe('033: several roles (10.8)', () => {
  it('keeps each member\'s role as the one they hold, and refuses none or an unknown one', async () => {
    const db = await databaseAt('032_read_only_model.sql');
    const org = (await db.one(`INSERT INTO app.organisations (name) VALUES ('Org') RETURNING id`)).id;
    const people: Record<string, string> = {};
    for (const role of ['admin', 'architect', 'viewer', 'billing']) {
      people[role] = (await db.one('INSERT INTO app.users (idp_subject, email, display_name) VALUES ($1, $2, $1) RETURNING id', [role, `${role}@example.com`])).id;
      await db.query('INSERT INTO app.org_members (org_id, user_id, role) VALUES ($1, $2, $3)', [org, people[role], role]);
    }
    await db.migrateRest();
    const { rows } = await db.query('SELECT user_id, roles FROM app.org_members');
    expect(rows).toHaveLength(4);
    for (const [role, id] of Object.entries(people)) expect(rows.find((r) => r.user_id === id)!.roles).toEqual([role]);
    const set = (roles: string[]) => db.query('UPDATE app.org_members SET roles = $2 WHERE user_id = $1', [people.viewer, roles]);
    await set(['viewer', 'governance']);
    await expect(set([])).rejects.toThrow(/org_members_roles_check/);
    await expect(set(['owner'])).rejects.toThrow(/org_members_roles_check/);
  });
});
