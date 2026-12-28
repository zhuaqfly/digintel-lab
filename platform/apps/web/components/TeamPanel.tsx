// 项目团队面板：按角色分组的成员卡片（权限说明、贡献统计、角色调整、移除）与候选用户搜索添加
import { useEffect, useRef, useState } from 'react';
import { api } from '@/components/ontology/types';
import type { MemberRow } from '@/lib/members';
import { ROLE_DESC, ROLE_LABEL, TEAM_ROLE_ORDER, type Role } from '@/lib/roles';

interface Candidate {
  id: string;
  name: string;
  email: string;
}

interface Props {
  projectId: string;
  members: MemberRow[];
  selfUserId: string | null;
  canManage: boolean;
  /** 当前用户是否为项目负责人（移除成员、调整负责人 / 项目经理） */
  isOwner: boolean;
  onChanged: () => void;
  onError: (msg: string) => void;
}

const ALL_ROLES: Role[] = ['owner', 'manager', 'consultant', 'viewer', 'client'];

const ROLE_BADGE: Record<Role, string> = {
  owner: 'bg-slate-800 text-white',
  manager: 'bg-indigo-50 text-indigo-700',
  consultant: 'bg-slate-100 text-slate-700',
  viewer: 'bg-slate-100 text-slate-500',
  client: 'bg-blue-50 text-blue-700',
};

