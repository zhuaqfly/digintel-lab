// 冒烟测试：对运行中的 web 服务走通
// 登录 → 项目类型 → 创建项目 → 阶段流转 → SSE 对话 → 生成交付物 → 下载 markdown / docx → 阶段裁剪
// M2：上传资料 / 知识检索 → 评估 + 证据 → 交付物评审 → pptx / xlsx 下载 → 阶段门禁 → 用量成本 → Skill 评测落库
// M3：多项目并行 → 多 Agent 编排（SSE / 暂停 / 恢复 / 取消）→ 能力市场门禁与发布流转 → 多租户隔离 → 客户门户 → 健康检查
// 用法：npm run smoke   （环境变量：SMOKE_BASE_URL、SMOKE_EMAIL、SMOKE_PASSWORD、SMOKE_TYPE_ID）
const BASE = (process.env.SMOKE_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const EMAIL = process.env.SMOKE_EMAIL ?? 'admin@digintel.local';
const PASSWORD = process.env.SMOKE_PASSWORD ?? 'admin123';
const TYPE_ID = process.env.SMOKE_TYPE_ID ?? 'transformation-top-level-planning';
/** 步骤 8 上传的样例资料：正文含检索词「主数据标准」「现状」，便于关键词命中 */
const KNOWLEDGE_MD = `---
title: 冒烟-数据治理现状
tags: [数据治理, 主数据]
---

# 数据治理现状说明

## 主数据标准
2024 年成立数据治理委员会，由 CIO 牵头，发布了客户、物料两大主题的主数据标准。
主数据标准现状：标准已发布，但在各业务系统中落地执行不足，主数据重复率仍然较高。

## 数据架构
尚未制定企业级数据架构蓝图，数据分散在各业务系统，缺乏统一的数据集成与共享机制。
`;

let cookie = '';
let checks = 0;

function assert(condition: unknown, message: string): asserts condition {
  checks++;
  if (!condition) throw new Error(`断言失败：${message}`);
}

async function call(method: string, path: string, body?: unknown, expected = 200, as = cookie): Promise<Record<string, any>> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(as ? { cookie: as } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, any> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`${method} ${path} 返回非 JSON（${res.status}）：${text.slice(0, 200)}`);
  }
  assert(res.status === expected, `${method} ${path} 期望 ${expected}，实际 ${res.status}：${text.slice(0, 300)}`);
  return data;
}

interface SseEvent {
  event: string;
  data: Record<string, any>;
}

async function readSse(res: Response): Promise<SseEvent[]> {
  assert(res.ok, `SSE 响应状态 ${res.status}`);
  const ctype = res.headers.get('content-type') ?? '';
  assert(ctype.includes('text/event-stream'), `SSE content-type 应为 text/event-stream，实际 ${ctype}`);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const events: SseEvent[] = [];
  let buffer = '';

  const parseBlock = (block: string) => {
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length) events.push({ event, data: JSON.parse(dataLines.join('\n')) });
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) >= 0) {
      parseBlock(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 2);
    }
  }
  if (buffer.trim()) parseBlock(buffer);
  const errorEvent = events.find((e) => e.event === 'error');
  assert(!errorEvent, `SSE 返回 error 事件：${JSON.stringify(errorEvent?.data)}`);
  return events;
}

async function download(path: string): Promise<Response> {
  const res = await fetch(`${BASE}${path}`, { headers: { cookie } });
  assert(res.ok, `GET ${path} 期望 200，实际 ${res.status}`);
  return res;
}

/** 登录并返回会话 cookie */
async function login(email: string, password: string): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  assert(res.status === 200, `登录 ${email} 期望 200，实际 ${res.status}：${(await res.text()).slice(0, 200)}`);
  const setCookie = res.headers.getSetCookie()[0];
  assert(!!setCookie, '登录响应缺少 Set-Cookie');
  return setCookie.split(';')[0];
}

/** 以指定会话发起 SSE 请求并读取全部事件 */
async function sse(path: string, body: unknown, as = cookie): Promise<SseEvent[]> {
  const res = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: as }, body: JSON.stringify(body) });
  return readSse(res);
}

const stamp = Date.now().toString(36);

