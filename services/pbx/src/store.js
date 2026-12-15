import { randomUUID } from 'node:crypto';
import { ValidationError, withTenant } from '@omni/shared';

export function createMemoryStore() {
  const domains = [];
  const extensions = [];
  const ringGroups = [];
  const ringMembers = [];
  const ivrMenus = [];
  const ivrOptions = [];
  const cdrs = [];
  const voicemailBoxes = [];
  const conferences = [];
  const blockedNumbers = [];
  return {
    domains,
    extensions,
    ringGroups,
    ringMembers,
    ivrMenus,
    ivrOptions,
    cdrs,
    voicemailBoxes,
    conferences,
    blockedNumbers,
    async createBlockedNumber({ tenantId, domainId, number, reason }) {
      const domain = domains.find((row) => row.id === domainId && row.tenantId === tenantId);
      if (!domain) throw new ValidationError('domain not found', 404);
      if (blockedNumbers.some((row) => row.domainId === domainId && row.number === number)) {
        throw new ValidationError('number already blocked', 409);
      }
      const row = {
        id: randomUUID(), tenantId, domainId, number, reason: reason || null,
        createdAt: new Date().toISOString(),
      };
      blockedNumbers.push(row);
      return { ...row, domain: domain.name };
    },
    async listBlockedNumbers(tenantId) {
      return blockedNumbers
        .filter((row) => row.tenantId === tenantId)
        .map((row) => ({
          ...row,
          domain: domains.find((domain) => domain.id === row.domainId)?.name || '',
        }));
    },
    async deleteBlockedNumber({ tenantId, id }) {
      const index = blockedNumbers.findIndex((row) => row.tenantId === tenantId && row.id === id);
      if (index < 0) throw new ValidationError('blocked number not found', 404);
      return blockedNumbers.splice(index, 1)[0];
    },
    async blockedLookup({ context }) {
      return blockedNumbers
        .filter((row) => {
          const domain = domains.find((entry) => entry.id === row.domainId);
          return domain && (domain.context === context || domain.name === context);
        })
        .map((row) => ({ number: row.number, reason: row.reason }));
    },
    async createConference({ tenantId, domainId, number, name, maxMembers }) {
      const domain = domains.find((row) => row.id === domainId && row.tenantId === tenantId);
      if (!domain) throw new ValidationError('domain not found', 404);
      if (conferences.some((row) => row.domainId === domainId && row.number === number)) {
        throw new ValidationError('conference number already exists', 409);
      }
      const row = {
        id: randomUUID(), tenantId, domainId, number, name, maxMembers,
        enabled: true, createdAt: new Date().toISOString(),
      };
      conferences.push(row);
      return { ...row, domain: domain.name };
    },
    async listConferences(tenantId) {
      return conferences
        .filter((row) => row.tenantId === tenantId)
        .map((row) => ({
          ...row,
          domain: domains.find((domain) => domain.id === row.domainId)?.name || '',
        }));
    },
    async conferenceLookup({ context }) {
      return conferences
        .filter((row) => row.enabled)
        .map((row) => {
          const domain = domains.find((entry) => entry.id === row.domainId);
          if (!domain || (domain.context !== context && domain.name !== context)) return null;
          return {
            id: row.id, number: row.number, domainName: domain.name,
            context: domain.context, name: row.name, maxMembers: row.maxMembers,
          };
        })
        .filter(Boolean);
    },
    async createVoicemailBox({ tenantId, domainId, extension, pinEncrypted }) {
      const domain = domains.find((row) => row.id === domainId && row.tenantId === tenantId);
      if (!domain) throw new ValidationError('domain not found', 404);
      if (voicemailBoxes.some((row) => row.domainId === domainId && row.extension === extension)) {
        throw new ValidationError('voicemail box already exists', 409);
      }
      const row = {
        id: randomUUID(), tenantId, domainId, extension, pinEncrypted,
        enabled: true, createdAt: new Date().toISOString(),
      };
      voicemailBoxes.push(row);
      return row;
    },
    async listVoicemailBoxes(tenantId) {
      return voicemailBoxes
        .filter((row) => row.tenantId === tenantId)
        .map((row) => ({
          ...row,
          domain: domains.find((domain) => domain.id === row.domainId)?.name || '',
        }));
    },
    async getVoicemailBox({ tenantId, id }) {
      const box = voicemailBoxes.find((row) => row.tenantId === tenantId && row.id === id);
      if (!box) return null;
      const domain = domains.find((row) => row.id === box.domainId);
      return { ...box, domain: domain?.name || '' };
    },
    async voicemailLookup({ domain, extension }) {
      const found = domains.find((row) => row.name === domain);
      if (!found) return null;
      const box = voicemailBoxes.find((row) => (
        row.domainId === found.id && row.extension === extension && row.enabled
      ));
      return box ? { pinEncrypted: box.pinEncrypted, enabled: box.enabled } : null;
    },
    async saveCdr(cdr) {
      const existing = cdrs.find((row) => (
        row.tenantId === cdr.tenantId && row.callId === cdr.callId
      ));
      if (existing) {
        Object.assign(existing, cdr);
        return existing;
      }
      const row = { id: randomUUID(), ...cdr, createdAt: new Date().toISOString() };
      cdrs.push(row);
      return row;
    },
    async listCdrs(tenantId) {
      return cdrs
        .filter((row) => row.tenantId === tenantId)
        .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
    },
    async getCdr({ tenantId, callId }) {
      return cdrs.find((row) => row.tenantId === tenantId && row.callId === callId) || null;
    },
    async tenantForDomain(domain) {
      return domains.find((row) => row.name === domain)?.tenantId || null;
    },
    async createDomain({ tenantId, name, context }) {
      if (domains.some((domain) => domain.name === name)) {
        throw new ValidationError('domain already exists', 409);
      }
      const row = { id: randomUUID(), tenantId, name, context, createdAt: new Date().toISOString() };
      domains.push(row);
      return row;
    },
    async listDomains(tenantId) {
      return domains.filter((domain) => domain.tenantId === tenantId);
    },
    async getDomain({ tenantId, id }) {
      return domains.find((domain) => domain.tenantId === tenantId && domain.id === id) || null;
    },
    async createExtension({ tenantId, domainId, extension, displayName, a1Hash }) {
      const domain = domains.find((row) => row.id === domainId && row.tenantId === tenantId);
      if (!domain) throw new ValidationError('domain not found', 404);
      if (extensions.some((row) => row.domainId === domainId && row.extension === extension)) {
        throw new ValidationError('extension already exists', 409);
      }
      const row = {
        id: randomUUID(), tenantId, domainId, extension, displayName, a1Hash,
        enabled: true, dnd: false, forwardTo: null, forwardMode: 'always',
        createdAt: new Date().toISOString(),
      };
      extensions.push(row);
      return row;
    },
    async updateExtensionSettings({ tenantId, id, dnd, forwardTo, forwardMode }) {
      const row = extensions.find((entry) => entry.tenantId === tenantId && entry.id === id);
      if (!row) throw new ValidationError('extension not found', 404);
      Object.assign(row, { dnd, forwardTo, forwardMode });
      return row;
    },
    async listExtensions(tenantId) {
      return extensions.filter((row) => row.tenantId === tenantId);
    },
    async createRingGroup({ tenantId, domainId, number, name, strategy, members }) {
      const domain = domains.find((row) => row.id === domainId && row.tenantId === tenantId);
      if (!domain) throw new ValidationError('domain not found', 404);
      if (ringGroups.some((row) => row.domainId === domainId && row.number === number)) {
        throw new ValidationError('ring group number already exists', 409);
      }
      const row = {
        id: randomUUID(), tenantId, domainId, number, name, strategy,
        enabled: true, createdAt: new Date().toISOString(),
      };
      ringGroups.push(row);
      members.forEach((extension, position) => ringMembers.push({
        ringGroupId: row.id, extension, position,
      }));
      return { ...row, members: [...members] };
    },
    async listRingGroups(tenantId) {
      return ringGroups
        .filter((row) => row.tenantId === tenantId)
        .map((row) => ({
          ...row,
          members: ringMembers
            .filter((member) => member.ringGroupId === row.id)
            .sort((a, b) => a.position - b.position)
            .map((member) => member.extension),
        }));
    },
    async ringGroupLookup({ context }) {
      return ringGroups
        .filter((row) => row.enabled)
        .map((row) => {
          const domain = domains.find((entry) => entry.id === row.domainId);
          if (!domain || (domain.context !== context && domain.name !== context)) return null;
          const members = ringMembers
            .filter((member) => member.ringGroupId === row.id)
            .sort((a, b) => a.position - b.position)
            .map((member) => member.extension);
          if (members.length === 0) return null;
          return {
            number: row.number, domainName: domain.name, context: domain.context,
            strategy: row.strategy, members: members.join(','),
          };
        })
        .filter(Boolean);
    },
    async createIvrMenu({
      tenantId, domainId, number, name, greeting, timeoutSeconds, maxAttempts, options,
    }) {
      const domain = domains.find((row) => row.id === domainId && row.tenantId === tenantId);
      if (!domain) throw new ValidationError('domain not found', 404);
      if (ivrMenus.some((row) => row.domainId === domainId && row.number === number)) {
        throw new ValidationError('IVR number already exists', 409);
      }
      const row = {
        id: randomUUID(), tenantId, domainId, number, name, greeting,
        timeoutSeconds, maxAttempts, enabled: true, createdAt: new Date().toISOString(),
      };
      ivrMenus.push(row);
      options.forEach((option, position) => ivrOptions.push({
        menuId: row.id, digit: option.digit, target: option.target, position,
      }));
      return { ...row, options };
    },
    async listIvrMenus(tenantId) {
      return ivrMenus
        .filter((row) => row.tenantId === tenantId)
        .map((row) => ({
          ...row,
          options: ivrOptions
            .filter((option) => option.menuId === row.id)
            .sort((a, b) => a.position - b.position)
            .map((option) => ({ digit: option.digit, target: option.target })),
        }));
    },
    async ivrLookup({ context }) {
      return ivrMenus
        .filter((row) => row.enabled)
        .map((row) => {
          const domain = domains.find((entry) => entry.id === row.domainId);
          if (!domain || (domain.context !== context && domain.name !== context)) return null;
          return {
            number: row.number, domainName: domain.name, context: domain.context,
            greeting: row.greeting, timeoutSeconds: row.timeoutSeconds,
            maxAttempts: row.maxAttempts,
            options: ivrOptions
              .filter((option) => option.menuId === row.id)
              .sort((a, b) => a.position - b.position)
              .map((option) => ({ digit: option.digit, target: option.target })),
          };
        })
        .filter(Boolean);
    },
    async directoryLookup({ domain, extension }) {
      const found = domains.find((row) => row.name === domain);
      if (!found) return null;
      const user = extensions.find((row) => (
        row.domainId === found.id && row.extension === extension && row.enabled
      ));
      return user ? { domain: found, user } : null;
    },
    async dialplanLookup({ context }) {
      return extensions
        .filter((row) => row.enabled)
        .map((row) => {
          const domain = domains.find((entry) => entry.id === row.domainId);
          return domain && (domain.context === context || domain.name === context)
            ? {
              domainName: domain.name,
              context: domain.context,
              extension: row.extension,
              displayName: row.displayName,
              dnd: row.dnd,
              forwardTo: row.forwardTo,
              forwardMode: row.forwardMode,
            }
            : null;
        })
        .filter(Boolean);
    },
  };
}

