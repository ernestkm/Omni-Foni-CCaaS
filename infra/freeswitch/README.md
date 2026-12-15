# FreeSWITCH and FusionPBX integration

This host already runs FreeSWITCH with FusionPBX. These files are templates. Do
not overwrite a live configuration without a backup and a change window.

## Prerequisites

1. FreeSWITCH with `mod_event_socket` and `mod_lua`. Both are present on this
   host.
2. A WebSocket media module. `mod_audio_stream` is installed and loaded on this
   host as of 2026-12-15, built from `amigniter/mod_audio_stream` against
   FreeSWITCH 1.11.4. It is AGPL-3.0-only with a FreeSWITCH linking exception.
   The verified API form is
   `uuid_audio_stream <uuid> start <ws-url> mono 8000`. Outbound playback uses
   `{"type":"streamAudio","data":{"audioDataType":"raw","sampleRate":8000,"audioData":"<base64>"}}`.
   The module logs the full URL, including the token, at debug level. Set
   `STREAM_SUPPRESS_LOG=true` on the channel, as the Lua script does.
3. A reachable ESL endpoint. The host FreeSWITCH listens on `127.0.0.1:8021`.
   A container cannot reach a loopback-bound listener through
   `host.docker.internal`. Either run the voice gateway as a systemd service on
   the host, run it with host networking, or move ESL to a bridge address with
   an inbound ACL restricted to the Docker subnets.

## vars.xml additions

Add to `/etc/freeswitch/vars.xml` and keep the real values out of git:

```xml
<X-PRE-PROCESS cmd="set" data="esl_password=REPLACE"/>
<X-PRE-PROCESS cmd="set" data="omni_media_host=127.0.0.1"/>
<X-PRE-PROCESS cmd="set" data="omni_media_port=18102"/>
<X-PRE-PROCESS cmd="set" data="omni_media_token=REPLACE"/>
```

`omni_media_host` is the address FreeSWITCH uses to reach the gateway. If
FreeSWITCH and the gateway are on the same host, use `127.0.0.1` and run the
gateway with a host-visible listener.

## Install

```sh
sudo cp infra/freeswitch/dialplan/omni_ai_contact_center.xml /etc/freeswitch/dialplan/default/
sudo cp infra/freeswitch/lua/omni_ai_agent.lua /usr/share/freeswitch/scripts/
sudo fs_cli -x "reloadxml"
sudo fs_cli -x "reload mod_lua"
```

Test with an extension in the 8000 range. Watch `fs_cli` for `[omni]` lines. The
media token is never logged.

## ESL

The gateway authenticates to ESL with `FREESWITCH_ESL_PASSWORD`. It never logs
the password. Restrict ESL with `apply-inbound-acl` and a firewall rule. Do not
expose port 8021 beyond the host or the private application network.

## FusionPBX

Import `infra/fusionpbx/dialplans/omni_ai_contact_center.xml` through
Advanced > Dialplans, or copy it into the tenant dialplan directory. The tenant
identity used by the platform is the FusionPBX domain UUID. Keep that mapping
stable across the PBX, contact center, and AI audit records.
