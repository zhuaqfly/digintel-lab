// 交付物评审状态机：consultant 提交（draft / rejected → in_review）；owner / manager 审批（in_review → approved / rejected）
// approved 为终态：不可再提交，修订通过同 title 新版本进行
import { ApiError } from '@/lib/api';
import { hasRole, type Role } from '@/lib/roles';

export type ArtifactStatus = 'draft' | 'in_review' | 'approved' | 'rejected';
export type ReviewAction = 'submit' | 'approve' | 'reject';

export const ARTIFACT_STATUS_LABEL: Record<ArtifactStatus, string> = {
  draft: '草稿',
  in_review: '评审中',
  approved: '已通过',
  rejected: '已驳回',
};

function asStatus(status: string): ArtifactStatus {
  if (status in ARTIFACT_STATUS_LABEL) return status as ArtifactStatus;
  throw new ApiError(422, 'INVALID_STATUS', `未知的交付物状态：${status}`);
}

/** 返回执行 action 后的状态；角色不足 → 403 FORBIDDEN，流转不合法 → 422 INVALID_TRANSITION */
export function nextArtifactStatus(status: string, action: ReviewAction, role: Role | null): ArtifactStatus {
  const current = asStatus(status);
  const label = ARTIFACT_STATUS_LABEL[current];
  if (action === 'submit') {
    if (!hasRole(role, 'consultant')) throw new ApiError(403, 'FORBIDDEN', '仅项目成员可提交评审');
    if (current !== 'draft' && current !== 'rejected') {
      throw new ApiError(422, 'INVALID_TRANSITION', `「${label}」状态的交付物不可提交评审${current === 'approved' ? '，如需修订请生成新版本' : ''}`);
    }
    return 'in_review';
  }
  if (!hasRole(role, 'manager')) throw new ApiError(403, 'FORBIDDEN', '仅项目经理可审批交付物');
  if (current !== 'in_review') throw new ApiError(422, 'INVALID_TRANSITION', `「${label}」状态的交付物不可审批`);
  return action === 'approve' ? 'approved' : 'rejected';
}
