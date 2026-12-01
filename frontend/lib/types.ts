export type ComponentType =
  | "api_gateway"
  | "llm"
  | "embedding"
  | "vector_db"
  | "retriever"
  | "reranker"
  | "cache"
  | "queue"
  | "tool_executor"
  | "validator"
  | "fallback";

export type FailureReason =
  | "unavailable"
  | "timeout"
  | "rate_limited"
  | "overloaded"
  | "queue_timeout"
  | "malformed_response"
  | "validation_failed"
  | "token_exhausted"
  | "dependency_failure"
  | "circuit_open"
  | "deadline_exceeded"
  | "cache_miss"
  | "configuration_error"
  | "internal_error";

export type InjectionKind =
  | "outage"
  | "latency"
  | "timeout"
  | "rate_limit"
  | "db_unavailable"
  | "malformed"
  | "retrieval_degradation"
  | "token_exhaustion"
  | "dependency_failure"
  | "cascading";

export type NodeStatus =
  | "healthy"
  | "degraded"
  | "failed"
  | "recovering"
  | "isolated";

export interface RetryPolicy {
  max_attempts: number;
  backoff_ms: number;
  backoff_multiplier: number;
  jitter: number;
  budget_ratio: number;
  retry_on: FailureReason[];
}

export interface CircuitBreakerConfig {
  enabled: boolean;
  failure_threshold: number;
  cooldown_ms: number;
  half_open_max_calls: number;
  success_threshold: number;
}

export interface NodeSpec {
  id: string;
  label: string;
  type: ComponentType;
  description: string;
  x: number;
  y: number;
  latency_ms: number;
  latency_sigma: number;
  timeout_ms: number;
  availability: number;
  failure_probability: number;
  concurrency: number;
  queue_limit: number;
  queue_timeout_ms: number;
  retry: RetryPolicy;
  circuit_breaker: CircuitBreakerConfig;
  fallback_id: string | null;
  dependency_mode: "all" | "any";
  failure_domain: string;
  quality: number;
  min_quality: number;
  cache_ttl_ms: number;
  cache_capacity: number;
  cost_per_call: number;
  tokens_per_call: number;
  token_limit: number;
}

export interface EdgeSpec {
  id: string;
  source: string;
  target: string;
}

export interface Architecture {
  id: string;
  name: string;
  description: string;
  nodes: NodeSpec[];
  edges: EdgeSpec[];
  version: number;
  created_at?: string;
  updated_at?: string;
}

export interface ArchitectureListItem {
  id: string;
  name: string;
  description: string;
  version: number;
  node_count: number;
  edge_count: number;
  updated_at: string;
  created_at: string;
  valid: boolean;
  error_count: number;
  warning_count: number;
}

export interface Injection {
  id?: string;
  kind: InjectionKind;
  target: string;
  label?: string;
  severity: number;
  probability: number;
  start_s: number;
  duration_s: number;
  recovery: "step" | "linear";
  recovery_s: number;
  chain: string[];
  stagger_s: number;
}

export interface Scenario {
  name: string;
  description: string;
  seed: number;
  requests: number;
  arrival_rate_rps: number;
  duration_s: number;
  request_timeout_ms: number;
  warmup_requests: number;
  query_working_set: number;
  injections: Injection[];
}

export interface ValidationIssue {
  code: string;
  message: string;
  node_id?: string | null;
  edge_id?: string | null;
}

export interface ValidationReport {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  stats: {
    components?: number;
    connections?: number;
    entry_points?: string[];
    terminals?: string[];
    max_depth?: number;
    critical_path?: string[];
    critical_path_ms?: number;
    components_with_breaker?: number;
    components_with_fallback?: number;
    components_with_retry?: number;
    failure_domains?: string[];
  };
}

