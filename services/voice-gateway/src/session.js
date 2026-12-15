import { createVad } from './vad.js';
import { createPciController } from './pci.js';
import { createTelemetry } from './telemetry.js';
import { createSentenceChunker } from './chunker.js';

const FALLBACK_TEXT = 'I did not catch that. Let me connect you to an agent.';

export class VoiceSession {
  constructor({
    callId, tenantId, stt, llm, tts, callControl = {}, output = async () => {},
    logger = () => {}, vad, pci, telemetry, now = Date.now,
    systemPrompt = 'You are a concise contact-centre voice assistant.',
    maxTokens = 160, historyLimit = 8, autoPciDigits = 19, onSecureDigits,
  }) {
    this.callId = callId;
    this.tenantId = tenantId;
    this.stt = stt;
    this.llm = llm;
    this.tts = tts;
    this.callControl = callControl;
    this.output = output;
    this.logger = logger;
    this.now = now;
    this.vad = vad || createVad();
    this.pci = pci || createPciController({
      maxDigits: autoPciDigits,
      onSecureDigits: onSecureDigits || ((value) => {
        logger('info', 'pci.digits_discarded', { length: value.length });
      }),
    });
    this.telemetry = telemetry || createTelemetry();
    this.systemPrompt = systemPrompt;
    this.maxTokens = maxTokens;
    this.historyLimit = historyLimit;
    this.history = [];
    this.state = 'idle';
    this.started = false;
    this.busy = false;
    this.abort = null;
    this.responsePromise = null;
    this.pendingUtterance = null;
  }

  start() {
    if (!this.started) {
      this.started = true;
      this.state = 'listening';
    }
    return this;
  }

  pushAudio(pcm16k) {
    if (!this.started) this.start();
    if (this.state === 'closed') return Promise.resolve();
    if (this.pci.active) {
      this.telemetry.inc('pci_audio_suppressed');
      return Promise.resolve();
    }
    const event = this.vad.push(pcm16k);

    if (event.type === 'speechStart' && this.state === 'speaking') {
      return this.bargeIn();
    }

    if (event.type === 'speechEnd') {
      const utterance = event.utterance || this.vad.takeUtterance();
      if (this.busy) {
        this.pendingUtterance = utterance;
        return Promise.resolve();
      }
      this.responsePromise = this.respond(utterance);
      return this.responsePromise;
    }
    return Promise.resolve();
  }

  whenSettled() {
    return this.responsePromise || Promise.resolve();
  }

  onDtmf(digit) {
    if (this.pci.active) {
      const result = this.pci.pushDigit(digit);
      this.telemetry.inc('pci_digits');
      return { ...result, masked: true };
    }
    this.telemetry.inc('dtmf');
    return { accepted: false };
  }

  enterPci(options) {
    this.abort?.abort();
    try {
      this.callControl?.breakAudio?.(this.callId)?.catch?.(() => {});
    } catch {}
    this.pci.enter(options);
    this.telemetry.inc('pci_entered');
    return this.pci.snapshot();
  }

  exitPci() {
    const result = this.pci.complete();
    this.telemetry.inc('pci_completed');
    return result;
  }

  async respond(utterance) {
    if (this.busy) return;
    this.busy = true;
    const abort = new AbortController();
    this.abort = abort;
    try {
      this.state = 'transcribing';
      const t0 = this.now();
      const transcript = await this.stt.transcribe(utterance, { signal: abort.signal });
      this.telemetry.mark('stt_ms', this.now() - t0);
      const text = String(transcript.text || '').trim();
      if (!text) {
        this.state = 'listening';
        return;
      }
      this.history.push({ role: 'user', content: text.slice(0, 2000) });
      this.telemetry.inc('utterances');

      this.state = 'thinking';
      const chunker = createSentenceChunker();
      const t1 = this.now();
      let first = true;
      let reply = '';
      const messages = this.history.slice(-this.historyLimit);
      for await (const token of this.llm.streamChat({
        system: this.systemPrompt, messages, maxTokens: this.maxTokens, signal: abort.signal,
      })) {
        if (abort.signal.aborted) break;
        if (first) {
          this.telemetry.mark('llm_first_token_ms', this.now() - t1);
          first = false;
        }
        reply += token;
        for (const chunk of chunker.push(token)) await this.speak(chunk, abort.signal);
      }
      for (const chunk of chunker.flush()) await this.speak(chunk, abort.signal);
      if (!abort.signal.aborted) {
        this.history.push({ role: 'assistant', content: reply.slice(0, 4000) });
        this.state = 'listening';
      }
    } catch (err) {
      if (err.name === 'AbortError' || abort.signal.aborted) {
        this.state = 'listening';
      } else {
        this.logger('error', 'session.respond_failed', { callId: this.callId, error: err });
        this.telemetry.inc('respond_failed');
        this.state = 'listening';
        await this.fallback();
      }
    } finally {
      this.busy = false;
      if (this.abort === abort) this.abort = null;
      if (this.pendingUtterance) {
        const next = this.pendingUtterance;
        this.pendingUtterance = null;
        this.responsePromise = this.respond(next);
      }
    }
  }

  async speak(text, signal) {
    if (!text || signal.aborted) return;
    this.state = 'speaking';
    const t = this.now();
    const audio = await this.tts.synthesize(text, { signal });
    this.telemetry.mark('tts_ms', this.now() - t);
    if (signal.aborted) return;
    await this.output(audio);
    this.telemetry.inc('tts_chunks');
  }

  async bargeIn() {
    if (!this.abort) return;
    this.abort.abort();
    this.telemetry.inc('barge_in');
    try {
      await this.callControl.breakAudio?.(this.callId);
    } catch (err) {
      this.logger('warn', 'session.barge_in_call_control_failed', {
        callId: this.callId, error: err,
      });
    }
    this.vad.reset();
    this.state = 'listening';
  }

  async fallback() {
    try {
      const controller = new AbortController();
      const audio = await this.tts.synthesize(FALLBACK_TEXT, { signal: controller.signal });
      await this.output(audio);
      this.telemetry.inc('fallback_played');
    } catch (err) {
      this.logger('warn', 'session.fallback_failed', { callId: this.callId, error: err });
    }
  }

  async close() {
    this.state = 'closed';
    this.abort?.abort();
    await this.responsePromise?.catch(() => {});
  }

  snapshot() {
    return {
      callId: this.callId,
      tenantId: this.tenantId,
      state: this.state,
      pci: this.pci.snapshot(),
      history: this.history.length,
      telemetry: this.telemetry.snapshot(),
    };
  }
}
