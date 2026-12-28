export { ConfigLoadError, lifecycleKey, loadRegistry, resolveActivities } from './config-loader/loader.js';
export type * from './config-loader/types.js';
export * from './content/index.js';
export * from './ontology/types.js';
export {
  DEFAULT_NODE_TYPES,
  DEFAULT_RELATION_TYPES,
  DEFAULT_MATURITY_MODELS,
  DEFAULT_RULES,
  parseOntologySchema,
  parseOntologySeed,
  roiProblems,
  emptyGraph,
} from './ontology/schema.js';
export type { ParseResult, OntologySeedFile } from './ontology/schema.js';
export { enabledRuleIds, propertyIssues, relationPairs, validateGraph, validateEngagement, findCycle, edgeKey } from './ontology/validate.js';
export type { ValidateOptions } from './ontology/validate.js';
export {
  indexGraph,
  incoming,
  outgoing,
  nodesOfType,
  mergeGraphs,
  outcomeChains,
  priorityMatrix,
  engagementCoverage,
  valueView,
} from './ontology/graph.js';
export type { GraphIndex, OutcomeChain, PriorityEntry, EngagementCoverage, CoverageItem, ValueView, ValueRow, ValueInitiative, ValueProject, ValueDeliverable, ValueSummary } from './ontology/graph.js';
export { evaluateRoi, summarizeRoi, annualBenefitOf } from './ontology/roi.js';
export type { RoiResult, RoiSummary } from './ontology/roi.js';
