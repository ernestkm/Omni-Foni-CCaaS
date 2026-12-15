# Data, audio, and event flows

All diagrams are implementation-level. Ports and service names match
`docs/architecture/system-architecture.md`.

## 1. Inbound call with AI first, then agent escalation

```mermaid
sequenceDiagram
  autonumber
  participant P as PSTN
  participant K as Kamailio
  participant F as FreeSWITCH
  participant D as FusionPBX dialplan
  participant G as Voice gateway
  participant S as VoiceStudio STT
  participant L as Ollama
  participant T as VoiceStudio TTS
  participant C as Contact center
  participant A as Agent

  P->>K: INVITE over TLS
  K->>F: INVITE, topology hidden
  F->>D: route by domain and destination
  D->>F: answer, set tenant_id, start audio stream
  F->>G: WebSocket media, call UUID
  G->>S: utterance PCM 16 kHz
  S-->>G: transcript
  G->>L: grounded prompt plus transcript
  L-->>G: streamed tokens
  G->>T: sentence chunk
  T-->>G: WAV or PCM
  G->>F: PCM frames, barge-in clear
  Note over G,F: caller speech cancels TTS and clears buffer
  G->>C: escalate, skills, priority, transcript summary
  C->>C: enqueue, SLA timer, skill match
  C->>A: reserve agent, screen pop
  F->>A: bridge call
  C->>C: disposition, sentiment, summary
```

Failure paths:

- VoiceStudio STT fails: gateway plays a fallback prompt, retries once with
  backoff, then transfers to the default queue.
- Ollama fails: gateway uses the static fallback intent and offers an agent.
- FreeSWITCH WebSocket drops: gateway marks the session orphaned and tells the
  contact center to release the reservation.

## 2. Outbound campaign call

```mermaid
sequenceDiagram
  autonumber
  participant C as Contact center
  participant W as Workflow engine
  participant F as FreeSWITCH
  participant G as Voice gateway
  participant O as Ollama
  participant T as VoiceStudio TTS
  participant R as CRM webhook

  C->>W: campaign.tick with consent and DNC check
  W->>C: approved contact set
  C->>F: originate, tenant and campaign variables
  F->>G: media stream after answer
  G->>O: opening intent and contact context
  O-->>G: response
  G->>T: synthesize
  T-->>G: audio
  G->>F: play prompt
  F->>C: DTMF or outcome event
  C->>R: signed disposition webhook
  C->>C: retry policy, attempt counter, compliance record
```

Outbound dialing is gated by consent, do-not-call state, calling windows, tenant
policy, and a per-campaign concurrency cap. The workflow engine never originates
a call directly; it only proposes work to the contact center.

## 3. Full-duplex conversational AI and barge-in

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Listening: caller audio arrives
  Listening --> Capturing: VAD speech start
  Capturing --> Transcribing: VAD end of speech or max utterance
  Transcribing --> Thinking: final transcript
  Thinking --> Speaking: first LLM sentence
  Speaking --> Listening: TTS complete
  Speaking --> Interrupted: caller speech above barge-in threshold
  Interrupted --> Capturing: stop TTS, clear FreeSWITCH buffer, log
  Capturing --> Listening: utterance discarded by policy
  Transcribing --> Fallback: STT timeout or error
  Thinking --> Fallback: LLM timeout or policy block
  Speaking --> Fallback: TTS timeout
  Fallback --> Listening: fallback prompt played
  Fallback --> Escalating: retry budget exhausted
  Escalating --> [*]: transfer to queue
```

Barge-in rules:

- The caller must speak for at least 180 ms above the noise floor before TTS is
  cancelled, to avoid coughs and line noise.
- Cancellation sends `uuid_break` for the playback UUID and clears the gateway
  send queue. The partial TTS text is kept for telemetry but not spoken.
- Agent speech and caller speech are classified separately. Supervisor whisper
  never triggers caller barge-in.

## 4. VoiceStudio TTS and STT integration

```mermaid
sequenceDiagram
  autonumber
  participant G as Voice gateway
  participant A as VoiceStudio adapter
  participant V as VoiceStudio API
  participant X as SoX
  participant C as Cache

  G->>A: synthesize(text, voice, format=pcm16k)
  A->>C: lookup sha256(text, voice, model, format)
  alt cache hit
    C-->>A: audio bytes
  else cache miss
    A->>V: POST /audio/speech JSON
    alt OpenAI-compatible route fails
      A->>V: POST /generate multipart
    end
    V-->>A: WAV or raw audio
    A->>X: convert to raw PCM 16 kHz mono if needed
    X-->>A: PCM
    A->>C: store bounded entry
  end
  A-->>G: PCM chunks

  G->>A: transcribe(pcm16k utterance)
  A->>X: wrap PCM as WAV
  A->>V: POST /transcribe multipart
  V-->>A: text, segments, language
  A-->>G: normalized transcript
