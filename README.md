# GitHub Repository Intelligence & Open-Source Health Auditor

Zero-proxy, official **`api.github.com`** repository intelligence extractor for engineering due diligence, vendor risk scoring, OSS procurement, and AI developer agents.

Works out of the box **unauthenticated** or with an optional user-supplied `githubToken` for higher rate limits (5,000 req/hr).

## Features

- **Core Repo Telemetry**: Stars, forks, open issues, watchers, primary language, topics, archive status, and push recency.
- **Release & License Intelligence**: Latest release tag/date/URL and SPDX license identifier.
- **Governance & Security Posture**: Checks `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `README.md`, and GitHub Community Health percentage.
- **Bus-Factor Signal**: Analyzes top-contributor commit concentration (`healthy`, `moderate`, `concentrated`).
- **Deterministic `0–100` Repo Health Score (`A–F`)**.

## Input Example

```json
{
  "repos": ["facebook/react", "vercel/next.js"],
  "githubToken": "",
  "concurrency": 3,
  "timeoutMs": 10000
}
```

## Output Example

```json
{
  "repo": "facebook/react",
  "found": true,
  "stars": 234000,
  "forks": 48000,
  "openIssues": 950,
  "licenseSpdx": "MIT",
  "latestRelease": { "tag": "v19.0.0", "publishedAt": "2024-12-05T19:00:00Z" },
  "governance": {
    "hasSecurityPolicy": true,
    "hasContributing": true,
    "hasCodeOfConduct": true
  },
  "busFactor": { "topContributorSharePct": 24.5, "signal": "healthy" },
  "healthScore": 100,
  "grade": "A"
}
```

## Local Smoke Test

```bash
node test/smoke.mjs
```

## License

MIT
