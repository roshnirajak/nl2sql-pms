import { useState, useEffect, useRef, useMemo, useCallback, type ReactNode } from 'react';
import { useNavigate, useParams, Routes, Route, Navigate } from 'react-router-dom';
import './App.css';
import { DataChart, type ChartConfig } from './components/DataChart';

type Row = Record<string, unknown>;

interface Project {
  id: number;
  name: string;
  identifier: string;
  description: string;
}

interface Mention {
  type: 'task' | 'user';
  id: number;
  name: string;
}

interface TaskResult {
  id: number;
  subject: string;
  type_name: string | null;
  status_name: string | null;
}

interface UserResult {
  id: number;
  firstname: string;
  lastname: string;
  login: string;
}

type MentionResult =
  | { kind: 'task'; data: TaskResult }
  | { kind: 'user'; data: UserResult };

interface Message {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: Date;
  loading?: boolean;
  sql?: string | null;
  regeneratedSql?: string | null;
  rows?: Row[];
  source?: string | null;
  error?: string | null;
  analysis?: {
    summary: string;
    chart: ChartConfig;
    isActivityData?: boolean;
  } | null;
}

type ChatHistories = Record<string, Message[]>;

// ── Helpers ──────────────────────────────────────────────────────────────
const MENTION_REGEX = /@\[([^\]]+)\]/g;

const isLongTextColumn = (colName: string, value: unknown): boolean => {
  const name = colName.toLowerCase();
  if (['detail', 'notes', 'description', 'subject', 'comment'].includes(name)) {
    return true;
  }
  if (typeof value === 'string' && value.length > 50) {
    return true;
  }
  return false;
};

// ── Activity Timeline ─────────────────────────────────────────────────────

/** Safe HTML tags allowed to be rendered in timeline detail */
const SAFE_TAGS = new Set([
  'b', 'strong', 'i', 'em', 'u', 's', 'strike',
  'p', 'br', 'span', 'div',
  'ul', 'ol', 'li',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'a', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'pre', 'code',
]);

/**
 * Sanitize HTML: keep allowed tags/attrs, strip scripts and event handlers.
 * Uses the browser's DOMParser so no library needed.
 */
const sanitizeHtml = (html: string): string => {
  if (!html || !html.trim()) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const sanitizeNode = (node: Node): string => {
      if (node.nodeType === Node.TEXT_NODE) {
        return (node.textContent ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const el = node as Element;
      const tag = el.tagName.toLowerCase();
      if (!SAFE_TAGS.has(tag)) {
        // strip tag but keep children text
        return Array.from(el.childNodes).map(sanitizeNode).join('');
      }
      // Build safe attribute list
      const allowedAttrs: string[] = [];
      if (tag === 'a') {
        const href = el.getAttribute('href');
        if (href && /^https?:\/\//.test(href)) {
          allowedAttrs.push(`href="${href}" target="_blank" rel="noreferrer" class="tl-link"`);
        }
      }
      const children = Array.from(el.childNodes).map(sanitizeNode).join('');
      return `<${tag}${allowedAttrs.length ? ' ' + allowedAttrs.join(' ') : ''}>${children}</${tag}>`;
    };
    return Array.from(doc.body.childNodes).map(sanitizeNode).join('');
  } catch {
    // Fallback: strip all tags
    return html.replace(/<[^>]+>/g, '').trim();
  }
};

/** Render detail: if it contains HTML tags, sanitize and render as HTML; otherwise plain text with link detection */
const renderDetail = (raw: string): React.ReactNode => {
  if (!raw) return null;
  const hasHtml = /<[a-z][\s\S]*>/i.test(raw);
  if (hasHtml) {
    const safe = sanitizeHtml(raw);
    // eslint-disable-next-line react/no-danger
    return <div className="tl-detail-html" dangerouslySetInnerHTML={{ __html: safe }} />;
  }
  // Plain text: detect URLs and make them clickable
  const URL_RE = /(https?:\/\/[^\s]+)/g;
  const parts: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = URL_RE.exec(raw)) !== null) {
    if (m.index > last) parts.push(raw.slice(last, m.index));
    parts.push(
      <a key={m.index} href={m[0]} target="_blank" rel="noreferrer" className="tl-link">
        {m[0]}
      </a>
    );
    last = URL_RE.lastIndex;
  }
  if (last < raw.length) parts.push(raw.slice(last));
  return <>{parts}</>;
};

