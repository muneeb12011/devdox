# D-9116: removed lodash imports and dependencies and wrote js equivalents

Status: accepted
Source: https://github.com/ohcnetwork/care_fe/pull/9116

## Problem

- i was unable to check this code on the frontend , coz i am not getting on which route the output displays
  <br><sub>the PR description: “i was unable to check this code on the frontend , coz i am not getting on which route the output displays”</sub>

## Decision

- removed lodash imports and dependencies and wrote js equivalents
  <br><sub>the PR title: “removed lodash imports and dependencies and wrote js equivalents”; commit 7f75a18: “removed lodash imports and dependencies and wrote js equivalents”</sub>

## Enforced rules

- **Proven:** Do not import lodash or lodash-es in source files
  <br>no import of `lodash` in `src/**`
  <br>Broken 3 times before this PR, never after it.
  <br><sub>Before: `src/components/Facility/Investigations/Reports/index.tsx:1` `import _ from "lodash";`</sub>
- **Proven:** Do not import lodash-es in source files
  <br>no import of `lodash-es` in `src/**`
  <br>Broken 12 times before this PR, never after it.
  <br><sub>Before: `src/Utils/Notifications.js:3` `import { camelCase, startCase } from "lodash-es";`</sub>

<details>
<summary>Data that DevDox reads</summary>

```devdox-decision
{
  "version": 1,
  "id": "D-9116",
  "title": "removed lodash imports and dependencies and wrote js equivalents",
  "status": "accepted",
  "source": "https://github.com/ohcnetwork/care_fe/pull/9116",
  "base": "0f58adca7ca32a31bda6d4c0e03f651f3e0da429",
  "head": "b8881902f5eb9354a185a07fb3a77a81f7d872ce",
  "guards": [
    {
      "id": "D-9116.1",
      "statement": "Do not import lodash or lodash-es in source files",
      "rule": {
        "kind": "forbid_import",
        "module": "lodash",
        "scope": [
          "src/**"
        ],
        "except": []
      },
      "verdict": "proven",
      "before": 3,
      "after": 0,
      "remaining": {}
    },
    {
      "id": "D-9116.2",
      "statement": "Do not import lodash-es in source files",
      "rule": {
        "kind": "forbid_import",
        "module": "lodash-es",
        "scope": [
          "src/**"
        ],
        "except": []
      },
      "verdict": "proven",
      "before": 12,
      "after": 0,
      "remaining": {}
    }
  ]
}
```

</details>