```

Health and fallback:

- `/health` is polled with a short timeout and a circuit breaker. An open
  circuit skips the call and uses a pre-rendered fallback prompt.
- TTS and STT have separate circuits, because a TTS failure must not disable
  transcription.
- The adapter never logs the VoiceStudio API key or audio content.

## 5. Omnichannel ingestion and routing

```mermaid
flowchart LR
  WA["WhatsApp webhook"] --> N["Normalize"]
  SMS["SMS webhook"] --> N
  CH["Web chat / widget"] --> N
  EM["Email inbound"] --> N
  N --> D["Dedupe by external_id"]
  D -->|"duplicate"| ACK["Return 200, no side effect"]
  D -->|"new"| Q["Queue by channel, skills, priority"]
  Q --> R["Routing engine"]
  R --> AG["Agent reservation"]
  AG --> IN["Unified inbox"]
  IN --> OUT["Agent reply"]
  OUT --> SEND["Channel sender"]
  SEND --> CRM["CRM and ticket webhooks"]
  Q --> SLA["SLA timer and escalation"]
  SLA --> SUP["Supervisor alert"]
```

Idempotency is mandatory. Providers retry webhooks, so the ingest key is
`(tenant_id, channel, external_id)`. A duplicate returns success without
creating a second conversation or a second SLA timer.

## 6. Supervisor listen, whisper, barge

```mermaid
sequenceDiagram
  autonumber
  participant S as Supervisor UI
  participant C as Contact center
  participant F as FreeSWITCH
  participant A as Agent
  participant U as Caller

  S->>C: POST /supervisor/calls/:uuid/action
  C->>C: authorize role, tenant, target call
  C->>C: write audit intent
  alt listen
    C->>F: eavesdrop uuid
  else whisper
    C->>F: eavesdrop uuid, whisper agent leg
  else barge
    C->>F: eavesdrop uuid, three-way bridge
  end
  F-->>A: audio indication
  F-->>U: audio according to mode
  C->>C: audit result, duration, operator
```

Only a supervisor with the tenant-scoped role can act. The call UUID must belong
to the same tenant. Barge is a privileged action and is always audited with the
operator identity and reason.

## 7. Agentic workflow with human approval

```mermaid
sequenceDiagram
  autonumber
  participant E as Event bus or webhook
  participant O as Agentic orchestrator
  participant R as RAG
  participant M as Ollama
  participant T as Tool registry
  participant H as Approval store
  participant W as Workflow engine
  participant X as External system
  participant A as Audit log

  E->>O: call.completed with tenant and trace
  O->>R: retrieve top-k chunks, tenant filter
  R-->>O: chunks plus citations
  O->>M: grounded prompt
  M-->>O: proposed plan as JSON
  O->>O: JSON schema validation
  O->>T: classify tool calls
  alt read-only and allowlisted
    T->>X: execute with scoped credential
    X-->>T: result
  else privileged or external side effect
    T->>H: create approval request
    H-->>O: pending, human notified
    Note over H: approve or reject with reason
    H-->>O: decision
    O->>T: execute only after approval
  end
  O->>A: append hash-chained audit record
  O->>W: optional post-processing workflow
  W->>X: ticket update, CRM note, callback
```

Guardrail order is fixed: authenticate tenant, validate envelope, sanitize
untrusted text, retrieve with tenant filter, validate model output against a
schema, check tool allowlist and approval policy, execute, audit. A failure at
any step stops the chain.

## 8. Event catalogue

| Event | Producer | Consumers | Key fields |
|---|---|---|---|
| `call.ringing` | FreeSWITCH via ESL | contact center, wallboard | call_uuid, direction, tenant |
| `call.answered` | FreeSWITCH via ESL | voice gateway, contact center | call_uuid, leg, codec |
| `call.speech` | gateway | contact center, audit | call_uuid, redacted text |
| `call.dtmf` | FreeSWITCH via ESL | gateway, contact center | digits, duration, pci_mode |
| `call.transferred` | gateway or supervisor | contact center, wallboard | call_uuid, target, reason |
| `call.completed` | FreeSWITCH via ESL | contact center, agentic, CRM | disposition, recording_ref |
| `queue.joined` | contact center | wallboard, workflow | queue_id, priority, sla_due |
| `queue.agent_reserved` | contact center | wallboard, agent desktop | agent_id, reservation_id |
| `message.received` | omnichannel ingest | contact center, agentic | channel, external_id, contact |
| `agentic.approval_requested` | agentic | human approver, workflow | approval_id, tool, risk |
| `agentic.approval_decided` | approval store | agentic, audit | approval_id, decision |

Events are persisted before they are published. Consumers must be idempotent.
