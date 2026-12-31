# D-1021: feat: replace outdated `moment` with `date-fns`

Status: accepted
Source: https://github.com/solana-foundation/explorer/pull/1021

## Problem

- Removes a long-standing UI jump where the relative-time string visibly contracted at bucket boundaries
  <br><sub>the PR description: “Removes a long-standing UI jump where the relative-time string visibly contracted at bucket boundaries”</sub>

## Decision

- replace outdated `moment` with `date-fns`
  <br><sub>the PR title: “replace outdated `moment` with `date-fns`”</sub>

## Consequences

- carves out a `1 second ago` bucket below date-fns' default 5-second floor
  <br><sub>the PR description: “carves out a `1 second ago` bucket below date-fns' default 5-second floor”</sub>

## Enforced rules

- **Proven:** The code must not depend on the moment package
  <br>no dependency on `moment` in `**/package.json`, `**/requirements*.txt`
  <br>Broken once before this PR, never after it.
  <br><sub>Before: `package.json:101` `"moment": "2.29.4",`</sub>
- **Proven:** The code must not depend on the react-moment package
  <br>no dependency on `react-moment` in `**/package.json`, `**/requirements*.txt`
  <br>Broken once before this PR, never after it.
  <br><sub>Before: `package.json:116` `"react-moment": "1.1.3",`</sub>
- **Proven:** react-moment was removed and should not come back.
  <br>no import of `react-moment` in `**`
  <br>Broken 3 times before this PR, never after it.
  <br><sub>Before: `app/components/account/history/TokenInstructionsCard.tsx:13` `import Moment from 'react-moment';`</sub>
- **Proven:** moment was removed and should not come back.
  <br>no import of `moment` in `**`
  <br>Broken 2 times before this PR, never after it.
  <br><sub>Before: `app/components/instruction/mango/AddPerpMarketDetailsCard.tsx:2` `import moment from 'moment';`</sub>

<details>
<summary>Data that DevDox reads</summary>

```devdox-decision
{
  "version": 1,
  "id": "D-1021",
  "title": "feat: replace outdated `moment` with `date-fns`",
  "status": "accepted",
  "source": "https://github.com/solana-foundation/explorer/pull/1021",
  "base": "66a08b28573c0d60067e443acfe331f5d87d6635",
  "head": "1dcfda3df40e8eae6665424d63f7a4ef56580e4f",
  "guards": [
    {
      "id": "D-1021.1",
      "statement": "The code must not depend on the moment package",
      "rule": {
        "kind": "forbid_dependency",
        "package": "moment",
        "scope": [
          "**/package.json",
          "**/requirements*.txt"
        ],
        "except": []
      },
      "verdict": "proven",
      "before": 1,
      "after": 0,
      "remaining": {}
    },
    {
      "id": "D-1021.2",
      "statement": "The code must not depend on the react-moment package",
      "rule": {
        "kind": "forbid_dependency",
        "package": "react-moment",
        "scope": [
          "**/package.json",
          "**/requirements*.txt"
        ],
        "except": []
      },
      "verdict": "proven",
      "before": 1,
      "after": 0,
      "remaining": {}
    },
    {
      "id": "D-1021.3",
      "statement": "react-moment was removed and should not come back.",
      "rule": {
        "kind": "forbid_import",
        "module": "react-moment",
        "scope": [
          "**"
        ],
        "except": []
      },
      "verdict": "proven",
      "before": 3,
      "after": 0,
      "remaining": {}
    },
    {
      "id": "D-1021.4",
      "statement": "moment was removed and should not come back.",
      "rule": {
        "kind": "forbid_import",
        "module": "moment",
        "scope": [
          "**"
        ],
        "except": []
      },
      "verdict": "proven",
      "before": 2,
      "after": 0,
      "remaining": {}
    }
  ]
}
```

</details>