async function main(): Promise<void> {
  console.log(`目标服务：${BASE}（类型：${TYPE_ID}）`);

  step('0. 未登录访问受保护接口 → 401');
  const anon = await fetch(`${BASE}/api/projects`);
  assert(anon.status === 401, `未登录 GET /api/projects 期望 401，实际 ${anon.status}`);

  step('1. 登录');
  cookie = await login(EMAIL, PASSWORD);
  const me = await call('GET', '/api/auth/me');
  assert(me.user?.email === EMAIL.toLowerCase(), '/api/auth/me 返回的用户与登录账号不一致');

  step('2. 项目类型列表');
  const types = await call('GET', '/api/project-types');
  const typeIds: string[] = types.types.map((t: { id: string }) => t.id);
  assert(typeIds.includes(TYPE_ID), `项目类型列表缺少 ${TYPE_ID}：${typeIds.join(', ')}`);
  assert(typeIds.length >= 3, `内置类型应 ≥ 3，实际 ${typeIds.length}`);
  console.log(`   类型：${typeIds.join('、')}`);
  // 模板硬门禁：hint Skill 评测未全部通过的类型不能启动项目；冒烟所用类型须已通过（新库先 npm run eval）
  const gate = types.types.find((t: { id: string }) => t.id === TYPE_ID)?.gate;
  assert(gate?.ok, `项目类型 ${TYPE_ID} 的 Skill 评测门禁未通过（请先 npm run eval）：${(gate?.reasons ?? []).join('；')}`);
  console.log(`   ${TYPE_ID} 门禁：通过（${types.types.filter((t: { gate: { ok: boolean } }) => !t.gate.ok).length} 个类型被阻断）`);

  step('2b. 模板硬门禁：抬高门禁阈值 → 被阻断的类型创建项目 422 PROJECT_TYPE_GATE_FAILED → 恢复阈值');
  const gatesBefore = (await call('GET', '/api/admin/settings')).settings.gates as Record<string, number>;
  await call('PUT', '/api/admin/settings', { group: 'gates', value: { ...gatesBefore, minScore: 5 } }, 200);
  try {
    const strict = (await call('GET', '/api/project-types')).types as { id: string; gate: { ok: boolean } }[];
    const blockedType = strict.find((t) => !t.gate.ok);
    if (blockedType) {
      const denied = await call('POST', '/api/projects', { typeId: blockedType.id, name: `冒烟-门禁-${stamp}`, clientProfile: {} }, 422);
      assert(denied.error?.code === 'PROJECT_TYPE_GATE_FAILED', `被阻断类型创建应 422 PROJECT_TYPE_GATE_FAILED，实际 ${denied.error?.code}`);
      console.log(`   ${blockedType.id} 被阻断：${String(denied.error?.message ?? '').slice(0, 120)}…`);
    } else {
      console.log('   所有类型均分 = 5，无法构造阻断场景，跳过创建校验');
    }
  } finally {
    await call('PUT', '/api/admin/settings', { group: 'gates', value: gatesBefore }, 200);
  }

  step('3. 创建项目（含阶段快照）');
  const created = await call('POST', '/api/projects', {
    typeId: TYPE_ID,
    name: `冒烟-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}`,
    clientProfile: { client: '冒烟测试集团', industry: '制造业', employees: '5000-10000', painPoints: '数据分散、缺少统一标准' },
  }, 201);
  const project = created.project;
  const stages: Array<Record<string, any>> = project.stages;
  assert(stages.length >= 3, `阶段快照应 ≥ 3，实际 ${stages.length}`);
  assert(stages[0].stageKey === 'mobilize', `首阶段应为 mobilize，实际 ${stages[0].stageKey}`);
  assert(stages.every((s) => Array.isArray(s.activities) && s.activities.length > 0), '每个阶段应至少有一个活动');
  console.log(`   项目 ${project.id}，阶段：${stages.map((s) => `${s.stageKey}(${s.status})`).join(' → ')}`);

  const detail = await call('GET', `/api/projects/${project.id}`);
  assert(detail.project?.id === project.id, '项目详情读取失败');
  assert(detail.members?.some((m: Record<string, any>) => m.role === 'owner'), '创建者应为项目负责人');

  step('4. 阶段流转：mobilize pending → active');
  const started = await call('POST', `/api/projects/${project.id}/stages/mobilize/transition`, { action: 'start' });
  assert(started.stage?.status === 'active', `启动后阶段应为 active，实际 ${started.stage?.status}`);
  const afterStart = await call('GET', `/api/projects/${project.id}`);
  assert(afterStart.project.currentStageKey === 'mobilize', '项目 currentStageKey 应同步为 mobilize');

  step('5. SSE 流式对话');
  const conversations = await call('GET', `/api/projects/${project.id}/conversations`);
  const conversation = conversations.conversations.find((c: Record<string, any>) => c.title === '项目总对话') ?? conversations.conversations[0];
  assert(!!conversation, '新项目应自动创建对话');
  const chatRes = await fetch(`${BASE}/api/conversations/${conversation.id}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ content: '请基于当前阶段目标，列出项目启动会的核心要点。', stageKey: 'mobilize', activityKey: 'project-kickoff' }),
  });
  const events = await readSse(chatRes);
  const meta = events.find((e) => e.event === 'meta');
  const tokens = events.filter((e) => e.event === 'token');
  const done = events.find((e) => e.event === 'done');
  const error = events.find((e) => e.event === 'error');
  assert(!error, `SSE 返回 error 事件：${JSON.stringify(error?.data)}`);
  assert(meta?.data?.stageKey === 'mobilize', 'meta 事件应包含 stageKey=mobilize');
  assert(Array.isArray(meta?.data?.skills) && Array.isArray(meta?.data?.agents), 'meta 事件应包含 skills / agents');
  assert(tokens.length > 0, '应收到至少一个 token 事件');
  assert(done?.data?.usage && typeof done.data.usage.promptTokens === 'number', 'done 事件应包含 usage');
  const text = tokens.map((e) => e.data.text).join('');
  assert(text.length > 20, `流式回复过短（${text.length} 字符）`);
  console.log(`   模型 ${meta?.data?.provider}/${meta?.data?.model}，${tokens.length} 个 token 片段，${text.length} 字符，usage=${JSON.stringify(done?.data?.usage)}`);

  const messages = await call('GET', `/api/conversations/${conversation.id}/messages`);
  assert(messages.messages?.filter((m: Record<string, any>) => m.role === 'assistant').length >= 1, '助手消息应已落库');
  assert(messages.messages?.some((m: Record<string, any>) => m.role === 'user'), '用户消息应已落库');

  step('6. 生成交付物并下载');
  const createdArtifact = await call('POST', `/api/projects/${project.id}/artifacts`, { title: '项目启动会结论', conversationId: conversation.id, stageKey: 'mobilize' }, 201);
  const artifact = createdArtifact.artifact;
  assert(artifact.version === 1, `首个交付物版本应为 1，实际 ${artifact.version}`);
  const md = await download(`/api/artifacts/${artifact.id}/download?format=markdown`);
  const mdText = await md.text();
  assert(mdText.includes('# 项目启动会结论'), 'markdown 下载应包含标题');
  const docx = await download(`/api/artifacts/${artifact.id}/download?format=docx`);
  const docxType = docx.headers.get('content-type') ?? '';
  assert(docxType.includes('wordprocessingml'), `docx content-type 异常：${docxType}`);
  const buf = Buffer.from(await docx.arrayBuffer());
  assert(buf.subarray(0, 2).toString('latin1') === 'PK', 'docx 应为 ZIP（PK）格式');
  console.log(`   交付物 ${artifact.id}，markdown ${mdText.length} 字符，docx ${buf.length} 字节`);

  step('7. 阶段裁剪：跳过可选阶段 validate，并验证已跳过阶段不可启动');
  const optional = stages.find((s) => !s.required && s.status === 'pending');
  if (optional) {
    const skipped = await call('PATCH', `/api/projects/${project.id}/stages/${optional.stageKey}`, { skip: true, reason: '冒烟：客户不需要该阶段' });
    assert(skipped.stage?.status === 'skipped', `裁剪后应为 skipped，实际 ${skipped.stage?.status}`);
    await call('POST', `/api/projects/${project.id}/stages/${optional.stageKey}/transition`, { action: 'start' }, 422);
    console.log(`   已跳过可选阶段 ${optional.stageKey}`);
  } else {
    console.log('   该类型无可选阶段，跳过裁剪检查');
  }
  const requiredStage = stages.find((s) => s.required && s.status === 'pending');
  if (requiredStage) {
    const res = await fetch(`${BASE}/api/projects/${project.id}/stages/${requiredStage.stageKey}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ skip: true }),
    });
    assert(res.status === 422, `跳过必选阶段应 422，实际 ${res.status}`);
  }

  step('8. 上传资料 → 解析完成 → 知识检索命中');
  const form = new FormData();
  form.append('files', new Blob([KNOWLEDGE_MD], { type: 'text/markdown' }), '冒烟-数据治理现状.md');
  const uploadRes = await fetch(`${BASE}/api/projects/${project.id}/documents`, { method: 'POST', headers: { cookie }, body: form });
  const uploadJson = await uploadRes.json().catch(() => ({}));
  assert(uploadRes.status === 201, `上传资料期望 201，实际 ${uploadRes.status}：${JSON.stringify(uploadJson).slice(0, 200)}`);
  const uploadedDoc = uploadJson.documents?.[0];
  assert(uploadedDoc?.parseStatus === 'done', `资料解析状态应为 done，实际 ${uploadedDoc?.parseStatus}`);
  const knowledge = await call('GET', `/api/projects/${project.id}/knowledge?q=${encodeURIComponent('主数据标准现状')}`);
  assert(knowledge.items?.length > 0, '知识检索应命中上传的资料');
  assert(
    knowledge.items.some((i: { title: string }) => i.title.includes('数据治理现状')),
    `知识检索结果应包含上传资料，实际：${(knowledge.items ?? []).map((i: { title: string }) => i.title).join('、')}`,
  );
  console.log(`   资料 ${uploadedDoc.id} 解析完成，知识检索 ${knowledge.items.length} 条`);

  step('9. 评估结论 + 证据；对话上下文携带知识并返回成本');
  const createdAssessment = await call('POST', `/api/projects/${project.id}/assessments`, {
    dimension: '数据治理组织',
    score: 3,
    level: 'L3 流程级',
    note: '已设立数据治理委员会，但执行力度不足',
    evidence: [{ kind: 'document', ref: uploadedDoc.id, snippet: '2024 年成立数据治理委员会，由 CIO 牵头' }],
  }, 201);
  const assessment = createdAssessment.assessment;
  assert(assessment.evidence?.length === 1, `评估应附带 1 条证据，实际 ${assessment.evidence?.length}`);
  assert(assessment.status === 'draft', `新建评估应为 draft，实际 ${assessment.status}`);
  const kbChatRes = await fetch(`${BASE}/api/conversations/${conversation.id}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ content: '请结合上传的资料，说明主数据标准现状。', stageKey: 'mobilize' }),
  });
  const kbEvents = await readSse(kbChatRes);
  const kbMeta = kbEvents.find((e) => e.event === 'meta');
  assert(kbMeta && kbMeta.data.knowledge?.length > 0, '对话 meta.knowledge 应包含检索到的知识');
  const kbDone = kbEvents.find((e) => e.event === 'done');
  assert(kbDone, `对话应发送 done 事件，实际事件：${kbEvents.map((e) => e.event).join(',')}`);
  assert(typeof kbDone.data.cost === 'number', `对话 done.cost 应为数值，实际 ${kbDone.data.cost}`);
  console.log(`   评估 ${assessment.id}（${assessment.evidence.length} 条证据）；对话引用知识 ${kbMeta.data.knowledge.length} 条，成本 ¥${kbDone.data.cost}`);

  step('10. 生成交付物 → 无阻塞问题 → 提交评审 → 审批通过');
  const generated = await call('POST', `/api/projects/${project.id}/artifacts`, { title: '数据治理现状与差距', conversationId: conversation.id, stageKey: 'investigate' }, 201);
  const blockIssues = (generated.warnings ?? []).filter((i: { severity: string }) => i.severity === 'block');
  assert(blockIssues.length === 0, `交付物不应有阻塞问题：${JSON.stringify(blockIssues)}`);
  const draft = generated.artifact;
  assert(draft.status === 'draft', `生成交付物应为 draft，实际 ${draft.status}`);
  const submitted = await call('POST', `/api/artifacts/${draft.id}/review`, { action: 'submit' });
  assert(submitted.artifact?.status === 'in_review', `提交评审后应为 in_review，实际 ${submitted.artifact?.status}`);
  const approved = await call('POST', `/api/artifacts/${draft.id}/review`, { action: 'approve', comment: '冒烟：评审通过' });
  assert(approved.artifact?.status === 'approved', `审批后应为 approved，实际 ${approved.artifact?.status}`);
  assert(!!approved.artifact?.reviewerName, '审批记录应包含评审人');
  console.log(`   交付物 ${draft.id}：${(generated.warnings ?? []).length} 个非阻塞问题；评审状态 ${approved.artifact.status}`);

  step('11. 下载 pptx / xlsx（PK 头）');
  for (const format of ['pptx', 'xlsx']) {
    const res = await download(`/api/artifacts/${draft.id}/download?format=${format}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert(bytes.subarray(0, 2).toString('latin1') === 'PK', `${format} 应为 ZIP（PK）格式`);
    console.log(`   ${format} ${bytes.length} 字节`);
  }

  step('12. 阶段门禁：无证据完成 investigate → 422 GATE_FAILED；补证据后 → 200');
  await call('POST', `/api/projects/${project.id}/stages/mobilize/transition`, { action: 'complete', confirm: true });
  await call('POST', `/api/projects/${project.id}/stages/investigate/transition`, { action: 'start' });
  await call('POST', `/api/projects/${project.id}/assessments`, { dimension: '数据架构', score: 2, level: 'L2 单元级', note: '缺少企业级数据架构' }, 201);
  const blocked = await call('POST', `/api/projects/${project.id}/stages/investigate/transition`, { action: 'complete', confirm: true }, 422);
  assert(blocked.error?.code === 'GATE_FAILED', `门禁拦截应为 GATE_FAILED，实际 ${blocked.error?.code}`);
  assert(
    (blocked.error.issues ?? []).some((i: { code: string; severity: string }) => i.code === 'evidence-completeness' && i.severity === 'block'),
    `拦截原因应包含 evidence-completeness，实际 ${JSON.stringify(blocked.error.issues)}`,
  );
  await call('POST', `/api/projects/${project.id}/assessments`, {
    dimension: '数据架构',
    score: 2,
    level: 'L2 单元级',
    note: '缺少企业级数据架构',
    evidence: [{ kind: 'document', ref: uploadedDoc.id, snippet: '尚未制定企业级数据架构蓝图' }],
  }, 201);
  const completed = await call('POST', `/api/projects/${project.id}/stages/investigate/transition`, { action: 'complete', confirm: true });
  assert(completed.stage?.status === 'done', `补证据后应完成阶段，实际 ${completed.stage?.status}`);
  console.log(`   阻塞 ${blocked.error.issues.filter((i: { severity: string }) => i.severity === 'block').length} 项 → 补证据后通过`);

  step('13. 用量与成本');
  const usage = await call('GET', '/api/admin/usage?range=7d');
  const agg = usage.usage ?? {};
  assert((agg.total?.requests ?? 0) >= 2, `7 天内应至少有 2 次调用（本项目两次对话），实际 ${agg.total?.requests}`);
  assert(typeof agg.total?.cost === 'number' && agg.total.cost > 0, `用量成本应 > 0（模型未定价或 mock 时为 0），实际 ${agg.total?.cost}`);
  assert((agg.chatVsEval?.chat ?? 0) >= 2, `对话调用应 ≥2 次，实际 ${agg.chatVsEval?.chat}`);
  assert(Array.isArray(agg.byDay) && agg.byDay.length >= 1, '应按日汇总用量');
  console.log(`   7 天内 ${agg.total.requests} 次调用（对话 ${agg.chatVsEval.chat} / 评测 ${agg.chatVsEval.eval}），成本合计 ¥${agg.total.cost}，${agg.byDay.length} 个有调用的日期`);

  step('14. 运行 1 条评测用例 → EvalRun 落库');
  const evalRes = await fetch(`${BASE}/api/eval/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ skillId: 'maturity-assessment', caseNames: ['信息不足时的评估'] }),
  });
  const evalEvents = await readSse(evalRes);
  const evalDone = evalEvents.find((e) => e.event === 'done');
  assert(!!evalDone, `评测应发送 done 事件，实际事件：${evalEvents.map((e) => e.event).join(',')}`);
  const evalRun = evalDone.data.run;
  assert(evalRun && evalRun.passed + evalRun.failed === 1, `应运行 1 条用例，实际 ${evalRun ? evalRun.passed + evalRun.failed : '无 run'}`);
  const runs = await call('GET', '/api/eval/runs');
  assert(runs.runs?.some((r: { id: string }) => r.id === evalRun.id), '评测记录应出现在 /api/eval/runs');
  console.log(`   EvalRun ${evalRun.id}：通过 ${evalRun.passed}/1，均分 ${evalRun.avgScore}`);

  step('15. 多项目并行：3 个项目同时对话，全部 done 且无 error');
  const parallelNames = ['并行甲', '并行乙', '并行丙'];
  const parallel = await Promise.all(parallelNames.map((n) => call('POST', '/api/projects', { typeId: TYPE_ID, name: `冒烟-${n}-${stamp}`, clientProfile: { client: '并行测试客户' } }, 201)));
  const parallelIds: string[] = parallel.map((p) => p.project.id);
  const parallelChats = await Promise.all(
    parallelIds.map(async (pid) => {
      const list = await call('GET', `/api/projects/${pid}/conversations`);
      const conv = list.conversations.find((c: Record<string, any>) => c.title === '项目总对话') ?? list.conversations[0];
      assert(!!conv, `项目 ${pid} 缺少对话`);
      const evs = await sse(`/api/conversations/${conv.id}/chat`, { content: `请用一句话说明「${parallelNames[parallelIds.indexOf(pid)]}」项目的启动重点。`, stageKey: 'mobilize' });
      return evs.filter((e) => e.event === 'done').length;
    }),
  );
  assert(parallelChats.every((n) => n === 1), `3 路并行对话应各收到 1 个 done，实际 ${parallelChats.join(',')}`);
  console.log(`   3 路并行对话均完成（项目 ${parallelIds.map((id) => id.slice(0, 8)).join(' / ')}）`);

  step('16. 多 Agent 编排：plan → step_done → completed；UsageRecord 新增；暂停 / 恢复 / 取消');
  const orchProject = parallelIds[0];
  const usageBefore = (await call('GET', '/api/admin/usage?range=7d')).usage.total.requests as number;
  const orchEvents = await sse(`/api/projects/${orchProject}/orchestration/runs`, { goal: '梳理项目启动会的准备事项、参与角色与主要风险，并给出行动建议', stageKey: 'mobilize' });
  const planEvent = orchEvents.find((e) => e.event === 'plan');
  assert(Array.isArray(planEvent?.data?.steps) && planEvent.data.steps.length >= 1, `应收到 plan 事件且至少 1 步，实际 ${JSON.stringify(planEvent?.data)?.slice(0, 200)}`);
  assert(orchEvents.some((e) => e.event === 'step_done'), '应收到至少一个 step_done 事件');
  const orchDone = orchEvents.find((e) => e.event === 'done');
  assert(orchDone?.data?.status === 'completed', `编排结束状态应为 completed，实际 ${orchDone?.data?.status}`);
  assert((orchDone.data.summary?.done ?? 0) >= 1, `完成步骤应 ≥ 1，实际 ${JSON.stringify(orchDone.data.summary)}`);
  const orchRun = (await call('GET', `/api/orchestration/runs/${orchDone.data.id}`)).run;
  assert(orchRun.status === 'completed' && orchRun.steps.filter((s: Record<string, any>) => s.status === 'done').length >= 1, '运行详情应为 completed 且含已完成步骤');
  const usageAfter = (await call('GET', '/api/admin/usage?range=7d')).usage.total.requests as number;
  assert(usageAfter > usageBefore, `编排应新增用量记录（${usageBefore} → ${usageAfter}）`);
  console.log(`   计划来源 ${planEvent.data.source}，${planEvent.data.steps.length} 步（完成 ${orchDone.data.summary.done}），用量 ${usageBefore} → ${usageAfter}`);

  // 暂停 / 恢复 / 取消：发起第二个运行，等待进入 running 后暂停
  const runB = sse(`/api/projects/${orchProject}/orchestration/runs`, { goal: '请拆分为三个步骤：回顾启动会目标、识别关键干系人、列出主要风险', stageKey: 'mobilize' });
  const runsList = await call('GET', `/api/projects/${orchProject}/orchestration/runs`);
  const runIdB: string = runsList.runs[0].id;
  assert(runsList.runs[0].status !== 'completed', `第二个运行应仍在进行，实际 ${runsList.runs[0].status}`);
  // 规划为一次 LLM 调用，耗时波动较大（实测 10–60 秒），最多等待 150 秒
  for (let i = 0; i < 300; i++) {
    const status = (await call('GET', `/api/orchestration/runs/${runIdB}`)).run.status;
    if (status === 'running') break;
    if (status === 'completed' || i === 299) throw new Error(`第二个运行未能进入 running（${status}）`);
    await new Promise((r) => setTimeout(r, 500));
  }
  const paused = await call('POST', `/api/orchestration/runs/${runIdB}`, { action: 'pause' });
  assert(paused.run?.status === 'paused', `暂停后应为 paused，实际 ${paused.run?.status}`);
  const resumed = await call('POST', `/api/orchestration/runs/${runIdB}`, { action: 'resume' });
  assert(resumed.run?.status === 'running', `恢复后应为 running，实际 ${resumed.run?.status}`);
  const cancelled = await call('POST', `/api/orchestration/runs/${runIdB}`, { action: 'cancel' });
  assert(cancelled.run?.status === 'cancelled', `取消后应为 cancelled，实际 ${cancelled.run?.status}`);
  const runBEvents = await Promise.race([runB, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('第二个运行的 SSE 未在 60 秒内结束')), 60_000))]);
  const runBDone = runBEvents.find((e) => e.event === 'done');
  assert(runBDone?.data?.status === 'cancelled', `第二个运行的 SSE 应以 cancelled 结束，实际 ${JSON.stringify(runBDone?.data)?.slice(0, 120)}`);
  console.log(`   运行 ${runIdB.slice(0, 8)}：paused → running → cancelled`);

  step('17. 能力市场：未评测发布 422 EVAL_GATE_FAILED → 灰度 50% → 全量 → 同版本重复发布 409 → 回滚');
  const capabilities = (await call('GET', '/api/admin/marketplace/capabilities')).capabilities as Array<Record<string, any>>;
  const unevaluated = capabilities.find((c) => c.kind === 'skill' && !c.latestEval && !c.active && !c.gray);
  assert(!!unevaluated, `应存在一个尚未评测且未发布的 Skill，实际：${capabilities.filter((c) => c.kind === 'skill').map((c) => `${c.capabilityId}(eval=${!!c.latestEval})`).join(', ')}`);
  const gateBlocked = await call('POST', '/api/admin/marketplace/releases', { kind: 'skill', capabilityId: unevaluated.capabilityId, action: 'publish' }, 422);
  assert(gateBlocked.error?.code === 'EVAL_GATE_FAILED', `未评测发布应 422 EVAL_GATE_FAILED，实际 ${gateBlocked.error?.code}`);
  // 已评测（步骤 14）且版本一致的 Skill：灰度 50% → 全量
  const skillId = 'maturity-assessment';
  const existing = ((await call('GET', `/api/admin/marketplace/releases?kind=skill&capabilityId=${skillId}`)).releases ?? []) as Array<Record<string, any>>;
  let gray = existing.find((r) => r.status === 'gray');
  if (!gray) {
    const published = await call('POST', '/api/admin/marketplace/releases', { kind: 'skill', capabilityId: skillId, action: 'gray', grayPercent: 50 }, 201);
    gray = published.release;
  }
  assert(gray.status === 'gray' && gray.grayPercent === 50, `应进入 50% 灰度，实际 ${gray.status}/${gray.grayPercent}`);
  const activated = await call('POST', `/api/admin/marketplace/releases/${gray.id}`, { action: 'activate' });
  assert(activated.release?.status === 'active', `灰度转全量后应为 active，实际 ${activated.release?.status}`);
  const duplicate = await call('POST', '/api/admin/marketplace/releases', { kind: 'skill', capabilityId: skillId, action: 'publish' }, 409);
  assert(duplicate.error?.code === 'RELEASE_EXISTS', `同版本重复发布应 409 RELEASE_EXISTS，实际 ${duplicate.error?.code}`);
  const rolledBack = await call('POST', `/api/admin/marketplace/releases/${gray.id}`, { action: 'rollback' });
  assert(rolledBack.release?.status === 'rolled_back', `回滚后应为 rolled_back，实际 ${rolledBack.release?.status}`);
  assert(rolledBack.restored === null || rolledBack.restored?.status === 'active', '回滚恢复的上一版本应为 active');
  const afterRollback = ((await call('GET', '/api/admin/marketplace/capabilities')).capabilities as Array<Record<string, any>>).find((c) => c.kind === 'skill' && c.capabilityId === skillId);
  assert(afterRollback && (!rolledBack.restored ? afterRollback.active === null : afterRollback.active?.id === rolledBack.restored.id), '回滚后线上版本应回到上一版（无上一版则回退目录内容）');
  console.log(`   ${unevaluated.capabilityId} 门禁拦截；${skillId} gray 50% → active → 回滚${rolledBack.restored ? `（恢复 ${rolledBack.restored.version}）` : '（无上一版，回退目录内容）'}`);

  step('18. 多租户：新租户用户创建项目 → 管理员跨租户可访问 → 其他租户 403 TENANT_MISMATCH → 停用租户 403 TENANT_SUSPENDED');
  const tenantA = (await call('POST', '/api/admin/tenants', { name: `冒烟租户甲-${stamp}` }, 201)).tenant;
  const tenantB = (await call('POST', '/api/admin/tenants', { name: `冒烟租户乙-${stamp}` }, 201)).tenant;
  const userAEmail = `smoke-a-${stamp}@digintel.local`;
  const userBEmail = `smoke-b-${stamp}@digintel.local`;
  await call('POST', `/api/admin/tenants/${tenantA.id}/users`, { email: userAEmail, password: 'smoke123', name: '租户甲用户' }, 201);
  await call('POST', `/api/admin/tenants/${tenantB.id}/users`, { email: userBEmail, password: 'smoke123', name: '租户乙用户' }, 201);
  const cookieA = await login(userAEmail, 'smoke123');
  const cookieB = await login(userBEmail, 'smoke123');
  const projectA = (await call('POST', '/api/projects', { typeId: TYPE_ID, name: `冒烟-租户甲项目-${stamp}`, clientProfile: {} }, 201, cookieA)).project;
  const inTenantA = await call('GET', `/api/projects?tenantId=${tenantA.id}`);
  assert(inTenantA.projects.some((p: Record<string, any>) => p.id === projectA.id), '管理员按租户筛选应包含租户甲项目');
  const inDefault = await call('GET', `/api/projects?tenantId=${tenantB.id}`);
  assert(!inDefault.projects.some((p: Record<string, any>) => p.id === projectA.id), '按租户乙筛选不应包含租户甲项目');
  await call('GET', `/api/projects/${projectA.id}`);
  await call('GET', `/api/projects/${projectA.id}`, undefined, 200, cookieA);
  const crossTenant = await call('GET', `/api/projects/${projectA.id}`, undefined, 403, cookieB);
  assert(crossTenant.error?.code === 'TENANT_MISMATCH', `跨租户访问应 403 TENANT_MISMATCH，实际 ${crossTenant.error?.code}`);
  const crossList = await call('GET', '/api/projects', undefined, 200, cookieB);
  assert(!crossList.projects.some((p: Record<string, any>) => p.id === projectA.id), '租户乙用户的项目列表不应包含租户甲项目');
  await call('PATCH', `/api/admin/tenants/${tenantB.id}`, { status: 'suspended' });
  const suspended = await call('GET', '/api/projects', undefined, 403, cookieB);
  assert(suspended.error?.code === 'TENANT_SUSPENDED', `停用租户的用户应 403 TENANT_SUSPENDED，实际 ${suspended.error?.code}`);
  const tenantList = await call('GET', '/api/admin/tenants');
  const tenantBRow = tenantList.tenants.find((t: Record<string, any>) => t.id === tenantB.id);
  assert(tenantBRow?.status === 'suspended' && tenantBRow.userCount === 1, `租户列表应反映停用状态与用户数，实际 ${JSON.stringify(tenantBRow)?.slice(0, 120)}`);
  console.log(`   租户 ${tenantA.name} 项目 ${projectA.id.slice(0, 8)}：管理员 / 本租户可访问，租户乙 TENANT_MISMATCH，停用后 TENANT_SUSPENDED`);

  step('19. 客户门户：client 成员登录 → 门户项目列表 → 上传资料 → 确认已审批交付物 → 内部接口 403');
  const defaultTenant = tenantList.tenants[0];
  const clientEmail = `smoke-client-${stamp}@digintel.local`;
  await call('POST', `/api/admin/tenants/${defaultTenant.id}/users`, { email: clientEmail, password: 'smoke123', name: '客户对接人' }, 201);
  await call('POST', `/api/projects/${project.id}/members`, { email: clientEmail, role: 'client' }, 201);
  const cookieClient = await login(clientEmail, 'smoke123');
  const clientMe = await call('GET', '/api/auth/me', undefined, 200, cookieClient);
  assert(clientMe.portalOnly === true, '仅 client 角色的用户 portalOnly 应为 true');
  const portalProjects = await call('GET', '/api/portal/projects', undefined, 200, cookieClient);
  assert(portalProjects.projects.some((p: Record<string, any>) => p.id === project.id), '客户门户应列出其参与的项目');
  const portalForm = new FormData();
  portalForm.append('files', new Blob(['# 客户补充资料\n\n冒烟：客户上传的现状说明。'], { type: 'text/markdown' }), '客户补充资料.md');
  const portalUpload = await fetch(`${BASE}/api/portal/projects/${project.id}/documents`, { method: 'POST', headers: { cookie: cookieClient }, body: portalForm });
  const portalUploadJson = await portalUpload.json().catch(() => ({}));
  assert(portalUpload.status === 201, `门户上传资料期望 201，实际 ${portalUpload.status}：${JSON.stringify(portalUploadJson).slice(0, 200)}`);
  const confirmed = await call('POST', `/api/portal/artifacts/${draft.id}/confirm`, {}, 200, cookieClient);
  assert(!!confirmed.artifact?.clientConfirmedAt, '确认交付物应记录 clientConfirmedAt');
  const portalDetail = await call('GET', `/api/portal/projects/${project.id}`, undefined, 200, cookieClient);
  assert(portalDetail.artifacts?.some((a: Record<string, any>) => a.id === draft.id && a.clientConfirmedAt), '门户详情应包含已审批且已确认的交付物');
  const unapprovedDraft = (await call('POST', `/api/projects/${project.id}/artifacts`, { title: '待评审草稿', conversationId: conversation.id, stageKey: 'mobilize' }, 201)).artifact;
  const notApproved = await call('POST', `/api/portal/artifacts/${unapprovedDraft.id}/confirm`, {}, 422, cookieClient);
  assert(notApproved.error?.code === 'NOT_APPROVED', `确认未审批交付物应 422 NOT_APPROVED，实际 ${notApproved.error?.code}`);
  const internalDenied = await call('GET', `/api/projects/${project.id}`, undefined, 403, cookieClient);
  assert(internalDenied.error?.code === 'FORBIDDEN', `客户访问内部接口应 403 FORBIDDEN，实际 ${internalDenied.error?.code}`);
  console.log(`   客户 ${clientEmail}：门户 ${portalProjects.projects.length} 个项目，已确认交付物 ${draft.id.slice(0, 8)}，内部接口 403`);

  step('20. 健康检查 /api/health');
  const health = await fetch(`${BASE}/api/health`);
  assert(health.status === 200, `/api/health 期望 200，实际 ${health.status}`);
  const healthJson = await health.json();
  assert(healthJson.status === 'ok' && healthJson.db === 'up', `/api/health 应返回 ok/up，实际 ${JSON.stringify(healthJson)}`);
  console.log(`   ${JSON.stringify(healthJson)}`);

  console.log(`\n✓ 冒烟通过（${checks} 项断言）`);
}

function step(name: string): void {
  console.log(`\n▶ ${name}`);
}

main().catch((err) => {
  console.error(`\n✗ 冒烟失败（已通过 ${checks} 项断言）：${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
