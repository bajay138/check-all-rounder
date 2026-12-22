# StrataWatch Scenario Verification Evidence

Generated: 2026-12-22T03:48:29.069Z

| Scenario | Expected Cause | Diagnosed Cause | Precision | Recall | F1 | Peak IF | Peak Thresh | Status |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Sudden Spike | `sudden_spike` | `sudden_spike` | 1.000 | 1.000 | 1.000 | 0.960 | 1.000 | **PASS** |
| Gradual Drift | `gradual_drift` | `gradual_drift` | 0.885 | 1.000 | 0.939 | 0.960 | 0.978 | **PASS** |
| Sensor Stuck Value | `sensor_stuck` | `sensor_stuck` | 1.000 | 1.000 | 1.000 | 0.860 | 1.000 | **PASS** |
| Sustained Latency Degradation | `sustained_latency_degradation` | `sustained_latency_degradation` | 1.000 | 1.000 | 1.000 | 0.960 | 0.735 | **PASS** |
| Correlated Multi-Channel Failure | `correlated_multi_channel_failure` | `correlated_multi_channel_failure` | 1.000 | 1.000 | 1.000 | 0.960 | 1.000 | **PASS** |
| Intermittent Dropouts | `intermittent_dropouts` | `intermittent_dropouts` | 1.000 | 1.000 | 1.000 | 0.960 | 1.000 | **PASS** |

## Sudden Spike (`sudden_spike`)
- **Result**: PASS
- **Validation**: confirmed
- **Segments Detected**: 1
- **Executive Summary**: Analyzed 72 telemetry samples. Detected 5 anomalous points across 1 contiguous segment(s). Primary diagnosis: sudden_spike (severity: high, confidence: 99%, validation: confirmed). Issues found: latency_ms>145, packet_loss>3.5, throughput_rps<220, cpu_usage>82.

## Gradual Drift (`gradual_drift`)
- **Result**: PASS
- **Validation**: confirmed
- **Segments Detected**: 1
- **Executive Summary**: Analyzed 72 telemetry samples. Detected 26 anomalous points across 1 contiguous segment(s). Primary diagnosis: gradual_drift (severity: medium, confidence: 87%, validation: confirmed). Issues found: coupled_drift:temp_mem, temperature_c>74, memory_usage>84.

## Sensor Stuck Value (`sensor_stuck`)
- **Result**: PASS
- **Validation**: confirmed
- **Segments Detected**: 1
- **Executive Summary**: Analyzed 72 telemetry samples. Detected 17 anomalous points across 1 contiguous segment(s). Primary diagnosis: sensor_stuck (severity: high, confidence: 99%, validation: confirmed). Issues found: sensor_stuck:cpu_usage, sensor_stuck:temperature_c.

## Sustained Latency Degradation (`sustained_latency`)
- **Result**: PASS
- **Validation**: confirmed
- **Segments Detected**: 1
- **Executive Summary**: Analyzed 72 telemetry samples. Detected 26 anomalous points across 1 contiguous segment(s). Primary diagnosis: sustained_latency_degradation (severity: high, confidence: 99%, validation: confirmed). Issues found: latency_ms>145, throughput_rps<220.

## Correlated Multi-Channel Failure (`correlated_failure`)
- **Result**: PASS
- **Validation**: confirmed
- **Segments Detected**: 1
- **Executive Summary**: Analyzed 72 telemetry samples. Detected 18 anomalous points across 1 contiguous segment(s). Primary diagnosis: correlated_multi_channel_failure (severity: critical, confidence: 99%, validation: confirmed). Issues found: cpu_usage>82, memory_usage>84, latency_ms>145, temperature_c>74.

## Intermittent Dropouts (`intermittent_dropouts`)
- **Result**: PASS
- **Validation**: confirmed
- **Segments Detected**: 4
- **Executive Summary**: Analyzed 72 telemetry samples. Detected 12 anomalous points across 4 contiguous segment(s). Primary diagnosis: intermittent_dropouts (severity: high, confidence: 99%, validation: confirmed). Issues found: latency_ms>145, packet_loss>3.5, throughput_rps<220.
