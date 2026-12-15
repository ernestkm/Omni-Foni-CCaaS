import { useEffect, useState } from 'react';
import {
  Button, Header, HeaderGlobalBar, HeaderName, InlineNotification, Loading, Tag,
} from '@carbon/react';
import {
  getClaims, getToken, handleRedirect, signIn, signOut,
} from './auth.js';
import { api } from './api.js';
import {
  AiConsolePage, ApprovalsPage, AuditPage, CallHistoryPage, CopilotPage, InboxPage,
  KnowledgePage, MessagesPage, PbxPage, PostCallPage, QueuesPage, ReportsPage,
  SoftphonePage, SupervisorDashboardPage, VoicemailPage, WallboardPage, WorkflowsPage,
} from './pages.jsx';
import AgentDesktopPage from './agent-desktop.jsx';

const WORKSPACES = [
  {
    id: 'agent',
    label: 'Agent',
    pages: [
      ['desktop', 'Desktop'],
      ['inbox', 'Inbox'],
      ['copilot', 'Copilot'],
      ['messages', 'Messages'],
      ['voicemail', 'Voicemail'],
      ['softphone', 'Softphone'],
      ['history', 'Call History'],
      ['knowledge', 'Knowledge'],
      ['postcall', 'Post Call'],
    ],
  },
  {
    id: 'supervisor',
    label: 'Supervisor',
    pages: [
      ['dashboard', 'Dashboard'],
      ['wallboard', 'Wallboard'],
      ['queues', 'Queues'],
      ['reports', 'Reports'],
      ['approvals', 'Approvals'],
    ],
  },
  {
    id: 'admin',
    label: 'Admin',
    pages: [
      ['pbx', 'PBX'],
      ['workflows', 'Workflows'],
      ['audit', 'Audit'],
      ['ai', 'AI Console'],
    ],
  },
];

const ALL_PAGES = WORKSPACES.flatMap((workspace) => workspace.pages);

function PresenceControl() {
  const [extension, setExtension] = useState(() => localStorage.getItem('omni_sip_extension') || '');
  const [status, setStatus] = useState('offline');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(() => !localStorage.getItem('omni_sip_extension'));

  async function update(next) {
    if (!extension.trim()) {
      setEditing(true);
      return;
    }
    try {
      await api('/platform/api/agents/presence', {
        method: 'POST', body: { extension: extension.trim(), status: next },
      });
      localStorage.setItem('omni_sip_extension', extension.trim());
      setStatus(next);
      setError('');
      setEditing(false);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="presence">
      {editing ? (
        <input
          className="presence-input"
          aria-label="SIP extension"
          placeholder="SIP ext"
          value={extension}
          onChange={(event) => setExtension(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') update(status); }}
        />
      ) : (
        <button type="button" className="presence-ext" onClick={() => setEditing(true)}>
          {extension}
        </button>
      )}
      <select
        className="presence-select"
        aria-label="Agent status"
        value={status}
        onChange={(event) => update(event.target.value)}
      >
        {['available', 'away', 'offline'].map((value) => (
          <option key={value} value={value}>{value}</option>
        ))}
      </select>
      {error ? <span className="presence-error">{error}</span> : null}
    </div>
  );
}

function Page({ id }) {
  switch (id) {
    case 'desktop': return <AgentDesktopPage />;
    case 'inbox': return <InboxPage />;
    case 'copilot': return <CopilotPage />;
    case 'messages': return <MessagesPage />;
    case 'voicemail': return <VoicemailPage />;
    case 'softphone': return <SoftphonePage />;
    case 'history': return <CallHistoryPage />;
    case 'dashboard': return <SupervisorDashboardPage />;
    case 'wallboard': return <WallboardPage />;
    case 'queues': return <QueuesPage />;
    case 'reports': return <ReportsPage />;
    case 'approvals': return <ApprovalsPage />;
    case 'knowledge': return <KnowledgePage />;
    case 'postcall': return <PostCallPage />;
    case 'pbx': return <PbxPage />;
    case 'workflows': return <WorkflowsPage />;
    case 'audit': return <AuditPage />;
    case 'ai': return <AiConsolePage />;
    default: return null;
  }
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState(getToken());
  const [error, setError] = useState('');
  const [page, setPage] = useState('inbox');

  useEffect(() => {
    let cancelled = false;
    handleRedirect()
      .then((result) => {
        if (cancelled) return;
        setToken(result || getToken());
        setReady(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err.message);
        setReady(true);
      });
    return () => { cancelled = true; };
  }, []);

  if (!ready) {
    return (
      <div className="signin">
        <Loading description="Loading" withOverlay={false} />
      </div>
    );
  }

  if (!token) {
    return (
      <div className="signin">
        <h1>Omni-Foni CCaaS</h1>
        <p className="muted">Sign in with Keycloak to open the agent workspace.</p>
        <Button onClick={() => signIn().catch((err) => setError(err.message))}>
          Sign in with Keycloak
        </Button>
        {error ? (
          <InlineNotification
            kind="error"
            title="Sign-in failed"
            subtitle={error}
            lowContrast
            onCloseButtonClick={() => setError('')}
          />
        ) : null}
      </div>
    );
  }

  const claims = getClaims();
  const roles = Array.isArray(claims?.roles) ? claims.roles : [];
  const isAdmin = roles.includes('admin');
  const isSupervisor = isAdmin || roles.includes('supervisor');
  const workspaces = WORKSPACES.filter((workspace) => (
    workspace.id === 'agent'
    || (workspace.id === 'supervisor' && isSupervisor)
    || (workspace.id === 'admin' && isAdmin)
  ));
  const allowed = new Set(workspaces.flatMap((workspace) => workspace.pages.map(([id]) => id)));
  const activePage = allowed.has(page) ? page : 'inbox';
  const current = ALL_PAGES.find(([id]) => id === activePage);

  return (
    <>
      <Header aria-label="Omni-Foni CCaaS">
        <HeaderName href="/" prefix="">
          <span className="brand-mark" aria-hidden="true">OF</span>
          Omni-Foni CCaaS
        </HeaderName>
        <HeaderGlobalBar>
          <PresenceControl />
          <span className="header-meta">
            {(claims?.tenant_id || 'tenant').slice(0, 8)}
            {' · '}
            {roles.join(', ') || 'no roles'}
          </span>
          <button type="button" className="signout" onClick={() => signOut()}>Sign out</button>
        </HeaderGlobalBar>
      </Header>
      <div className="shell">
        <nav className="sidebar" aria-label="Workspaces">
          {workspaces.map((workspace) => (
            <div key={workspace.id} className="nav-group">
              <h2>{workspace.label}</h2>
              {workspace.pages.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`nav-item ${activePage === id ? 'active' : ''}`}
                  aria-current={activePage === id ? 'page' : undefined}
                  onClick={() => setPage(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <main className="page">
          <div className="page-head">
            <h1>{current?.[1] || 'Workspace'}</h1>
            <Tag type="gray">{claims?.tenant_id || 'tenant'}</Tag>
          </div>
          <Page id={activePage} />
        </main>
      </div>
    </>
  );
}
