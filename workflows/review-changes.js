export const meta = {
  name: 'review-changes',
  description: 'Reviews the current git diff with a Claude and a Codex reviewer, then has the other vendor try to refute each finding.',
  whenToUse: 'The user asks for a review of the current changes from more than one vendor.',
  phases: [
    { title: 'Review', detail: 'Each reviewer reads the diff and reports findings' },
    { title: 'Verify', detail: 'The other vendor tries to refute each finding' },
  ],
};

const base = args?.base ?? null;
const showDiff = base ? `git diff ${base}...HEAD` : 'git diff HEAD, plus git status --short for untracked files';
const focus = args?.focus ? `\nThe person asking wants you to focus on: ${args.focus}\n` : '';

const finding = {
  type: 'object',
  required: ['file', 'line', 'severity', 'title', 'evidence'],
  properties: {
    file: { type: 'string' },
    line: { type: 'integer' },
    severity: { enum: ['P1', 'P2', 'P3', 'P4'] },
    title: { type: 'string' },
    evidence: { type: 'string', description: 'What in the code shows this, and the concrete failing case' },
  },
};

const reviewSchema = {
  type: 'object',
  required: ['findings'],
  properties: { findings: { type: 'array', items: finding } },
};

const verifySchema = {
  type: 'object',
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        ...finding,
        required: [...finding.required, 'verdict', 'reason'],
        properties: {
          ...finding.properties,
          verdict: { enum: ['confirmed', 'refuted', 'uncertain'] },
          reason: { type: 'string' },
        },
      },
    },
  },
};

const reviewers = [
  { name: 'claude', profile: args?.claudeProfile ?? 'opus', verifier: 'codex', verifierProfile: args?.codexProfile ?? 'sol' },
  { name: 'codex', profile: args?.codexProfile ?? 'sol', verifier: 'claude', verifierProfile: args?.claudeProfile ?? 'opus' },
];

const reviewPrompt = `Review the current changes in this repository. See them with: ${showDiff}.
${focus}
Report bugs a user would hit: wrong behaviour, data loss, races, security holes, missing error handling that matters. Read the surrounding code before you report anything. Leave out style opinions. Do not edit any file. An empty list is a fine answer when the changes are sound.`;

const verifyPrompt = (reviewer, findings) => `A ${reviewer} reviewer reported the findings below on the current changes in this repository. See the changes with: ${showDiff}.

Try to prove each finding wrong. Read the code it names, trace the path it claims, and look for what would stop the failure. Give each finding a verdict: "confirmed" if you can show the failing case, "refuted" if you can show it cannot happen, "uncertain" if you could do neither. Keep every finding in your answer with its fields unchanged and add verdict and reason. Do not edit any file.

Findings:
${JSON.stringify(findings, null, 2)}`;

const reviews = await pipeline(
  reviewers,
  (r) => agent(reviewPrompt, { label: `review:${r.name}`, phase: 'Review', profile: r.profile, schema: reviewSchema }),
  async (review, r) => {
    if (review.findings.length === 0) return { reviewer: r.name, verifier: r.verifier, findings: [] };
    let verified = null;
    try {
      verified = await agent(verifyPrompt(r.name, review.findings), { label: `verify:${r.name}`, phase: 'Verify', profile: r.verifierProfile, schema: verifySchema });
    } catch (e) {
      log(`verify:${r.name} gave no valid answer: ${e.message}`);
    }
    // A verifier that fell over does not cost the findings: they come through marked unverified.
    const findings = verified?.findings ?? review.findings.map((f) => ({ ...f, verdict: 'unverified', reason: 'the verifier gave no answer' }));
    return { reviewer: r.name, verifier: r.verifier, findings };
  },
);

const missing = reviewers.filter((_, i) => reviews[i] === null).map((r) => r.name);
if (missing.length) log(`no review from: ${missing.join(', ')}`);
return { diff: showDiff, reviews: reviews.filter(Boolean), missing };