/** 当前操作者可以把该成员改成哪些角色（负责人 / 项目经理的调整仅负责人可做） */
function editableRoles(m: MemberRow, isOwner: boolean): Role[] {
  const privileged = m.role === 'owner' || m.role === 'manager';
  if (privileged && !isOwner) return [];
  return isOwner ? ALL_ROLES : (['consultant', 'viewer', 'client'] as Role[]);
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const errMessage = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

function MemberCard({ m, projectId, selfUserId, canManage, isOwner, onChanged, onError }: Omit<Props, 'members'> & { m: MemberRow }) {
  const roles = canManage ? editableRoles(m, isOwner) : [];
  const canRemove = isOwner && m.userId !== selfUserId;
  const role = m.role as Role;
  return (
    <li className="rounded border border-slate-200 p-2">
      <div className="flex items-start gap-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-[11px] font-semibold text-slate-700">{m.name.slice(0, 1)}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-xs font-medium text-slate-800">{m.name}</span>
            {m.userId === selfUserId ? <span className="shrink-0 text-[10px] text-slate-400">我</span> : null}
            <span className={`badge ml-auto shrink-0 ${ROLE_BADGE[role] ?? ''}`} title={ROLE_DESC[role]}>{m.roleLabel}</span>
          </div>
          <div className="truncate text-[11px] text-slate-500" title={m.email}>{m.email}</div>
          <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
            <span>交付物 <b className="font-medium text-slate-700">{m.stats.artifacts}</b></span>
            <span>评审 <b className="font-medium text-slate-700">{m.stats.reviews}</b></span>
            <span title="未完成 / 全部任务">任务 <b className="font-medium text-slate-700">{m.stats.tasksOpen}</b>/{m.stats.tasks}</span>
            <span>发言 <b className="font-medium text-slate-700">{m.stats.messages}</b></span>
            <span>{new Date(m.joinedAt).toLocaleDateString('zh-CN')} 加入</span>
          </div>
          {roles.length || canRemove ? (
            <div className="mt-1.5 flex items-center gap-1">
              {roles.length ? (
                <select
                  className="select min-w-0 flex-1 text-[11px]"
                  value={m.role}
                  title="调整角色"
                  onChange={async (e) => {
                    if (e.target.value === m.role) return;
                    try {
                      await api(`/api/projects/${projectId}/members/${m.userId}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ role: e.target.value }) });
                      onChanged();
                    } catch (err) {
                      onError(errMessage(err, '调整角色失败'));
                    }
                  }}
                >
                  {roles.map((r) => (
                    <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                  ))}
                </select>
              ) : null}
              {canRemove ? (
                <button
                  type="button"
                  className="btn btn-ghost shrink-0 text-[11px] text-red-600"
                  onClick={async () => {
                    if (!window.confirm(`移除成员「${m.name}」？其在本项目的访问权限将被收回。`)) return;
                    try {
                      await api(`/api/projects/${projectId}/members/${m.userId}`, { method: 'DELETE' });
                      onChanged();
                    } catch (err) {
                      onError(errMessage(err, '移除成员失败'));
                    }
                  }}
                >
                  移除
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function MemberAdder({ projectId, isOwner, onChanged, onError }: Pick<Props, 'projectId' | 'isOwner' | 'onChanged' | 'onError'>) {
  const [q, setQ] = useState('');
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [searched, setSearched] = useState(false);
  const [picked, setPicked] = useState<Candidate | null>(null);
  const [role, setRole] = useState<Role>('consultant');
  const [busy, setBusy] = useState(false);
  // 请求序号：丢弃过期的搜索结果
  const seq = useRef(0);

  useEffect(() => {
    const keyword = q.trim();
    setSearched(false);
    if (!keyword || picked) {
      setCandidates([]);
      return;
    }
    const timer = setTimeout(async () => {
      const mine = ++seq.current;
      try {
        const d = await api<{ candidates: Candidate[] }>(`/api/projects/${projectId}/members/candidates?q=${encodeURIComponent(keyword)}`);
        if (mine === seq.current) {
          setCandidates(d.candidates);
          setSearched(true);
        }
      } catch {
        if (mine === seq.current) {
          setCandidates([]);
          setSearched(true);
        }
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [q, picked, projectId]);

  const options: Role[] = isOwner ? ALL_ROLES : (['consultant', 'viewer', 'client'] as Role[]);
  const roleValue = options.includes(role) ? role : 'consultant';

  async function add() {
    if (!picked) return;
    setBusy(true);
    try {
      await api(`/api/projects/${projectId}/members`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ userId: picked.id, role: roleValue }) });
      setPicked(null);
      setQ('');
      onChanged();
    } catch (err) {
      onError(errMessage(err, '添加成员失败'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 border-t border-slate-100 pt-3">
      <div className="mb-1 text-xs font-semibold text-slate-500">添加成员</div>
      {picked ? (
        <div className="mb-1 flex items-center justify-between gap-2 rounded bg-slate-50 px-2 py-1 text-xs">
          <span className="truncate">
            {picked.name} <span className="text-slate-400">{picked.email}</span>
          </span>
          <button type="button" className="shrink-0 text-[11px] text-slate-500 hover:text-slate-700" onClick={() => setPicked(null)}>更换</button>
        </div>
      ) : (
        <>
          <input className="input mb-1" placeholder="搜索姓名或邮箱" value={q} onChange={(e) => setQ(e.target.value)} />
          {searched && !candidates.length ? <p className="mb-1 text-[11px] text-slate-400">未找到可添加的用户：仅限本租户、未停用且尚未加入的账号，新账号需先由管理员创建</p> : null}
          {candidates.length ? (
            <ul className="mb-1 max-h-40 overflow-y-auto rounded border border-slate-200">
              {candidates.map((c) => (
                <li key={c.id}>
                  <button type="button" className="flex w-full items-center justify-between gap-2 px-2 py-1 text-left text-xs hover:bg-slate-50" onClick={() => setPicked(c)}>
                    <span className="truncate text-slate-700">{c.name}</span>
                    <span className="truncate text-[11px] text-slate-400">{c.email}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      <div className="flex gap-1">
        <select className="select min-w-0 flex-1" value={roleValue} onChange={(e) => setRole(e.target.value as Role)}>
          {options.map((r) => (
            <option key={r} value={r}>{ROLE_LABEL[r]}</option>
          ))}
        </select>
        <button type="button" className="btn btn-ghost shrink-0" disabled={!picked || busy} onClick={() => void add()}>添加</button>
      </div>
    </div>
  );
}

export function TeamPanel({ projectId, members, selfUserId, canManage, isOwner, onChanged, onError }: Props) {
  const internal = members.filter((m) => m.role !== 'client');
  const clients = members.filter((m) => m.role === 'client');
  const cardProps = { projectId, selfUserId, canManage, isOwner, onChanged, onError };
  return (
    <div>
      <p className="mb-2 text-[11px] text-slate-500">共 {members.length} 人 · 内部团队 {internal.length} · 客户对接人 {clients.length}</p>
      <details className="mb-2 rounded border border-slate-200 px-2 py-1 text-[11px] leading-relaxed text-slate-600">
        <summary className="cursor-pointer select-none font-medium text-slate-700">角色权限说明</summary>
        <dl className="mt-1 space-y-1">
          {ALL_ROLES.map((r) => (
            <div key={r}>
              <dt className="inline font-medium text-slate-700">{ROLE_LABEL[r]}：</dt>
              <dd className="inline">{ROLE_DESC[r]}</dd>
            </div>
          ))}
        </dl>
      </details>

      <div className="text-xs font-semibold text-slate-500">内部团队</div>
      {internal.length === 0 ? <p className="mt-1 text-[11px] text-slate-400">暂无内部成员</p> : null}
      <ul>
        {TEAM_ROLE_ORDER.map((r) => {
          const group = internal.filter((m) => m.role === r);
          if (!group.length) return null;
          return (
            <li key={r}>
              <div className="mb-1 mt-2 text-[11px] font-medium text-slate-400">{ROLE_LABEL[r]} · {group.length}</div>
              <ul className="space-y-1">
                {group.map((m) => (
                  <MemberCard key={m.userId} m={m} {...cardProps} />
                ))}
              </ul>
            </li>
          );
        })}
      </ul>

      <div className="mb-1 mt-3 text-xs font-semibold text-slate-500">客户对接人</div>
      <p className="mb-1 text-[11px] leading-relaxed text-slate-500">用本人账号登录后进入客户门户：可查看已审批交付物、确认收到、上传资料；看不到内部对话与草稿。</p>
      {clients.length ? (
        <ul className="space-y-1">
          {clients.map((m) => (
            <MemberCard key={m.userId} m={m} {...cardProps} />
          ))}
        </ul>
      ) : (
        <p className="text-[11px] text-slate-400">暂无客户对接人</p>
      )}

      {canManage ? <MemberAdder projectId={projectId} isOwner={isOwner} onChanged={onChanged} onError={onError} /> : <p className="mt-3 border-t border-slate-100 pt-2 text-[11px] text-slate-400">仅项目经理及以上可以添加或调整成员</p>}
    </div>
  );
}
