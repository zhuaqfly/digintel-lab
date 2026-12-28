import { describe, expect, it } from 'vitest';
import { redactText } from './redact';

const on = { redactEnabled: true, redactPatterns: [] as string[] };

describe('redactText', () => {
  it('遮蔽手机号 / 身份证 / 银行卡 / 邮箱，保留首尾便于识别类型', () => {
    const r = redactText('联系人张三 13812345678，身份证 11010119900307123X，卡号 6222 0212 3456 7890 123，邮箱 zhangsan@example.com.cn', on);
    expect(r.text).toBe('联系人张三 138****5678，身份证 110101********123X，卡号 **** **** **** 0123，邮箱 ***@example.com.cn');
    expect(r.count).toBe(4);
  });

  it('连续 16-19 位数字视为银行卡；长数字串中的片段不误判为手机或身份证', () => {
    const r = redactText('订单 1234567890123456789，编号 1381234567800000', on);
    expect(r.text).toBe('订单 **** **** **** 6789，编号 **** **** **** 0000');
    expect(r.count).toBe(2);
  });

  it('额外规则按正则整体替换；关闭时不处理', () => {
    const r = redactText('项目编号 PRJ-2026-0001 与 PRJ-2026-0002', { redactEnabled: true, redactPatterns: ['PRJ-\\d{4}-\\d{4}'] });
    expect(r.text).toBe('项目编号 [已脱敏] 与 [已脱敏]');
    expect(r.count).toBe(2);
    expect(redactText('13812345678', { redactEnabled: false, redactPatterns: ['1\\d+'] })).toEqual({ text: '13812345678', count: 0 });
  });
});
