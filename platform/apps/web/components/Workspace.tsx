'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AssessmentPanel, type AssessmentMaturity, type AssessmentRow } from '@/components/AssessmentPanel';
import { MarkdownView } from '@/components/MarkdownView';
import { DeliverableSelect, SpecifiesPicker, useDeliverables } from '@/components/DeliverableSelect';
import { OrchestrationPanel } from '@/components/OrchestrationPanel';
import { QualityIssues } from '@/components/QualityIssues';
import { ReviewPanel } from '@/components/ReviewPanel';
import { TeamPanel } from '@/components/TeamPanel';
import type { QualityIssue } from '@/lib/quality';
import type { ArtifactStatus } from '@/lib/review';
import type { MemberRow } from '@/lib/members';
import type { MaturityComparison } from '@/lib/maturity';

interface Activity {
  key: string;
  name: string;
  process_agent: string;
  skill_hints: string[];
}
interface StageRow {
  id: string;
  stageKey: string;
  name: string;
  purpose: string;
  position: number;
  required: boolean;
  status: 'pending' | 'active' | 'done' | 'skipped';
  activities: Activity[];
  gates: { rule: string; severity: string; checker: string }[];
  expectedDeliverables: string[];
  tailoringReason: string | null;
}
interface ProjectRow {
  id: string;
  name: string;
  typeName: string;
  status: string;
  currentStageKey: string | null;
  clientProfile: Record<string, string>;
  enterpriseId: string | null;
  enterpriseName: string | null;
  maturity: AssessmentMaturity | null;
  /** 对应本体中的咨询项目节点 id 与名称（项目绑定企业后自动同步） */
  engagementNodeId: string | null;
  engagementNodeName: string | null;
}
interface Detail {
  project: ProjectRow;
  role: string | null;
  /** 当前登录用户 id（团队成员面板标记「我」） */
  selfUserId: string | null;
  permissions: { manage: boolean; contribute: boolean };
  stages: StageRow[];
  members: MemberRow[];
}
interface Conversation {
  id: string;
  title: string;
  /** 归属的阶段（项目级对话为 null） */
  stageId: string | null;
  messageCount: number;
  /** 轮次：助手回复数 */
  turns: number;
  updatedAt: string;
}
interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta: Record<string, unknown> | null;
  createdAt: string;
}
interface Task {
  id: string;
  title: string;
  stageId: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  dueAt: string | null;
  status: string;
}
interface Doc {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
  parseStatus?: 'none' | 'pending' | 'done' | 'failed';
  parseError?: string | null;
  /** 入库时遮蔽的敏感片段数（> 0：原文仅管理员可下载） */
  redactCount?: number;
}
interface KbHit {
  id: string;
  title: string;
  source: string;
  kind: string;
  snippet: string;
  score: number;
}
interface Artifact {
  id: string;
  title: string;
  kind: string;
  version: number;
  stageId: string | null;
  createdAt: string;
  quality: QualityIssue[] | null;
  status: ArtifactStatus;
  reviewedAt: string | null;
  reviewerName: string | null;
  reviewComment: string | null;
  commentCount: number;
  /** 绑定的本体交付物节点 id */
  deliverableId: string | null;
  /** 创建者用户 id（删除权限判断） */
  createdById: string;
}
interface QualityRun {
  id: string;
  stageKey: string | null;
  artifactId: string | null;
  issues: QualityIssue[];
  createdAt: string;
}

const STAGE_STYLE: Record<StageRow['status'], string> = {
  pending: 'bg-slate-100 text-slate-600',
  active: 'bg-blue-100 text-blue-800 ring-1 ring-blue-400',
  done: 'bg-emerald-100 text-emerald-800',
  skipped: 'bg-amber-50 text-amber-700 line-through',
};
const STAGE_LABEL: Record<StageRow['status'], string> = { pending: '未开始', active: '进行中', done: '已完成', skipped: '已跳过' };

