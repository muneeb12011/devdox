# D-366: feat!: replace axios with native fetch

Status: accepted
Source: https://github.com/openfga/js-sdk/pull/366

## Problem

_Not stated in this PR._

## Decision

- replace axios with native fetch
  <br><sub>the PR title: “feat!: replace axios with native fetch”</sub>

## Alternatives considered

- replace axios with native fetch for cross-platform support
  <br><sub>commit f091454: “feat!: replace axios with native fetch for cross-platform support”</sub>

## Consequences

- BREAKING CHANGE: The `$response` property type changes from `AxiosResponse<T>` to `FgaResponse<T>`
  <br><sub>the PR description: “BREAKING CHANGE: The `$response` property type changes from `AxiosResponse<T>` to `FgaResponse<T>`.”</sub>

## Enforced rules

- **Proven:** axios was removed and should not come back.
  <br>no import of `axios` in `**`
  <br>Broken 6 times before this PR, never after it.
  <br><sub>Before: `api.ts:14` `import globalAxios, { AxiosInstance } from "axios";`</sub>

<details>
<summary>Data that DevDox reads</summary>

```devdox-decision
{
  "version": 1,
  "id": "D-366",
  "title": " feat!: replace axios with native fetch",
  "status": "accepted",
  "source": "https://github.com/openfga/js-sdk/pull/366",
  "base": "5fb550d1de2ada79a1e93ca723febdd53238cf32",
  "head": "7041b2d752b31f6c26a5ca6b0ba2fe465a16e293",
  "guards": [
    {
      "id": "D-366.1",
      "statement": "axios was removed and should not come back.",
      "rule": {
        "kind": "forbid_import",
        "module": "axios",
        "scope": [
          "**"
        ],
        "except": []
      },
      "verdict": "proven",
      "before": 6,
      "after": 0,
      "remaining": {}
    }
  ]
}
```

</details>
