import { createHash } from 'node:crypto';

const XML_ENTITIES = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
};

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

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
          ${user.vmPin ? `<param name="vm-password" value="${escapeXml(user.vmPin)}"/>` : ''}
        </params>
        <variables>
          <variable name="user_context" value="${escapeXml(user.context || context)}"/>
          <variable name="effective_caller_id_number" value="${escapeXml(user.extension)}"/>
          <variable name="effective_caller_id_name" value="${escapeXml(user.displayName)}"/>
          ${user.vmPin ? '<variable name="vm-enabled" value="true"/>' : ''}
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

function recordingActions(recordingsDir, recordCalls, promptsDir, indent = '        ') {
  if (!recordCalls || !recordingsDir) return '';
  const target = `${escapeXml(recordingsDir.replace(/\/$/, ''))}/\${uuid}.wav`;
  return `${indent}<action application="playback" data="${escapeXml(promptsDir)}/recording-disclosure.wav"/>
${indent}<action application="set" data="recording_path=${target}"/>
${indent}<action application="record_session" data="${target}"/>
`;
}

function systemExtensions(context, {
  promptsDir = '/opt/omni/freeswitch/prompts', humanFallback = '7000',
} = {}) {
  if (context === 'public') {
    return `    <extension name="system-public-inbound">
      <condition field="destination_number" expression="^(\\d+)$">
        <action application="transfer" data="\${destination_number} XML default"/>
      </condition>
    </extension>`;
  }
  if (context !== 'default') return '';
  return `    <extension name="system-echo">
      <condition field="destination_number" expression="^9196$">
        <action application="answer"/>
        <action application="echo"/>
      </condition>
    </extension>
    <extension name="system-park">
      <condition field="destination_number" expression="^7000$">
        <action application="answer"/>
        <action application="park"/>
      </condition>
    </extension>
    <extension name="system-park-call">
      <condition field="destination_number" expression="^\\*85$">
        <action application="answer"/>
        <action application="valet_park" data="main auto in 7010 7019"/>
      </condition>
    </extension>
    <extension name="system-retrieve-call">
      <condition field="destination_number" expression="^\\*86$">
        <action application="valet_park" data="main auto out 7010 7019"/>
      </condition>
    </extension>
    <extension name="system-outbound-trunk">
      <condition field="destination_number" expression="^9(\\d+)$">
        <action application="set" data="effective_caller_id_number=1000"/>
        <action application="bridge" data="sofia/gateway/loopback/$1"/>
      </condition>
    </extension>
    <extension name="system-ai-receptionist">
      <condition field="destination_number" expression="^8\\d{3}$">
        <action application="answer"/>
        <action application="playback" data="${escapeXml(promptsDir)}/ai-disclosure.wav"/>
        <action application="play_and_get_digits" data="1 1 1 5000 # silence_stream://250 silence_stream://250 disclosure_digit ^0$"/>
        <action application="execute_extension" data="disclosure-0 XML default"/>
        <action application="lua" data="omni_ai_agent.lua"/>
      </condition>
    </extension>
    <extension name="system-disclosure-human">
      <condition field="destination_number" expression="^disclosure-0$">
        <action application="transfer" data="${escapeXml(humanFallback)} XML default"/>
      </condition>
    </extension>`;
}

function extensionActions(extension, { recordingsDir, recordCalls, promptsDir }) {
  const domain = escapeXml(extension.domainName);
  const number = escapeXml(extension.extension);
  const record = recordingActions(recordingsDir, recordCalls, promptsDir);
  const forward = extension.forwardTo
    ? `        <action application="transfer" data="${escapeXml(extension.forwardTo)} XML default"/>\n`
    : '';

  if (extension.dnd) {
    return `${record}        <action application="voicemail" data="default ${domain} ${number}"/>\n`;
  }
  if (extension.forwardTo && extension.forwardMode === 'always') {
    return `${record}${forward}`;
  }
  return `${record}        <action application="set" data="continue_on_fail=true"/>
        <action application="bridge" data="user/${number}@${domain}"/>
${extension.forwardTo ? forward : ''}        <action application="voicemail" data="default ${domain} ${number}"/>
`;
}

