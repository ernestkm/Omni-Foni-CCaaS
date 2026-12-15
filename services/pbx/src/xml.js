import { createHash } from 'node:crypto';

const XML_ENTITIES = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
};

export function escapeXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => XML_ENTITIES[char]);
}

export function a1Hash(extension, domain, password) {
  return createHash('md5').update(`${extension}:${domain}:${password}`).digest('hex');
}

const DIAL_STRING = '{^^:sip_invite_domain=${dialed_domain}:presence_id=${dialed_user}@${dialed_domain}}${sofia_contact(*/${dialed_user}@${dialed_domain})}';

export function renderDirectory({ domain, context = 'default', users = [] }) {
  const entries = users.map((user) => `      <user id="${escapeXml(user.extension)}">
        <params>
          <param name="a1-hash" value="${escapeXml(user.a1Hash)}"/>
        </params>
        <variables>
          <variable name="user_context" value="${escapeXml(user.context || context)}"/>
          <variable name="effective_caller_id_number" value="${escapeXml(user.extension)}"/>
          <variable name="effective_caller_id_name" value="${escapeXml(user.displayName)}"/>
        </variables>
      </user>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<document type="freeswitch/xml">
  <section name="directory">
    <domain name="${escapeXml(domain)}">
      <params>
        <param name="dial-string" value="${escapeXml(DIAL_STRING)}"/>
      </params>
${entries}
    </domain>
  </section>
</document>
`;
}

export function renderDialplan({ context = 'default', extensions = [], ringGroups = [] }) {
  const extensionEntries = extensions.map((extension) => `    <extension name="pbx-${escapeXml(extension.extension)}">
      <condition field="destination_number" expression="^${escapeXml(extension.extension)}$">
        <action application="set" data="dialed_extension=${escapeXml(extension.extension)}"/>
        <action application="set" data="domain_name=${escapeXml(extension.domainName)}"/>
        <action application="bridge" data="user/${escapeXml(extension.extension)}@${escapeXml(extension.domainName)}"/>
      </condition>
    </extension>`).join('\n');
  const ringEntries = ringGroups.map((group) => {
    const separator = group.strategy === 'sequential' ? '|' : ',';
    const legs = String(group.members).split(',').filter(Boolean)
      .map((member) => `user/${escapeXml(member)}@${escapeXml(group.domainName)}`)
      .join(separator);
    return `    <extension name="pbx-ring-${escapeXml(group.number)}">
      <condition field="destination_number" expression="^${escapeXml(group.number)}$">
        <action application="set" data="ring_group=${escapeXml(group.number)}"/>
        <action application="bridge" data="{ignore_early_media=true}${legs}"/>
      </condition>
    </extension>`;
  }).join('\n');
  const entries = [extensionEntries, ringEntries].filter(Boolean).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<document type="freeswitch/xml">
  <section name="dialplan">
    <context name="${escapeXml(context)}">
${entries}
    </context>
  </section>
</document>
`;
}

export function emptyDocument(section) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<document type="freeswitch/xml">
  <section name="${escapeXml(section)}"/>
</document>
`;
}
