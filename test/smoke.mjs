import assert from 'node:assert/strict';
import { analyzeGithubRepos } from '../src/github.js';

// 1. Path Traversal & Query/Fragment Injection Regression Tests
const traversalResults = await analyzeGithubRepos([
  '../rate_limit',
  'facebook/react?foo=bar#baz',
  'facebook/..',
  'facebook/react/extra',
]);
for (const bad of traversalResults) {
  assert.equal(bad.found, false, `Expected traversal/injection input '${bad.repo}' to be rejected`);
  assert.match(String(bad.error || ''), /Invalid GitHub repository format/, `Expected format rejection for '${bad.repo}'`);
}

// 2. Live Public Repository Smoke Test
const results = await analyzeGithubRepos(['facebook/react']);

assert.equal(results.length, 1, 'Expected 1 repo result');
const react = results[0];
assert.equal(react.found, true, `Expected facebook/react to be found: ${react.error}`);
assert.ok(react.repo === 'facebook/react' || react.repo === 'react/react', `Unexpected full_name: ${react.repo}`);
assert.ok(react.stars > 200000, 'Expected >200k stars for react');
assert.ok(react.forks > 40000, 'Expected >40k forks for facebook/react');
assert.equal(react.licenseSpdx, 'MIT', 'Expected MIT SPDX license');
assert.equal(react.governance.hasSecurityPolicy, true, 'Expected SECURITY.md present');
assert.equal(react.governance.hasContributing, true, 'Expected CONTRIBUTING.md present');
assert.ok(typeof react.healthScore === 'number' && react.healthScore >= 0 && react.healthScore <= 100);
assert.ok(['A', 'B', 'C', 'D', 'F'].includes(react.grade));

console.log('SMOKE_PASS apify-github-repo-intel:', JSON.stringify({
  traversalRejectedCount: traversalResults.length,
  repo: react.repo,
  stars: react.stars,
  forks: react.forks,
  openIssues: react.openIssues,
  licenseSpdx: react.licenseSpdx,
  latestReleaseTag: react.latestRelease?.tag || null,
  hasSecurityPolicy: react.governance.hasSecurityPolicy,
  hasContributing: react.governance.hasContributing,
  busFactorSignal: react.busFactor.signal,
  topContributorSharePct: react.busFactor.topContributorSharePct,
  healthScore: react.healthScore,
  grade: react.grade,
}, null, 2));