export interface NodeSummary {
  id: string;
  label: string;
  type: ComponentType;
  calls: number;
  successes: number;
  failures: number;
  failure_rate: number;
  failure_reasons: Record<string, number>;
  retries: number;
  avg_latency_ms: number;
  p50_latency_ms: number;
  p95_latency_ms: number;
  max_latency_ms: number;
  avg_queue_ms: number;
  busy_ms: number;
  utilization: number;
  breaker_opens: number;
  breaker_state: string;
  fallback_activations: number;
  cache_hits: number;
  originated_failures: number;
  impacted_failures: number;
  cost: number;
  status: NodeStatus;
  status_reason: string;
}

export interface Summary {
  source: "simulation";
  simulated: boolean;
  requests_total: number;
  requests_measured: number;
  succeeded: number;
  failed: number;
  success_rate: number;
  failure_rate: number;
  availability: number;
  latency_p50_ms: number;
  latency_p95_ms: number;
  latency_p99_ms: number;
  latency_avg_ms: number;
  throughput_rps: number;
  goodput_rps: number;
  simulated_window_s: number;
  first_failure_at_s: number | null;
  last_failure_at_s: number | null;
  recovery_time_ms: number | null;
  total_cost: number;
  cost_per_request: number;
  retries: number;
  fallback_activations: number;
  circuit_opens: number;
  degraded_successes: number;
  failed_components: string[];
  error_budget_burn_rate: number | null;
  resilience_score: number;
  resilience_formula: string;
}

export interface TimelineEvent {
  seq: number;
  t: number;
  type: string;
  node_id: string | null;
  request_id: number | null;
  severity: "info" | "warning" | "error" | "success";
  message: string;
  data: Record<string, unknown>;
}

export interface RequestRecord {
  id: number;
  started_at: number;
  completed_at: number;
  success: boolean;
  latency_ms: number;
  quality: number;
  failed_node: string | null;
  failure_reason: FailureReason | null;
  failure_chain: Array<{
    node_id: string;
    reason: string;
    caused_by: string | null;
    origin: boolean;
    t: number;
    detail: string;
  }>;
  retries: number;
  fallback_used: boolean;
  cache_hits: number;
  cost: number;
  warmup: boolean;
}

export interface PropagationEdge {
  source: string;
  target: string;
  count: number;
  reasons: Record<string, number>;
  example_request: number | null;
}

export interface RootCause {
  node_id: string;
  label: string;
  score: number;
  originated_failures: number;
  impacted_failures: number;
  failure_reasons: Record<string, number>;
  injections: string[];
  explanation: string;
}

export interface Recommendation {
  id: string;
  title: string;
  category: string;
  priority: "high" | "medium" | "low";
  evidence: string;
  action: string;
  measured_basis: string;
}

export interface RecoveryEvent {
  t: number;
  kind: string;
  node_id: string | null;
  message: string;
}

export interface TheoreticalReliability {
  label: string;
  reliability: number;
  availability_percent: number;
  method: string;
  assumptions: string[];
  note: string;
}

export interface SimulationResult {
  simulation_id: string;
  architecture_id: string;
  architecture_name: string;
  architecture: Architecture;
  scenario: Scenario;
  status: string;
  summary: Summary;
  nodes: Record<string, NodeSummary>;
  requests?: RequestRecord[];
  timeline?: TimelineEvent[];
  event_count?: number;
  request_count?: number;
  propagation: PropagationEdge[];
  root_causes: RootCause[];
  recommendations: Recommendation[];
  recovery_events: RecoveryEvent[];
  bottlenecks: Array<Record<string, any>>;
  theoretical: TheoreticalReliability;
  limitations: string[];
  wall_time_ms: number;
  created_at: string;
}