const domainRow = (row) => row && {
  id: row.id, tenantId: row.tenant_id, name: row.name, context: row.context,
  createdAt: row.created_at,
};
const extensionRow = (row) => row && {
  id: row.id, tenantId: row.tenant_id, domainId: row.domain_id,
  extension: row.extension, displayName: row.display_name, a1Hash: row.a1_hash,
  enabled: row.enabled, dnd: row.dnd, forwardTo: row.forward_to,
  forwardMode: row.forward_mode, createdAt: row.created_at,
};
const ivrMenuRow = (row) => row && {
  id: row.id, tenantId: row.tenant_id, domainId: row.domain_id, number: row.number,
  name: row.name, greeting: row.greeting, timeoutSeconds: row.timeout_seconds,
  maxAttempts: row.max_attempts, enabled: row.enabled, createdAt: row.created_at,
  options: Array.isArray(row.options) ? row.options : undefined,
};
const ringGroupRow = (row) => row && {
  id: row.id, tenantId: row.tenant_id, domainId: row.domain_id, number: row.number,
  name: row.name, strategy: row.strategy, enabled: row.enabled, createdAt: row.created_at,
  members: Array.isArray(row.members) ? row.members : undefined,
};

export function createPostgresStore({ pool } = {}) {
  if (!pool) throw new Error('pool is required');
  return {
    async createDomain({ tenantId, name, context }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO pbx_domains (tenant_id, name, context) VALUES ($1,$2,$3)
           RETURNING *`,
          [tenantId, name, context],
        );
        return domainRow(rows[0]);
      });
    },
    async listDomains(tenantId) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'SELECT * FROM pbx_domains WHERE tenant_id = $1 ORDER BY name', [tenantId],
        );
        return rows.map(domainRow);
      });
    },
    async getDomain({ tenantId, id }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'SELECT * FROM pbx_domains WHERE tenant_id = $1 AND id = $2', [tenantId, id],
        );
        return domainRow(rows[0]);
      });
    },
    async createExtension({ tenantId, domainId, extension, displayName, a1Hash }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO pbx_extensions (tenant_id, domain_id, extension, display_name, a1_hash)
           VALUES ($1,$2,$3,$4,$5) RETURNING *`,
          [tenantId, domainId, extension, displayName, a1Hash],
        );
        return extensionRow(rows[0]);
      });
    },
    async listExtensions(tenantId) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'SELECT * FROM pbx_extensions WHERE tenant_id = $1 ORDER BY extension', [tenantId],
        );
        return rows.map(extensionRow);
      });
    },
    async createRingGroup({ tenantId, domainId, number, name, strategy, members }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO pbx_ring_groups (tenant_id, domain_id, number, name, strategy)
           VALUES ($1,$2,$3,$4,$5) RETURNING *`,
          [tenantId, domainId, number, name, strategy],
        );
        const group = rows[0];
        for (let index = 0; index < members.length; index += 1) {
          await client.query(
            `INSERT INTO pbx_ring_group_members (tenant_id, ring_group_id, extension, position)
             VALUES ($1,$2,$3,$4)`,
            [tenantId, group.id, members[index], index],
          );
        }
        return { ...ringGroupRow(group), members: [...members] };
      });
    },
    async listRingGroups(tenantId) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT r.*,
                  coalesce(array_agg(m.extension ORDER BY m.position)
                    FILTER (WHERE m.extension IS NOT NULL), '{}') AS members
             FROM pbx_ring_groups r
             LEFT JOIN pbx_ring_group_members m ON m.ring_group_id = r.id
            WHERE r.tenant_id = $1
            GROUP BY r.id
            ORDER BY r.number`,
          [tenantId],
        );
        return rows.map(ringGroupRow);
      });
    },
    async ringGroupLookup({ context }) {
      const { rows } = await pool.query('SELECT * FROM pbx_ring_group_lookup($1)', [context]);
      return rows.map((row) => ({
        number: row.number, domainName: row.domain_name, context: row.context,
        strategy: row.strategy, members: row.members,
      }));
    },
    async createIvrMenu({
      tenantId, domainId, number, name, greeting, timeoutSeconds, maxAttempts, options,
    }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO pbx_ivr_menus
             (tenant_id, domain_id, number, name, greeting, timeout_seconds, max_attempts)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [tenantId, domainId, number, name, greeting, timeoutSeconds, maxAttempts],
        );
        const menu = rows[0];
        for (let index = 0; index < options.length; index += 1) {
          await client.query(
            `INSERT INTO pbx_ivr_options (tenant_id, menu_id, digit, target, position)
             VALUES ($1,$2,$3,$4,$5)`,
            [tenantId, menu.id, options[index].digit, options[index].target, index],
          );
        }
        return { ...ivrMenuRow(menu), options: [...options] };
      });
    },
    async listIvrMenus(tenantId) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT m.*,
                  coalesce(jsonb_agg(jsonb_build_object('digit', o.digit, 'target', o.target)
                    ORDER BY o.position) FILTER (WHERE o.digit IS NOT NULL), '[]'::jsonb) AS options
             FROM pbx_ivr_menus m
             LEFT JOIN pbx_ivr_options o ON o.menu_id = m.id
            WHERE m.tenant_id = $1
            GROUP BY m.id
            ORDER BY m.number`,
          [tenantId],
        );
        return rows.map(ivrMenuRow);
      });
    },
    async ivrLookup({ context }) {
      const { rows } = await pool.query('SELECT * FROM pbx_ivr_lookup($1)', [context]);
      return rows.map((row) => ({
        number: row.number, domainName: row.domain_name, context: row.context,
        greeting: row.greeting, timeoutSeconds: row.timeout_seconds,
        maxAttempts: row.max_attempts, options: row.options,
      }));
    },
    async saveCdr(cdr) {
      return withTenant(pool, cdr.tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO pbx_cdr
             (tenant_id, call_id, domain_name, direction, caller_number, destination_number,
              started_at, answered_at, ended_at, duration_seconds, billsec_seconds,
              hangup_cause, recording_path)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           ON CONFLICT (tenant_id, call_id) DO UPDATE
             SET domain_name = EXCLUDED.domain_name,
                 direction = EXCLUDED.direction,
                 caller_number = EXCLUDED.caller_number,
                 destination_number = EXCLUDED.destination_number,
                 started_at = EXCLUDED.started_at,
                 answered_at = EXCLUDED.answered_at,
                 ended_at = EXCLUDED.ended_at,
                 duration_seconds = EXCLUDED.duration_seconds,
                 billsec_seconds = EXCLUDED.billsec_seconds,
                 hangup_cause = EXCLUDED.hangup_cause,
                 recording_path = EXCLUDED.recording_path
           RETURNING *`,
          [
            cdr.tenantId, cdr.callId, cdr.domain, cdr.direction, cdr.callerNumber,
            cdr.destinationNumber, cdr.startedAt, cdr.answeredAt, cdr.endedAt,
            cdr.durationSeconds, cdr.billsecSeconds, cdr.hangupCause, cdr.recordingPath,
          ],
        );
        return rows[0];
      });
    },
    async listCdrs(tenantId) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT id, call_id, domain_name, direction, caller_number, destination_number,
                  started_at, answered_at, ended_at, duration_seconds, billsec_seconds,
                  hangup_cause, recording_path, created_at
             FROM pbx_cdr
            WHERE tenant_id = $1
            ORDER BY started_at DESC NULLS LAST
            LIMIT 200`,
          [tenantId],
        );
        return rows;
      });
    },
    async getCdr({ tenantId, callId }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'SELECT * FROM pbx_cdr WHERE tenant_id = $1 AND call_id = $2',
          [tenantId, callId],
        );
        return rows[0] || null;
      });
    },
    async tenantForDomain(domain) {
      const { rows } = await pool.query(
        'SELECT pbx_tenant_for_domain($1) AS tenant_id', [domain],
      );
      return rows[0]?.tenant_id || null;
    },
    async createVoicemailBox({ tenantId, domainId, extension, pinEncrypted }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO pbx_voicemail_boxes (tenant_id, domain_id, extension, pin_encrypted)
           VALUES ($1,$2,$3,$4) RETURNING *`,
          [tenantId, domainId, extension, pinEncrypted],
        );
        return rows[0];
      });
    },
    async listVoicemailBoxes(tenantId) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT v.id, v.domain_id, v.extension, v.enabled, v.created_at, d.name AS domain
             FROM pbx_voicemail_boxes v
             JOIN pbx_domains d ON d.id = v.domain_id
            WHERE v.tenant_id = $1
            ORDER BY d.name, v.extension`,
          [tenantId],
        );
        return rows;
      });
    },
    async getVoicemailBox({ tenantId, id }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT v.*, d.name AS domain
             FROM pbx_voicemail_boxes v
             JOIN pbx_domains d ON d.id = v.domain_id
            WHERE v.tenant_id = $1 AND v.id = $2`,
          [tenantId, id],
        );
        return rows[0] || null;
      });
    },
    async voicemailLookup({ domain, extension }) {
      const { rows } = await pool.query(
        'SELECT * FROM pbx_voicemail_lookup($1,$2)', [domain, extension],
      );
      const row = rows[0];
      return row ? { pinEncrypted: row.pin_encrypted, enabled: row.enabled } : null;
    },
    async createConference({ tenantId, domainId, number, name, maxMembers }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO pbx_conferences (tenant_id, domain_id, number, name, max_members)
           VALUES ($1,$2,$3,$4,$5) RETURNING *`,
          [tenantId, domainId, number, name, maxMembers],
        );
        return rows[0];
      });
    },
    async listConferences(tenantId) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT c.*, d.name AS domain
             FROM pbx_conferences c
             JOIN pbx_domains d ON d.id = c.domain_id
            WHERE c.tenant_id = $1
            ORDER BY d.name, c.number`,
          [tenantId],
        );
        return rows;
      });
    },
    async conferenceLookup({ context }) {
      const { rows } = await pool.query('SELECT * FROM pbx_conference_lookup($1)', [context]);
      return rows.map((row) => ({
        id: row.id, number: row.number, domainName: row.domain_name,
        context: row.context, name: row.name, maxMembers: row.max_members,
      }));
    },
    async createBlockedNumber({ tenantId, domainId, number, reason }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO pbx_blocked_numbers (tenant_id, domain_id, number, reason)
           VALUES ($1,$2,$3,$4) RETURNING *`,
          [tenantId, domainId, number, reason],
        );
        return rows[0];
      });
    },
    async listBlockedNumbers(tenantId) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT b.*, d.name AS domain
             FROM pbx_blocked_numbers b
             JOIN pbx_domains d ON d.id = b.domain_id
            WHERE b.tenant_id = $1
            ORDER BY d.name, b.number`,
          [tenantId],
        );
        return rows;
      });
    },
    async deleteBlockedNumber({ tenantId, id }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          'DELETE FROM pbx_blocked_numbers WHERE tenant_id = $1 AND id = $2 RETURNING id',
          [tenantId, id],
        );
        if (!rows[0]) throw new ValidationError('blocked number not found', 404);
        return rows[0];
      });
    },
    async blockedLookup({ context }) {
      const { rows } = await pool.query('SELECT * FROM pbx_blocked_lookup($1)', [context]);
      return rows.map((row) => ({ number: row.number, reason: row.reason }));
    },
    async directoryLookup({ domain, extension }) {
      const { rows } = await pool.query(
        'SELECT * FROM pbx_directory_lookup($1,$2)', [domain, extension],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        domain: { name: row.domain_name, context: row.context },
        user: {
          extension: row.extension, displayName: row.display_name,
          a1Hash: row.a1_hash, context: row.context,
        },
      };
    },
    async dialplanLookup({ context }) {
      const { rows } = await pool.query('SELECT * FROM pbx_dialplan_lookup($1)', [context]);
      return rows.map((row) => ({
        domainName: row.domain_name,
        context: row.context,
        extension: row.extension,
        displayName: row.display_name,
        dnd: row.dnd,
        forwardTo: row.forward_to,
        forwardMode: row.forward_mode,
      }));
    },
    async updateExtensionSettings({ tenantId, id, dnd, forwardTo, forwardMode }) {
      return withTenant(pool, tenantId, async (client) => {
        const { rows } = await client.query(
          `UPDATE pbx_extensions
              SET dnd = $3, forward_to = $4, forward_mode = $5
            WHERE tenant_id = $1 AND id = $2
            RETURNING *`,
          [tenantId, id, dnd, forwardTo, forwardMode],
        );
        if (!rows[0]) throw new ValidationError('extension not found', 404);
        return extensionRow(rows[0]);
      });
    },
  };
}
