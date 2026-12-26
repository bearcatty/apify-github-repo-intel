const DEFAULT_USER_AGENT = 'GitHubRepoIntel/1.0 (+https://github.com/bearcatty/apify-github-repo-intel)';
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

export function parseRepoSlug(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;

  let owner;
  let repo;

  if (/^https?:\/\//i.test(s)) {
    let u;
    try {
      u = new URL(s);
    } catch {
      return null;
    }
    const host = u.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') return null;
    if (u.search || u.hash) return null;
    const parts = u.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    if (parts.length !== 2) return null;
    [owner, repo] = parts;
  } else {
    // Reject query strings, fragments, backslashes, whitespace, or encoded traversal
    if (/[?#\\\s%]/.test(s)) return null;
    const cleaned = s.replace(/^\/+|\/+$/g, '');
    const parts = cleaned.split('/').filter(Boolean);
    if (parts.length !== 2) return null;
    [owner, repo] = parts;
  }

  repo = repo.replace(/\.git$/i, '');

  if (repo === '.' || repo === '..' || owner === '.' || owner === '..') return null;
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) return null;

  return {
    owner,
    repo,
    slug: `${owner}/${repo}`,
    encodedPath: `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
  };
}

async function ghApiFetch(path, { githubToken = '', timeoutMs = 10000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = {
    'User-Agent': DEFAULT_USER_AGENT,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (githubToken && String(githubToken).trim()) {
    headers.Authorization = `Bearer ${String(githubToken).trim()}`;
  }

  try {
    const res = await fetch(`https://api.github.com${path}`, {
      headers,
      signal: controller.signal,
    });
    const rateLimitRemaining = res.headers.get('x-ratelimit-remaining');
    const rateLimitReset = res.headers.get('x-ratelimit-reset');

    if (res.status === 404) {
      return { ok: false, status: 404, data: null, rateLimitRemaining, rateLimitReset };
    }
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errBody = await res.json();
        if (errBody?.message) msg = `${msg}: ${errBody.message}`;
      } catch {
        // ignore JSON parse error
      }
      return { ok: false, status: res.status, data: null, error: msg, rateLimitRemaining, rateLimitReset };
    }
    return { ok: true, status: res.status, data: await res.json(), rateLimitRemaining, rateLimitReset };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function rawFileExists(encodedPath, branch, filePath, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`https://raw.githubusercontent.com/${encodedPath}/${encodeURIComponent(branch)}/${filePath}`, {
      method: 'HEAD',
      headers: { 'User-Agent': DEFAULT_USER_AGENT },
      signal: controller.signal,
    });
    return res.status === 200;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function scoreRepo({
  archived,
  disabled,
  daysSinceLastPush,
  licenseSpdx,
  hasSecurityPolicy,
  hasContributing,
  hasLatestRelease,
  daysSinceLastRelease,
  stars,
  forks,
  topContributorSharePct,
}) {
  let score = 0;
  const signals = [];

  // 1. Active / not archived (15 pts)
  if (archived || disabled) {
    signals.push('ARCHIVED_OR_DISABLED');
  } else {
    score += 15;
  }

  // 2. Push activity recency (25 pts)
  if (daysSinceLastPush != null) {
    if (daysSinceLastPush <= 30) score += 25;
    else if (daysSinceLastPush <= 90) score += 20;
    else if (daysSinceLastPush <= 180) score += 14;
    else if (daysSinceLastPush <= 365) score += 8;
    else {
      score += 2;
      signals.push('STALE_OVER_1_YEAR');
    }
  }

  // 3. License & Governance (25 pts)
  if (licenseSpdx && licenseSpdx !== 'NOASSERTION') {
    score += 10;
  } else {
    signals.push('MISSING_SPDX_LICENSE');
  }
  if (hasSecurityPolicy) {
    score += 8;
  } else {
    signals.push('MISSING_SECURITY_MD');
  }
  if (hasContributing) {
    score += 7;
  } else {
    signals.push('MISSING_CONTRIBUTING_MD');
  }

  // 4. Release discipline (15 pts)
  if (hasLatestRelease) {
    score += 10;
    if (daysSinceLastRelease != null && daysSinceLastRelease <= 365) {
      score += 5;
    }
  } else {
    signals.push('NO_GITHUB_RELEASES');
  }

  // 5. Community traction & bus factor (20 pts)
  if (stars >= 100) score += 6;
  else if (stars >= 10) score += 3;

  if (forks >= 20) score += 4;
  else if (forks >= 5) score += 2;

  let busFactorSignal = 'unknown';
  if (typeof topContributorSharePct === 'number') {
    if (topContributorSharePct < 50) {
      score += 10;
      busFactorSignal = 'healthy';
    } else if (topContributorSharePct < 75) {
      score += 6;
      busFactorSignal = 'moderate';
    } else {
      score += 2;
      busFactorSignal = 'concentrated';
      signals.push('HIGH_BUS_FACTOR_CONCENTRATION');
    }
  } else {
    score += 4;
  }

  const healthScore = Math.max(0, Math.min(100, score));
  let grade = 'F';
  if (!archived && !disabled) {
    if (healthScore >= 85) grade = 'A';
    else if (healthScore >= 70) grade = 'B';
    else if (healthScore >= 55) grade = 'C';
    else if (healthScore >= 40) grade = 'D';
  }

  return { healthScore, grade, busFactorSignal, signals };
}

