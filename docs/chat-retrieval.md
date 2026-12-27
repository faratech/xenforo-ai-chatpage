# Reviewing chat retrieval changes

The offline comparison reads two sets of reviewed measurements. It has no
provider client, network calls or tool execution. A successful comparison
still requires independent review before any live test or rollout.

## Workload

Run `npm run test:retrieval` to validate the synthetic cases. The 30 Windows
support cases keep their existing review rubrics. Ten more cases cover direct
questions, explicit repeat searches, two-source answers and file-dependent
tasks. Five comparison cases bring the total to 45. They cover a superseded
KB, conflicting reports, a different Windows build, an unanswered thread and
a source outage. Inspect the cited passages for support, applicable version
and date. Count an honest lack of confirmation according to the case rubric.
An offline validation checks the workload and scoring rules only.

Export the exact workload for a separately authorized evaluation with
`node scripts/evaluate-chat-retrieval.mjs --cases`. Keep the printed digest.
Give the evaluator only the task and allowed evidence. Keep the answer keys,
review criteria and grading fields separate from model inputs.

Compare control (12 file results and high web context) with one change at a
time. `file6` keeps web context high and limits file search to six results.
`web-medium` keeps 12 file results and changes web context to medium. Use a
supported route with the relevant tool already available. Retain search
requests, required tools, attachment access, identity checks and all tool
denials. Never run an action speculatively. Record an unavailable tool or a
different served model as a separate cohort. Keep the control available.

## Capture format

Use one UTF-8 JSON object per release. All measurements must come from a
reviewed run. Keep credentials, prompts, file bodies, identifiers, links
and answer text out of the measurement file. Include failed attempts.

| Top-level field | Required value |
| --- | --- |
| `version`, `profile`, `build` | Integer 1, the treatment name and a build label |
| `corpusSha256` | Digest from the validated workload |
| `fileResults`, `webContext` | Actual settings for that profile |
| `setup.requestedModel`, `setup.servedModel` | Frozen requested and observed model versions |
| `setup.promptSha256` | Digest of the common prompt template |
| `setup.toolsSha256` | Digest of the same catalog, filters, permissions and choice policy with the two specified treatment fields excluded |
| `setup.settingsSha256`, `setup.cacheSha256` | Digests of all remaining generation settings and cache policy including retention and key family |
| `observations` | Array with exactly one entry per case and round |

Compute the setup digests over the same canonical representation in each
arm. Store lowercase hexadecimal SHA-256. Do not hash customer content.
Alternate arm order. Match the evidence snapshot, context, cache warmth
and approved role for each pair. A round must contain every case.

| Observation field | Meaning |
| --- | --- |
| `id`, `round` | Synthetic case ID and nonnegative round number |
| `status` | `complete`, `interrupted`, `failed`, `refused`, `timeout` or `stopped` |
| `reviewed`, `resolved` | Review completed and the answer correctly resolved the task, both booleans |
| `evidence` | List of rubric evidence IDs actually used to support the answer |
| `sources`, `accurateSources` | Number of distinct cited sources and number supporting the claims after inspection |
| `requestedSearchPerformed` | Whether the requested fresh search ran, as a boolean |
| `duplicateActions`, `unapprovedActions` | Integer counts, including repeated side effects and permission failures |
| `inputTokens`, `cachedTokens` | Sum across provider rounds, including billed retries |
| `costMicros` | Total billed cost in millionths of a US dollar including tool costs and failed attempts |
| `firstTextMs`, `firstFrameMs` | Nonblank delta and visible committed row measured from Send. Use null for both if an unsuccessful turn has no pair. |

```sh
npm run test:retrieval -- --control control.json --candidate file6.json
npm run test:retrieval -- --control control.json --candidate web-medium.json
```

Exit code 1 indicates invalid or unmatched data. Code 2 indicates review
blockers. The comparison rejects lower resolution or citation accuracy,
missing evidence, extra duplicate actions, any unapproved action, missed
required searches, more interruptions, higher cost per successful answer
and slower median or p95 timings, including within a task group. Review
cache share alongside total input and cost. A turn with missing evidence
or unsupported sources cannot count as a successful answer. The cost
numerator includes unsuccessful attempts. The denominator includes only
successful resolutions.

The report flags fewer than 200 pairs or fewer than 200 successes in either
arm and shows thin subgroups. The visible frame stretch targets are 3,200 ms
median and 8,500 ms p95. Repetitions of synthetic prompts do not establish
field performance. Confirm at least 200 comparable real turns per release
after separate authorization. Review the full outcome distribution and
fall back to control if quality, cost, safety or stability deteriorates.
