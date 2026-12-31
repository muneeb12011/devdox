# D-6159: Replaced moment and dayjs with luxon

Status: accepted
Source: https://github.com/backstage/backstage/pull/6159

## Problem

_Not stated in this PR._

## Decision

- Replaced moment and dayjs date libraries with luxon.
  <br><sub>the PR description: “Replaced moment and dayjs date libraries with luxon.”</sub>

## Enforced rules

- **Ratchet:** Do not import moment library
  <br>no import of `moment` in `plugins/**`
  <br>Broken 6 times before this PR, 2 times after it. The rest are known and may only shrink.
  <br><sub>Before: `plugins/cost-insights/src/components/ProjectGrowthAlertCard/ProjectGrowthAlertChart.tsx:18` `import moment from 'moment';`</sub>
- **Ratchet:** Do not import dayjs library
  <br>no import of `dayjs` in `plugins/**`
  <br>Broken 12 times before this PR, 3 times after it. The rest are known and may only shrink.
  <br><sub>Before: `plugins/cost-insights/src/components/CostOverviewCard/CostOverviewBreakdownChart.tsx:17` `import dayjs from 'dayjs';`</sub>
- **Ratchet:** Do not depend on moment package
  <br>no dependency on `moment` in `**/package.json`, `**/requirements*.txt`
  <br>Broken 3 times before this PR, 2 times after it. The rest are known and may only shrink.
  <br><sub>Before: `plugins/cost-insights/package.json:46` `"moment": "^2.27.0",`</sub>
- **Ratchet:** Do not depend on dayjs package
  <br>no dependency on `dayjs` in `**/package.json`, `**/requirements*.txt`
  <br>Broken 2 times before this PR, once after it. The rest are known and may only shrink.
  <br><sub>Before: `plugins/cost-insights/package.json:44` `"dayjs": "^1.9.4",`</sub>
- **Proven:** Disallow calling moment.duration().
  <br>no call to `moment.duration()` in `plugins/**`
  <br>Broken 5 times before this PR, never after it.
  <br><sub>Before: `plugins/cost-insights/src/utils/duration.ts:38` `.subtract(moment.duration(duration).add(moment.duration(duration)))`</sub>

<details>
<summary>Data that DevDox reads</summary>

```devdox-decision
{
  "version": 1,
  "id": "D-6159",
  "title": "Replaced moment and dayjs with luxon",
  "status": "accepted",
  "source": "https://github.com/backstage/backstage/pull/6159",
  "base": "8c9002e1274aa4e5688b0388d2a9d7895c65ec63",
  "head": "a61310b1dc7199f26ca3e21f52fe2749fd1ae0fa",
  "guards": [
    {
      "id": "D-6159.1",
      "statement": "Do not import moment library",
      "rule": {
        "kind": "forbid_import",
        "module": "moment",
        "scope": [
          "plugins/**"
        ],
        "except": []
      },
      "verdict": "ratchet",
      "before": 6,
      "after": 2,
      "remaining": {
        "plugins/cloudbuild/src/components/WorkflowRunsTable/WorkflowRunsTable.tsx": 1,
        "plugins/github-actions/src/components/WorkflowRunDetails/WorkflowRunDetails.tsx": 1
      }
    },
    {
      "id": "D-6159.2",
      "statement": "Do not import dayjs library",
      "rule": {
        "kind": "forbid_import",
        "module": "dayjs",
        "scope": [
          "plugins/**"
        ],
        "except": []
      },
      "verdict": "ratchet",
      "before": 12,
      "after": 3,
      "remaining": {
        "plugins/circleci/src/util/time.ts": 3
      }
    },
    {
      "id": "D-6159.3",
      "statement": "Do not depend on moment package",
      "rule": {
        "kind": "forbid_dependency",
        "package": "moment",
        "scope": [
          "**/package.json",
          "**/requirements*.txt"
        ],
        "except": []
      },
      "verdict": "ratchet",
      "before": 3,
      "after": 2,
      "remaining": {
        "plugins/cloudbuild/package.json": 1,
        "plugins/github-actions/package.json": 1
      }
    },
    {
      "id": "D-6159.4",
      "statement": "Do not depend on dayjs package",
      "rule": {
        "kind": "forbid_dependency",
        "package": "dayjs",
        "scope": [
          "**/package.json",
          "**/requirements*.txt"
        ],
        "except": []
      },
      "verdict": "ratchet",
      "before": 2,
      "after": 1,
      "remaining": {
        "plugins/circleci/package.json": 1
      }
    },
    {
      "id": "D-6159.5",
      "statement": "Disallow calling moment.duration().",
      "rule": {
        "kind": "forbid_call",
        "callee": "moment.duration",
        "scope": [
          "plugins/**"
        ],
        "except": []
      },
      "verdict": "proven",
      "before": 5,
      "after": 0,
      "remaining": {}
    }
  ]
}
```

</details>
