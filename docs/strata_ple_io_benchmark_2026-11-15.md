# Strata n-gram table I/O benchmark — 2026-11-15

## Results

Two fresh engine starts per mode, using the same 81,451-token standard prose
request and seed. Values below are arithmetic means; with two samples these also
equal the medians. Startup is excluded from inference measurements.

| Table mode | Prompt tokens/s | Output tokens/s | First output, seconds |
| --- | ---: | ---: | ---: |
| `direct` | 3,609.6 | 99.5 | 22.76 |
| `mmap` | 2,854.5 | 96.6 | 28.72 |
| `ram` | 2,912.45 | 96.8 | 28.15 |

For this workload, direct SSD reads provided 23.9% higher prompt throughput and
19.1% less time to first output than RAM residency. Output speeds were close;
two samples per mode do not establish a reliable small decode-speed advantage.
Direct mode also avoids locking the whole 28,800,138,432-byte table (26.82 GiB)
into RAM. These results do not establish performance for other prompt lengths,
cache-hit requests or drives.

### Individual runs

| Run | Mode | Prompt tokens/s | Output tokens/s | First output, seconds | Output tokens |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | `direct` | 3,544.7 | 98.3 | 23.163 | 1,763 |
| 2 | `mmap` | 2,850.5 | 98.6 | 28.759 | 1,696 |
| 3 | `ram` | 2,933.3 | 97.6 | 27.960 | 1,412 |
| 4 | `ram` | 2,891.6 | 96.0 | 28.342 | 1,538 |
| 5 | `mmap` | 2,858.5 | 94.6 | 28.687 | 1,394 |
| 6 | `direct` | 3,674.5 | 100.7 | 22.357 | 1,508 |

All responses ended naturally before the 2,048-token cap. Every request reported
81,451 input tokens and `timings.cache_n: 0`, with zero cached tokens in usage.
All six outputs had different text hashes despite the identical prompt and
seed, so decode comparisons include variation in the generated continuation.

## Workload and controls

- Model: `qwen3.8-flash-next-davidau-turbo-brilliance-iq3_s-plain`; model files and
  prepared pack remain physically on `/c`.
- Source request:
  `prosebench/2026-11-13T04-18-28-330Z/responses/baseline.attempt-01.request.json`.
  This is the captured baseline request from the [standard prose benchmark](run_prosebench.md),
  with one system and one user message, no tools and no TinyBrain stages. Its
  original messages were preserved exactly.
- Seed `424242`, temperature `0.6`, top-p `0.95`, thinking disabled, streaming and
  usage enabled, uniform output cap `2048`. The exact same serialized request
  body was sent six times.
- Source runtime configuration:
  `/home/bart/.local/share/strata/install/strata-davidau-iq3_s-plain-ram.json`.
  Temporary copies changed only `--ple-io` across model arguments, plus isolated
  port/log destinations. Context capacity, int8 KV, expert cache, MTP/speculation
  and other model settings were retained.
- Run order: `direct, mmap, ram, ram, mmap, direct`. Each used a fresh native
  `strata serve` instance, with its benchmark request as the first inference.
  Readiness used native events, ready-file identity, telemetry and service
  containment checks; no generation warmup was sent.
- Each model service retained the game's normal 88 GiB memory limit, zero swap,
  96 GiB memlock allowance and private 60 GiB shared-memory filesystem. The small
  benchmark client ran separately under the required 16 GiB/no-swap limit.
- Linux filesystem caches were left intact. Fresh engines guarantee cold KV,
  not cold SSD or page-cache conditions. Reversed order reduces simple order
  bias without establishing fully controlled storage-cache conditions.

The installed `strata bench run` supports fixed suites and cannot accept this
saved request. A temporary standard-library HTTP client therefore supplied the
workload to native serving. It retained raw SSE, native logs, readiness and
containment receipts, request/configuration hashes and complete timing objects.
Prompt and output TPS use Strata's native `prompt_per_second` and
`predicted_per_second`; first output uses the client's monotonic clock. Native
decode speed excludes prompt reading and discarded speculative drafts.

## Evidence and limitations

Artifacts: `tmp/ple-io-benchmark-2026-11-15/`, including `benchmark.py`, `PLAN.txt`,
`manifest.json`, frozen `request.json`, per-run files, `results.json` and
`results.csv`.

Source request SHA-256:
`79be0f8ef21c80b1cdd6c2bb942e7521c9a195661e90ed8a94aaefdca159c759`.
Transmitted request SHA-256:
`67e20bdd9f09b9864b970c26ab445e50f8f24f567b185145d5aa2602c523661a`.
Original runtime configuration SHA-256, unchanged before/after every run:
`de73d42bbaa11acac35e160d7a809b9ba44ab71eed0f5fc65d987ab77d49e236`.

An independent host `/proc` observation during run 4 confirmed `--ple-io ram`
and `VmLck: 28125136 kB`, with process RSS approximately 76.1 GiB. The observation
is retained in `04-ram/process-observation.txt`. Cgroup memory peaks are not
used to compare table residency because previously charged shared file pages
can be resident in a process without being charged to its current service.

Initial GPU inspection found an idle device with only ComfyUI retaining 562 MiB.
Attempted per-run GPU snapshots could not communicate with the driver, and the
runner's process snapshots lacked host visibility. Those files are not valid
per-run GPU-activity evidence; concurrent GPU load was not continuously verified.
The queue was idle at each preflight. Final independent host inspection again
found only ComfyUI retaining 562 MiB and no benchmark units remaining.

Every benchmark-owned service stopped successfully. The game server was not
restarted or modified, no save was loaded, and its managed Strata remains off.
The normal saved configuration still selects `--ple-io ram`; this benchmark
did not switch the player's serving profile.
