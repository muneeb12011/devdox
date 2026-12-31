# D-1738: Moment.js replaced with Dayjs

Status: accepted
Source: https://github.com/jaegertracing/jaeger-ui/pull/1738

## Problem

_Not stated in this PR._

## Decision

- The change removes moment.js and replaces it with dayjs packages.
  <br><sub>the PR description: “I've removed `moment.js` and replaced it with `dayjs` packages”</sub>

## Enforced rules

- **Proven:** Do not depend on the moment library.
  <br>no dependency on `moment` in `**/package.json`, `**/requirements*.txt`
  <br>Broken once before this PR, never after it.
  <br><sub>Before: `packages/jaeger-ui/package.json:74` `"moment": "^2.18.1",`</sub>
- **Proven:** Do not import moment in the codebase.
  <br>no import of `moment` in `packages/**`
  <br>Broken 8 times before this PR, never after it.
  <br><sub>Before: `packages/jaeger-ui/src/api/jaeger.js:16` `import moment from 'moment';`</sub>

<details>
<summary>Data that DevDox reads</summary>

```devdox-decision
{
  "version": 1,
  "id": "D-1738",
  "title": "Moment.js replaced with Dayjs",
  "status": "accepted",
  "source": "https://github.com/jaegertracing/jaeger-ui/pull/1738",
  "base": "d9f5aafea3c362ad27877cbcbfe8432c0a1acf04",
  "head": "492e9aaceeb4c6d290352bc27217f406f584cf86",
  "guards": [
    {
      "id": "D-1738.1",
      "statement": "Do not depend on the moment library.",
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
      "id": "D-1738.2",
      "statement": "Do not import moment in the codebase.",
      "rule": {
        "kind": "forbid_import",
        "module": "moment",
        "scope": [
          "packages/**"
        ],
        "except": []
      },
      "verdict": "proven",
      "before": 8,
      "after": 0,
      "remaining": {}
    }
  ]
}
```

</details>
