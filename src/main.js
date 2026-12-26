import { Actor } from 'apify';
import { analyzeGithubRepos } from './github.js';

async function safeCharge(eventName, count = 1) {
  try {
    if (typeof Actor.charge === 'function') {
      await Actor.charge({ eventName, count });
    }
  } catch (err) {
    console.log(`[PPE] Skipping charge (${eventName} x${count}) in local/non-PPE runtime: ${err?.message || err}`);
  }
}

await Actor.init();

try {
  const input = (await Actor.getInput()) || {};
  const repos = Array.isArray(input.repos) && input.repos.length > 0
    ? input.repos.slice(0, 200)
    : ['facebook/react'];

  const results = await analyzeGithubRepos(repos, {
    githubToken: input.githubToken || '',
    concurrency: input.concurrency ?? 3,
    timeoutMs: input.timeoutMs ?? 10000,
  });

  const valid = results.filter((r) => r.found && typeof r.healthScore === 'number');
  if (valid.length > 0) {
    await safeCharge('repo_analyzed', valid.length);
  }
  if (results.length > 0) {
    await Actor.pushData(results);
  }
  const summary = {
    analyzed_count: results.length,
    found_count: valid.length,
    average_health_score: valid.length
      ? Math.round((valid.reduce((acc, r) => acc + r.healthScore, 0) / valid.length) * 10) / 10
      : 0,
    repos: results.map((r) => ({
      repo: r.repo,
      stars: r.stars ?? null,
      forks: r.forks ?? null,
      licenseSpdx: r.licenseSpdx ?? null,
      latestReleaseTag: r.latestRelease?.tag ?? null,
      healthScore: r.healthScore ?? null,
      grade: r.grade ?? null,
      busFactor: r.busFactor?.signal ?? null,
    })),
  };

  await Actor.setValue('OUTPUT', summary);
  console.log(`[GitHub-Repo-Intel] Analyzed ${results.length} repositories (avg health score: ${summary.average_health_score}/100).`);
} finally {
  await Actor.exit();
}
