'use client';

// 交付物评审面板：状态徽标、按角色显示提交 / 审批按钮、审批意见与批注线程
import { useEffect, useState } from 'react';
import { ARTIFACT_STATUS_LABEL, type ArtifactStatus } from '@/lib/review';

export interface ArtifactReviewRow {
  id: string;
  status: ArtifactStatus;
  reviewedAt: string | null;
  reviewerName: string | null;
  reviewComment: string | null;
  commentCount: number;
}
interface Comment {
  id: string;
  authorName: string;
  content: string;
  createdAt: string;
}

interface Props {
  artifact: ArtifactReviewRow;
  canManage: boolean;
  canContribute: boolean;
  onChanged: () => void;
  onError: (message: string) => void;
}

const STATUS_STYLE: Record<ArtifactStatus, string> = {
  draft: 'bg-slate-100 text-slate-600',
  in_review: 'bg-blue-50 text-blue-700',
  approved: 'bg-emerald-50 text-emerald-700',
  rejected: 'bg-red-50 text-red-700',
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `请求失败 ${res.status}`);
  return data as T;
}

const post = (url: string, body: unknown) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export function ReviewPanel({ artifact, canManage, canContribute, onChanged, onError }: Props) {
  const [open, setOpen] = useState(false);
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const loadComments = async () => {
    const d = await api<{ comments: Comment[] }>(`/api/artifacts/${artifact.id}/comments`);
    setComments(d.comments);
  };

  useEffect(() => {
    if (open && comments === null) loadComments().catch((e) => onError(e instanceof Error ? e.message : '加载批注失败'));
  }, [open]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy(false);
    }
  };

  const review = (action: 'submit' | 'approve' | 'reject') =>
    run(async () => {
      const comment = action === 'submit' ? undefined : window.prompt(action === 'approve' ? '审批意见（可选）' : '驳回原因（可选）') ?? undefined;
      await post(`/api/artifacts/${artifact.id}/review`, { action, comment });
    });

  const addComment = () =>
    run(async () => {
      await post(`/api/artifacts/${artifact.id}/comments`, { content: text.trim() });
      setText('');
      await loadComments();
    });

  const submittable = canContribute && (artifact.status === 'draft' || artifact.status === 'rejected');
  const reviewable = canManage && artifact.status === 'in_review';

  return (
    <div className="mt-1 text-xs">
      <div className="flex flex-wrap items-center gap-1">
        <span className={`badge ${STATUS_STYLE[artifact.status]}`}>{ARTIFACT_STATUS_LABEL[artifact.status]}</span>
        {artifact.status !== 'draft' && artifact.reviewedAt ? (
          <span className="text-slate-500">{artifact.reviewerName ?? '—'} · {new Date(artifact.reviewedAt).toLocaleDateString('zh-CN')}</span>
        ) : null}
        {submittable ? <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void review('submit')}>提交评审</button> : null}
        {reviewable ? (
          <>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void review('approve')}>通过</button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void review('reject')}>驳回</button>
          </>
        ) : null}
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(!open)}>批注（{comments?.length ?? artifact.commentCount}）</button>
      </div>
      {artifact.status === 'rejected' && artifact.reviewComment ? <div className="mt-1 text-red-700">驳回意见：{artifact.reviewComment}</div> : null}
      {artifact.status === 'approved' && artifact.reviewComment ? <div className="mt-1 text-slate-600">审批意见：{artifact.reviewComment}</div> : null}
      {open ? (
        <div className="mt-1 space-y-1 border-t border-slate-100 pt-1">
          {comments === null ? <p className="text-slate-400">加载中…</p> : comments.length === 0 ? <p className="text-slate-400">暂无批注</p> : null}
          {comments?.map((c) => (
            <div key={c.id}>
              <span className="font-medium text-slate-700">{c.authorName}</span>
              <span className="ml-1 text-slate-400">{new Date(c.createdAt).toLocaleString('zh-CN')}</span>
              <div className="whitespace-pre-wrap text-slate-700">{c.content}</div>
            </div>
          ))}
          {canContribute ? (
            <div className="flex gap-1">
              <input className="input flex-1" placeholder="添加批注…（Enter 发送）" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void addComment(); }} />
              <button type="button" className="btn btn-ghost" disabled={busy || !text.trim()} onClick={() => void addComment()}>发送</button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
