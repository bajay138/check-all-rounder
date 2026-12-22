export type CombinationMode = 'union' | 'intersection' | 'weighted';

export type FeatureKey =
  | 'cpu_usage'
  | 'memory_usage'
  | 'latency_ms'
  | 'temperature_c'
  | 'packet_loss'
  | 'throughput_rps';

export interface TelemetryRecord {
  timestamp: string;
  node_id: string;
  cpu_usage: number;
  memory_usage: number;
  latency_ms: number;
  temperature_c: number;
  packet_loss: number;
  throughput_rps: number;
  ground_truth_anomaly: boolean;
  anomaly_type: string | null;
  sensor_id?: string | null;
  sensor_status?: string | null;
  latency_degradation?: boolean | number | string | null;
  latency_trend?: string | number | null;
  frozen_sensor_detected?: boolean | null;
  stuck_duration_seconds?: number | null;
  root_cause_label?: string | null;
}

export interface IsolationForestConfig {
  contamination: number;
  n_estimators: number;
  max_samples: number;
  random_state: number;
  score_threshold: number;
}

export interface ThresholdConfig {
  cpu_max: number;
  memory_max: number;
  latency_max_ms: number;
  temperature_max_c: number;
  packet_loss_max: number;
  throughput_min_rps: number;
  stuck_window: number;
  stuck_epsilon: number;
}

export interface DetectorConfig {
  isolation_forest: IsolationForestConfig;
  thresholds: ThresholdConfig;
  combination_mode: CombinationMode;
  if_weight: number;
  threshold_weight: number;
}

export interface BinaryMetrics {
  precision: number;
  recall: number;
  f1: number;
  tp: number;
  fp: number;
  tn: number;
  fn: number;
}

export interface EvaluationSummary {
  labeled_count: number;
  isolation_forest: BinaryMetrics;
  threshold_detector: BinaryMetrics;
  combined: BinaryMetrics;
}

export interface ScoredRecord {
  index: number;
  record: TelemetryRecord;
  if_score: number;
  if_anomaly: boolean;
  threshold_score: number;
  threshold_anomaly: boolean;
  threshold_rules_triggered: string[];
  combined_score: number;
  combined_anomaly: boolean;
  feature_contributions: Record<FeatureKey, number>;
}

export interface AnomalousSegment {
  start_index: number;
  end_index: number;
  length: number;
  start_timestamp: string;
  end_timestamp: string;
  peak_combined_score: number;
  peak_if_score: number;
  peak_threshold_score: number;
  affected_channels: string[];
  triggered_rules: string[];
}

export interface StageTrace {
  stage: 'Observe' | 'Investigate' | 'Diagnose' | 'Validate' | 'Report';
  stage_number: number;
  started_at: string;
  duration_ms: number;
  summary: string;
  reasoning: string[];
  payload: Record<string, unknown>;
}

export interface FeatureContributionItem {
  feature: FeatureKey;
  contribution: number;
}

export interface PredictiveChannelForecast {
  channel: FeatureKey;
  label: string;
  current_value: number;
  projected_value_6t: number;
  slope_per_tick: number;
  threshold: number;
  ticks_to_breach: number | null;
  risk_score: number;
  status: 'stable' | 'elevated' | 'imminent';
}

export interface PredictiveAnomalySummary {
  horizon_ticks: number;
  overall_risk: number;
  risk_level: 'low' | 'moderate' | 'high';
  next_anomaly_probability: number;
  score_slope: number;
  summary: string;
  channels: PredictiveChannelForecast[];
}

export interface DependencyNode {
  id: string;
  label: string;
  role: 'resource' | 'network' | 'thermal' | 'service' | 'diagnosis';
  score: number;
  health: 'normal' | 'degraded' | 'failing';
  x: number;
  y: number;
}

export interface DependencyEdge {
  source: string;
  target: string;
  weight: number;
  correlation: number;
  lag_ticks: number;
  active: boolean;
  mechanism: string;
}

export interface DependencyGraph {
  root_node_id: string;
  nodes: DependencyNode[];
  edges: DependencyEdge[];
  critical_path: string[];
}

export interface EvidenceCorrelationPair {
  channel_a: FeatureKey;
  channel_b: FeatureKey;
  correlation: number;
  co_anomaly_rate: number;
  strength: 'strong' | 'moderate' | 'weak';
  interpretation: string;
}

export interface EvidenceCorrelationSummary {
  avg_detector_agreement: number;
  corroborated_signals: number;
  top_pairs: EvidenceCorrelationPair[];
  summary: string;
}

export interface IncidentTimelineEvent {
  id: string;
  tick_index: number;
  timestamp: string;
  phase: 'baseline' | 'precursor' | 'onset' | 'peak' | 'recovery' | 'diagnosis';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  detail: string;
  channels: string[];
}

export interface HypothesisCandidate {
  id: string;
  label: string;
  probability: number;
  rank: number;
  status: 'primary' | 'plausible' | 'ruled_out';
  supporting_evidence: string[];
  contradicting_evidence: string[];
}