export function renderDialplan({
  context = 'default', extensions = [], ringGroups = [], ivrs = [], conferences = [],
  blocked = [], recordingsDir, recordCalls = false, promptsDir, humanFallback,
}) {
  const extensionEntries = extensions.map((extension) => `    <extension name="pbx-${escapeXml(extension.extension)}">
      <condition field="destination_number" expression="^${escapeXml(extension.extension)}$">
        <action application="set" data="dialed_extension=${escapeXml(extension.extension)}"/>
        <action application="set" data="domain_name=${escapeXml(extension.domainName)}"/>
${extensionActions(extension, { recordingsDir, recordCalls, promptsDir })}      </condition>
    </extension>`).join('\n');
  const ringEntries = ringGroups.map((group) => {
    const separator = group.strategy === 'sequential' ? '|' : ',';
    const legs = String(group.members).split(',').filter(Boolean)
      .map((member) => `user/${escapeXml(member)}@${escapeXml(group.domainName)}`)
      .join(separator);
    return `    <extension name="pbx-ring-${escapeXml(group.number)}">
      <condition field="destination_number" expression="^${escapeXml(group.number)}$">
        <action application="set" data="ring_group=${escapeXml(group.number)}"/>
${recordingActions(recordingsDir, recordCalls, promptsDir)}        <action application="bridge" data="{ignore_early_media=true}${legs}"/>
      </condition>
    </extension>`;
  }).join('\n');
  const ivrEntries = ivrs.map((ivr) => {
    const tries = Number(ivr.maxAttempts) || 3;
    const timeout = (Number(ivr.timeoutSeconds) || 5) * 1000;
    const optionEntries = (ivr.options || []).map((option) => `    <extension name="pbx-ivr-${escapeXml(ivr.number)}-${escapeXml(option.digit)}">
      <condition field="destination_number" expression="^ivr-${escapeXml(ivr.number)}-${escapeXml(option.digit)}$">
        <action application="transfer" data="${escapeXml(option.target)} XML default"/>
      </condition>
    </extension>`).join('\n');
    return `    <extension name="pbx-ivr-${escapeXml(ivr.number)}">
      <condition field="destination_number" expression="^${escapeXml(ivr.number)}$">
        <action application="answer"/>
        <action application="sleep" data="300"/>
${recordingActions(recordingsDir, recordCalls, promptsDir)}        <action application="play_and_get_digits" data="1 1 ${tries} ${timeout} # ${escapeXml(ivr.greeting)} tone_stream://%(200,0,400) ivr_digit ^[0-9*#]$"/>
        <action application="execute_extension" data="ivr-${escapeXml(ivr.number)}-\${ivr_digit} XML default"/>
        <action application="hangup" data="NORMAL_CLEARING"/>
      </condition>
    </extension>
${optionEntries}`;
  }).join('\n');
  const conferenceEntries = conferences.map((conference) => `    <extension name="pbx-conf-${escapeXml(conference.number)}">
      <condition field="destination_number" expression="^${escapeXml(conference.number)}$">
        <action application="answer"/>
        <action application="conference" data="conf-${escapeXml(conference.id)}@default"/>
      </condition>
    </extension>`).join('\n');
  const blockedEntries = blocked.map((entry) => `    <extension name="block-${escapeXml(String(entry.number).replace(/[^0-9]/g, ''))}" continue="false">
      <condition field="caller_id_number" expression="^${escapeXml(escapeRegex(entry.number))}$">
        <action application="hangup" data="CALL_REJECTED"/>
      </condition>
    </extension>`).join('\n');
  const entries = [
    blockedEntries,
    systemExtensions(context, { promptsDir, humanFallback }),
    extensionEntries, ringEntries, ivrEntries, conferenceEntries,
  ].filter(Boolean).join('\n');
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