/** 某阶段下最近更新的对话（阶段 id 为 null 时取项目级对话） */
export function latestConversationOf(list: Conversation[], stageId: string | null): Conversation | undefined {
  return list.filter((c) => c.stageId === stageId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

/** 进入页面时的默认对话：项目当前阶段的对话 → 第一个有轮次的对话 → 第一个对话 */
export function defaultConversation(list: Conversation[], stageId: string | null): string {
  return latestConversationOf(list, stageId)?.id ?? list.find((c) => c.turns > 0)?.id ?? list[0]?.id ?? '';
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `请求失败 ${res.status}`);
  return data as T;
}

type TabKey = 'chat' | 'orchestration' | 'tasks' | 'docs' | 'artifacts' | 'assessments' | 'quality' | 'members';
/** 右侧「项目概览」的分区（编排属于主区域视图，不在此列） */
type SideKey = 'artifacts' | 'tasks' | 'assessments' | 'docs' | 'quality' | 'members';
const SIDE_KEYS: SideKey[] = ['artifacts', 'tasks', 'assessments', 'docs', 'quality', 'members'];
const TAB_KEYS: TabKey[] = ['chat', 'orchestration', ...SIDE_KEYS];
const TAB_PARAM = 'tab';
const DEFAULT_SIDE: SideKey = 'artifacts';

function isSideKey(value: TabKey): value is SideKey {
  return SIDE_KEYS.includes(value as SideKey);
}

/** 从 ?tab= 解析页签（非法值回退 chat） */
export function parseTab(value: string | null): TabKey {
  return TAB_KEYS.includes(value as TabKey) ? (value as TabKey) : 'chat';
}

export function Workspace({ projectId }: { projectId: string }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [assessments, setAssessments] = useState<AssessmentRow[]>([]);
  /** 成熟度基线（调研阶段完成时记录）与最近复评结果的对比 */
  const [maturityComparison, setMaturityComparison] = useState<MaturityComparison>({ baseline: null, current: null });
  const [qualityRuns, setQualityRuns] = useState<QualityRun[]>([]);
  const [gateIssues, setGateIssues] = useState<QualityIssue[]>([]);
  const [confirmGate, setConfirmGate] = useState(false);
  const [artifactForm, setArtifactForm] = useState(false);
  const [artifactFormAt, setArtifactFormAt] = useState<'stage' | 'artifacts'>('stage');
  const [artifactTitle, setArtifactTitle] = useState('');
  const [artifactDeliverableId, setArtifactDeliverableId] = useState<string | null>(null);
  /** 这份交付物定义的企业对象（节点 id）：写 交付物 —specifies→ 对象 边 */
  const [artifactSpecifies, setArtifactSpecifies] = useState<string[]>([]);
  const deliverables = useDeliverables(detail?.project.enterpriseId ?? null);
  const [notice, setNotice] = useState('');
  const [stageKey, setStageKey] = useState('');
  const [activityKey, setActivityKey] = useState<string>('');
  const searchParams = useSearchParams();
  const router = useRouter();
  const initialTab = parseTab(searchParams.get(TAB_PARAM));
  const [tab, setTab] = useState<TabKey>(initialTab);
  const syncedTab = useRef<TabKey>(initialTab);
  /** 主区域为对话 / 编排时，右侧概览保留最近打开的分区（默认交付物），保证右栏不空白 */
  const [sideTab, setSideTab] = useState<SideKey>(isSideKey(initialTab) ? initialTab : DEFAULT_SIDE);
  const openSide: SideKey = isSideKey(tab) ? tab : sideTab;
  // 页签同步到 ?tab=（刷新 / 分享保持）；浏览器前进后退同步回页签
  useEffect(() => {
    if (syncedTab.current === tab) return;
    syncedTab.current = tab;
    const params = new URLSearchParams(searchParams.toString());
    params.set(TAB_PARAM, tab);
    router.replace(`/projects/${projectId}?${params.toString()}`, { scroll: false });
  }, [tab, searchParams, router, projectId]);
  useEffect(() => {
    const fromUrl = parseTab(searchParams.get(TAB_PARAM));
    if (fromUrl !== tab) {
      syncedTab.current = fromUrl;
      setTab(fromUrl);
    }
  }, [searchParams, tab]);
  useEffect(() => {
    if (isSideKey(tab)) setSideTab(tab);
  }, [tab]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState('');
  const [meta, setMeta] = useState<{ skills: string[]; agents: string[]; knowledge?: { id: string; title: string; source: string }[] } | null>(null);
  const [usageInfo, setUsageInfo] = useState<{ promptTokens: number; completionTokens: number; cost: number | null } | null>(null);
  /** 回复后自动提取评估结论的结果提示 */
  const [autoNote, setAutoNote] = useState('');
  const [kbQuery, setKbQuery] = useState('');
  const [kbHits, setKbHits] = useState<KbHit[]>([]);
  const [kbSearching, setKbSearching] = useState(false);
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadDetail = useCallback(async () => {
    const d = await api<Detail>(`/api/projects/${projectId}`);
    setDetail(d);
    setStageKey((k) => k || d.project.currentStageKey || d.stages.find((s) => s.status !== 'skipped')?.stageKey || '');
    return d;
  }, [projectId]);

  const loadConversations = useCallback(async () => {
    const d = await api<{ conversations: Conversation[] }>(`/api/projects/${projectId}/conversations`);
    setConversations(d.conversations);
  }, [projectId]);

  const loadMessages = useCallback(async (id: string) => {
    // 切换对话时先清空，避免短暂显示上一阶段的消息
    setMessages([]);
    if (!id) return;
    const d = await api<{ messages: Message[] }>(`/api/conversations/${id}/messages`);
    setMessages(d.messages);
  }, []);

  const loadSide = useCallback(async () => {
    const [t, docs, arts, assess, maturity, runs] = await Promise.all([
      api<{ tasks: Task[] }>(`/api/projects/${projectId}/tasks`),
      api<{ documents: Doc[] }>(`/api/projects/${projectId}/documents`),
      api<{ artifacts: Artifact[] }>(`/api/projects/${projectId}/artifacts`),
      api<{ assessments: AssessmentRow[] }>(`/api/projects/${projectId}/assessments`),
      api<MaturityComparison & { baselineStageKey: string }>(`/api/projects/${projectId}/maturity`),
      api<{ runs: QualityRun[] }>(`/api/projects/${projectId}/quality/runs`),
    ]);
    setTasks(t.tasks);
    setDocuments(docs.documents);
    setArtifacts(arts.artifacts);
    setAssessments(assess.assessments);
    setMaturityComparison({ baseline: maturity.baseline ?? null, current: maturity.current ?? null });
    setQualityRuns(runs.runs);
  }, [projectId]);

  useEffect(() => {
    loadDetail().catch((e) => setError(e.message));
    loadConversations().catch((e) => setError(e.message));
    loadSide().catch((e) => setError(e.message));
  }, [loadDetail, loadConversations, loadSide]);

  useEffect(() => {
    loadMessages(conversationId).catch((e) => setError(e.message));
  }, [conversationId, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming]);

  // 对话跟随阶段：用户手动选过对话 / 阶段后不再自动切换；首次进入时选中项目当前阶段的对话
  const touchedRef = useRef(false);
  useEffect(() => {
    if (touchedRef.current || !detail || conversationId || !conversations.length) return;
    const current = detail.stages.find((s) => s.stageKey === stageKey) ?? null;
    setConversationId(defaultConversation(conversations, current?.id ?? null));
  }, [detail, conversations, conversationId, stageKey]);

  /** 左侧点击阶段：右侧切换为该阶段最近更新的对话；该阶段尚无对话则清空，提示新建 */
  function selectStage(key: string) {
    setStageKey(key);
    setActivityKey('');
    setGateIssues([]);
    if (!conversations.length) return;
    touchedRef.current = true;
    const target = detail?.stages.find((s) => s.stageKey === key) ?? null;
    setConversationId(latestConversationOf(conversations, target?.id ?? null)?.id ?? '');
  }

  /** 下拉选择对话：阶段面板同步到该对话所属阶段（项目级对话不改变当前阶段） */
  function selectConversation(id: string) {
    touchedRef.current = true;
    setConversationId(id);
    const owner = detail?.stages.find((s) => s.id === conversations.find((c) => c.id === id)?.stageId);
    if (owner) {
      setStageKey(owner.stageKey);
      setActivityKey('');
    }
  }

  const stage = detail?.stages.find((s) => s.stageKey === stageKey) ?? null;

  async function send() {
    const content = input.trim();
    if (!content || !conversationId || streaming) return;
    setInput('');
    setError('');
    setStreaming('');
    setMeta(null);
    setMessages((m) => [...m, { id: `local-${Date.now()}`, role: 'user', content, meta: null, createdAt: new Date().toISOString() }]);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch(`/api/conversations/${conversationId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, stageKey: stageKey || undefined, activityKey: activityKey || null }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const d = await res.json().catch(() => null);
        throw new Error(d?.error?.message ?? `请求失败 ${res.status}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let text = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';
        for (const ev of events) {
          const lines = ev.split('\n');
          let eventName = 'message';
          let data = '';
          for (const line of lines) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (!data) continue;
          const payload = JSON.parse(data);
          if (eventName === 'meta') setMeta({ skills: payload.skills ?? [], agents: payload.agents ?? [], knowledge: payload.knowledge ?? [] });
          else if (eventName === 'token') {
            text += payload.text;
            setStreaming(text);
          } else if (eventName === 'error') throw new Error(payload.message);
          else if (eventName === 'done') {
            setMessages((m) => [...m, { id: payload.messageId, role: 'assistant', content: text, meta: null, createdAt: new Date().toISOString() }]);
            if (payload.usage) setUsageInfo({ promptTokens: payload.usage.promptTokens ?? 0, completionTokens: payload.usage.completionTokens ?? 0, cost: typeof payload.cost === 'number' ? payload.cost : null });
            // 回复达到输出上限被截断：明确告知，避免把半截内容当完整结论
            if (payload.truncated) setNotice('回复达到单次输出上限被截断，内容不完整：可发送「继续」让模型接着写，或在系统设置中调大「单次回复上限」');
            // 回复已完整；流还开着是为了等待后台的评估结论提取，这里先解锁输入框
            setStreaming('');
            setAutoNote('正在从对话提取评估结论…');
          } else if (eventName === 'assessments') {
            const n = payload.extracted ?? 0;
            setAutoNote(
              payload.error
                ? `自动提取未得到结论（${String(payload.error).slice(0, 80)}），可在「结论」中点「重新提取」`
                : n
                  ? `已自动提取 ${n} 条评估结论并同步到企业图谱${payload.dropped ? `（${payload.dropped} 条无法归入模型维度已忽略）` : ''}`
                  : payload.skipped
                    ? '评估结论无变化（已确认的结论保持不变）'
                    : '本轮对话没有新的评分结论',
            );
            loadSide().catch(() => undefined);
          }
        }
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(e instanceof Error ? e.message : '发送失败');
    } finally {
      // 旧的流（等待后台提取）可能晚于新一轮对话结束，只清理仍属于自己的状态
      if (abortRef.current === controller) {
        setStreaming('');
        // 流结束仍没收到提取结果（连接中断等）：不要一直显示「正在提取」
        setAutoNote((note) => (note.startsWith('正在') ? '' : note));
        abortRef.current = null;
      }
    }
  }

  /** 阶段流转；complete 时后端执行门禁：block → 422 GATE_FAILED（携带 issues），经理可 confirm / force */
  async function transition(action: 'start' | 'complete' | 'reopen' | 'skip' | 'restore', opts?: { confirm?: boolean; force?: boolean }) {
    if (!stageKey) return;
    setError('');
    setNotice('');
    try {
      if (action === 'skip' || action === 'restore') {
        await api(`/api/projects/${projectId}/stages/${stageKey}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [action]: true, reason: action === 'skip' ? '工作台裁剪' : undefined }),
        });
      } else {
        const res = await fetch(`/api/projects/${projectId}/stages/${stageKey}/transition`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, confirm: opts?.confirm, force: opts?.force }),
        });
        const d = await res.json();
        if (!res.ok) {
          if (Array.isArray(d?.error?.issues)) setGateIssues(d.error.issues as QualityIssue[]);
          throw new Error(d?.error?.message ?? `请求失败 ${res.status}`);
        }
        setGateIssues([]);
        setConfirmGate(false);
        const warnings = (d.warnings ?? []) as QualityIssue[];
        if (warnings.length) setNotice(`阶段已完成，但有 ${warnings.length} 项警告，详情见「质量」页签`);
      }
      await loadDetail();
      loadSide().catch(() => undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    }
  }

  /** 手动对当前阶段执行门禁检查（仅记录结果，不改变阶段状态） */
  async function runQuality() {
    setError('');
    try {
      await api(`/api/projects/${projectId}/quality/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stageKey }),
      });
      await loadSide();
    } catch (e) {
      setError(e instanceof Error ? e.message : '检查失败');
    }
  }

  async function newConversation() {
    const title = window.prompt('对话标题', `${stage?.name ?? ''} 专题`);
    if (!title) return;
    try {
      const d = await api<{ conversation: Conversation }>(`/api/projects/${projectId}/conversations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, stageKey: stageKey || undefined }),
      });
      await loadConversations();
      setConversationId(d.conversation.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建对话失败');
    }
  }

  async function addTask() {
    const title = window.prompt('任务标题');
    if (!title) return;
    try {
      await api(`/api/projects/${projectId}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, stageKey: stageKey || undefined }),
      });
      await loadSide();
      setTab('tasks');
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建任务失败');
    }
  }

  async function uploadDocs(files: FileList | null) {
    if (!files?.length) return;
    const form = new FormData();
    for (const f of files) form.append('files', f);
    try {
      await api(`/api/projects/${projectId}/documents`, { method: 'POST', body: form });
      await loadSide();
    } catch (e) {
      setError(e instanceof Error ? e.message : '上传失败');
    }
  }

  async function searchKb(q: string) {
    setKbQuery(q);
    if (!q.trim()) { setKbHits([]); return; }
    setKbSearching(true);
    try {
      const d = await api<{ items: KbHit[] }>(`/api/projects/${projectId}/knowledge?q=${encodeURIComponent(q)}`);
      setKbHits(d.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : '检索失败');
    } finally {
      setKbSearching(false);
    }
  }

  /** 打开生成交付物表单：标题默认取阶段首个预期交付物，可选绑定本体中的交付物类型；at 决定表单画在阶段卡片还是「交付物」页签里 */
  function openArtifactForm(at: 'stage' | 'artifacts' = 'stage') {
    setArtifactTitle(stage?.expectedDeliverables[0] ?? `${stage?.name ?? ''} 阶段结论`);
    setArtifactDeliverableId(null);
    setArtifactSpecifies([]);
    setArtifactFormAt(at);
    setArtifactForm(true);
  }

  /** 生成交付物的内联表单（阶段卡片与「交付物」页签共用） */
  function renderArtifactForm() {
    return (
      <form className="mt-2 flex flex-wrap items-center gap-2 rounded border border-blue-200 bg-blue-50/60 p-2" onSubmit={(e) => { e.preventDefault(); void generateArtifact(); }}>
        <span className="text-xs text-slate-600">生成交付物</span>
        <input className="input w-64" placeholder="交付物标题（同标题自动递增版本）" value={artifactTitle} onChange={(e) => setArtifactTitle(e.target.value)} autoFocus />
        <DeliverableSelect deliverables={deliverables} value={artifactDeliverableId} onChange={setArtifactDeliverableId} />
        <button type="submit" className="btn btn-primary" disabled={!artifactTitle.trim()}>生成</button>
        <button type="button" className="btn btn-ghost" onClick={() => setArtifactForm(false)}>取消</button>
        <SpecifiesPicker enterpriseId={detail?.project.enterpriseId ?? null} deliverableId={artifactDeliverableId} value={artifactSpecifies} onChange={setArtifactSpecifies} />
      </form>
    );
  }

  async function generateArtifact() {
    const title = artifactTitle.trim();
    if (!conversationId || !title) return;
    try {
      const d = await api<{ warnings: QualityIssue[] }>(`/api/projects/${projectId}/artifacts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, conversationId, stageKey: stageKey || undefined, deliverableId: artifactDeliverableId ?? undefined, specifiesIds: artifactSpecifies }),
      });
      setArtifactForm(false);
      await loadSide();
      setTab('artifacts');
      setNotice(d.warnings.length ? `交付物已生成，质量检查发现 ${d.warnings.length} 项问题，见交付物列表` : '');
    } catch (e) {
      setError(e instanceof Error ? e.message : '生成失败');
    }
  }

  /** 删除交付物（仅草稿 / 已驳回）；是否有权限由接口判断，失败原因走错误提示 */
  async function deleteArtifact(a: Artifact) {
    if (!window.confirm(`删除交付物「${a.title}」？`)) return;
    try {
      await api(`/api/artifacts/${a.id}`, { method: 'DELETE' });
      setNotice(`交付物「${a.title}」已删除`);
      await loadSide();
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败');
    }
  }

  if (!detail) return <p className="text-sm text-slate-500">{error || '加载中…'}</p>;
  const can = detail.permissions;
  /** 可删除草稿 / 已驳回交付物的人：创建者、项目负责人或管理员（管理员非成员时 role 为 null 但可管理）；与接口 artifactDeletionProblem 一致 */
  const canDeleteArtifact = (a: Artifact) => a.createdById === detail.selfUserId || detail.role === 'owner' || (detail.role === null && can.manage);
  // 可被指派任务的成员：内部团队中顾问及以上
  const assignableMembers = detail.members.filter((m) => m.role === 'owner' || m.role === 'manager' || m.role === 'consultant');
  const renderOption = (c: Conversation) => (
    <option key={c.id} value={c.id}>
      {c.title}（{c.turns} 轮）
    </option>
  );

  /** 右侧「项目概览」分区：计数 + 一行摘要，让用户不点开也能看到项目状态 */
  const pendingReview = artifacts.filter((a) => a.status === 'in_review').length;
  const draftArtifacts = artifacts.filter((a) => a.status === 'draft').length;
  const openTasks = tasks.filter((t) => t.status !== 'done').length;
  const latestQuality = qualityRuns.reduce<QualityRun | null>((acc, r) => (!acc || r.createdAt > acc.createdAt ? r : acc), null);
  const latestIssues = latestQuality?.issues.length ?? 0;
  const blockIssues = latestQuality?.issues.filter((i) => i.severity === 'block').length ?? 0;
  const maturityAvg = maturityComparison?.current?.average ?? maturityComparison?.baseline?.average ?? null;
  const sideSections: { key: SideKey; label: string; count: number; summary: string; tone?: 'warn' | 'danger' }[] = [
    { key: 'artifacts', label: '交付物', count: artifacts.length, summary: pendingReview ? `${pendingReview} 份待评审` : draftArtifacts ? `${draftArtifacts} 份草稿` : artifacts.length ? '评审已处理' : '在对话中生成', tone: pendingReview ? 'warn' : undefined },
    { key: 'tasks', label: '任务', count: tasks.length, summary: openTasks ? `${openTasks} 项未完成` : tasks.length ? '全部完成' : '暂无任务' },
    { key: 'assessments', label: '结论', count: assessments.length, summary: maturityAvg !== null ? `均分 ${maturityAvg.toFixed(1)}` : assessments.length ? `${assessments.length} 条结论` : '尚无评估结论' },
    { key: 'docs', label: '资料', count: documents.length, summary: documents.length ? '对话可引用' : '上传供参考' },
    { key: 'quality', label: '质量检查', count: qualityRuns.length, summary: latestQuality ? (latestIssues ? `${blockIssues} 阻断 / ${latestIssues - blockIssues} 警告` : '最近一次通过') : '检查当前阶段', tone: latestQuality?.issues.some((i) => i.severity === 'block') ? 'danger' : latestIssues ? 'warn' : undefined },
    { key: 'members', label: '团队', count: detail.members.length, summary: detail.members.length ? `${detail.members.length} 位成员` : '尚无成员' },
  ];
  /** 点击分区：编排视图下只切换右栏，不打断主区域 */
  const pickSide = (key: SideKey) => {
    if (tab === 'orchestration') setSideTab(key);
    else setTab(key);
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">{detail.project.name}</h1>
          <p className="text-xs text-slate-500">
            {detail.project.typeName} · {detail.project.status}
            {Object.values(detail.project.clientProfile ?? {}).slice(0, 2).filter(Boolean).length ? ` · ${Object.values(detail.project.clientProfile).filter(Boolean).slice(0, 2).join(' / ')}` : ''}
            {detail.project.enterpriseId ? (
              <>
                {' · '}
                <a href={`/ontology?enterprise=${detail.project.enterpriseId}`} className="text-blue-700 underline decoration-dotted hover:text-blue-800">
                  转型图：{detail.project.enterpriseName ?? detail.project.enterpriseId}
                </a>
                {detail.project.engagementNodeId ? (
                  <>
                    {' · '}
                    <span className="text-emerald-700">
                      咨询项目节点已同步：
                      <a href={`/ontology?enterprise=${detail.project.enterpriseId}&node=${detail.project.engagementNodeId}`} className="ml-1 underline decoration-dotted hover:text-emerald-800" title="点击在转型图中定位该节点">
                        {detail.project.engagementNodeName ?? detail.project.engagementNodeId}
                      </a>
                      <span className="ml-1 font-mono text-[11px] text-slate-400">{detail.project.engagementNodeId}</span>
                    </span>
                  </>
                ) : (
                  <span className="text-amber-700"> · 咨询项目节点未同步</span>
                )}
              </>
            ) : null}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {/* 对话按阶段分组；项目级对话（未归属阶段）单独一组 */}
          <select value={conversationId} onChange={(e) => selectConversation(e.target.value)} className="select w-auto max-w-72" aria-label="项目对话">
            {!conversationId ? <option value="">{conversations.length ? '当前阶段尚无对话' : '尚无对话'}</option> : null}
            {conversations.some((c) => !c.stageId) ? <optgroup label="项目级">{conversations.filter((c) => !c.stageId).map(renderOption)}</optgroup> : null}
            {detail.stages.map((s) => {
              const list = conversations.filter((c) => c.stageId === s.id);
              return list.length ? (
                <optgroup key={s.id} label={`${s.position + 1}. ${s.name}`}>
                  {list.map(renderOption)}
                </optgroup>
              ) : null;
            })}
          </select>
          <button type="button" className="btn btn-ghost" onClick={newConversation} disabled={!can.contribute}>新建对话</button>
        </div>
      </div>

      {error ? <p className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      {notice ? <p className="mb-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{notice}</p> : null}

      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_320px]">
        {/* 左：阶段与活动 */}
        <aside className="card h-fit p-3">
          <div className="mb-2 text-xs font-semibold text-slate-500">项目阶段</div>
          <ol className="space-y-1">
            {detail.stages.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => selectStage(s.stageKey)} className={`w-full rounded px-2 py-1.5 text-left text-sm hover:bg-slate-50 ${s.stageKey === stageKey ? 'bg-blue-50' : ''}`}>
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate">{s.position + 1}. {s.name}</span>
                    <span className={`badge shrink-0 ${STAGE_STYLE[s.status]}`}>{STAGE_LABEL[s.status]}</span>
                  </div>
                </button>
              </li>
            ))}
          </ol>
          {stage ? (
            <div className="mt-3 border-t border-slate-100 pt-3">
              <div className="mb-1 text-xs font-semibold text-slate-500">当前阶段活动</div>
              <ul className="space-y-1">
                {stage.activities.map((a) => (
                  <li key={a.key}>
                    <button type="button" onClick={() => setActivityKey(activityKey === a.key ? '' : a.key)} className={`w-full rounded px-2 py-1 text-left text-xs hover:bg-slate-50 ${activityKey === a.key ? 'bg-blue-50 text-blue-800' : 'text-slate-700'}`}>
                      {a.name}
                      <div className="text-[10px] text-slate-400">{a.process_agent}{a.skill_hints.length ? ` · ${a.skill_hints.join(', ')}` : ''}</div>
                    </button>
                  </li>
                ))}
              </ul>
              {!activityKey ? <p className="mt-1 text-[10px] text-slate-400">不选活动时按阶段整体上下文对话</p> : null}
            </div>
          ) : null}
        </aside>

        {/* 中：阶段控制 + 对话 */}
        <section className="flex min-h-[600px] flex-col">
          {stage ? (
            <div className="card mb-3 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">阶段目的：{stage.purpose || '—'}</div>
                  <div className="mt-1 text-xs text-slate-600">门禁：{stage.gates.map((g) => `${g.rule}${g.severity === 'block' ? '⛔' : '⚠'}`).join('；') || '—'}</div>
                  <div className="text-xs text-slate-600">预期交付物：{stage.expectedDeliverables.join('、') || '—'}</div>
                  {stage.tailoringReason ? <div className="text-xs text-amber-700">裁剪说明：{stage.tailoringReason}</div> : null}
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {/* 主区域视图切换：对话 / Agent 编排（原先藏在右侧页签里，容易找不到） */}
                  <div className="mr-1 flex overflow-hidden rounded border border-slate-200 text-xs">
                    {([['chat', '对话'], ['orchestration', '编排']] as const).map(([k, label]) => (
                      <button key={k} type="button" onClick={() => setTab(k)} className={`px-2.5 py-1 ${(tab === 'orchestration') === (k === 'orchestration') ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>{label}</button>
                    ))}
                  </div>
                  {stage.status === 'pending' ? <button type="button" className="btn btn-ghost" onClick={() => transition('start')} disabled={!can.contribute}>启动阶段</button> : null}
                  {stage.status === 'active' ? <button type="button" className="btn btn-primary" onClick={() => transition('complete', { confirm: confirmGate })} disabled={!can.contribute}>完成阶段</button> : null}
                  {stage.status === 'done' ? <button type="button" className="btn btn-ghost" onClick={() => transition('reopen')} disabled={!can.contribute}>重新打开</button> : null}
                  {stage.status === 'skipped' ? <button type="button" className="btn btn-ghost" onClick={() => transition('restore')} disabled={!can.manage}>恢复阶段</button> : null}
                  {!stage.required && stage.status === 'pending' ? <button type="button" className="btn btn-danger" onClick={() => transition('skip')} disabled={!can.manage}>跳过阶段</button> : null}
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => openArtifactForm('stage')}
                    disabled={!can.contribute || !messages.some((m) => m.role === 'assistant')}
                    title={!can.contribute ? '没有编辑权限' : !messages.some((m) => m.role === 'assistant') ? '需先在对话中获得助手回复，再据此生成本阶段的交付物' : `为「${stage.name}」生成一份交付物，可选择绑定本体中的交付物类型`}
                  >
                    生成交付物
                  </button>
                </div>
              </div>
              {stage.status === 'active' && can.manage && stage.gates.some((g) => g.checker === 'human-confirm') ? (
                <label className="mt-2 flex items-center gap-1.5 text-xs text-slate-700">
                  <input type="checkbox" checked={confirmGate} onChange={(e) => setConfirmGate(e.target.checked)} />
                  已人工确认门禁要求：{stage.gates.filter((g) => g.checker === 'human-confirm').map((g) => g.rule).join('；')}
                </label>
              ) : null}
              {gateIssues.length ? (
                <div className="mt-2 rounded border border-red-200 bg-red-50 p-2">
                  <QualityIssues issues={gateIssues} title="阶段门禁未通过" />
                  {can.manage && stage.status === 'active' ? (
                    <button type="button" className="btn btn-danger mt-2" onClick={() => transition('complete', { force: true })}>强制通过（记录审计日志）</button>
                  ) : null}
                </div>
              ) : null}
              {artifactForm && artifactFormAt === 'stage' ? renderArtifactForm() : null}
            </div>
          ) : null}

          {tab === 'orchestration' ? (
            <div className="card flex flex-1 flex-col overflow-hidden">
              <OrchestrationPanel projectId={projectId} enterpriseId={detail.project.enterpriseId} canManage={can.manage} stageKey={stageKey} onError={setError} />
            </div>
          ) : (
          <div className="card flex flex-1 flex-col">
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {!conversationId ? (
                <p className="text-sm text-slate-400">「{stage?.name ?? '当前阶段'}」尚无对话；点右上「新建对话」开始，对话将归属该阶段。</p>
              ) : messages.length === 0 && !streaming ? <p className="text-sm text-slate-400">开始与智能体对话，它会基于当前阶段、活动方法论与项目画像作答。</p> : null}
              {messages.map((m) => (
                <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] rounded-lg px-3 py-2 ${m.role === 'user' ? 'bg-blue-700 text-white text-sm whitespace-pre-wrap' : 'bg-slate-100 text-slate-800'}`}>
                    {m.role === 'assistant' ? <MarkdownView>{m.content}</MarkdownView> : m.content}
                  </div>
                </div>
              ))}
              {streaming ? (
                <div className="flex justify-start">
                  <div className="max-w-[85%] rounded-lg bg-slate-100 px-3 py-2"><MarkdownView>{streaming}</MarkdownView></div>
                </div>
              ) : null}
              {meta && (meta.skills.length || meta.agents.length || meta.knowledge?.length) ? (
                <div className="text-[11px] text-slate-400">
                  已注入上下文 · Skills：{meta.skills.join('、') || '—'} · Agents：{meta.agents.join('、') || '—'}
                  {meta.knowledge?.length ? <span> · 知识（{meta.knowledge.length} 条）：{meta.knowledge.map((k) => k.title).join('、')}</span> : null}
                </div>
              ) : null}
              {usageInfo ? (
                <div className="text-[11px] text-slate-400">
                  本次消耗 · 输入 {usageInfo.promptTokens.toLocaleString()} / 输出 {usageInfo.completionTokens.toLocaleString()} token · {usageInfo.cost === null ? '未计费' : `≈ ¥${usageInfo.cost.toFixed(4)}`}
                  {autoNote ? <span className="ml-2 text-emerald-700">{autoNote}</span> : null}
                </div>
              ) : null}
              <div ref={bottomRef} />
            </div>
            <div className="border-t border-slate-200 p-3">
              <textarea
                className="input min-h-20"
                placeholder={!can.contribute ? '只读成员不能发送消息' : !conversationId ? '当前阶段尚无对话，请先新建对话' : '输入问题或粘贴访谈记录…（Enter 发送，Shift+Enter 换行）'}
                value={input}
                disabled={!can.contribute || !conversationId}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
              />
              <div className="mt-2 flex items-center justify-between">
                <span className="text-[11px] text-slate-400">上下文：{stage?.name ?? '—'}{activityKey ? ` / ${stage?.activities.find((a) => a.key === activityKey)?.name}` : ''}</span>
                <div className="flex gap-2">
                  {abortRef.current ? <button type="button" className="btn btn-danger" onClick={() => abortRef.current?.abort()}>停止</button> : null}
                  <button type="button" className="btn btn-primary" onClick={() => void send()} disabled={!can.contribute || !conversationId || !input.trim() || !!streaming}>发送</button>
                </div>
              </div>
            </div>
          </div>
          )}
        </section>

        {/* 右：项目概览（交付物 / 任务 / 结论 / 资料 / 质量检查 / 团队），分区卡片带计数与摘要 */}
        <aside className="card h-fit max-h-[calc(100vh-6rem)] overflow-y-auto p-3 lg:sticky lg:top-6">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">项目概览</span>
            <span className="text-[11px] text-slate-400">{sideSections.find((s) => s.key === openSide)?.label}</span>
          </div>
          <div className="mb-3 grid grid-cols-3 gap-1.5">
            {sideSections.map((s) => {
              const open = openSide === s.key;
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => pickSide(s.key)}
                  title={s.summary}
                  className={`rounded-md border px-2 py-1.5 text-left ${open ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
                >
                  <div className="flex items-center justify-between gap-1 text-xs font-medium">
                    <span>{s.label}</span>
                    <span className={`rounded-full px-1.5 text-[10px] leading-4 ${open ? 'bg-white/20 text-white' : s.tone === 'danger' ? 'bg-red-50 text-red-700' : s.tone === 'warn' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>{s.count}</span>
                  </div>
                  <div className={`mt-0.5 truncate text-[10px] ${open ? 'text-slate-300' : 'text-slate-500'}`}>{s.summary}</div>
                </button>
              );
            })}
          </div>
          {openSide === 'tasks' ? (
            <div>
              <button type="button" className="btn btn-ghost mb-2 w-full text-xs" onClick={addTask} disabled={!can.contribute}>新建任务</button>
              {tasks.length === 0 ? <p className="text-xs text-slate-400">暂无任务</p> : null}
              <ul className="space-y-2">
                {tasks.map((t) => (
                  <li key={t.id} className="rounded border border-slate-200 p-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-800">{t.title}</span>
                      <select
                        value={t.status}
                        disabled={!can.contribute}
                        className="rounded border border-slate-200 px-1 py-0.5 text-[11px]"
                        onChange={async (e) => {
                          await api(`/api/tasks/${t.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: e.target.value }) }).catch((err) => setError(err.message));
                          loadSide().catch(() => undefined);
                        }}
                      >
                        <option value="todo">待办</option>
                        <option value="doing">进行中</option>
                        <option value="done">已完成</option>
                      </select>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-slate-500">
                      <span className="whitespace-nowrap">{t.dueAt ? `截止 ${new Date(t.dueAt).toLocaleDateString('zh-CN')}` : null}</span>
                      <label className="flex min-w-0 items-center gap-1">
                        <span className="shrink-0">负责人</span>
                        <select
                          className="min-w-0 max-w-[9rem] rounded border border-slate-200 px-1 py-0.5 text-[11px]"
                          value={t.assigneeId ?? ''}
                          disabled={!can.contribute}
                          title={can.contribute ? '指派给项目成员' : '没有编辑权限'}
                          onChange={async (e) => {
                            try {
                              await api(`/api/tasks/${t.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ assigneeId: e.target.value || null }) });
                              await loadSide();
                            } catch (err) {
                              setError(err instanceof Error ? err.message : '指派失败');
                            }
                          }}
                        >
                          <option value="">未指派</option>
                          {assignableMembers.map((m) => (
                            <option key={m.userId} value={m.userId}>{m.name}</option>
                          ))}
                          {/* 负责人已不在团队中（被移除或降为只读 / 客户）：保留显示，便于改派 */}
                          {t.assigneeId && !assignableMembers.some((m) => m.userId === t.assigneeId) ? (
                            <option value={t.assigneeId}>{t.assigneeName ?? '已不在团队的成员'}</option>
                          ) : null}
                        </select>
                      </label>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {openSide === 'docs' ? (
            <div>
              <label className="btn btn-ghost mb-2 w-full cursor-pointer text-xs">
                <input type="file" multiple className="hidden" onChange={(e) => { void uploadDocs(e.target.files); e.target.value = ''; }} disabled={!can.contribute} />
                + 上传资料
              </label>
              <input
                className="search mb-2 w-full"
                placeholder="搜索资料与知识库…"
                value={kbQuery}
                onChange={(e) => void searchKb(e.target.value)}
              />
              {kbSearching ? <p className="text-xs text-slate-400">检索中…</p> : null}
              {kbQuery.trim() && !kbSearching ? (
                kbHits.length === 0 ? <p className="mb-2 text-xs text-slate-500">未命中相关知识</p> : (
                  <ul className="mb-3 space-y-2">
                    {kbHits.map((h) => (
                      <li key={h.id} className="rounded border border-slate-200 p-2 text-xs">
                        <div className="font-medium text-slate-700">{h.title}</div>
                        <div className="mt-1 text-slate-500">{h.snippet}</div>
                        <div className="mt-1 text-[11px] text-slate-400">来源 {h.source} · 相关度 {h.score}</div>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}
              {documents.length === 0 ? <p className="text-xs text-slate-400">暂无资料</p> : null}
              <ul className="space-y-1">
                {documents.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2 text-xs">
                    <a href={`/api/documents/${d.id}`} className="truncate text-blue-700 underline" title={d.parseError ?? (d.redactCount ? '知识库已脱敏，原文仅管理员可下载' : d.name)}>{d.name}</a>
                    <span className="flex shrink-0 items-center gap-1 text-slate-400">
                      <ParseBadge status={d.parseStatus ?? 'none'} />
                      {(d.redactCount ?? 0) > 0 ? <span className="badge bg-violet-50 text-violet-700">已脱敏 {d.redactCount}</span> : null}
                      {(d.size / 1024).toFixed(0)} KB
                      {d.parseStatus === 'failed' && can.contribute ? (
                        <button type="button" className="btn btn-ghost btn-sm" title="重新解析并入库（按当前脱敏设置）" onClick={() => void api<{ document: Doc }>(`/api/documents/${d.id}/reindex`, { method: 'POST' }).then((r) => setDocuments((cur) => cur.map((x) => (x.id === r.document.id ? r.document : x)))).catch((e) => setError(e.message))}>
                          重试解析
                        </button>
                      ) : null}
                      {can.manage ? (
                        <button type="button" className="btn btn-danger btn-sm" title="删除资料及其知识库索引" onClick={() => { if (confirm(`删除资料「${d.name}」？知识库中的对应内容会一并移除。`)) void api(`/api/documents/${d.id}`, { method: 'DELETE' }).then(() => loadSide()).catch((e) => setError(e.message)); }}>
                          删除
                        </button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {openSide === 'artifacts' ? (
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-500">按阶段由智能体生成；绑定交付物类型后，价值视图会计入「已生成文件」。</p>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => openArtifactForm('artifacts')}
                  disabled={!can.contribute || !messages.some((m) => m.role === 'assistant')}
                  title={!can.contribute ? '没有编辑权限' : !messages.some((m) => m.role === 'assistant') ? '需先在对话中获得助手回复，再据此生成当前阶段的交付物' : `为当前阶段「${stage?.name ?? ''}」生成一份交付物`}
                >
                  生成交付物
                </button>
              </div>
              {artifactForm && artifactFormAt === 'artifacts' ? renderArtifactForm() : null}
              {artifacts.length === 0 ? <p className="mt-2 text-xs text-slate-400">暂无交付物；在对话获得助手回复后，点右上「生成交付物」。</p> : null}
              <ul className="space-y-2">
                {artifacts.map((a) => (
                  <li key={a.id} className="rounded border border-slate-200 p-2 text-xs">
                    <div className="text-slate-800">
                      {a.title} <span className="text-slate-400">v{a.version}</span>
                      {a.deliverableId ? (
                        <span className="badge ml-1 bg-teal-50 text-teal-800" title={a.deliverableId}>
                          {deliverables.find((d) => d.id === a.deliverableId)?.name ?? a.deliverableId}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1">{a.quality ? <QualityIssues issues={a.quality} /> : <span className="badge bg-slate-100 text-slate-500">未检查</span>}</div>
                    <div className="mt-1 flex gap-2">
                      <a className="text-blue-700 underline" href={`/api/artifacts/${a.id}/download?format=markdown`}>Markdown</a>
                      <a className="text-blue-700 underline" href={`/api/artifacts/${a.id}/download?format=docx`}>Word</a>
                      <a className="text-blue-700 underline" href={`/api/artifacts/${a.id}/download?format=pptx`}>PPT</a>
                      <a className="text-blue-700 underline" href={`/api/artifacts/${a.id}/download?format=xlsx`}>Excel</a>
                      {(a.status === 'draft' || a.status === 'rejected') && canDeleteArtifact(a) ? (
                        <button type="button" className="text-rose-700 underline" onClick={() => void deleteArtifact(a)}>
                          删除
                        </button>
                      ) : null}
                    </div>
                    <ReviewPanel artifact={a} canManage={can.manage} canContribute={can.contribute} onChanged={() => loadSide().catch(() => undefined)} onError={setError} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {openSide === 'assessments' ? (
            <AssessmentPanel projectId={projectId} conversationId={conversationId} canContribute={can.contribute} rows={assessments} maturity={detail.project.maturity} comparison={maturityComparison} onChanged={() => loadSide().catch(() => undefined)} onError={setError} />
          ) : null}
          {openSide === 'quality' ? (
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">质量检查记录</span>
                <button type="button" className="btn btn-ghost text-xs" onClick={() => void runQuality()} disabled={!can.contribute || !stageKey}>检查当前阶段</button>
              </div>
              {qualityRuns.length === 0 ? <p className="text-xs text-slate-400">尚无检查记录</p> : null}
              <ul className="space-y-2">
                {qualityRuns.map((r) => (
                  <li key={r.id} className="rounded border border-slate-200 p-2 text-xs">
                    <div className="flex items-center justify-between gap-2 text-slate-500">
                      <span className="truncate">{r.stageKey ?? (r.artifactId ? `交付物：${artifacts.find((x) => x.id === r.artifactId)?.title ?? r.artifactId}` : '—')}</span>
                      <span className="shrink-0">{new Date(r.createdAt).toLocaleString('zh-CN')}</span>
                    </div>
                    <div className="mt-1"><QualityIssues issues={r.issues} /></div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {openSide === 'members' ? (
            <TeamPanel
              projectId={projectId}
              members={detail.members}
              selfUserId={detail.selfUserId}
              canManage={can.manage}
              isOwner={detail.role === 'owner'}
              onChanged={() => { loadDetail().catch((e) => setError(e.message)); loadSide().catch(() => undefined); }}
              onError={setError}
            />
          ) : null}
        </aside>
      </div>
    </div>
  );
}

/** 资料解析状态徽标 */
function ParseBadge({ status }: { status: 'none' | 'pending' | 'done' | 'failed' }) {
  const map = {
    none: ['未解析', 'bg-slate-100 text-slate-500'],
    pending: ['解析中', 'bg-amber-50 text-amber-700'],
    done: ['已索引', 'bg-emerald-50 text-emerald-700'],
    failed: ['解析失败', 'bg-red-50 text-red-700'],
  } as const;
  const [label, cls] = map[status];
  return <span className={`badge ${cls}`}>{label}</span>;
}