export interface IntelligenceAnalysis {
  predictive_detection: PredictiveAnomalySummary;
  dependency_graph: DependencyGraph;
  evidence_correlation: EvidenceCorrelationSummary;
  incident_timeline: IncidentTimelineEvent[];
  hypotheses: HypothesisCandidate[];
}

export type DataSourceMode =
  | 'simulated_stream'
  | 'uploaded_dataset'
  | 'scenario_simulation'
  | 'manual_record'
  | 'live_connector';

export interface ServiceHealthItem {
  id: string;
  name: string;
  tier: 'edge' | 'api' | 'compute' | 'database' | 'network' | 'agent';
  status: 'healthy' | 'degraded' | 'impacted';
  impact_score: number;
  summary: string;
  key_metric: string;
}

export interface CorrelatedLogEntry {
  id: string;
  timestamp: string;
  tick_index: number;
  level: 'INFO' | 'WARN' | 'ERROR';
  service: string;
  channel: string;
  message: string;
}

export interface ActiveAlertItem {
  id: string;
  timestamp: string;
  severity: 'critical' | 'warning';
  title: string;
  service: string;
  channel: string;
  observed: string;
  limit: string;
  explanation: string;
}

export interface RecommendationItem {
  id: string;
  category: 'immediate' | 'preventive';
  priority: 'P1' | 'P2' | 'P3';
  title: string;
  service: string;
  rationale: string;
  read_only_command: string;
}

export interface DerivedInfraMetrics {
  cpu_pct: number;
  ram_pct: number;
  network_loss_pct: number;
  network_throughput_rps: number;
  db_query_latency_ms: number;
  db_pool_pct: number;
  api_p95_ms: number;
  api_error_rate_pct: number;
  temp_c: number;
  source_label: 'Derived from telemetry';
}

export interface InvestigationHistoryEntry {
  id: string;
  timestamp: string;
  data_source: DataSourceMode;
  source_label: string;
  root_cause_classification: string;
  severity: 'nominal' | 'medium' | 'high' | 'critical';
  status: 'nominal' | 'warning' | 'critical';
  confidence: number;
  anomaly_count: number;
  window_size: number;
  executive_summary: string;
  affected_services: ServiceHealthItem[];
  top_alerts: ActiveAlertItem[];
  recent_logs: CorrelatedLogEntry[];
  recommendations: RecommendationItem[];
  infra_snapshot: DerivedInfraMetrics;
}

export interface InvestigationReport {
  report_id: string;
  generated_at: string;
  window_size: number;
  anomaly_count: number;
  status: 'nominal' | 'warning' | 'critical';
  root_cause_classification: string;
  severity: 'nominal' | 'medium' | 'high' | 'critical';
  confidence: number;
  validation_status: string;
  agreement_rate: number;
  top_contributing_features: FeatureContributionItem[];
  anomalous_segments: AnomalousSegment[];
  evaluation: EvaluationSummary;
  executive_summary: string;
  recommended_actions: string[];
  stages: StageTrace[];
  intelligence?: IntelligenceAnalysis;
  affected_services?: ServiceHealthItem[];
  correlated_logs?: CorrelatedLogEntry[];
  active_alerts?: ActiveAlertItem[];
  recommendations?: RecommendationItem[];
  infra_metrics?: DerivedInfraMetrics;
  read_only_enforced?: boolean;
}

export interface ScenarioMetadata {
  id: string;
  name: string;
  description: string;
  expected_root_cause: string;
  injected_samples: number;
  expected_min_f1: number;
}

export interface ScenarioEvidence {
  scenario_id: string;
  scenario_name: string;
  executed_at: string;
  expected_root_cause: string;
  diagnosed_root_cause: string;
  validation_status: string;
  passed: boolean;
  pass_criteria: {
    expected_root_cause: string;
    min_combined_f1: number;
    min_segments: number;
  };
  detected_segments: AnomalousSegment[];
  evaluation: EvaluationSummary;
  peak_if_score: number;
  peak_threshold_score: number;
  peak_combined_score: number;
  report: InvestigationReport;
}

export interface LiveTelemetryState {
  scored: ScoredRecord[];
  report: InvestigationReport;
  config: DetectorConfig;
  engine_mode?: string;
  data_source?: DataSourceMode;
  data_source_label?: string;
  read_only?: boolean;
  workspace_id?: string;
  history?: InvestigationHistoryEntry[];
}

export type ConnectorType = 'api_poll' | 'ws_client' | 'mqtt';

export type ConnectorServerType =
  | 'web_server'
  | 'app_server'
  | 'database_server'
  | 'file_server'
  | 'mail_server'
  | 'dns_server'
  | 'ftp_server'
  | 'proxy_server'
  | 'game_server'
  | 'cloud_server'
  | 'dhcp_server'
  | 'print_server';

export type ConnectorConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface ConnectorState {
  mode: ConnectorType | 'idle';
  server_type: ConnectorServerType;
  status: ConnectorConnectionStatus;
  endpoint: string;
  topic: string;
  interval_ms: number;
  default_node_id: string;
  messages_received: number;
  messages_rejected: number;
  last_message_at: string | null;
  last_error: string | null;
  last_payload_preview: string | null;
  ingest_auth_required: boolean;
}


