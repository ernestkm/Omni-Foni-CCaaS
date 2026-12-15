# Omni-Foni standalone FreeSWITCH

This directory is the configuration for the FreeSWITCH instance owned by
Omni-Foni-CCaaS. It does not read FusionPBX configuration, files, or database.

## Layout

- `conf/`: our FreeSWITCH XML configuration.
- `scripts/`: dialplan Lua.

## Runtime

The runtime lives at `/opt/omni/freeswitch` and is managed by
`omni-freeswitch.service`:

- SIP: `5090`
- ESL: `127.0.0.1:8022`
- RTP: `20000-20099`
- Data: `/opt/omni/freeswitch/{conf,db,log,run,recordings,storage,cache,certs,scripts}`

## Deploy

```sh
set -a; . ./.env.voice; set +a
scripts/deploy-omni-freeswitch.sh
systemctl restart omni-freeswitch
```

The render script fills `__ESL_PASSWORD__`, `__EXTENSION_PASSWORD__`,
`__SIP_DOMAIN__`, `__SIP_PORT__`, `__SIP_TLS_PORT__`, `__WSS_PORT__`, and
`__XML_CURL_TOKEN__` from the environment. It refuses to deploy if a placeholder
remains.

## Modules

`modules.conf.xml` loads only the modules this instance needs, including
`mod_event_socket`, `mod_sofia`, `mod_lua`, `mod_audio_stream`, `mod_xml_curl`,
`mod_voicemail`, and `mod_xml_cdr`. The module directory is passed at runtime
with `-mod /usr/lib/freeswitch/mod`.

## Security

- ESL is loopback-only with a generated password.
- The XML provider token is shared only with our PBX service.
- `STREAM_SUPPRESS_LOG=true` is set before media streaming because
  `mod_audio_stream` logs the full URL, including its token, at debug level.
- Do not enable debug logging while media tokens are live.
