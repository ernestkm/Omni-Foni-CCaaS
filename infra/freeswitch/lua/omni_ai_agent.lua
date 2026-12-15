-- Starts the WebSocket media stream to the voice gateway.
-- Fails closed when the media module or required channel variables are absent.
-- Never logs the media token.

local api = freeswitch.API()
local uuid = session:get_uuid()
local tenant = session:getVariable("omni_tenant_id")
if not tenant or tenant == "" then tenant = session:getVariable("domain_uuid") end
local host = session:getVariable("omni_media_host")
local port = session:getVariable("omni_media_port")
local token = session:getVariable("omni_media_token")
local codec = session:getVariable("omni_media_codec") or "pcmu"
local context = session:getVariable("omni_call_context")

local function hangup_with_prompt()
  session:execute("playback", "ivr/ivr-call_cannot_be_completed_as_dialed.wav")
  session:hangup("NORMAL_TEMPORARY_FAILURE")
end

if not tenant or tenant == "" or not host or host == "" or not port or not token or token == "" then
  freeswitch.consoleLog("ERR", "[omni] missing media configuration for " .. tostring(uuid) .. "\n")
  hangup_with_prompt()
  return
end

local module_present = api:executeString("module_exists mod_audio_stream")
if module_present ~= "true" then
  freeswitch.consoleLog("ERR", "[omni] mod_audio_stream is not loaded\n")
  hangup_with_prompt()
  return
end

-- The gateway validates the media token and, when present, the signed call
-- context. In production the context is mandatory.
-- mod_audio_stream sends L16 and expects JSON base64 audio for playback.
local url = string.format(
  "ws://%s:%s/media/%s?token=%s&codec=l16&rate=8000&protocol=mod_audio_stream",
  host, port, uuid, token
)
if context and context ~= "" then
  url = url .. "&context=" .. context
end

-- The module logs the full WebSocket URL, including the token, at debug level.
session:setVariable("STREAM_SUPPRESS_LOG", "true")
session:setVariable("STREAM_HEART_BEAT", "20")

freeswitch.consoleLog("INFO", "[omni] starting media stream for " .. uuid .. "\n")
local reply = api:executeString(
  string.format("uuid_audio_stream %s start %s mono 8000", uuid, url)
)
if not reply or reply:sub(1, 2) == "-ERR" then
  freeswitch.consoleLog("ERR", "[omni] audio_stream start failed: " .. tostring(reply) .. "\n")
  hangup_with_prompt()
end
