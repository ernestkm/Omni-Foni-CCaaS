import net from 'node:net';

function headerBlock(text) {
  const headers = {};
  for (const line of text.split('\n')) {
    const index = line.indexOf(':');
    if (index > 0) headers[line.slice(0, index).trim().toLowerCase()] = line.slice(index + 1).trim();
  }
  return headers;
}

export function createEslParser({ onMessage, maxBody = 10_000_000 }) {
  let buffer = Buffer.alloc(0);
  return {
    push(chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const separator = buffer.indexOf('\n\n');
        if (separator === -1) return;
        const headers = headerBlock(buffer.subarray(0, separator).toString('utf8'));
        let consumed = separator + 2;
        let body = '';
        const length = Number(headers['content-length'] || 0);
        if (!Number.isInteger(length) || length < 0 || length > maxBody) {
          throw new Error('invalid ESL content length');
        }
        if (length > 0) {
          if (buffer.length < consumed + length) return;
          body = buffer.subarray(consumed, consumed + length).toString('utf8');
          consumed += length;
        }
        buffer = buffer.subarray(consumed);
        onMessage({ headers, body });
      }
    },
  };
}

function parseEventBody(body) {
  const headers = headerBlock(body);
  const fields = {};
  for (const line of body.split('\n')) {
    const index = line.indexOf(':');
    if (index > 0) fields[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }
  return { headers, fields };
}

export class EslClient {
  constructor({
    host = '127.0.0.1', port = 8021, password, connect = net.connect,
    timeoutMs = 10_000,
  } = {}) {
    if (!password) throw new Error('ESL password is required');
    this.host = host;
    this.port = port;
    this.password = password;
    this.connect = connect;
    this.timeoutMs = timeoutMs;
    this.waiters = [];
    this.listeners = new Set();
    this.connected = false;
  }

  async connectSocket() {
    if (this.connected) return;
    this.socket = this.connect({ host: this.host, port: this.port });
    this.authRequested = new Promise((resolve) => { this.resolveAuth = resolve; });
    this.parser = createEslParser({ onMessage: (message) => this.handle(message) });
    this.socket.on('data', (chunk) => this.parser.push(chunk));
    this.socket.on('error', () => {});
    await new Promise((resolve, reject) => {
      this.socket.once('connect', resolve);
      this.socket.once('error', reject);
    });
    await this.authRequested;
    const reply = await this.command(`auth ${this.password}`);
    if (String(reply.headers.reply || '').startsWith('-ERR')) {
      throw new Error('ESL authentication failed');
    }
    this.connected = true;
  }

  command(text) {
    if (!this.socket) throw new Error('ESL socket is not connected');
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      };
      const timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error('ESL command timed out'));
      }, this.timeoutMs);
      this.waiters.push(waiter);
      this.socket.write(`${text}\n\n`);
    });
  }

  api(command) {
    return this.command(`api ${command}`);
  }

  handle(message) {
    const type = message.headers['content-type'];
    if (type === 'auth/request') {
      this.resolveAuth?.();
      return;
    }
    if (type === 'command/reply' || type === 'api/response') {
      const waiter = this.waiters.shift();
      if (waiter) {
        waiter.resolve({
          headers: message.headers,
          body: message.body,
          ok: !String(message.headers.reply || '').startsWith('-ERR'),
        });
      }
      return;
    }
    if (type === 'text/event-plain') {
      const event = parseEventBody(message.body);
      for (const listener of this.listeners) listener(event);
    }
  }

  onEvent(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close() {
    for (const waiter of this.waiters.splice(0)) waiter.reject(new Error('ESL connection closed'));
    this.socket?.end();
    this.connected = false;
  }
}