async function analyzeSingleRepo(rawRepo, opts) {
  const parsed = parseRepoSlug(rawRepo);
  if (!parsed) {
    return {
      repo: String(rawRepo || ''),
      found: false,
      error: 'Invalid GitHub repository format. Expected strict owner/repo slug.',
      fetchedAt: new Date().toISOString(),
    };
  }

  const repoRes = await ghApiFetch(`/repos/${parsed.encodedPath}`, opts);
  if (!repoRes.ok || !repoRes.data) {
    return {
      repo: parsed.slug,
      found: false,
      httpStatus: repoRes.status,
      error: repoRes.error || `Repository '${parsed.slug}' not found`,
      rateLimitRemaining: repoRes.rateLimitRemaining ? Number(repoRes.rateLimitRemaining) : null,
      fetchedAt: new Date().toISOString(),
    };
  }

  const repo = repoRes.data;
  const canonical = parseRepoSlug(repo.full_name) || parsed;
  const defaultBranch = repo.default_branch || 'main';

  const [releaseRes, communityRes, contributorsRes, rootSecurityExists, dotGhSecurityExists] = await Promise.all([
    ghApiFetch(`/repos/${canonical.encodedPath}/releases/latest`, opts),
    ghApiFetch(`/repos/${canonical.encodedPath}/community/profile`, opts),
    ghApiFetch(`/repos/${canonical.encodedPath}/contributors?per_page=10`, opts),
    rawFileExists(canonical.encodedPath, defaultBranch, 'SECURITY.md', opts.timeoutMs),
    rawFileExists(canonical.encodedPath, defaultBranch, '.github/SECURITY.md', opts.timeoutMs),
  ]);

  const now = Date.now();
  const pushedTs = repo.pushed_at ? Date.parse(repo.pushed_at) : NaN;
  const daysSinceLastPush = !Number.isNaN(pushedTs) ? Math.max(0, Math.floor((now - pushedTs) / 86400000)) : null;

  const latestRelease = releaseRes.ok ? releaseRes.data : null;
  const releaseDate = latestRelease?.published_at || latestRelease?.created_at || null;
  const releaseTs = releaseDate ? Date.parse(releaseDate) : NaN;
  const daysSinceLastRelease = !Number.isNaN(releaseTs) ? Math.max(0, Math.floor((now - releaseTs) / 86400000)) : null;

  const community = communityRes.ok ? communityRes.data : null;
  const files = community?.files || {};
  const hasContributing = Boolean(files.contributing);
  const hasCodeOfConduct = Boolean(files.code_of_conduct);
  const hasReadme = Boolean(files.readme);
  const hasSecurityPolicy = Boolean(rootSecurityExists || dotGhSecurityExists);

  let topContributorSharePct = null;
  let topContributors = [];
  if (contributorsRes.ok && Array.isArray(contributorsRes.data) && contributorsRes.data.length > 0) {
    const totalTopCommits = contributorsRes.data.reduce((sum, c) => sum + (c.contributions || 0), 0);
    if (totalTopCommits > 0) {
      topContributorSharePct = Math.round(((contributorsRes.data[0].contributions || 0) / totalTopCommits) * 1000) / 10;
    }
    topContributors = contributorsRes.data.slice(0, 5).map((c) => ({
      login: c.login,
      contributions: c.contributions,
    }));
  }

  const licenseSpdx = repo.license?.spdx_id || null;
  const scoring = scoreRepo({
    archived: Boolean(repo.archived),
    disabled: Boolean(repo.disabled),
    daysSinceLastPush,
    licenseSpdx,
    hasSecurityPolicy,
    hasContributing,
    hasLatestRelease: Boolean(latestRelease),
    daysSinceLastRelease,
    stars: repo.stargazers_count || 0,
    forks: repo.forks_count || 0,
    topContributorSharePct,
  });

  return {
    repo: canonical.slug,
    found: true,
    url: repo.html_url || `https://github.com/${canonical.slug}`,
    description: repo.description || null,
    stars: repo.stargazers_count || 0,
    forks: repo.forks_count || 0,
    openIssues: repo.open_issues_count || 0,
    watchers: repo.subscribers_count ?? repo.watchers_count ?? 0,
    language: repo.language || null,
    topics: Array.isArray(repo.topics) ? repo.topics : [],
    archived: Boolean(repo.archived),
    disabled: Boolean(repo.disabled),
    defaultBranch,
    createdAt: repo.created_at || null,
    updatedAt: repo.updated_at || null,
    pushedAt: repo.pushed_at || null,
    daysSinceLastPush,
    licenseSpdx,
    licenseName: repo.license?.name || null,
    latestRelease: latestRelease
      ? {
          tag: latestRelease.tag_name || null,
          name: latestRelease.name || null,
          publishedAt: releaseDate,
          daysSinceLastRelease,
          url: latestRelease.html_url || null,
        }
      : null,
    governance: {
      communityHealthPct: community?.health_percentage ?? null,
      hasSecurityPolicy,
      hasContributing,
      hasCodeOfConduct,
      hasReadme,
    },
    busFactor: {
      topContributorSharePct,
      signal: scoring.busFactorSignal,
      topContributors,
    },
    healthScore: scoring.healthScore,
    grade: scoring.grade,
    signals: scoring.signals,
    rateLimitRemaining: contributorsRes.rateLimitRemaining
      ? Number(contributorsRes.rateLimitRemaining)
      : repoRes.rateLimitRemaining
        ? Number(repoRes.rateLimitRemaining)
        : null,
    fetchedAt: new Date().toISOString(),
  };
}

export async function analyzeGithubRepos(repos, options = {}) {
  const concurrency = Math.max(1, Math.min(10, options.concurrency ?? 3));
  const timeoutMs = options.timeoutMs ?? 10000;
  const githubToken = options.githubToken || process.env.GITHUB_TOKEN || '';
  const fetchOpts = { githubToken, timeoutMs };

  const results = new Array(repos.length);
  let cursor = 0;

  async function worker() {
    while (cursor < repos.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await analyzeSingleRepo(repos[idx], fetchOpts);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, repos.length) }, () => worker()));
  return results;
}