const TIMELINE_CLASSES: Record<string, string> = {
  comment: 'tl-comment',
  status: 'tl-status',
  time: 'tl-time',
  other: 'tl-other',
};

const getTimelineType = (type: string): string => {
  const t = type.toLowerCase();
  if (t.includes('comment')) return 'comment';
  if (t.includes('status')) return 'status';
  if (t.includes('time')) return 'time';
  return 'other';
};

const TlIcon = ({ kind }: { kind: string }) => {
  if (kind === 'comment') return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
  if (kind === 'status') return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="17 1 21 5 17 9" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <polyline points="7 23 3 19 7 15" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </svg>
  );
  if (kind === 'time') return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="4" />
    </svg>
  );
};

const formatTimelineDate = (raw: string): string => {
  try {
    const d = new Date(raw);
    return d.toLocaleString('en-IN', {
      month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit',
      hour12: true,
    });
  } catch {
    return raw;
  }
};

const ActivityTimeline = ({ rows }: { rows: Row[] }) => {
  const timeKey = Object.keys(rows[0] ?? {}).find((k) =>
    ['update_time', 'created_at', 'updated_at', 'event_time'].includes(k.toLowerCase())
  ) ?? 'update_time';

  const filtered = rows.filter((row) => {
    const typeRaw = String(row.update_type ?? row.event_type ?? row.activity_type ?? 'Update');
    return getTimelineType(typeRaw) !== 'time';
  });

  const sorted = [...filtered].sort((a, b) => {
    const ta = new Date(String(a[timeKey] ?? '')).getTime();
    const tb = new Date(String(b[timeKey] ?? '')).getTime();
    return ta - tb;
  });

  return (
    <div className="activity-timeline">
      {sorted.map((row, idx) => {
        const typeRaw = String(row.update_type ?? row.event_type ?? row.activity_type ?? 'Update');
        const kind = getTimelineType(typeRaw);
        const cls = TIMELINE_CLASSES[kind] ?? 'tl-other';
        const time = String(row[timeKey] ?? '');
        const by = String(row.updated_by ?? row.user_name ?? row.author ?? '');
        const rawDetail = String(row.detail ?? row.notes ?? row.description ?? '');
        const isLast = idx === sorted.length - 1;

        return (
          <div key={idx} className={`tl-item ${cls}`}>
            <div className="tl-spine">
              <div className="tl-dot"><TlIcon kind={kind} /></div>
              {!isLast && <div className="tl-line" />}
            </div>
            <div className="tl-body">
              <div className="tl-header">
                {by && <span className="tl-by">{by}</span>}
                <span className="tl-type-badge">{typeRaw}</span>
                <span className="tl-time">{formatTimelineDate(time)}</span>
              </div>
              {rawDetail && (
                /<[a-z][\s\S]*>/i.test(rawDetail)
                  ? renderDetail(rawDetail)
                  : <div className="tl-detail">{renderDetail(rawDetail)}</div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

/** Render message text with @[Name] tokens styled as inline chips */
const renderTextWithMentions = (text: string) => {
  const parts: (string | ReactNode)[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const re = new RegExp(MENTION_REGEX.source, 'g');

  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    parts.push(
      <span key={match.index} className="mention-inline">
        @{match[1]}
      </span>,
    );
    lastIndex = re.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts.length > 0 ? parts : text;
};

// ── App ──────────────────────────────────────────────────────────────────
function AppContent() {
  const [projects, setProjects] = useState<Project[]>([]);
  const { projectId } = useParams<{ projectId?: string }>();
  const navigate = useNavigate();

  // Find the selected project
  const selectedProject = useMemo(() => {
    if (!projectId) return null;
    return projects.find((p) => String(p.id) === String(projectId)) || null;
  }, [projects, projectId]);

  // If projects list has loaded, and we have an invalid projectId, redirect to /
  useEffect(() => {
    if (projects.length > 0 && projectId) {
      const exists = projects.some((p) => String(p.id) === String(projectId));
      if (!exists) {
        navigate('/', { replace: true });
      }
    }
  }, [projects, projectId, navigate]);

  const [searchQuery, setSearchQuery] = useState('');

  // Chat histories stored per project ID (or 'global' for the general chat)
  const [chatHistories, setChatHistories] = useState<ChatHistories>({
    global: [],
  });

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Track which collapsible sections are expanded per message (sql | table)
  const [expandedSections, setExpandedSections] = useState<Record<string, Set<string>>>({});
  const toggleSection = (msgId: string, section: string) => {
    setExpandedSections((prev) => {
      const current = new Set(prev[msgId] ?? []);
      if (current.has(section)) current.delete(section);
      else current.add(section);
      return { ...prev, [msgId]: current };
    });
  };
  const isSectionExpanded = (msgId: string, section: string) =>
    (expandedSections[msgId] ?? new Set()).has(section);

  // ── Mention state ────────────────────────────────────────────────────
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [mentionActive, setMentionActive] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionResults, setMentionResults] = useState<MentionResult[]>([]);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionStartPos, setMentionStartPos] = useState<number | null>(null);
  const mentionDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  // Fetch projects on mount
  useEffect(() => {
    const fetchProjects = async () => {
      try {
        const res = await fetch('http://localhost:8000/projects');
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.projects)) {
            setProjects(data.projects);
          }
        }
      } catch (err) {
        console.error('Failed to fetch projects:', err);
      }
    };
    fetchProjects();
  }, []);

  // Get current message history
  const activeChatKey = selectedProject ? String(selectedProject.id) : 'global';
  const currentMessages = chatHistories[activeChatKey] || [];

  // Fetch chat history for the active chat key
  useEffect(() => {
    const fetchChatHistory = async () => {
      try {
        const res = await fetch(`http://localhost:8000/chats?projectId=${activeChatKey}`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.messages)) {
            const formatted = data.messages.map((m: any) => ({
              ...m,
              timestamp: new Date(m.timestamp),
            }));
            setChatHistories((prev) => ({
              ...prev,
              [activeChatKey]: formatted,
            }));
          }
        }
      } catch (err) {
        console.error('Failed to fetch chat history:', err);
      }
    };
    fetchChatHistory();
  }, [activeChatKey]);

  // Scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [currentMessages, loading]);

  // Clear mentions when switching projects
  useEffect(() => {
    setMentions([]);
    setMentionActive(false);
    setMentionQuery('');
    setMentionResults([]);
    setMentionIndex(0);
    setMentionStartPos(null);
  }, [selectedProject]);

  // Filter projects by search query
  const filteredProjects = useMemo(() => {
    if (!searchQuery.trim()) return projects;
    const q = searchQuery.toLowerCase();
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.identifier.toLowerCase().includes(q)
    );
  }, [projects, searchQuery]);

  // ── Mention search ─────────────────────────────────────────────────
  const fetchMentionResults = useCallback(
    async (query: string) => {
      const results: MentionResult[] = [];

      try {
        // Fetch tasks (only if a project is selected)
        if (selectedProject) {
          const taskRes = await fetch(
            `http://localhost:8000/search/tasks?projectId=${selectedProject.id}&q=${encodeURIComponent(query)}`,
          );
          if (taskRes.ok) {
            const taskData = await taskRes.json();
            if (Array.isArray(taskData.tasks)) {
              for (const t of taskData.tasks) {
                results.push({ kind: 'task', data: t });
              }
            }
          }
        }

        // Fetch users
        const userRes = await fetch(
          `http://localhost:8000/search/users?q=${encodeURIComponent(query)}`,
        );
        if (userRes.ok) {
          const userData = await userRes.json();
          if (Array.isArray(userData.users)) {
            for (const u of userData.users) {
              results.push({ kind: 'user', data: u });
            }
          }
        }
      } catch (err) {
        console.error('Mention search failed:', err);
      }

      setMentionResults(results);
      setMentionIndex(0);
    },
    [selectedProject],
  );

  // Debounced mention search
  useEffect(() => {
    if (!mentionActive) return;

    if (mentionDebounceRef.current) {
      clearTimeout(mentionDebounceRef.current);
    }

    mentionDebounceRef.current = setTimeout(() => {
      fetchMentionResults(mentionQuery);
    }, 200);

    return () => {
      if (mentionDebounceRef.current) {
        clearTimeout(mentionDebounceRef.current);
      }
    };
  }, [mentionActive, mentionQuery, fetchMentionResults]);

  // ── Select a mention from dropdown ─────────────────────────────────
  const selectMention = useCallback(
    (item: MentionResult) => {
      let mention: Mention;
      let displayName: string;

      if (item.kind === 'task') {
        displayName = item.data.subject;
        mention = { type: 'task', id: item.data.id, name: displayName };
      } else {
        displayName = `${item.data.firstname} ${item.data.lastname}`.trim();
        mention = { type: 'user', id: item.data.id, name: displayName };
      }

      // Replace the @query text in input with the @[Name] token
      if (mentionStartPos !== null) {
        const before = input.slice(0, mentionStartPos);
        const after = input.slice(mentionStartPos + 1 + mentionQuery.length);
        const token = `@[${displayName}]`;
        const newInput = `${before}${token}${after}`;
        setInput(newInput);

        // Move cursor after the token
        setTimeout(() => {
          if (inputRef.current) {
            const cursorPos = before.length + token.length;
            inputRef.current.setSelectionRange(cursorPos, cursorPos);
            inputRef.current.focus();
          }
        }, 0);
      }

      setMentions((prev) => [...prev, mention]);
      setMentionActive(false);
      setMentionQuery('');
      setMentionResults([]);
      setMentionIndex(0);
      setMentionStartPos(null);
    },
    [input, mentionQuery, mentionStartPos],
  );

  // ── Input change handler (detect @) ────────────────────────────────
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    const cursorPos = e.target.selectionStart ?? newValue.length;
    setInput(newValue);

    // Check if we're in a mention context
    // Look backwards from cursor for an unmatched @
    const textBeforeCursor = newValue.slice(0, cursorPos);
    const lastAtIndex = textBeforeCursor.lastIndexOf('@');

    if (lastAtIndex >= 0) {
      // Check if this @ is NOT inside a completed @[...] token
      const afterAt = newValue.slice(lastAtIndex);
      const isInsideToken = /^@\[[^\]]*\]/.test(afterAt);

      if (!isInsideToken) {
        const query = textBeforeCursor.slice(lastAtIndex + 1);
        // Only activate if query doesn't contain spaces (except for multi-word names we're still typing)
        // and doesn't contain another @
        if (!query.includes('@')) {
          setMentionActive(true);
          setMentionQuery(query);
          setMentionStartPos(lastAtIndex);
          return;
        }
      }
    }

    // Close dropdown if no active @
    if (mentionActive) {
      setMentionActive(false);
      setMentionQuery('');
      setMentionResults([]);
      setMentionStartPos(null);
    }
  };

  // ── Keyboard navigation for dropdown ───────────────────────────────
  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (mentionActive && mentionResults.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIndex((prev) =>
          prev < mentionResults.length - 1 ? prev + 1 : 0,
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex((prev) =>
          prev > 0 ? prev - 1 : mentionResults.length - 1,
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        selectMention(mentionResults[mentionIndex]!);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionActive(false);
        setMentionQuery('');
        setMentionResults([]);
        setMentionStartPos(null);
        return;
      }
    }

    // Submit on Enter when dropdown is not showing
    if (e.key === 'Enter' && !mentionActive) {
      e.preventDefault();
      askQuestion(input);
    }
  };

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setMentionActive(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // ── Handle Ask action ──────────────────────────────────────────────
  const askQuestion = async (questionText: string) => {
    if (!questionText.trim() || loading) return;

    // Extract mentions from the current input to send with the request
    const currentMentions = [...mentions];

    const userMessage: Message = {
      id: Math.random().toString(36).substring(7),
      sender: 'user',
      text: questionText,
      timestamp: new Date(),
    };

    const assistantPlaceholder: Message = {
      id: Math.random().toString(36).substring(7),
      sender: 'assistant',
      text: '',
      timestamp: new Date(),
      loading: true,
    };

    // Append user message and loading placeholder to current chat history
    setChatHistories((prev) => ({
      ...prev,
      [activeChatKey]: [...(prev[activeChatKey] || []), userMessage, assistantPlaceholder],
    }));

    setInput('');
    setMentions([]);
    setLoading(true);

    try {
      const res = await fetch('http://localhost:8000/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: questionText,
          projectId: selectedProject?.id,
          projectName: selectedProject?.name,
          projectIdentifier: selectedProject?.identifier,
          mentions: currentMentions.length > 0 ? currentMentions : undefined,
          userMessageId: userMessage.id,
          assistantMessageId: assistantPlaceholder.id,
        }),
      });

      const data = await res.json();

      let finalRows = Array.isArray(data.rows) ? data.rows : [];
      let executionSource = data.executedAgainst ?? null;
      let errorMsg = !res.ok ? (data.error ?? 'Request failed') : null;

      // If the query didn't execute but returned SQL, trigger execute-sql automatically
      if (res.ok && finalRows.length === 0 && data.sql) {
        try {
          const execRes = await fetch('http://localhost:8000/execute-sql', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sql: data.sql, question: questionText }),
          });
          const execData = await execRes.json();
          if (Array.isArray(execData.rows)) {
            finalRows = execData.rows;
            executionSource = execData.executedAgainst ?? 'App/PMS DB';
            if (execData.analysis) {
              data.analysis = execData.analysis;
            }
          }
          if (!execRes.ok) {
            errorMsg = execData.error ?? 'SQL Execution failed';
          }
        } catch (execErr: any) {
          errorMsg = execErr?.message ?? 'SQL Execution failed';
        }
      }

      // Update the placeholder with the query results
      setChatHistories((prev) => {
        const history = prev[activeChatKey] || [];
        return {
          ...prev,
          [activeChatKey]: history.map((msg) =>
            msg.id === assistantPlaceholder.id
              ? {
                ...msg,
                loading: false,
                sql: data.sql ?? null,
                rows: finalRows,
                source: executionSource,
                error: errorMsg,
                analysis: data.analysis ?? null,
              }
              : msg
          ),
        };
      });
    } catch (err: any) {
      setChatHistories((prev) => {
        const history = prev[activeChatKey] || [];
        return {
          ...prev,
          [activeChatKey]: history.map((msg) =>
            msg.id === assistantPlaceholder.id
              ? {
                ...msg,
                loading: false,
                error: err?.message ?? String(err),
              }
              : msg
          ),
        };
      });
    } finally {
      setLoading(false);
    }
  };

  // Regenerate SQL inside a message card
  const regenerateSql = async (messageId: string, questionText: string) => {
    setLoading(true);
    try {
      const res = await fetch('http://localhost:8000/generate-sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId,
          question: questionText,
          projectId: selectedProject?.id,
          projectName: selectedProject?.name,
          projectIdentifier: selectedProject?.identifier,
        }),
      });
      const data = await res.json();

      setChatHistories((prev) => {
        const history = prev[activeChatKey] || [];
        return {
          ...prev,
          [activeChatKey]: history.map((msg) =>
            msg.id === messageId
              ? {
                ...msg,
                regeneratedSql: data.sql ?? null,
                error: !res.ok ? (data.error ?? 'Failed to regenerate SQL') : null,
              }
              : msg
          ),
        };
      });
    } catch (err: any) {
      setChatHistories((prev) => {
        const history = prev[activeChatKey] || [];
        return {
          ...prev,
          [activeChatKey]: history.map((msg) =>
            msg.id === messageId ? { ...msg, error: err?.message ?? String(err) } : msg
          ),
        };
      });
    } finally {
      setLoading(false);
    }
  };

  // Run specific SQL code inside a message card
  const runSql = async (messageId: string, sqlToRun: string, originalQuestion?: string) => {
    setLoading(true);
    try {
      const res = await fetch('http://localhost:8000/execute-sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId, sql: sqlToRun, question: originalQuestion }),
      });
      const data = await res.json();

      setChatHistories((prev) => {
        const history = prev[activeChatKey] || [];
        return {
          ...prev,
          [activeChatKey]: history.map((msg) =>
            msg.id === messageId
              ? {
                ...msg,
                rows: Array.isArray(data.rows) ? data.rows : [],
                source: data.executedAgainst ?? 'App/PMS DB',
                error: !res.ok ? (data.error ?? 'SQL Execution failed') : null,
                analysis: data.analysis ?? null,
              }
              : msg
          ),
        };
      });
    } catch (err: any) {
      setChatHistories((prev) => {
        const history = prev[activeChatKey] || [];
        return {
          ...prev,
          [activeChatKey]: history.map((msg) =>
            msg.id === messageId ? { ...msg, error: err?.message ?? String(err) } : msg
          ),
        };
      });
    } finally {
      setLoading(false);
    }
  };

  // Clear chat history
  const clearChatHistory = () => {
    setShowConfirmModal(true);
  };

  const confirmClearChat = async () => {
    setShowConfirmModal(false);
    try {
      const res = await fetch(`http://localhost:8000/chats?projectId=${activeChatKey}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setChatHistories((prev) => ({
          ...prev,
          [activeChatKey]: [],
        }));
      }
    } catch (err) {
      console.error('Failed to clear chat history:', err);
    }
  };

  // Get project suggestions
  const getSuggestions = () => {
    if (selectedProject) {
      return [
      ];
    }
    return [
      'show me all projects',
      'how many hours were logged on tasks this week?',
      'who has the highest workload of open tasks?',
    ];
  };

  // ── Mention dropdown item renderer ─────────────────────────────────
  const renderMentionItem = (item: MentionResult, idx: number) => {
    if (item.kind === 'task') {
      const t = item.data;
      return (
        <div
          key={`task-${t.id}`}
          className={`mention-item ${idx === mentionIndex ? 'active' : ''}`}
          onMouseDown={(e) => {
            e.preventDefault();
            selectMention(item);
          }}
          onMouseEnter={() => setMentionIndex(idx)}
        >
          <span className="mention-icon mention-icon-task">T</span>
          <div className="mention-item-content">
            <span className="mention-item-name">{t.subject}</span>
            <span className="mention-item-meta">
              #{t.id} · {t.type_name ?? 'Task'} · {t.status_name ?? '—'}
            </span>
          </div>
        </div>
      );
    }

    const u = item.data;
    const fullName = `${u.firstname} ${u.lastname}`.trim();
    return (
      <div
        key={`user-${u.id}`}
        className={`mention-item ${idx === mentionIndex ? 'active' : ''}`}
        onMouseDown={(e) => {
          e.preventDefault();
          selectMention(item);
        }}
        onMouseEnter={() => setMentionIndex(idx)}
      >
        <span className="mention-icon mention-icon-user">U</span>
        <div className="mention-item-content">
          <span className="mention-item-name">{fullName}</span>
          <span className="mention-item-meta">@{u.login}</span>
        </div>
      </div>
    );
  };

  // Split results into task and user sections
  const taskResults = mentionResults.filter((r) => r.kind === 'task');
  const userResults = mentionResults.filter((r) => r.kind === 'user');

  return (
    <div className="app-layout">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="sidebar-header">
          <h1>NL2SQL Assistant</h1>
          <p>Talk to your Project Database</p>
        </div>

        <div className="sidebar-search">
          <input
            type="text"
            placeholder="Search projects..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="project-list">
          <div
            className={`project-item ${selectedProject === null ? 'active' : ''}`}
            onClick={() => navigate('/')}
          >
            <span className="project-name">Global Assistant</span>
            <span className="project-identifier">General Database Chat</span>
          </div>

          <div className="list-section-title">Projects</div>
          {filteredProjects.map((proj) => (
            <div
              key={proj.id}
              className={`project-item ${selectedProject && String(selectedProject.id) === String(proj.id) ? 'active' : ''}`}
              onClick={() => navigate(`/project/${proj.id}`)}
            >
              <span className="project-name">{proj.name}</span>
              <span className="project-identifier">{proj.identifier}</span>
            </div>
          ))}
          {filteredProjects.length === 0 && (
            <div style={{ padding: '20px', fontSize: '13px', textAlign: 'center' }}>
              No projects found
            </div>
          )}
        </div>
      </aside>

      {/* Chat Area */}
      <main className="chat-container">
        {/* Header */}
        <header className="chat-header">
          <div className="chat-header-content">
            <p>
              {selectedProject
                ? `Asking questions specific to project:`
                : 'Ask anything across the entire project management database'}
            </p>
            <h2>{selectedProject ? selectedProject.name : 'Global Database Assistant'}</h2>

          </div>
          {currentMessages.length > 0 && (
            <button className="clear-chat-btn" onClick={clearChatHistory} title="Clear history">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '6px', verticalAlign: 'middle' }}>
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
              Clear History
            </button>
          )}
        </header>

        {/* Messages */}
        <div className="messages-list">
          {currentMessages.length === 0 && (
            <div className="empty-state">
              <h3>
                {selectedProject
                  ? `Ask about ${selectedProject.name}`
                  : 'Welcome to the Database Assistant!'}
              </h3>
              <p>
                {selectedProject
                  ? `Type a question below to analyze effort, time entries, statuses, and work packages specific to ${selectedProject.name}. Use @ to mention tasks or users for precise filtering.`
                  : 'Select a project from the left panel to limit scope, or ask a general query across projects, workload, and spent hours.'}
              </p>
              <div className="suggestion-chips">
                {getSuggestions().map((s, idx) => (
                  <button key={idx} className="chip" onClick={() => askQuestion(s)}>
                    "{s}"
                  </button>
                ))}
              </div>
            </div>
          )}

          {currentMessages.map((msg) => {
            const rows = msg.rows;
            const timelineRows = rows
              ? rows.filter((row) => {
                const typeRaw = String(row.update_type ?? row.event_type ?? row.activity_type ?? 'Update');
                return getTimelineType(typeRaw) !== 'time';
              })
              : [];

            return (
              <div key={msg.id} className={`message-wrapper ${msg.sender}`}>
                <div className="message-bubble">
                  {msg.loading ? (
                    <div className="loading-dots">
                      <span></span>
                      <span></span>
                      <span></span>
                    </div>
                  ) : (
                    renderTextWithMentions(msg.text)
                  )}

                  {/* SQL and Result panel for assistant messages */}
                  {msg.sender === 'assistant' && !msg.loading && (
                    <div className="message-details">

                      {/* Error */}
                      {msg.error && (
                        <div className="error-bubble">
                          <svg className="error-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                            <circle cx="12" cy="12" r="10" />
                            <line x1="12" y1="8" x2="12" y2="12" />
                            <line x1="12" y1="16" x2="12.01" y2="16" />
                          </svg>
                          <span className="error-text"><strong>Error:</strong> {msg.error}</span>
                        </div>
                      )}

                      {/* Summary / Timeline — activity data: summary shown first, timeline collapsible */}
                      {msg.analysis && msg.analysis.summary && (
                        msg.analysis.isActivityData && rows && rows.length > 0 ? (
                          <div className="activity-timeline-wrapper">
                            {/* AI Summary — shown by default */}
                            <div className="analysis-summary-box">
                              <p>{msg.analysis.summary}</p>
                            </div>
                            {/* Collapsible timeline */}
                            <div className="collapsible-section">
                              <button
                                className="collapsible-toggle"
                                onClick={() => toggleSection(msg.id, 'timeline')}
                              >
                                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2">
                                  <polyline points={isSectionExpanded(msg.id, 'timeline') ? '18 15 12 9 6 15' : '6 9 12 15 18 9'} />
                                </svg>
                                {isSectionExpanded(msg.id, 'timeline') ? 'Hide Timeline' : `Show Timeline (${timelineRows.length} events)`}
                              </button>
                              {isSectionExpanded(msg.id, 'timeline') && (
                                <div style={{ marginTop: 12 }}>
                                  <ActivityTimeline rows={timelineRows} />
                                </div>
                              )}
                            </div>
                          </div>
                        ) : (
                          /* Regular summary for non-activity queries */
                          <div className="analysis-summary-box">
                            <p>{msg.analysis.summary}</p>
                          </div>
                        )
                      )}

                      {/* Chart — only for non-activity results */}
                      {msg.analysis && msg.analysis.chart && msg.analysis.chart.type !== 'none' && !msg.analysis.isActivityData && rows && rows.length > 0 && (
                        <DataChart config={msg.analysis.chart} data={rows} />
                      )}


                      {/* Collapsible: SQL Query */}
                      {msg.sql && (
                        <div className="collapsible-section">
                          <button
                            className="collapsible-toggle"
                            onClick={() => toggleSection(msg.id, 'sql')}
                          >
                            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2">
                              <polyline points={isSectionExpanded(msg.id, 'sql') ? '18 15 12 9 6 15' : '6 9 12 15 18 9'} />
                            </svg>
                            {isSectionExpanded(msg.id, 'sql') ? 'Hide Query' : 'Show Query'}
                          </button>
                          {isSectionExpanded(msg.id, 'sql') && (
                            <div className="sql-panel">
                              <div className="sql-header">
                                <span>Generated Query</span>
                              </div>
                              <pre>{msg.sql}</pre>
                              <div className="sql-actions">
                                <button onClick={() => regenerateSql(msg.id, msg.text)} disabled={loading}>Regenerate</button>
                                <button onClick={() => runSql(msg.id, msg.sql!, msg.text)} disabled={loading}>Execute</button>
                              </div>
                            </div>
                          )}
                          {msg.regeneratedSql && isSectionExpanded(msg.id, 'sql') && (
                            <div className="sql-panel">
                              <div className="sql-header" style={{ color: '#ec4899' }}>
                                <span>Regenerated Query</span>
                              </div>
                              <pre>{msg.regeneratedSql}</pre>
                              <div className="regenerated">
                                <button onClick={() => runSql(msg.id, msg.regeneratedSql!, msg.text)} disabled={loading}>Execute Regenerated</button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Collapsible: Raw Data Table */}
                      {rows && rows.length > 0 && (
                        <div className="collapsible-section">
                          <button
                            className="collapsible-toggle"
                            onClick={() => toggleSection(msg.id, 'table')}
                          >
                            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2">
                              <polyline points={isSectionExpanded(msg.id, 'table') ? '18 15 12 9 6 15' : '6 9 12 15 18 9'} />
                            </svg>
                            {isSectionExpanded(msg.id, 'table')
                              ? 'Hide Data'
                              : `Show Data (${rows.length} row${rows.length !== 1 ? 's' : ''})`}
                            {msg.source && !isSectionExpanded(msg.id, 'table') && (
                              <span className="collapsible-meta">&nbsp;· {msg.source}</span>
                            )}
                          </button>
                          {isSectionExpanded(msg.id, 'table') && (
                            <div>
                              <div className="source-tag">
                                Executed against: <strong>{msg.source || 'Database'}</strong> ({rows.length} rows)
                              </div>
                              <div className="results-table-container">
                                <table>
                                  <thead>
                                    <tr>
                                      {Object.keys(rows[0]!).map((col) => (
                                        <th key={col} className={isLongTextColumn(col, '') ? 'cell-wrap' : 'cell-nowrap'}>{col}</th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {rows.map((row, rIdx) => (
                                      <tr key={rIdx}>
                                        {Object.keys(rows[0]!).map((col) => {
                                          const val = row[col];
                                          return (
                                            <td key={col} className={isLongTextColumn(col, val) ? 'cell-wrap' : 'cell-nowrap'}>
                                              {String(val ?? '')}
                                            </td>
                                          );
                                        })}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <div className="message-meta">
                  <span>{msg.sender === 'user' ? 'You' : 'Assistant'}</span>
                  <span>•</span>
                  <span>{msg.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
              </div>
            );
          })}
          <div ref={messagesEndRef} />
        </div>

        {/* Input Bar */}
        <div className="chat-input-bar">
          {/* Mention chips above input */}
          {mentions.length > 0 && (
            <div className="mention-chips">
              {mentions.map((m, idx) => (
                <span key={idx} className={`mention-chip mention-chip-${m.type}`}>
                  <span className="mention-chip-icon">{m.type === 'task' ? 'T' : 'U'}</span>
                  {m.name}
                  <button
                    className="mention-chip-remove"
                    onClick={() => {
                      setMentions((prev) => prev.filter((_, i) => i !== idx));
                      // Also remove the @[Name] from input text
                      const token = `@[${m.name}]`;
                      setInput((prev) => prev.replace(token, '').replace(/\s{2,}/g, ' ').trim());
                    }}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="input-area-wrapper">
            {/* Mention Dropdown */}
            {mentionActive && mentionResults.length > 0 && (
              <div className="mention-dropdown" ref={dropdownRef}>
                {taskResults.length > 0 && (
                  <>
                    <div className="mention-section-title">Tasks</div>
                    {taskResults.map((item) => {
                      const globalIdx = mentionResults.indexOf(item);
                      return renderMentionItem(item, globalIdx);
                    })}
                  </>
                )}
                {userResults.length > 0 && (
                  <>
                    <div className="mention-section-title">Users</div>
                    {userResults.map((item) => {
                      const globalIdx = mentionResults.indexOf(item);
                      return renderMentionItem(item, globalIdx);
                    })}
                  </>
                )}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!mentionActive) {
                  askQuestion(input);
                }
              }}
              className="input-wrapper"
            >
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={handleInputChange}
                onKeyDown={handleInputKeyDown}
                placeholder={
                  selectedProject
                    ? `Ask about ${selectedProject.name}... (use @ to mention tasks or users)`
                    : 'Ask a general database question... (use @ to mention users)'
                }
                disabled={loading}
              />
              <button type="submit" disabled={loading || !input.trim()}>
                Send
              </button>
            </form>
          </div>
        </div>
      </main>

      {/* Custom Confirmation Modal */}
      {showConfirmModal && (
        <div className="modal-overlay" onClick={() => setShowConfirmModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Clear Chat History</h3>
              <button className="modal-close-btn" onClick={() => setShowConfirmModal(false)}>&times;</button>
            </div>
            <div className="modal-body">
              <p>Are you sure you want to permanently delete the chat history? This action cannot be undone.</p>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setShowConfirmModal(false)}>Cancel</button>
              <button className="btn btn-danger" onClick={confirmClearChat}>Clear History</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function App() {
  return (
    <Routes>
      <Route path="/" element={<AppContent />} />
      <Route path="/project/:projectId" element={<AppContent />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default App;
