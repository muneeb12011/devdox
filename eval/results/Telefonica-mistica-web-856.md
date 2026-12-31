# D-856: feat(utilities): Remove lodash dependency and replace it with custom functions

Status: accepted
Source: https://github.com/Telefonica/mistica-web/pull/856

## Problem

- the build was complaining about `lodash` (which is a cjs library).
  <br><sub>the PR description: “the build was complaining about `lodash` (which is a cjs library).”</sub>

## Decision

- Remove lodash dependency and replace it with custom functions
  <br><sub>the PR title: “Remove lodash dependency and replace it with custom functions”</sub>

## Enforced rules

- **Ratchet:** Do not import lodash in source files
  <br>no import of `lodash` in `src/**`
  <br>Broken 6 times before this PR, 2 times after it. The rest are known and may only shrink.
  <br><sub>Before: `src/button-layout.tsx:7` `import debounce from 'lodash/debounce';`</sub>

<details>
<summary>Data that DevDox reads</summary>

```devdox-decision
{
  "version": 1,
  "id": "D-856",
  "title": "feat(utilities): Remove lodash dependency and replace it with custom functions",
  "status": "accepted",
  "source": "https://github.com/Telefonica/mistica-web/pull/856",
  "base": "f03ca7cbccc196504f16c6b93779d13506a2aaf9",
  "head": "18406da6d1657a838086bcda63e9cfe077d89ffb",
  "guards": [
    {
      "id": "D-856.1",
      "statement": "Do not import lodash in source files",
      "rule": {
        "kind": "forbid_import",
        "module": "lodash",
        "scope": [
          "src/**"
        ],
        "except": []
      },
      "verdict": "ratchet",
      "before": 6,
      "after": 2,
      "remaining": {
        "src/__stories__/inline-story.tsx": 1,
        "src/icons/__stories__/mistica-icons-story.tsx": 1
      }
    }
  ]
}
```

</details>
