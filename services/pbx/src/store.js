import { randomUUID } from 'node:crypto';
import { ValidationError, withTenant } from '@omni/shared';

export function createMemoryStore() {
  const domains = [];
  const extensions = [];
  return {
    domains,
    extensions,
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
        enabled: true, createdAt: new Date().toISOString(),
      };
      extensions.push(row);
      return row;
    },
    async listExtensions(tenantId) {
      return extensions.filter((row) => row.tenantId === tenantId);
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
              domainName: domain.name, context: domain.context,
              extension: row.extension, displayName: row.displayName,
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
  enabled: row.enabled, createdAt: row.created_at,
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
        domainName: row.domain_name, context: row.context,
        extension: row.extension, displayName: row.display_name,
      }));
    },
  };
}
