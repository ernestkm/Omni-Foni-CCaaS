function combinedSignal(signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export class VoiceStudioAdapterClient {
  constructor({
    baseUrl = 'http://127.0.0.1:18103', voice = 'default',
    timeoutMs = 30_000, fetchImpl = globalThis.fetch,
  }) {
    this.baseUrl = String(baseUrl).replace(/\/$/, '');
    this.voice = voice;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  async transcribe(pcm16k, { signal, language } = {}) {
    const headers = {
      'content-type': 'application/octet-stream',
      'x-audio-format': 'raw',
      'x-sample-rate': '16000',
    };
    if (language) headers['x-language'] = String(language).slice(0, 16);
    const res = await this.fetchImpl(`${this.baseUrl}/v1/stt`, {
      method: 'POST',
      headers,
      body: pcm16k,
      signal: combinedSignal(signal, this.timeoutMs),
    });
    if (!res.ok) throw new Error(`voice adapter stt failed: ${res.status}`);
    return res.json();
  }

  async synthesize(text, { signal, voice } = {}) {
    const res = await this.fetchImpl(`${this.baseUrl}/v1/tts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text,
        format: 'raw',
        rate: 8000,
        ...(voice || this.voice ? { voice: voice || this.voice } : {}),
      }),
      signal: combinedSignal(signal, this.timeoutMs),
    });
    if (!res.ok) throw new Error(`voice adapter tts failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
}
