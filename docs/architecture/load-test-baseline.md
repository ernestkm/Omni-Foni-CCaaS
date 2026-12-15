# Load test baseline

Date: 2026-12-15.
Host: single Debian 12 node, `hpbx01.hostedservices.cloud`.
Status: baseline only. This is not a capacity certification.

## Command

```sh
set -a; . ./.env.voice; set +a
TENANT_ID=11111111-1111-1111-1111-111111111111 REQUESTS=300 CONCURRENCY=20 \
  node scripts/load-contact-center.js
```

Target: authenticated `GET /wallboard/snapshot` on the contact-center service,
`127.0.0.1:18100`.

## Result

| Metric | Value |
|---|---|
| Requests | 300 |
| Concurrency | 20 |
| Wall time | 782 ms |
| Throughput | 383 req/s |
| p50 | 36 ms |
| p95 | 112 ms |
| p99 | 126 ms |
| Non-200 responses | 0 |

Raw status counts: `200: 300`.

## What this measures

- Signed-context verification.
- Tenant resolution.
- Routing snapshot aggregation.
- JSON serialization.
- The HTTP path on a loopback interface.

## What it does not measure

- SIP signalling, RTP media, or WebRTC.
- Queue mutation, database writes, or row locks.
- LLM, TTS, or STT latency.
- Multi-host network latency.
- Soak behaviour, memory growth, or failover.

The AI and media paths are much slower than this API. Agentic planning
measured about 75 seconds on CPU with `qwen2.5:1.5b-instruct`, and VoiceStudio
speech inference timed out on this CPU.

## Next load work

1. Media gateway concurrency with many WebSocket sessions.
2. Enqueue, dequeue, and release under database contention.
3. Wallboard SSE with many long-lived subscribers.
4. A 24-hour soak with memory and file-descriptor tracking.
5. A multi-host test with real SIP endpoints.