export interface SimulationMeta {
  id: string;
  name: string;
  status: "queued" | "running" | "completed" | "failed";
  progress: number;
  architecture_id: string | null;
  architecture_name: string;
  error: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface SimulationListItem extends SimulationMeta {
  seed: number | null;
  summary: Summary | null;
  failed_components: string[];
}

export interface SimulationDetail {
  simulation: SimulationMeta;
  result: SimulationResult | null;
}

export interface EventPage {
  items: TimelineEvent[];
  total: number;
  limit: number;
  offset: number;
  status: string;
}

export interface RequestPage {
  items: RequestRecord[];
  total: number;
  limit: number;
  offset: number;
  status: string;
}

export interface Overview {
  data_source: "simulation";
  simulated: boolean;
  generated_at: string;
  totals: {
    simulations: number;
    architectures: number;
    active_experiments: number;
    resilience_score: number | null;
    recovery_success_rate: number | null;
    failed_components: number;
    requests_simulated: number;
    failures_observed: number;
  };
  failed_component_details: Array<{
    id: string;
    label: string;
    status: NodeStatus;
    simulation_id: string;
  }>;
  system_health: Array<{
    node_id: string;
    label: string;
    healthy: number;
    degraded: number;
    failed: number;
    recovering: number;
    isolated: number;
    observed_in: number;
  }>;
  hotspots: Array<{
    node_id: string;
    label: string;
    originated_failures: number;
    impacted_failures: number;
    simulations: number;
  }>;
  activity: Array<{ date: string; simulations: number; success_rate: number }>;
  recent: Array<{
    id: string;
    name: string;
    architecture_name: string;
    created_at: string;
    seed: number;
    success_rate: number | null;
    resilience_score: number | null;
    p95_latency_ms: number | null;
    recovery_time_ms: number | null;
    failed_components: string[];
    status: string;
  }>;
  methodology: Record<string, string>;
}

export interface ComparisonSide {
  summary: Summary;
  nodes: Record<string, NodeSummary>;
  root_causes: RootCause[];
  recovery_events: RecoveryEvent[];
  recommendations: Recommendation[];
  theoretical: TheoreticalReliability;
  propagation: PropagationEdge[];
  architecture: Architecture;
  bottlenecks: Array<Record<string, any>>;
  limitations: string[];
}

export interface ComparisonListItem {
  id: string;
  name: string;
  created_at: string;
  scenario: Scenario;
  winner: "a" | "b" | "tie" | null;
  verdict: string | null;
}

export interface ComparisonResult {
  id: string;
  name: string;
  scenario: Scenario;
  architecture_a: Architecture;
  architecture_b: Architecture;
  a: ComparisonSide;
  b: ComparisonSide;
  deltas: Record<string, number | null>;
  winner: "a" | "b" | "tie";
  verdict: string;
  notes: string[];
  created_at: string;
}

export interface ExampleBundle {
  key: string;
  name: string;
  description: string;
  tags: string[];
  expected: string;
  architecture: Architecture;
  scenario: Scenario;
}

export interface ExamplesResponse {
  scenarios: ExampleBundle[];
  comparison: {
    scenario: Scenario;
    architectures: { a: Architecture; b: Architecture };
  };
  note: string;
}

export interface ReportDocument {
  report_version: string;
  data_source: "simulation";
  simulated: boolean;
  generated_at: string;
  simulation_id: string;
  experiment: Record<string, any>;
  architecture: Architecture & {
    critical_flow: string;
    fallback_routes: Array<{ from: string; to: string }>;
  };
  injections: Injection[];
  summary: Summary;
  components: Record<string, NodeSummary>;
  propagation: PropagationEdge[];
  root_causes: RootCause[];
  recovery_events: RecoveryEvent[];
  recommendations: Recommendation[];
  bottlenecks: Array<Record<string, any>>;
  theoretical: TheoreticalReliability;
  limitations: string[];
  wall_time_ms: number;
  reproducibility: {
    seed: number;
    config_sha256: string;
    engine: string;
    command: string;
  };
  requests: RequestRecord[];
  timeline: TimelineEvent[];
}

export interface ReportListItem {
  id: string;
  simulation_id: string;
  name: string;
  architecture_name: string;
  created_at: string;
  seed: number;
  success_rate: number | null;
  resilience_score: number | null;
  recovery_time_ms: number | null;
  failed_components: string[];
  downloads: { json: string; markdown: string };
}
