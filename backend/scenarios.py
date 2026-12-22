from __future__ import annotations

import math
import random
from datetime import datetime, timedelta, timezone
from typing import Callable, Dict, List

from backend.models import ScenarioMetadata, TelemetryRecord


def generate_nominal_stream(
    count: int = 80,
    seed: int = 42,
    node_id: str = "cluster-node-01",
    start_time: datetime | None = None,
) -> List[TelemetryRecord]:
    rng = random.Random(seed)
    base_time = start_time or datetime.now(timezone.utc) - timedelta(seconds=count * 5)
    records: List[TelemetryRecord] = []
    for i in range(count):
        wave = math.sin(i * 0.22)
        records.append(
            TelemetryRecord(
                timestamp=(base_time + timedelta(seconds=i * 5)).isoformat(),
                node_id=node_id,
                cpu_usage=round(max(8.0, min(72.0, 38.0 + 6.5 * wave + rng.gauss(0, 2.2))), 2),
                memory_usage=round(max(15.0, min(76.0, 49.0 + 3.0 * math.cos(i * 0.14) + rng.gauss(0, 1.4))), 2),
                latency_ms=round(max(8.0, 34.0 + 5.0 * abs(wave) + rng.gauss(0, 2.8)), 2),
                temperature_c=round(46.0 + 2.2 * wave + rng.gauss(0, 0.7), 2),
                packet_loss=round(max(0.0, 0.22 + abs(rng.gauss(0, 0.14))), 3),
                throughput_rps=round(max(260.0, 480.0 + 30.0 * math.cos(i * 0.2) + rng.gauss(0, 14.0)), 2),
                ground_truth_anomaly=False,
                anomaly_type=None,
            )
        )
    return records


def scenario_sudden_spike(seed: int = 101) -> List[TelemetryRecord]:
    records = generate_nominal_stream(72, seed=seed)
    for idx in range(44, 49):
        factor = 1.0 - abs(idx - 46) * 0.14
        r = records[idx]
        records[idx] = r.model_copy(
            update={
                "cpu_usage": round(min(99.5, 92.0 * factor + 6.0), 2),
                "latency_ms": round(240.0 * factor + 30.0, 2),
                "packet_loss": round(6.5 * factor, 2),
                "throughput_rps": round(160.0, 2),
                "ground_truth_anomaly": True,
                "anomaly_type": "sudden_spike",
            }
        )
    return records


def scenario_gradual_drift(seed: int = 202) -> List[TelemetryRecord]:
    records = generate_nominal_stream(72, seed=seed)
    for idx in range(42, 72):
        step = idx - 41
        r = records[idx]
        temp = round(r.temperature_c + step * 1.35, 2)
        mem = round(min(98.0, r.memory_usage + step * 1.45), 2)
        cpu = round(min(95.0, r.cpu_usage + step * 0.9), 2)
        is_anom = step >= 8
        records[idx] = r.model_copy(
            update={
                "temperature_c": temp,
                "memory_usage": mem,
                "cpu_usage": cpu,
                "ground_truth_anomaly": is_anom,
                "anomaly_type": "gradual_drift" if is_anom else None,
            }
        )
    return records


def scenario_sensor_stuck(seed: int = 303) -> List[TelemetryRecord]:
    records = generate_nominal_stream(72, seed=seed)
    frozen_cpu = 41.37
    frozen_temp = 47.82
    for idx in range(38, 60):
        r = records[idx]
        records[idx] = r.model_copy(
            update={
                "cpu_usage": frozen_cpu,
                "temperature_c": frozen_temp,
                "ground_truth_anomaly": idx >= 43,
                "anomaly_type": "sensor_stuck" if idx >= 43 else None,
            }
        )
    return records


def scenario_sustained_latency(seed: int = 404) -> List[TelemetryRecord]:
    records = generate_nominal_stream(72, seed=seed)
    rng = random.Random(seed + 1)
    for idx in range(36, 62):
        r = records[idx]
        records[idx] = r.model_copy(
            update={
                "latency_ms": round(215.0 + rng.uniform(-22.0, 55.0), 2),
                "throughput_rps": round(165.0 + rng.uniform(-20.0, 20.0), 2),
                "ground_truth_anomaly": True,
                "anomaly_type": "sustained_latency_degradation",
            }
        )
    return records


