import { useEffect, useRef, useState } from 'react';
import {
  Button, InlineNotification, Loading, Tag, TextArea, TextInput, Tile,
} from '@carbon/react';
import {
  Inviter, Registerer, SessionState, UserAgent,
} from 'sip.js';
import { api, streamSse } from './api.js';
import { getToken } from './auth.js';
import { BarList, Donut, StatTile } from './charts.jsx';

function ErrorNote({ error, onClose }) {
  if (!error) return null;
  return (
    <InlineNotification
      kind="error"
      title="Request failed"
      subtitle={String(error)}
      lowContrast
      onCloseButtonClick={onClose}
    />
  );
}

export function EmptyState({ title, description }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {description ? <p className="muted">{description}</p> : null}
    </div>
  );
}

export function InboxPage() {
  const [conversations, setConversations] = useState([]);
  const [selected, setSelected] = useState(null);
  const [messages, setMessages] = useState([]);
  const [query, setQuery] = useState('');
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const result = await api('/api/agent/conversations');
      setConversations(result.conversations || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function open(conversation) {
    setSelected(conversation);
    setError('');
    try {
      const result = await api(`/api/agent/conversations/${conversation.id}/messages`);
      setMessages(result.messages || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function send() {
    if (!selected || !reply.trim()) return;
    try {
      await api(`/api/agent/conversations/${selected.id}/messages`, {
        method: 'POST',
        body: { body: reply.trim() },
      });
      setReply('');
      await open(selected);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, []);

  const needle = query.trim().toLowerCase();
  const filtered = conversations.filter((conversation) => (
    !needle
    || conversation.id.toLowerCase().includes(needle)
    || String(conversation.channel || '').toLowerCase().includes(needle)
    || String(conversation.status || '').toLowerCase().includes(needle)
  ));

  return (
    <div className="inbox">
      <aside className="panel inbox-list">
        <div className="row">
          <h2>Conversations</h2>
          <Button size="sm" kind="tertiary" onClick={load}>Refresh</Button>
        </div>
        <TextInput
          id="conversation-search"
          labelText="Search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ErrorNote error={error} onClose={() => setError('')} />
        {loading ? <Loading small description="Loading" withOverlay={false} /> : null}
        <div className="inbox-scroll">
          {filtered.map((conversation) => (
            <button
              type="button"
              key={conversation.id}
              className={`conversation ${selected?.id === conversation.id ? 'active' : ''}`}
              onClick={() => open(conversation)}
            >
              <div className="row">
                <strong>{conversation.id.slice(0, 8)}</strong>
                <Tag type="gray">{conversation.status}</Tag>
              </div>
              <span className="muted">
                {conversation.channel}
                {conversation.created_at
                  ? ` · ${new Date(conversation.created_at).toLocaleString()}` : ''}
              </span>
            </button>
          ))}
          {filtered.length === 0 && !loading
            ? <p className="muted">No conversations match.</p> : null}
        </div>
      </aside>

      <section className="panel inbox-thread">
        {selected ? (
          <>
            <div className="row thread-head">
              <h2>Conversation {selected.id.slice(0, 8)}</h2>
              <Tag type="blue">{selected.channel}</Tag>
              <Tag type="gray">{selected.status}</Tag>
            </div>
            <div className="messages">
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`bubble ${message.sender === 'agent' ? 'outbound' : 'inbound'}`}
                >
                  <span className="bubble-meta">
                    {message.sender}
                    {message.created_at
                      ? ` · ${new Date(message.created_at).toLocaleTimeString()}` : ''}
                  </span>
                  <span>{message.body}</span>
                </div>
              ))}
              {messages.length === 0 ? <p className="muted">No messages yet.</p> : null}
            </div>
            <div className="composer">
              <TextArea
                id="reply"
                labelText="Reply"
                value={reply}
                onChange={(event) => setReply(event.target.value)}
                rows={2}
              />
              <Button size="sm" onClick={send} disabled={!reply.trim()}>Send reply</Button>
            </div>
          </>
        ) : (
          <EmptyState
            title="Select a conversation"
            description="Pick a conversation from the list to read and reply."
          />
        )}
      </section>

      <aside className="panel inbox-context">
        <h2>Context</h2>
        {selected ? (
          <>
            <dl className="context-list">
              <dt>Conversation</dt><dd>{selected.id}</dd>
              <dt>Channel</dt><dd>{selected.channel}</dd>
              <dt>Status</dt><dd>{selected.status}</dd>
              <dt>Messages</dt><dd>{messages.length}</dd>
              {selected.created_at ? (
                <>
                  <dt>Created</dt>
                  <dd>{new Date(selected.created_at).toLocaleString()}</dd>
                </>
              ) : null}
            </dl>
            <Button
              size="sm"
              kind="ghost"
              onClick={() => navigator.clipboard?.writeText(selected.id)}
            >
              Copy conversation ID
            </Button>
          </>
        ) : <p className="muted">No conversation selected.</p>}
      </aside>
    </div>
  );
}

export function SupervisorDashboardPage() {
  const [snapshot, setSnapshot] = useState(null);
  const [calls, setCalls] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [error, setError] = useState('');

  async function load() {
    setError('');
    const [wall, active, pending] = await Promise.allSettled([
      api('/platform/wallboard/snapshot'),
      api('/platform/api/calls/active'),
      api('/ai/api/agentic/approvals'),
    ]);
    if (wall.status === 'fulfilled') setSnapshot(wall.value);
    if (active.status === 'fulfilled') setCalls(active.value.calls || []);
    if (pending.status === 'fulfilled') setApprovals(pending.value.approvals || []);
    const failure = [wall, active, pending].find((result) => result.status === 'rejected');
    if (failure) setError(failure.reason.message);
  }

  useEffect(() => { load(); }, []);

  return (
    <div className="stack">
      <div className="row">
        <Button size="sm" kind="tertiary" onClick={load}>Refresh</Button>
      </div>
      <ErrorNote error={error} onClose={() => setError('')} />
      <div className="stats">
        <StatTile label="Waiting" value={snapshot?.waiting ?? 0} tone="warning" />
        <StatTile label="Available agents" value={snapshot?.available_agents ?? 0} tone="success" />
        <StatTile label="Busy agents" value={snapshot?.busy_agents ?? 0} tone="accent" />
        <StatTile label="Active calls" value={calls.length} />
        <StatTile label="Pending approvals" value={approvals.length} tone="danger" />
        <StatTile label="SLA alerts" value={snapshot?.sla_alerts ?? 0} tone="danger" />
      </div>
      <div className="split">
        <section className="panel">
          <h2>Queues</h2>
          {(snapshot?.queues || []).map((queue) => (
            <Tile key={queue.id} className="queue">
              <strong>{queue.name}</strong>
              <Tag type="blue">{queue.strategy}</Tag>
              <span>{queue.waiting} waiting</span>
            </Tile>
          ))}
          {(snapshot?.queues || []).length === 0 ? <p className="muted">No queues.</p> : null}
        </section>
        <section className="panel">
          <h2>Pending approvals</h2>
          {approvals.map((approval) => (
            <Tile key={approval.id} className="queue">
              <strong>{approval.tool}</strong>
              <Tag type="red">{approval.risk}</Tag>
              <span className="muted">{approval.reason}</span>
            </Tile>
          ))}
          {approvals.length === 0 ? <p className="muted">No pending approvals.</p> : null}
        </section>
      </div>
    </div>
  );
}

export function WallboardPage() {
  const [snapshot, setSnapshot] = useState(null);
  const [events, setEvents] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    const connect = () => {
      streamSse('/platform/wallboard/stream', (event) => {
        if (event.type === 'snapshot') setSnapshot(event.data);
        else setEvents((previous) => [event, ...previous].slice(0, 8));
      }, controller.signal)
        .catch((err) => {
          if (!controller.signal.aborted) setError(err.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) timer = setTimeout(connect, 3000);
        });
    };
    connect();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  return (
    <div>
      <ErrorNote error={error} onClose={() => setError('')} />
      <div className="stats">
        <Tile><span className="stat">{snapshot?.waiting ?? 0}</span><span>Waiting</span></Tile>
        <Tile><span className="stat">{snapshot?.available_agents ?? 0}</span><span>Available agents</span></Tile>
        <Tile><span className="stat">{snapshot?.busy_agents ?? 0}</span><span>Busy agents</span></Tile>
        <Tile><span className="stat">{snapshot?.sla_alerts ?? 0}</span><span>SLA alerts</span></Tile>
      </div>
      <div className="split">
        <section className="panel">
          <h2>Queues</h2>
          {(snapshot?.queues || []).map((queue) => (
            <Tile key={queue.id} className="queue">
              <strong>{queue.name}</strong>
              <Tag type="blue">{queue.strategy}</Tag>
              <span>{queue.waiting} waiting</span>
            </Tile>
          ))}
          {!snapshot ? <Loading small description="Connecting" withOverlay={false} /> : null}
        </section>
        <section className="panel">
          <h2>Recent events</h2>
          {events.map((event, index) => (
            <Tile key={`${event.type}-${index}`} className="queue">
              <Tag type="gray">{event.type}</Tag>
              <code>{JSON.stringify(event.data).slice(0, 160)}</code>
            </Tile>
          ))}
          {events.length === 0 ? <p className="muted">No events yet.</p> : null}
        </section>
      </div>
    </div>
  );
}

export function QueuesPage() {
  const [queues, setQueues] = useState([]);
  const [agents, setAgents] = useState([]);
  const [calls, setCalls] = useState([]);
  const [reservation, setReservation] = useState(null);
  const [supervisorCallId, setSupervisorCallId] = useState('');
  const [superviseReason, setSuperviseReason] = useState('');
  const [transferTarget, setTransferTarget] = useState('');
  const [queueName, setQueueName] = useState('');
  const [queueChannel, setQueueChannel] = useState('voice');
  const [queueStrategy, setQueueStrategy] = useState('longest_idle');
  const [agentName, setAgentName] = useState('');
  const [agentSip, setAgentSip] = useState('');
  const [agentCapacity, setAgentCapacity] = useState('1');
  const [selectedQueue, setSelectedQueue] = useState(null);
  const [queueItems, setQueueItems] = useState([]);
  const [callbacks, setCallbacks] = useState([]);
  const [error, setError] = useState('');
  const [callsError, setCallsError] = useState('');

  async function loadCalls() {
    setCallsError('');
    try {
      const result = await api('/platform/api/calls/active');
      setCalls(result.calls || []);
    } catch (err) {
      setCallsError(err.message);
    }
  }

  async function load() {
    setError('');
    try {
      const [queueResult, agentResult, callbackResult] = await Promise.all([
        api('/platform/api/queues'),
        api('/platform/api/agents'),
        api('/platform/api/callbacks'),
      ]);
      setQueues(queueResult.queues || []);
      setAgents(agentResult.agents || []);
      setCallbacks(callbackResult.callbacks || []);
    } catch (err) {
      setError(err.message);
    }
    await loadCalls();
  }

  async function cancelCallback(callback) {
    try {
      await api(`/platform/api/callbacks/${callback.id}/cancel`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function dequeue(queueId) {
    try {
      const result = await api(`/platform/api/queues/${queueId}/dequeue`, { method: 'POST' });
      if (result?.reservation) setReservation(result.reservation);
      else setError('no eligible agent available');
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function release() {
    if (!reservation) return;
    try {
      await api(`/platform/api/reservations/${reservation.id}/release`, {
        method: 'POST', body: { reason: 'released from UI' },
      });
      setReservation(null);
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function setStatus(agent, status) {
    try {
      await api(`/platform/api/agents/${agent.id}/status`, { method: 'POST', body: { status } });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function createQueue() {
    try {
      await api('/platform/api/queues', {
        method: 'POST',
        body: { name: queueName, channel: queueChannel, strategy: queueStrategy },
      });
      setQueueName('');
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function createAgent() {
    try {
      await api('/platform/api/agents', {
        method: 'POST',
        body: {
          name: agentName,
          sipExtension: agentSip,
          channels: ['voice', 'chat'],
          capacity: Number(agentCapacity) || 1,
          status: 'offline',
        },
      });
      setAgentName('');
      setAgentSip('');
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function viewQueue(queue) {
    try {
      const result = await api(`/platform/api/queues/${queue.id}/items`);
      setSelectedQueue(queue);
      setQueueItems(result.items || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function control(call, action, extra = {}) {
    try {
      await api(`/platform/api/calls/${call.uuid}/control`, {
        method: 'POST', body: { action, ...extra },
      });
      await loadCalls();
    } catch (err) {
      setCallsError(err.message);
    }
  }

  async function supervise(call, mode) {
    try {
      await api(`/platform/api/supervisor/calls/${call.uuid}/supervise`, {
        method: 'POST',
        body: { mode, supervisorCallId, reason: superviseReason },
      });
      setCallsError('');
    } catch (err) {
      setCallsError(err.message);
    }
  }

  useEffect(() => { load(); }, []);

  return (
    <div>
      <div className="row">
        <Button size="sm" kind="tertiary" onClick={load}>Refresh</Button>
        {reservation ? <Button size="sm" kind="danger" onClick={release}>Release reservation</Button> : null}
      </div>
      <ErrorNote error={error} onClose={() => setError('')} />
      <section className="panel">
        <div className="row">
          <h2>Active calls</h2>
          <Button size="sm" kind="tertiary" onClick={loadCalls}>Refresh</Button>
        </div>
        <div className="row">
          <TextInput
            id="supervisor-call-id"
            labelText="Supervisor call ID"
            value={supervisorCallId}
            onChange={(event) => setSupervisorCallId(event.target.value)}
          />
          <TextInput
            id="supervise-reason"
            labelText="Supervisor reason"
            value={superviseReason}
            onChange={(event) => setSuperviseReason(event.target.value)}
          />
          <TextInput
            id="transfer-target"
            labelText="Transfer target"
            value={transferTarget}
            onChange={(event) => setTransferTarget(event.target.value)}
          />
        </div>
        <ErrorNote error={callsError} onClose={() => setCallsError('')} />
        {calls.length === 0 ? <p className="muted">No active calls.</p> : (
          <table className="cds--data-table">
            <thead>
              <tr><th>Call</th><th>Direction</th><th>State</th><th>Destination</th><th>Caller</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {calls.map((call) => (
                <tr key={call.uuid}>
                  <td>{call.uuid.slice(0, 8)}</td>
                  <td>{call.direction}</td>
                  <td>{call.callstate}</td>
                  <td>{call.destination}</td>
                  <td>{call.callerNumber}</td>
                  <td>
                    <div className="row">
                      <Button size="sm" kind="tertiary" onClick={() => control(call, 'hold')}>Hold</Button>
                      <Button
                        size="sm"
                        kind="ghost"
                        disabled={!transferTarget.trim()}
                        onClick={() => control(call, 'transfer', { target: transferTarget })}
                      >
                        Transfer
                      </Button>
                      <Button size="sm" kind="danger" onClick={() => control(call, 'hangup')}>Hang up</Button>
                      {['listen', 'whisper', 'barge'].map((mode) => (
                        <Button
                          key={mode}
                          size="sm"
                          kind="ghost"
                          disabled={!supervisorCallId.trim() || superviseReason.trim().length < 3}
                          onClick={() => supervise(call, mode)}
                        >
                          {mode}
                        </Button>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <div className="split">
        <section className="panel">
          <h2>Queues</h2>
          <div className="row">
            <TextInput
              id="queue-name"
              labelText="New queue"
              value={queueName}
              onChange={(event) => setQueueName(event.target.value)}
            />
            <label className="field">
              <span>Channel</span>
              <select
                className="cds--select-input"
                value={queueChannel}
                onChange={(event) => setQueueChannel(event.target.value)}
              >
                {['voice', 'chat', 'email', 'whatsapp', 'sms'].map((channel) => (
                  <option key={channel} value={channel}>{channel}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Strategy</span>
              <select
                className="cds--select-input"
                value={queueStrategy}
                onChange={(event) => setQueueStrategy(event.target.value)}
              >
                {['longest_idle', 'round_robin', 'skill'].map((strategy) => (
                  <option key={strategy} value={strategy}>{strategy}</option>
                ))}
              </select>
            </label>
            <Button size="sm" onClick={createQueue} disabled={!queueName.trim()}>
              Create queue
            </Button>
          </div>
          {queues.map((queue) => (
            <Tile key={queue.id} className="queue">
              <strong>{queue.name}</strong>
              <span>{queue.waiting} waiting</span>
              <Tag type="blue">{queue.strategy}</Tag>
              <Button size="sm" kind="ghost" onClick={() => viewQueue(queue)}>View waiting</Button>
              <Button size="sm" onClick={() => dequeue(queue.id)}>Dequeue</Button>
            </Tile>
          ))}
          {queues.length === 0 ? <p className="muted">No queues registered.</p> : null}
        </section>
        <section className="panel">
          <h2>Agents</h2>
          <div className="row">
            <TextInput
              id="agent-name"
              labelText="New agent"
              value={agentName}
              onChange={(event) => setAgentName(event.target.value)}
            />
            <TextInput
              id="agent-sip"
              labelText="SIP extension"
              value={agentSip}
              onChange={(event) => setAgentSip(event.target.value)}
            />
            <TextInput
              id="agent-capacity"
              labelText="Capacity"
              value={agentCapacity}
              onChange={(event) => setAgentCapacity(event.target.value)}
            />
            <Button size="sm" onClick={createAgent} disabled={!agentName.trim()}>
              Create agent
            </Button>
          </div>
          {agents.map((agent) => (
            <Tile key={agent.id} className="queue">
              <strong>{agent.name || agent.id.slice(0, 8)}</strong>
              <Tag type={agent.status === 'available' ? 'green' : 'gray'}>{agent.status}</Tag>
              <span>{agent.load}/{agent.capacity} load</span>
              <Button
                size="sm"
                kind="tertiary"
                onClick={() => setStatus(agent, agent.status === 'available' ? 'away' : 'available')}
              >
                {agent.status === 'available' ? 'Set away' : 'Set available'}
              </Button>
            </Tile>
          ))}
          {agents.length === 0 ? <p className="muted">No agents registered.</p> : null}
        </section>
      </div>
      <section className="panel">
        <h2>Callbacks</h2>
        <table className="cds--data-table">
          <thead><tr><th>Contact</th><th>Scheduled</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {callbacks.map((callback) => (
              <tr key={callback.id}>
                <td>{callback.contactRef}</td>
                <td>{callback.scheduledAt ? new Date(callback.scheduledAt).toLocaleString() : ''}</td>
                <td>{callback.status || 'scheduled'}</td>
                <td>
                  <Button size="sm" kind="danger" onClick={() => cancelCallback(callback)}>
                    Cancel
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {callbacks.length === 0 ? <p className="muted">No callbacks scheduled.</p> : null}
      </section>
      {selectedQueue ? (
        <section className="panel">
          <div className="row">
            <h2>Waiting in {selectedQueue.name}</h2>
            <Button size="sm" kind="tertiary" onClick={() => viewQueue(selectedQueue)}>
              Refresh
            </Button>
          </div>
          <table className="cds--data-table">
            <thead>
              <tr>
                <th>Channel</th><th>Priority</th><th>Enqueued</th>
                <th>SLA due</th><th>Attempts</th><th>Contact</th>
              </tr>
            </thead>
            <tbody>
              {queueItems.map((item) => (
                <tr key={item.id}>
                  <td>{item.channel}</td>
                  <td>{item.priority}</td>
                  <td>{new Date(item.enqueuedAt).toLocaleTimeString()}</td>
                  <td>{new Date(item.slaDueAt).toLocaleTimeString()}</td>
                  <td>{item.attempts}</td>
                  <td>{item.contactRef || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {queueItems.length === 0 ? <p className="muted">No contacts waiting.</p> : null}
        </section>
      ) : null}
    </div>
  );
}

export function ApprovalsPage() {
  const [approvals, setApprovals] = useState([]);
  const [reason, setReason] = useState('reviewed by supervisor');
  const [error, setError] = useState('');

  async function load() {
    setError('');
    try {
      const result = await api('/ai/api/agentic/approvals');
      setApprovals(result.approvals || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function decide(id, decision) {
    try {
      await api(`/ai/api/agentic/approvals/${id}/decide`, {
        method: 'POST', body: { decision, reason },
      });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, []);

  return (
    <div>
      <div className="row">
        <Button size="sm" kind="tertiary" onClick={load}>Refresh</Button>
        <TextInput
          id="approval-reason"
          labelText="Decision reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <ErrorNote error={error} onClose={() => setError('')} />
      {approvals.map((approval) => (
        <Tile key={approval.id} className="approval">
          <div className="row">
            <strong>{approval.tool}</strong>
            <Tag type="red">{approval.risk}</Tag>
            <Tag type="gray">{approval.status}</Tag>
          </div>
          <p>{approval.reason}</p>
          <code>{approval.argsPreview}</code>
          <div className="row">
            <Button size="sm" onClick={() => decide(approval.id, 'approve')}>Approve</Button>
            <Button size="sm" kind="danger" onClick={() => decide(approval.id, 'reject')}>Reject</Button>
          </div>
        </Tile>
      ))}
      {approvals.length === 0 ? <p className="muted">No pending approvals.</p> : null}
    </div>
  );
}

export function KnowledgePage() {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [mimeType, setMimeType] = useState('text/plain');
  const [documents, setDocuments] = useState([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const result = await api('/ai/api/agentic/knowledge');
      setDocuments(result.documents || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function ingest() {
    setBusy(true);
    setError('');
    try {
      await api('/ai/api/agentic/knowledge', {
        method: 'POST', body: { title, text, mimeType },
      });
      setText('');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function search() {
    setError('');
    try {
      const result = await api('/ai/api/agentic/knowledge/search', {
        method: 'POST', body: { query, topK: 5 },
      });
      setResults(result.results || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(id) {
    try {
      await api(`/ai/api/agentic/knowledge/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, []);

  return (
    <div className="split">
      <section className="panel">
        <h2>Add a document</h2>
        <TextInput id="doc-title" labelText="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <TextInput id="doc-mime" labelText="MIME type" value={mimeType} onChange={(e) => setMimeType(e.target.value)} />
        <TextArea id="doc-text" labelText="Content" rows={8} value={text} onChange={(e) => setText(e.target.value)} />
        <Button onClick={ingest} disabled={busy || !title.trim() || !text.trim()}>
          {busy ? 'Ingesting' : 'Ingest'}
        </Button>
        <h2>Documents</h2>
        {documents.map((doc) => (
          <Tile key={doc.id} className="queue">
            <strong>{doc.title}</strong>
            <Tag type="gray">{doc.mime_type}</Tag>
            <span>{doc.chunk_count} chunks</span>
            <Button size="sm" kind="danger" onClick={() => remove(doc.id)}>Delete</Button>
          </Tile>
        ))}
        {documents.length === 0 ? <p className="muted">No documents yet.</p> : null}
      </section>
      <section className="panel">
        <h2>Search</h2>
        <TextInput id="kb-query" labelText="Query" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Button size="sm" onClick={search} disabled={!query.trim()}>Search</Button>
        <ErrorNote error={error} onClose={() => setError('')} />
        {results.map((result) => (
          <Tile key={result.id} className="approval">
            <Tag type="blue">score {result.score.toFixed(3)}</Tag>
            <p>{result.content}</p>
          </Tile>
        ))}
        {results.length === 0 ? <p className="muted">No results yet.</p> : null}
      </section>
    </div>
  );
}

export function PostCallPage() {
  const [callId, setCallId] = useState(crypto.randomUUID());
  const [transcript, setTranscript] = useState('');
  const [summary, setSummary] = useState(null);
  const [qa, setQa] = useState(null);
  const [qaBusy, setQaBusy] = useState(false);
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function runQa() {
    setQaBusy(true);
    setError('');
    setQa(null);
    try {
      setQa(await api('/ai/api/agentic/qa', {
        method: 'POST', body: { callId, transcript },
      }));
    } catch (err) {
      setError(err.message);
    } finally {
      setQaBusy(false);
    }
  }

  async function load() {
    try {
      const result = await api('/ai/api/agentic/post-call');
      setItems(result.summaries || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function run() {
    setBusy(true);
    setError('');
    setSummary(null);
    try {
      const result = await api('/ai/api/agentic/post-call', {
        method: 'POST', body: { callId, transcript },
      });
      setSummary(result);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { load(); }, []);

  return (
    <div className="split">
      <section className="panel">
        <h2>Summarize a call</h2>
        <TextInput id="call-id" labelText="Call ID" value={callId} onChange={(e) => setCallId(e.target.value)} />
        <TextArea
          id="transcript"
          labelText="Transcript"
          rows={10}
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
        />
        <div className="row">
          <Button onClick={run} disabled={busy || transcript.trim().length < 10}>
            {busy ? 'Summarizing' : 'Summarize'}
          </Button>
          <Button
            kind="tertiary"
            onClick={runQa}
            disabled={qaBusy || transcript.trim().length < 10}
          >
            {qaBusy ? 'Scoring' : 'Score QA'}
          </Button>
        </div>
        <ErrorNote error={error} onClose={() => setError('')} />
        {summary ? (
          <Tile className="approval">
            <div className="row">
              <Tag type="green">{summary.sentiment}</Tag>
              <Tag type="blue">{summary.disposition}</Tag>
              <Tag type="gray">confidence {summary.confidence}</Tag>
            </div>
            <p>{summary.summary}</p>
            <p className="muted">{summary.nextAction}</p>
          </Tile>
        ) : null}
        {qa ? (
          <Tile className="approval">
            <div className="row">
              <Tag type={qa.score >= 85 ? 'green' : qa.score >= 70 ? 'blue' : 'red'}>
                {qa.score} · {qa.grade}
              </Tag>
              <span>{qa.summary}</span>
              {qa.pciDetected ? <Tag type="red">PCI exposure</Tag> : null}
            </div>
            {qa.checks.map((check) => (
              <div key={check.id} className="row">
                <Tag type={check.passed ? 'green' : 'red'}>{check.passed ? 'pass' : 'fail'}</Tag>
                <strong>{check.label}</strong>
                <span className="muted">{check.earned}/{check.points}</span>
                {check.evidence ? <span className="muted">{check.evidence}</span> : null}
              </div>
            ))}
          </Tile>
        ) : null}
      </section>
      <section className="panel">
        <h2>Recent summaries</h2>
        {items.map((item) => (
          <Tile key={item.id} className="queue">
            <strong>{item.call_id.slice(0, 8)}</strong>
            <Tag type="blue">{item.disposition}</Tag>
            <span>{item.summary.slice(0, 120)}</span>
          </Tile>
        ))}
        {items.length === 0 ? <p className="muted">No summaries yet.</p> : null}
      </section>
    </div>
  );
}

function RecordingPlayer({ callId }) {
  const [url, setUrl] = useState(null);
  const [error, setError] = useState('');

  async function load() {
    setError('');
    try {
      const token = getToken();
      const res = await fetch(`/pbx/api/pbx/cdrs/${callId}/recording`, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`recording unavailable: ${res.status}`);
      setUrl(URL.createObjectURL(await res.blob()));
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  if (error) return <span className="muted">{error}</span>;
  if (url) return <audio controls src={url} />;
  return <Button size="sm" kind="ghost" onClick={load}>Play</Button>;
}

export function VoicemailPage() {
  const [boxes, setBoxes] = useState([]);
  const [selected, setSelected] = useState(null);
  const [messages, setMessages] = useState([]);
  const [audio, setAudio] = useState({});
  const [error, setError] = useState('');
  const audioUrls = useRef(new Map());

  async function load() {
    try {
      const result = await api('/pbx/api/pbx/voicemail-boxes');
      setBoxes(result.voicemailBoxes || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function open(box) {
    setSelected(box);
    setMessages([]);
    setError('');
    try {
      const result = await api(`/pbx/api/pbx/voicemail-boxes/${box.id}/messages`);
      setMessages(result.messages || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function play(message) {
    try {
      const token = getToken();
      const res = await fetch(
        `/pbx/api/pbx/voicemail-boxes/${selected.id}/messages/${message.id}/audio`,
        { headers: token ? { authorization: `Bearer ${token}` } : {} },
      );
      if (!res.ok) throw new Error(`audio unavailable: ${res.status}`);
      const previous = audioUrls.current.get(message.id);
      if (previous) URL.revokeObjectURL(previous);
      const url = URL.createObjectURL(await res.blob());
      audioUrls.current.set(message.id, url);
      setAudio((current) => ({ ...current, [message.id]: url }));
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, []);
  useEffect(() => () => {
    for (const url of audioUrls.current.values()) URL.revokeObjectURL(url);
  }, []);

  return (
    <div className="split">
      <section className="panel">
        <h2>Voicemail boxes</h2>
        <ErrorNote error={error} onClose={() => setError('')} />
        {boxes.map((box) => (
          <button
            type="button"
            key={box.id}
            className={`list-item ${selected?.id === box.id ? 'active' : ''}`}
            onClick={() => open(box)}
          >
            <strong>{box.extension}</strong>
            <span className="muted">{box.domain}</span>
          </button>
        ))}
        {boxes.length === 0 ? <p className="muted">No voicemail boxes.</p> : null}
      </section>
      <section className="panel">
        <h2>{selected ? `Messages for ${selected.extension}` : 'Select a mailbox'}</h2>
        {messages.map((message) => (
          <Tile key={message.id} className="queue">
            <span>{new Date(message.receivedAt).toLocaleString()}</span>
            <span className="muted">{Math.round(message.bytes / 1024)} KB</span>
            {audio[message.id]
              ? <audio controls src={audio[message.id]} />
              : <Button size="sm" kind="ghost" onClick={() => play(message)}>Play</Button>}
          </Tile>
        ))}
        {selected && messages.length === 0 ? <p className="muted">No messages.</p> : null}
      </section>
    </div>
  );
}

export function MessagesPage() {
  const [messages, setMessages] = useState([]);
  const [selected, setSelected] = useState(null);
  const [contact, setContact] = useState(null);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  async function selectMessage(message) {
    setSelected(message);
    setContact(null);
    const reference = message.contactRef || '';
    if (!reference) return;
    const query = reference.includes('@')
      ? `email=${encodeURIComponent(reference)}`
      : `phone=${encodeURIComponent(reference)}`;
    try {
      const result = await api(`/platform/api/contacts/lookup?${query}`);
      setContact(result.contact || null);
    } catch (err) {
      if (err.status !== 404) setError(err.message);
    }
  }

  async function load() {
    setError('');
    try {
      const result = await api('/platform/api/messages');
      setMessages(result.messages || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function sendReply() {
    if (!selected || !reply.trim()) return;
    setSending(true);
    try {
      await api(`/platform/api/messages/${selected.id}/reply`, {
        method: 'POST', body: { text: reply },
      });
      setReply('');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  useEffect(() => { load(); }, []);

  return (
    <div className="split">
      <section className="panel">
        <div className="row">
          <h2>Unified inbox</h2>
          <Button size="sm" kind="tertiary" onClick={load}>Refresh</Button>
        </div>
        <ErrorNote error={error} onClose={() => setError('')} />
        {messages.map((message) => (
          <button
            type="button"
            key={message.id}
            className={`list-item ${selected?.id === message.id ? 'active' : ''}`}
            onClick={() => selectMessage(message)}
          >
            <Tag type={message.direction === 'outbound' ? 'green' : 'blue'}>{message.channel}</Tag>
            <span>{message.contactRef || 'unknown'}</span>
            <span className="muted">{(message.body || '').slice(0, 60)}</span>
          </button>
        ))}
        {messages.length === 0 ? <p className="muted">No messages ingested yet.</p> : null}
      </section>
      <section className="panel">
        <h2>Message</h2>
        {selected ? (
          <Tile className="approval">
            <div className="row">
              <Tag type="blue">{selected.channel}</Tag>
              <span className="muted">{selected.receivedAt}</span>
            </div>
            <p><strong>{selected.contactRef}</strong></p>
            <p>{selected.body}</p>
            <div className="row">
              <Tag type={selected.direction === 'outbound' ? 'green' : 'blue'}>
                {selected.direction || 'inbound'}
              </Tag>
              <Tag type="gray">{selected.deliveryStatus || 'received'}</Tag>
              <code>{selected.externalId}</code>
            </div>
            {contact ? (
              <Tile className="approval">
                <div className="row">
                  <Tag type="teal">CRM match</Tag>
                  <strong>{contact.display_name || 'Contact'}</strong>
                </div>
                {contact.email ? <span>{contact.email}</span> : null}
                {contact.phone ? <span>{contact.phone}</span> : null}
              </Tile>
            ) : null}
            {selected.direction !== 'outbound' ? (
              <>
                <TextArea
                  id="reply-text"
                  labelText="Reply"
                  rows={3}
                  value={reply}
                  onChange={(event) => setReply(event.target.value)}
                />
                <Button size="sm" onClick={sendReply} disabled={sending || !reply.trim()}>
                  {sending ? 'Queueing' : 'Queue reply'}
                </Button>
              </>
            ) : null}
          </Tile>
        ) : <p className="muted">Select a message.</p>}
      </section>
    </div>
  );
}

export function CallHistoryPage() {
  const [cdrs, setCdrs] = useState([]);
  const [dispositionCall, setDispositionCall] = useState(null);
  const [sentiment, setSentiment] = useState('neutral');
  const [summary, setSummary] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function load() {
    setError('');
    try {
      const result = await api('/pbx/api/pbx/cdrs');
      setCdrs(result.cdrs || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function saveDisposition() {
    try {
      await api(`/platform/api/calls/${dispositionCall.callId}/disposition`, {
        method: 'POST', body: { sentiment, summary },
      });
      setNotice(`Disposition saved for ${dispositionCall.callId.slice(0, 8)}`);
      setDispositionCall(null);
      setSummary('');
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, []);

  return (
    <section className="panel">
      <div className="row">
        <h2>Call history</h2>
        <Button size="sm" kind="tertiary" onClick={load}>Refresh</Button>
      </div>
      <ErrorNote error={error} onClose={() => setError('')} />
      <table className="cds--data-table">
        <thead>
          <tr>
            <th>Started</th><th>Direction</th><th>Caller</th>
            <th>Destination</th><th>Duration</th><th>Cause</th><th>Recording</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {cdrs.map((cdr) => (
            <tr key={cdr.id}>
              <td>{cdr.startedAt ? new Date(cdr.startedAt).toLocaleString() : ''}</td>
              <td>{cdr.direction || ''}</td>
              <td>{cdr.callerNumber || ''}</td>
              <td>{cdr.destinationNumber || ''}</td>
              <td>{cdr.durationSeconds || 0}s</td>
              <td>{cdr.hangupCause || ''}</td>
              <td>{cdr.hasRecording ? <RecordingPlayer callId={cdr.callId} /> : ''}</td>
              <td>
                <Button
                  size="sm"
                  kind="ghost"
                  onClick={() => { setDispositionCall(cdr); setNotice(''); }}
                >
                  Disposition
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {cdrs.length === 0 ? <p className="muted">No calls recorded.</p> : null}
      {notice ? (
        <InlineNotification
          kind="success"
          title="Saved"
          subtitle={notice}
          lowContrast
          onCloseButtonClick={() => setNotice('')}
        />
      ) : null}
      {dispositionCall ? (
        <Tile className="approval">
          <div className="row">
            <strong>Disposition for {dispositionCall.callId.slice(0, 8)}</strong>
            <Button size="sm" kind="ghost" onClick={() => setDispositionCall(null)}>Cancel</Button>
          </div>
          <label className="field">
            <span>Sentiment</span>
            <select
              className="cds--select-input"
              value={sentiment}
              onChange={(event) => setSentiment(event.target.value)}
            >
              {['positive', 'neutral', 'negative', 'mixed'].map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>
          <TextArea
            id="disposition-summary"
            labelText="Summary"
            rows={3}
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
          />
          <Button size="sm" onClick={saveDisposition} disabled={summary.trim().length < 3}>
            Save disposition
          </Button>
        </Tile>
      ) : null}
    </section>
  );
}

export function ReportsPage() {
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');

  async function load() {
    setError('');
    try {
      setSummary(await api('/platform/api/reports/summary'));
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, []);

  if (!summary) {
    return (
      <div>
        <ErrorNote error={error} onClose={() => setError('')} />
        <Loading small description="Loading reports" withOverlay={false} />
      </div>
    );
  }

  const waiting = (summary.waitingByQueue || [])
    .reduce((total, queue) => total + queue.waiting, 0);

  return (
    <div className="stack">
      <div className="row">
        <Button size="sm" kind="tertiary" onClick={load}>Refresh</Button>
      </div>
      <ErrorNote error={error} onClose={() => setError('')} />
      <div className="stats">
        <StatTile label="Queues" value={summary.queues} />
        <StatTile label="Waiting" value={waiting} tone="warning" />
        <StatTile label="Reservations" value={summary.reservations} tone="success" />
        <StatTile label="Callbacks" value={summary.callbacks} tone="accent" />
      </div>
      <div className="chart-grid">
        <BarList
          title="Waiting by queue"
          data={Object.fromEntries((summary.waitingByQueue || []).map((queue) => [queue.name, queue.waiting]))}
          valueLabel="waiting"
        />
        <Donut title="Agents by status" data={summary.agentsByStatus} />
        <BarList title="Messages by channel" data={summary.messagesByChannel} valueLabel="messages" />
        <BarList title="Callbacks by status" data={summary.callbacksByStatus} valueLabel="callbacks" />
      </div>
    </div>
  );
}

export function CopilotPage() {
  const [messages, setMessages] = useState([
    { role: 'assistant', content: 'Ask me about a call, a customer, or the knowledge base.' },
  ]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [toolResults, setToolResults] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [error, setError] = useState('');

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    const next = [...messages, { role: 'user', content: text }];
    setMessages(next);
    setInput('');
    setBusy(true);
    setError('');
    setToolResults([]);
    setApprovals([]);
    try {
      const result = await api('/ai/api/agentic/chat', {
        method: 'POST',
        body: {
          messages: next.map((message) => ({
            role: message.role, content: message.content,
          })),
        },
      });
      setMessages((current) => [
        ...current,
        { role: 'assistant', content: result.reply || '(no reply)' },
      ]);
      setToolResults((result.results || []).map((row) => ({
        tool: row.tool, status: row.status,
      })));
      setApprovals((result.results || [])
        .filter((row) => row.approval)
        .map((row) => row.approval.id));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="split">
      <section className="panel">
        <div className="row">
          <h2>Copilot</h2>
          <Tag type="blue">RAG + tools</Tag>
        </div>
        <div className="messages">
          {messages.map((message, index) => (
            <div
              key={index}
              className={`bubble ${message.role === 'assistant' ? 'inbound' : 'outbound'}`}
            >
              <span className="bubble-meta">{message.role}</span>
              <span>{message.content}</span>
            </div>
          ))}
          {busy ? <Loading small description="Thinking" withOverlay={false} /> : null}
        </div>
        <div className="composer">
          <TextArea
            id="copilot-input"
            labelText="Message"
            rows={3}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                send();
              }
            }}
          />
          <Button size="sm" onClick={send} disabled={busy || !input.trim()}>Send</Button>
        </div>
        <ErrorNote error={error} onClose={() => setError('')} />
      </section>
      <section className="panel">
        <h2>Tool activity</h2>
        {toolResults.map((row, index) => (
          <Tile key={`${row.tool}-${index}`} className="queue">
            <Tag type="gray">{row.tool}</Tag>
            <span>{row.status}</span>
          </Tile>
        ))}
        {approvals.map((id) => (
          <Tile key={id} className="queue">
            <Tag type="red">approval</Tag>
            <code>{id}</code>
          </Tile>
        ))}
        {toolResults.length === 0 && approvals.length === 0
          ? <p className="muted">No tool activity in this turn.</p> : null}
      </section>
    </div>
  );
}

export function WorkflowsPage() {
  const [flows, setFlows] = useState(null);
  const [events, setEvents] = useState([]);
  const [error, setError] = useState('');

  async function load() {
    setError('');
    const [flowResult, eventResult] = await Promise.allSettled([
      api('/ai/api/agentic/workflows'),
      api('/ai/api/agentic/workflow-events'),
    ]);
    if (flowResult.status === 'fulfilled') setFlows(flowResult.value);
    if (eventResult.status === 'fulfilled') setEvents(eventResult.value.events || []);
    const failure = [flowResult, eventResult].find((result) => result.status === 'rejected');
    if (failure) setError(failure.reason.message);
  }

  useEffect(() => { load(); }, []);

  return (
    <div className="stack">
      <div className="row">
        <h2>Agent workflows</h2>
        <Button size="sm" kind="tertiary" onClick={load}>Refresh</Button>
        {flows ? (
          <Tag type={flows.available ? 'green' : 'red'}>
            {flows.available ? 'Node-RED online' : 'Node-RED offline'}
          </Tag>
        ) : null}
        {flows ? (
          <Tag type={flows.configured ? 'blue' : 'gray'}>
            {flows.configured ? 'intake token configured' : 'intake token missing'}
          </Tag>
        ) : null}
      </div>
      <ErrorNote error={error} onClose={() => setError('')} />
      <div className="split">
        <section className="panel">
          <h2>Flows</h2>
          {(flows?.flows || []).map((flow) => (
            <Tile key={flow.id} className="approval">
              <div className="row">
                <strong>{flow.label}</strong>
                <Tag type="blue">{flow.nodes} nodes</Tag>
              </div>
              <div className="row">
                {flow.types.map((entry) => (
                  <Tag key={entry.type} type="gray">{entry.type} x{entry.count}</Tag>
                ))}
              </div>
            </Tile>
          ))}
          {flows && flows.flows.length === 0
            ? <p className="muted">No flows returned.</p> : null}
        </section>
        <section className="panel">
          <h2>How to use</h2>
          <p className="muted">
            Post an event to the Node-RED webhook. The flow validates it and
            forwards it to the platform intake.
          </p>
          <pre className="result">{`POST http://127.0.0.1:1880/omni/agentic
Content-Type: application/json

{
  "id": "<uuid>",
  "tenantId": "<tenant-uuid>",
  "type": "postcall.requested",
  "data": { "callId": "<uuid>" }
}`}</pre>
          <p className="muted">
            The Node-RED editor is internal-only at http://127.0.0.1:1880.
            The workflow token is held in the container environment and is
            never shown here.
          </p>
        </section>
      </div>
      <section className="panel">
        <h2>Recent workflow events</h2>
        <table className="cds--data-table">
          <thead><tr><th>Type</th><th>Status</th><th>Received</th></tr></thead>
          <tbody>
            {events.map((event) => (
              <tr key={event.id}>
                <td>{event.type}</td>
                <td>{event.status}</td>
                <td>{event.created_at ? new Date(event.created_at).toLocaleString() : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {events.length === 0 ? <p className="muted">No workflow events yet.</p> : null}
      </section>
    </div>
  );
}

export function AuditPage() {
  const [aiEntries, setAiEntries] = useState([]);
  const [ccEntries, setCcEntries] = useState([]);
  const [valid, setValid] = useState(null);
  const [error, setError] = useState('');

  async function load() {
    setError('');
    const [ai, cc] = await Promise.allSettled([
      api('/ai/api/agentic/audit'),
      api('/platform/api/audit'),
    ]);
    if (ai.status === 'fulfilled') setAiEntries(ai.value.entries || []);
    if (cc.status === 'fulfilled') setCcEntries(cc.value.entries || []);
    const failure = [ai, cc].find((result) => result.status === 'rejected');
    if (failure) setError(failure.reason.message);
  }

  async function verify() {
    try {
      const result = await api('/ai/api/agentic/audit/verify');
      setValid(result.valid);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, []);

  return (
    <div className="stack">
      <div className="row">
        <Button size="sm" kind="tertiary" onClick={load}>Refresh</Button>
        <Button size="sm" onClick={verify}>Verify AI audit chain</Button>
        {valid !== null ? (
          <Tag type={valid ? 'green' : 'red'}>{valid ? 'chain valid' : 'chain invalid'}</Tag>
        ) : null}
      </div>
      <ErrorNote error={error} onClose={() => setError('')} />
      <section className="panel">
        <h2>AI audit chain</h2>
        <table className="cds--data-table">
          <thead><tr><th>Action</th><th>Decision</th><th>Actor</th><th>Hash</th></tr></thead>
          <tbody>
            {aiEntries.map((entry, index) => (
              <tr key={`${entry.hash}-${index}`}>
                <td>{entry.action}</td>
                <td>{entry.decision}</td>
                <td>{entry.actor || ''}</td>
                <td><code>{(entry.hash || '').slice(0, 12)}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
        {aiEntries.length === 0 ? <p className="muted">No AI audit entries.</p> : null}
      </section>
      <section className="panel">
        <h2>Contact-center audit</h2>
        <table className="cds--data-table">
          <thead><tr><th>Actor</th><th>Action</th><th>Target</th><th>Decision</th></tr></thead>
          <tbody>
            {ccEntries.map((entry) => (
              <tr key={entry.seq}>
                <td>{entry.actor}</td>
                <td>{entry.action}</td>
                <td>{entry.target || ''}</td>
                <td>{entry.decision}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {ccEntries.length === 0 ? <p className="muted">No contact-center audit entries.</p> : null}
      </section>
    </div>
  );
}

export function SoftphonePage() {
  const [extension, setExtension] = useState('');
  const [password, setPassword] = useState('');
  const [domain, setDomain] = useState('pbx.omni.local');
  const [destination, setDestination] = useState('9196');
  const [transferTarget, setTransferTarget] = useState('7000');
  const [held, setHeld] = useState(false);
  const [status, setStatus] = useState('unregistered');
  const [callState, setCallState] = useState('idle');
  const [incoming, setIncoming] = useState(null);
  const [error, setError] = useState('');
  const uaRef = useRef(null);
  const registererRef = useRef(null);
  const sessionRef = useRef(null);
  const audioRef = useRef(null);

  function attachAudio(session) {
    const peerConnection = session?.sessionDescriptionHandler?.peerConnection;
    if (!peerConnection || !audioRef.current) return;
    const stream = new MediaStream();
    for (const receiver of peerConnection.getReceivers()) {
      if (receiver.track) stream.addTrack(receiver.track);
    }
    audioRef.current.srcObject = stream;
    audioRef.current.play().catch(() => {});
  }

  async function register() {
    setError('');
    try {
      const uri = UserAgent.makeURI(`sip:${extension}@${domain}`);
      if (!uri) throw new Error('invalid SIP URI');
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      const ua = new UserAgent({
        uri,
        transportOptions: { server: `${scheme}://${location.host}/ws` },
        authorizationUsername: extension,
        authorizationPassword: password,
        displayName: extension,
        delegate: {
          onInvite: (invitation) => {
            sessionRef.current = invitation;
            setIncoming(invitation);
            setCallState('incoming');
          },
        },
      });
      await ua.start();
      const registerer = new Registerer(ua);
      registerer.stateChange.addListener((state) => setStatus(String(state).toLowerCase()));
      await registerer.register();
      uaRef.current = ua;
      registererRef.current = registerer;
      setStatus('registered');
      api('/platform/api/agents/presence', {
        method: 'POST', body: { extension, status: 'available' },
      }).catch(() => {});
    } catch (err) {
      setError(err.message);
    }
  }

  async function unregister() {
    try { await registererRef.current?.unregister(); } catch {}
    try { await uaRef.current?.stop(); } catch {}
    registererRef.current = null;
    uaRef.current = null;
    setStatus('unregistered');
    setCallState('idle');
    setIncoming(null);
    if (extension) {
      api('/platform/api/agents/presence', {
        method: 'POST', body: { extension, status: 'away' },
      }).catch(() => {});
    }
  }

  async function placeCall() {
    setError('');
    if (!uaRef.current) return;
    const target = UserAgent.makeURI(`sip:${destination}@${domain}`);
    if (!target) {
      setError('invalid destination');
      return;
    }
    const inviter = new Inviter(uaRef.current, target);
    sessionRef.current = inviter;
    inviter.stateChange.addListener((state) => {
      setCallState(String(state).toLowerCase());
      if (state === SessionState.Established) attachAudio(inviter);
    });
    await inviter.invite().catch((err) => setError(err.message));
  }

  async function hangup() {
    const session = sessionRef.current;
    if (!session) return;
    try {
      if (session.state === SessionState.Established) await session.bye();
      else if (session instanceof Inviter) await session.cancel();
      else await session.reject();
    } catch (err) {
      setError(err.message);
    }
    sessionRef.current = null;
    setIncoming(null);
    setCallState('idle');
    setHeld(false);
  }

  async function toggleHold() {
    const session = sessionRef.current;
    if (!session || session.state !== SessionState.Established) return;
    try {
      session.sessionDescriptionHandlerOptions = { hold: !held };
      await session.invite();
      setHeld((value) => !value);
    } catch (err) {
      setError(err.message);
    }
  }

  async function transferCall() {
    const session = sessionRef.current;
    if (!session || session.state !== SessionState.Established) return;
    const target = UserAgent.makeURI(`sip:${transferTarget}@${domain}`);
    if (!target) {
      setError('invalid transfer target');
      return;
    }
    try {
      await session.refer(target);
      setCallState('transferred');
    } catch (err) {
      setError(err.message);
    }
  }

  async function accept() {
    if (!incoming) return;
    try {
      await incoming.accept();
      attachAudio(incoming);
      setCallState('established');
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => () => {
    registererRef.current?.unregister().catch(() => {});
    uaRef.current?.stop().catch(() => {});
  }, []);

  const registered = status === 'registered';

  return (
    <div className="split">
      <section className="panel">
        <h2>Registration</h2>
        <TextInput
          id="sip-extension"
          labelText="Extension"
          value={extension}
          onChange={(event) => setExtension(event.target.value)}
        />
        <TextInput
          id="sip-password"
          labelText="SIP password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <TextInput
          id="sip-domain"
          labelText="SIP domain"
          value={domain}
          onChange={(event) => setDomain(event.target.value)}
        />
        <div className="row">
          <Tag type={registered ? 'green' : 'gray'}>{status}</Tag>
          {registered
            ? <Button size="sm" kind="danger" onClick={unregister}>Unregister</Button>
            : (
              <Button
                size="sm"
                onClick={register}
                disabled={!extension.trim() || !password || !domain.trim()}
              >
                Register
              </Button>
            )}
        </div>
        <ErrorNote error={error} onClose={() => setError('')} />
      </section>

      <section className="panel">
        <h2>Call control</h2>
        <Tag type="blue">{callState}</Tag>
        {incoming ? (
          <Tile className="approval">
            <strong>Incoming call</strong>
            <div className="row">
              <Button size="sm" onClick={accept}>Accept</Button>
              <Button size="sm" kind="danger" onClick={hangup}>Reject</Button>
            </div>
          </Tile>
        ) : null}
        <TextInput
          id="sip-destination"
          labelText="Destination"
          value={destination}
          onChange={(event) => setDestination(event.target.value)}
        />
        <div className="row">
          <Button size="sm" onClick={placeCall} disabled={!registered || !!incoming}>Call</Button>
          <Button size="sm" kind="danger" onClick={hangup} disabled={callState === 'idle'}>
            Hang up
          </Button>
        </div>
        <TextInput
          id="transfer-target"
          labelText="Transfer target"
          value={transferTarget}
          onChange={(event) => setTransferTarget(event.target.value)}
        />
        <div className="row">
          <Button
            size="sm"
            kind="tertiary"
            onClick={toggleHold}
            disabled={callState !== 'established'}
          >
            {held ? 'Resume' : 'Hold'}
          </Button>
          <Button
            size="sm"
            kind="ghost"
            onClick={transferCall}
            disabled={callState !== 'established' || !transferTarget.trim()}
          >
            Transfer
          </Button>
        </div>
        <audio ref={audioRef} autoPlay playsInline />
        <p className="muted">
          The SIP password is shown once when an extension is created. It is kept
          in memory only and is never stored by the UI.
        </p>
      </section>
    </div>
  );
}

export function PbxPage() {
  const [domains, setDomains] = useState([]);
  const [extensions, setExtensions] = useState([]);
  const [ringGroups, setRingGroups] = useState([]);
  const [ivrMenus, setIvrMenus] = useState([]);
  const [ivrNumber, setIvrNumber] = useState('');
  const [ivrName, setIvrName] = useState('');
  const [ivrGreeting, setIvrGreeting] = useState('');
  const [ivrTimeout, setIvrTimeout] = useState('5');
  const [ivrAttempts, setIvrAttempts] = useState('3');
  const [ivrOptions, setIvrOptions] = useState([{ digit: '1', target: '' }]);
  const [voicemailBoxes, setVoicemailBoxes] = useState([]);
  const [vmExtension, setVmExtension] = useState('');
  const [vmCreated, setVmCreated] = useState(null);
  const [conferences, setConferences] = useState([]);
  const [blockedNumbers, setBlockedNumbers] = useState([]);
  const [blockNumber, setBlockNumber] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [settingsExtensionId, setSettingsExtensionId] = useState('');
  const [settingsDnd, setSettingsDnd] = useState(false);
  const [settingsForward, setSettingsForward] = useState('');
  const [settingsMode, setSettingsMode] = useState('always');
  const [confNumber, setConfNumber] = useState('');
  const [confName, setConfName] = useState('');
  const [confMax, setConfMax] = useState('50');
  const [domainName, setDomainName] = useState('pbx.omni.local');
  const [domainContext, setDomainContext] = useState('default');
  const [domainId, setDomainId] = useState('');
  const [extension, setExtension] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [rgNumber, setRgNumber] = useState('');
  const [rgName, setRgName] = useState('');
  const [rgMembers, setRgMembers] = useState('');
  const [rgStrategy, setRgStrategy] = useState('simultaneous');
  const [created, setCreated] = useState(null);
  const [error, setError] = useState('');

  async function load() {
    setError('');
    try {
      const [domainResult, extensionResult, ringResult, ivrResult, vmResult, confResult, blockResult] = await Promise.all([
        api('/pbx/api/pbx/domains'),
        api('/pbx/api/pbx/extensions'),
        api('/pbx/api/pbx/ring-groups'),
        api('/pbx/api/pbx/ivr-menus'),
        api('/pbx/api/pbx/voicemail-boxes'),
        api('/pbx/api/pbx/conferences'),
        api('/pbx/api/pbx/blocked-numbers'),
      ]);
      setDomains(domainResult.domains || []);
      setExtensions(extensionResult.extensions || []);
      setRingGroups(ringResult.ringGroups || []);
      setIvrMenus(ivrResult.ivrMenus || []);
      setVoicemailBoxes(vmResult.voicemailBoxes || []);
      setConferences(confResult.conferences || []);
      setBlockedNumbers(blockResult.blockedNumbers || []);
      if (!domainId && domainResult.domains?.[0]) setDomainId(domainResult.domains[0].id);
    } catch (err) {
      setError(err.message);
    }
  }

  async function createDomain() {
    try {
      await api('/pbx/api/pbx/domains', {
        method: 'POST', body: { name: domainName, context: domainContext },
      });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function createExtension() {
    try {
      const result = await api('/pbx/api/pbx/extensions', {
        method: 'POST',
        body: { domainId, extension, displayName },
      });
      setCreated(result);
      setExtension('');
      setDisplayName('');
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function createRingGroup() {
    try {
      await api('/pbx/api/pbx/ring-groups', {
        method: 'POST',
        body: {
          domainId,
          number: rgNumber,
          name: rgName,
          strategy: rgStrategy,
          members: rgMembers.split(',').map((member) => member.trim()).filter(Boolean),
        },
      });
      setRgNumber('');
      setRgName('');
      setRgMembers('');
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  function updateIvrOption(index, field, value) {
    setIvrOptions((rows) => rows.map((row, position) => (
      position === index ? { ...row, [field]: value } : row
    )));
  }

  async function createIvr() {
    try {
      await api('/pbx/api/pbx/ivr-menus', {
        method: 'POST',
        body: {
          domainId,
          number: ivrNumber,
          name: ivrName,
          greeting: ivrGreeting.trim() || undefined,
          timeoutSeconds: Number(ivrTimeout) || 5,
          maxAttempts: Number(ivrAttempts) || 3,
          options: ivrOptions.filter((row) => row.digit.trim() && row.target.trim()),
        },
      });
      setIvrNumber('');
      setIvrName('');
      setIvrGreeting('');
      setIvrOptions([{ digit: '1', target: '' }]);
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function saveExtensionSettings() {
    try {
      await api(`/pbx/api/pbx/extensions/${settingsExtensionId}/settings`, {
        method: 'PATCH',
        body: {
          dnd: settingsDnd,
          forwardTo: settingsForward.trim() || null,
          forwardMode: settingsMode,
        },
      });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function createBlockedNumber() {
    try {
      await api('/pbx/api/pbx/blocked-numbers', {
        method: 'POST',
        body: { domainId, number: blockNumber, reason: blockReason || null },
      });
      setBlockNumber('');
      setBlockReason('');
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function removeBlockedNumber(id) {
    try {
      await api(`/pbx/api/pbx/blocked-numbers/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function createConference() {
    try {
      await api('/pbx/api/pbx/conferences', {
        method: 'POST',
        body: {
          domainId,
          number: confNumber,
          name: confName,
          maxMembers: Number(confMax) || 50,
        },
      });
      setConfNumber('');
      setConfName('');
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function createVoicemail() {
    try {
      const result = await api('/pbx/api/pbx/voicemail-boxes', {
        method: 'POST', body: { domainId, extension: vmExtension },
      });
      setVmCreated(result);
      setVmExtension('');
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, []);

  const domainSelect = (
    <label className="field">
      <span>Domain</span>
      <select
        className="cds--select-input"
        value={domainId}
        onChange={(event) => setDomainId(event.target.value)}
      >
        {domains.map((domain) => (
          <option key={domain.id} value={domain.id}>{domain.name}</option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="stack">
      <ErrorNote error={error} onClose={() => setError('')} />
      {created ? (
        <Tile className="approval">
          <div className="row">
            <strong>Extension {created.extension}</strong>
            <Tag type="green">{created.domain}</Tag>
          </div>
          <p>SIP password, shown once:</p>
          <code>{created.password}</code>
          <div className="row">
            <Button
              size="sm"
              onClick={() => navigator.clipboard?.writeText(created.password)}
            >
              Copy
            </Button>
            <Button size="sm" kind="ghost" onClick={() => setCreated(null)}>Dismiss</Button>
          </div>
        </Tile>
      ) : null}

      <div className="split">
        <section className="panel">
          <h2>Domains</h2>
          <TextInput
            id="domain-name"
            labelText="SIP domain"
            value={domainName}
            onChange={(event) => setDomainName(event.target.value)}
          />
          <TextInput
            id="domain-context"
            labelText="Dialplan context"
            value={domainContext}
            onChange={(event) => setDomainContext(event.target.value)}
          />
          <Button size="sm" onClick={createDomain} disabled={!domainName.trim()}>
            Create domain
          </Button>
          <table className="cds--data-table">
            <thead><tr><th>Domain</th><th>Context</th></tr></thead>
            <tbody>
              {domains.map((domain) => (
                <tr key={domain.id}><td>{domain.name}</td><td>{domain.context}</td></tr>
              ))}
            </tbody>
          </table>
          {domains.length === 0 ? <p className="muted">No domains yet.</p> : null}
        </section>

        <section className="panel">
          <h2>Extensions</h2>
          {domainSelect}
          <TextInput
            id="extension"
            labelText="Extension"
            value={extension}
            onChange={(event) => setExtension(event.target.value)}
          />
          <TextInput
            id="extension-name"
            labelText="Display name"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
          />
          <Button
            size="sm"
            onClick={createExtension}
            disabled={!domainId || !extension.trim() || !displayName.trim()}
          >
            Create extension
          </Button>
          <table className="cds--data-table">
            <thead><tr><th>Extension</th><th>Name</th><th>Domain</th></tr></thead>
            <tbody>
              {extensions.map((row) => (
                <tr key={row.id}>
                  <td>{row.extension}</td><td>{row.displayName}</td><td>{row.domain}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {extensions.length === 0 ? <p className="muted">No extensions yet.</p> : null}
          <h3>Extension settings</h3>
          <div className="row">
            <label className="field">
              <span>Extension</span>
              <select
                className="cds--select-input"
                value={settingsExtensionId}
                onChange={(event) => {
                  const id = event.target.value;
                  const row = extensions.find((entry) => entry.id === id);
                  setSettingsExtensionId(id);
                  setSettingsDnd(Boolean(row?.dnd));
                  setSettingsForward(row?.forwardTo || '');
                  setSettingsMode(row?.forwardMode || 'always');
                }}
              >
                <option value="">Select</option>
                {extensions.map((row) => (
                  <option key={row.id} value={row.id}>{row.extension}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Do not disturb</span>
              <input
                type="checkbox"
                checked={settingsDnd}
                onChange={(event) => setSettingsDnd(event.target.checked)}
              />
            </label>
            <TextInput
              id="forward-to"
              labelText="Forward to"
              value={settingsForward}
              onChange={(event) => setSettingsForward(event.target.value)}
            />
            <label className="field">
              <span>Forward mode</span>
              <select
                className="cds--select-input"
                value={settingsMode}
                onChange={(event) => setSettingsMode(event.target.value)}
              >
                {['always', 'busy', 'no_answer'].map((mode) => (
                  <option key={mode} value={mode}>{mode}</option>
                ))}
              </select>
            </label>
            <Button
              size="sm"
              onClick={saveExtensionSettings}
              disabled={!settingsExtensionId}
            >
              Save settings
            </Button>
          </div>
        </section>
      </div>

      <section className="panel">
        <h2>Ring groups</h2>
        <div className="row">
          {domainSelect}
          <TextInput
            id="rg-number"
            labelText="Number"
            value={rgNumber}
            onChange={(event) => setRgNumber(event.target.value)}
          />
          <TextInput
            id="rg-name"
            labelText="Name"
            value={rgName}
            onChange={(event) => setRgName(event.target.value)}
          />
          <TextInput
            id="rg-members"
            labelText="Members, comma separated"
            value={rgMembers}
            onChange={(event) => setRgMembers(event.target.value)}
          />
          <label className="field">
            <span>Strategy</span>
            <select
              className="cds--select-input"
              value={rgStrategy}
              onChange={(event) => setRgStrategy(event.target.value)}
            >
              <option value="simultaneous">Simultaneous</option>
              <option value="sequential">Sequential</option>
            </select>
          </label>
          <Button
            size="sm"
            onClick={createRingGroup}
            disabled={!domainId || !rgNumber.trim() || !rgName.trim() || !rgMembers.trim()}
          >
            Create ring group
          </Button>
        </div>
        <table className="cds--data-table">
          <thead><tr><th>Number</th><th>Name</th><th>Strategy</th><th>Members</th></tr></thead>
          <tbody>
            {ringGroups.map((group) => (
              <tr key={group.id}>
                <td>{group.number}</td><td>{group.name}</td>
                <td>{group.strategy}</td><td>{(group.members || []).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {ringGroups.length === 0 ? <p className="muted">No ring groups yet.</p> : null}
      </section>

      <section className="panel">
        <h2>IVR menus</h2>
        <div className="row">
          {domainSelect}
          <TextInput
            id="ivr-number"
            labelText="Number"
            value={ivrNumber}
            onChange={(event) => setIvrNumber(event.target.value)}
          />
          <TextInput
            id="ivr-name"
            labelText="Name"
            value={ivrName}
            onChange={(event) => setIvrName(event.target.value)}
          />
          <TextInput
            id="ivr-greeting"
            labelText="Greeting sound or tone_stream"
            value={ivrGreeting}
            onChange={(event) => setIvrGreeting(event.target.value)}
          />
          <TextInput
            id="ivr-timeout"
            labelText="Timeout seconds"
            value={ivrTimeout}
            onChange={(event) => setIvrTimeout(event.target.value)}
          />
          <TextInput
            id="ivr-attempts"
            labelText="Max attempts"
            value={ivrAttempts}
            onChange={(event) => setIvrAttempts(event.target.value)}
          />
        </div>
        {ivrOptions.map((option, index) => (
          <div className="row" key={index}>
            <TextInput
              id={`ivr-digit-${index}`}
              labelText="Digit"
              value={option.digit}
              onChange={(event) => updateIvrOption(index, 'digit', event.target.value)}
            />
            <TextInput
              id={`ivr-target-${index}`}
              labelText="Target extension or ring group"
              value={option.target}
              onChange={(event) => updateIvrOption(index, 'target', event.target.value)}
            />
            <Button
              size="sm"
              kind="ghost"
              onClick={() => setIvrOptions((rows) => rows.filter((_, position) => position !== index))}
            >
              Remove
            </Button>
          </div>
        ))}
        <div className="row">
          <Button
            size="sm"
            kind="tertiary"
            onClick={() => setIvrOptions((rows) => [...rows, { digit: '', target: '' }])}
          >
            Add option
          </Button>
          <Button
            size="sm"
            onClick={createIvr}
            disabled={!domainId || !ivrNumber.trim() || !ivrName.trim()
              || ivrOptions.every((row) => !row.digit.trim() || !row.target.trim())}
          >
            Create IVR
          </Button>
        </div>
        <table className="cds--data-table">
          <thead><tr><th>Number</th><th>Name</th><th>Options</th></tr></thead>
          <tbody>
            {ivrMenus.map((menu) => (
              <tr key={menu.id}>
                <td>{menu.number}</td>
                <td>{menu.name}</td>
                <td>{(menu.options || []).map((option) => `${option.digit} -> ${option.target}`).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {ivrMenus.length === 0 ? <p className="muted">No IVR menus yet.</p> : null}
      </section>

      <section className="panel">
        <h2>Conference rooms</h2>
        <div className="row">
          {domainSelect}
          <TextInput
            id="conf-number"
            labelText="Number"
            value={confNumber}
            onChange={(event) => setConfNumber(event.target.value)}
          />
          <TextInput
            id="conf-name"
            labelText="Name"
            value={confName}
            onChange={(event) => setConfName(event.target.value)}
          />
          <TextInput
            id="conf-max"
            labelText="Max members"
            value={confMax}
            onChange={(event) => setConfMax(event.target.value)}
          />
          <Button
            size="sm"
            onClick={createConference}
            disabled={!domainId || !confNumber.trim() || !confName.trim()}
          >
            Create conference
          </Button>
        </div>
        <table className="cds--data-table">
          <thead><tr><th>Number</th><th>Name</th><th>Domain</th><th>Max</th></tr></thead>
          <tbody>
            {conferences.map((conference) => (
              <tr key={conference.id}>
                <td>{conference.number}</td>
                <td>{conference.name}</td>
                <td>{conference.domain}</td>
                <td>{conference.max_members}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {conferences.length === 0 ? <p className="muted">No conference rooms yet.</p> : null}
      </section>

      <section className="panel">
        <h2>Blocked callers</h2>
        <div className="row">
          {domainSelect}
          <TextInput
            id="block-number"
            labelText="Number"
            value={blockNumber}
            onChange={(event) => setBlockNumber(event.target.value)}
          />
          <TextInput
            id="block-reason"
            labelText="Reason"
            value={blockReason}
            onChange={(event) => setBlockReason(event.target.value)}
          />
          <Button
            size="sm"
            onClick={createBlockedNumber}
            disabled={!domainId || !blockNumber.trim()}
          >
            Block number
          </Button>
        </div>
        <table className="cds--data-table">
          <thead><tr><th>Number</th><th>Domain</th><th>Reason</th><th>Actions</th></tr></thead>
          <tbody>
            {blockedNumbers.map((entry) => (
              <tr key={entry.id}>
                <td>{entry.number}</td>
                <td>{entry.domain}</td>
                <td>{entry.reason || ''}</td>
                <td>
                  <Button size="sm" kind="danger" onClick={() => removeBlockedNumber(entry.id)}>
                    Remove
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {blockedNumbers.length === 0 ? <p className="muted">No blocked numbers.</p> : null}
      </section>

      <section className="panel">
        <h2>Voicemail boxes</h2>
        {vmCreated ? (
          <Tile className="approval">
            <div className="row">
              <strong>Voicemail {vmCreated.extension}</strong>
              <Tag type="green">{vmCreated.domain}</Tag>
            </div>
            <p>PIN, shown once:</p>
            <code>{vmCreated.pin}</code>
            <div className="row">
              <Button size="sm" onClick={() => navigator.clipboard?.writeText(vmCreated.pin)}>Copy</Button>
              <Button size="sm" kind="ghost" onClick={() => setVmCreated(null)}>Dismiss</Button>
            </div>
          </Tile>
        ) : null}
        <div className="row">
          {domainSelect}
          <TextInput
            id="vm-extension"
            labelText="Extension"
            value={vmExtension}
            onChange={(event) => setVmExtension(event.target.value)}
          />
          <Button
            size="sm"
            onClick={createVoicemail}
            disabled={!domainId || !vmExtension.trim()}
          >
            Create voicemail box
          </Button>
        </div>
        <table className="cds--data-table">
          <thead><tr><th>Extension</th><th>Domain</th><th>Enabled</th></tr></thead>
          <tbody>
            {voicemailBoxes.map((box) => (
              <tr key={box.id}>
                <td>{box.extension}</td><td>{box.domain}</td><td>{String(box.enabled)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {voicemailBoxes.length === 0 ? <p className="muted">No voicemail boxes yet.</p> : null}
      </section>
    </div>
  );
}

export function AiConsolePage() {
  const [event, setEvent] = useState('call.completed');
  const [text, setText] = useState('Where is my order?');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);

  async function run() {
    setRunning(true);
    setError('');
    setResult(null);
    try {
      setResult(await api('/ai/api/agentic/handle', {
        method: 'POST', body: { event, text },
      }));
    } catch (err) {
      setError(err.message);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="panel">
      <TextInput
        id="event"
        labelText="Event type"
        value={event}
        onChange={(input) => setEvent(input.target.value)}
      />
      <TextArea
        id="console-text"
        labelText="Untrusted input"
        value={text}
        onChange={(input) => setText(input.target.value)}
        rows={4}
      />
      <Button onClick={run} disabled={running}>{running ? 'Running' : 'Run agent'}</Button>
      <ErrorNote error={error} onClose={() => setError('')} />
      {result ? <pre className="result">{JSON.stringify(result, null, 2)}</pre> : null}
    </div>
  );
}
