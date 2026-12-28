import { describe, expect, it } from 'vitest';

import { ENGAGEMENT_MODELS, JOURNEY_STAGES, compareDomains, engagementLabel, journeyStageOf, journeyStagesOf } from './journey';

describe('journey 坐标', () => {
  it('横轴 = 占位置的四个服务形态，顺序与「我的项目」一致', () => {
    expect(JOURNEY_STAGES.map((j) => j.key)).toEqual(['assessment', 'planning', 'implementation', 'accompany']);
    expect(JOURNEY_STAGES.map((j) => j.label)).toEqual(['评估诊断', '规划设计', '实施落地', '持续运营']);
    expect(ENGAGEMENT_MODELS.filter((m) => m.crossCutting).map((m) => m.key)).toEqual(['training', 'presales']);
    expect(engagementLabel('assessment')).toBe('评估诊断');
    expect(engagementLabel('unknown')).toBe('unknown');
  });

  it('六个交付元阶段各自只落一个旅程阶段，且与旅程阶段声明的 stages 一致', () => {
    const all = JOURNEY_STAGES.flatMap((j) => j.stages);
    expect(all).toHaveLength(6);
    for (const s of all) {
      const owner = JOURNEY_STAGES.filter((j) => j.stages.includes(s));
      expect(owner, s).toHaveLength(1);
      expect(journeyStageOf(s)).toBe(owner[0].key);
    }
    expect(journeyStageOf('nope')).toBeUndefined();
  });

  it('主题排序：sort_order 升序，未定义排最后，再按中文名；两页共用', () => {
    const rows = [
      { id: 'x', name: 'AI 应用', sortOrder: 30 },
      { id: 'y', name: '转型战略', sortOrder: 10 },
      { id: 'z', name: 'A域', sortOrder: undefined },
      { id: 'w', name: 'B域', sortOrder: undefined },
    ];
    expect([...rows].sort(compareDomains).map((r) => r.id)).toEqual(['y', 'x', 'z', 'w']);
  });

  it('元阶段组 → 旅程阶段：去重保序；空数组为全阶段通用；未定义元阶段忽略', () => {
    expect(journeyStagesOf([])).toEqual([]);
    expect(journeyStagesOf(['validate', 'design'])).toEqual(['planning']);
    expect(journeyStagesOf(['investigate', 'operate', 'mobilize'])).toEqual(['assessment', 'accompany']);
    expect(journeyStagesOf(['nope'])).toEqual([]);
  });
});