def scenario_correlated_failure(seed: int = 505) -> List[TelemetryRecord]:
    records = generate_nominal_stream(72, seed=seed)
    rng = random.Random(seed + 2)
    for idx in range(40, 58):
        r = records[idx]
        records[idx] = r.model_copy(
            update={
                "cpu_usage": round(91.0 + rng.uniform(0.0, 7.0), 2),
                "memory_usage": round(90.0 + rng.uniform(0.0, 7.0), 2),
                "latency_ms": round(310.0 + rng.uniform(0.0, 80.0), 2),
                "temperature_c": round(84.0 + rng.uniform(0.0, 6.0), 2),
                "packet_loss": round(11.0 + rng.uniform(0.0, 4.0), 2),
                "throughput_rps": round(75.0 + rng.uniform(0.0, 25.0), 2),
                "ground_truth_anomaly": True,
                "anomaly_type": "correlated_multi_channel_failure",
            }
        )
    return records


def scenario_intermittent_dropouts(seed: int = 606) -> List[TelemetryRecord]:
    records = generate_nominal_stream(72, seed=seed)
    dropout_windows = [(28, 31), (40, 43), (52, 55), (63, 66)]
    for start, end in dropout_windows:
        for idx in range(start, end):
            r = records[idx]
            records[idx] = r.model_copy(
                update={
                    "packet_loss": round(18.5 + (idx - start) * 3.2, 2),
                    "throughput_rps": round(58.0, 2),
                    "latency_ms": round(190.0, 2),
                    "ground_truth_anomaly": True,
                    "anomaly_type": "intermittent_dropouts",
                }
            )
    return records


SCENARIO_CATALOG: Dict[str, ScenarioMetadata] = {
    "sudden_spike": ScenarioMetadata(
        id="sudden_spike",
        name="Sudden Spike",
        description="Sharp 5-tick impulse in CPU, latency, and packet loss simulating burst overload.",
        expected_root_cause="sudden_spike",
        injected_samples=72,
        expected_min_f1=0.75,
    ),
    "gradual_drift": ScenarioMetadata(
        id="gradual_drift",
        name="Gradual Drift",
        description="Monotonic upward creep in temperature and memory usage toward saturation.",
        expected_root_cause="gradual_drift",
        injected_samples=72,
        expected_min_f1=0.75,
    ),
    "sensor_stuck": ScenarioMetadata(
        id="sensor_stuck",
        name="Sensor Stuck Value",
        description="CPU and thermal telemetry freeze at exact constants with zero variance.",
        expected_root_cause="sensor_stuck",
        injected_samples=72,
        expected_min_f1=0.75,
    ),
    "sustained_latency": ScenarioMetadata(
        id="sustained_latency",
        name="Sustained Latency Degradation",
        description="Prolonged 26-tick latency elevation and throughput depression with calm CPU.",
        expected_root_cause="sustained_latency_degradation",
        injected_samples=72,
        expected_min_f1=0.80,
    ),
    "correlated_failure": ScenarioMetadata(
        id="correlated_failure",
        name="Correlated Multi-Channel Failure",
        description="Simultaneous multi-channel cascade across CPU, memory, thermal, loss, and throughput.",
        expected_root_cause="correlated_multi_channel_failure",
        injected_samples=72,
        expected_min_f1=0.85,
    ),
    "intermittent_dropouts": ScenarioMetadata(
        id="intermittent_dropouts",
        name="Intermittent Dropouts",
        description="Periodic multi-burst packet-loss spikes paired with throughput collapse.",
        expected_root_cause="intermittent_dropouts",
        injected_samples=72,
        expected_min_f1=0.75,
    ),
}

SCENARIO_BUILDERS: Dict[str, Callable[[], List[TelemetryRecord]]] = {
    "sudden_spike": scenario_sudden_spike,
    "gradual_drift": scenario_gradual_drift,
    "sensor_stuck": scenario_sensor_stuck,
    "sustained_latency": scenario_sustained_latency,
    "correlated_failure": scenario_correlated_failure,
    "intermittent_dropouts": scenario_intermittent_dropouts,
}
