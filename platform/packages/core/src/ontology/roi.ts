// ROI 量化：年净收益 = Σ(年度收益 × 归因 × 概率) − 年运营成本；NPV / IRR / 回收期 / 年度 ROI
// 公式来源：docs/ONTOLOGY_PILOT_HBJT.md §7
import type { RoiModel, RoiBenefit } from './types.js';

export interface RoiResult {
  /** 年度毛收益（归因与概率折算后，万元） */
  annualBenefit: number;
  annualCost: number;
  /** 年净收益（万元） */
  annualNet: number;
  investment: number;
  horizonYears: number;
  discountRate: number;
  /** 净现值（万元，含期初投入） */
  npv: number;
  /** 内部收益率；不存在时为 null */
  irr: number | null;
  /** 静态回收期（年，含期初投入；期初即回收为 0），年限内未回收为 null */
  paybackYear: number | null;
  /** 各年累计净现金流（下标 0 为第 1 年末） */
  cumulative: number[];
  /** 各年投入产出比：当年净收益 /（期初投入 + 截至当年累计运营成本） */
  roi: number[];
  /** 各年净现金流（含期初 −investment） */
  cashflows: number[];
}

const round = (v: number): number => Math.round(v * 100) / 100;

function benefitValue(b: RoiBenefit): number {
  return b.annual * b.attribution * (b.probability ?? 1);
}

export function annualBenefitOf(roi: Pick<RoiModel, 'benefits'>): number {
  return roi.benefits.reduce((s, b) => s + benefitValue(b), 0);
}

function npvAt(rate: number, cashflows: number[]): number {
  return cashflows.reduce((s, c, t) => s + c / Math.pow(1 + rate, t), 0);
}

/** 二分法求 IRR：常规现金流下 NPV 随折现率单调递减 */
function solveIrr(cashflows: number[]): number | null {
  let lo = -0.9;
  let hi = 10;
  const fLo = npvAt(lo, cashflows);
  const fHi = npvAt(hi, cashflows);
  if (fLo < 0 || fHi > 0) return null;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    const f = npvAt(mid, cashflows);
    if (Math.abs(f) < 1e-7) return mid;
    if (f > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function evaluateRoi(roi: RoiModel): RoiResult {
  const horizon = Math.max(1, Math.floor(roi.horizonYears));
  const annualBenefit = round(annualBenefitOf(roi));
  const annualNet = round(annualBenefit - roi.annualCost);
  const cashflows = [-roi.investment, ...Array.from({ length: horizon }, () => annualNet)];
  const rate = roi.discountRate ?? 0;
  const cumulative: number[] = [];
  const roiByYear: number[] = [];
  let running = -roi.investment;
  for (let t = 1; t <= horizon; t++) {
    running += annualNet;
    cumulative.push(round(running));
    const invested = roi.investment + roi.annualCost * t;
    roiByYear.push(invested > 0 ? round(annualBenefit / invested) : 0);
  }
  let paybackYear: number | null = null;
  if (annualNet > 0) {
    let acc = -roi.investment;
    for (let t = 1; t <= horizon; t++) {
      const next = acc + annualNet;
      if (next >= 0) {
        paybackYear = round(t - 1 + (next >= 0 ? -acc / annualNet : 0));
        break;
      }
      acc = next;
    }
  }
  const irr = annualNet > 0 ? solveIrr(cashflows) : null;
  return {
    annualBenefit,
    annualCost: roi.annualCost,
    annualNet,
    investment: roi.investment,
    horizonYears: horizon,
    discountRate: rate,
    npv: round(npvAt(rate, cashflows)),
    irr: irr === null ? null : Math.round(irr * 1000) / 1000,
    paybackYear,
    cumulative,
    roi: roiByYear,
    cashflows,
  };
}

export interface RoiSummary {
  count: number;
  investment: number;
  annualBenefit: number;
  annualNet: number;
  npv: number;
  /** 组合层面 IRR（按合并现金流求解），不存在时为 null */
  irr: number | null;
  /** 组合层面静态回收期（年），未回收为 null */
  paybackYear: number | null;
}

/** 举措组合汇总：口径一致（年限取最大年限，各举措按自身年限计入，未覆盖年份不计收益） */
export function summarizeRoi(items: { roi: RoiModel }[]): RoiSummary {
  const results = items.map((i) => evaluateRoi(i.roi));
  const horizon = results.reduce((m, r) => Math.max(m, r.horizonYears), 0);
  const totalInvestment = results.reduce((s, r) => s + r.investment, 0);
  const yearlyNet = (t: number): number => results.reduce((s, r) => s + (t <= r.horizonYears ? r.annualNet : 0), 0);
  let paybackYear: number | null = totalInvestment === 0 ? 0 : null;
  let running = -totalInvestment;
  for (let t = 1; t <= horizon && paybackYear === null; t++) {
    const before = running;
    running += yearlyNet(t);
    if (running >= 0 && before < 0) paybackYear = round(t - 1 + -before / (running - before));
  }
  const totalNet = results.reduce((s, r) => s + r.annualNet, 0);
  const cashflows = [-totalInvestment, ...Array.from({ length: horizon }, (_, i) => yearlyNet(i + 1))];
  const irr = totalNet > 0 ? solveIrr(cashflows) : null;
  return {
    count: results.length,
    investment: round(totalInvestment),
    annualBenefit: round(results.reduce((s, r) => s + r.annualBenefit, 0)),
    annualNet: round(totalNet),
    npv: round(results.reduce((s, r) => s + r.npv, 0)),
    irr: irr === null ? null : Math.round(irr * 1000) / 1000,
    paybackYear,
  };
}
