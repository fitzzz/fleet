export const meta = {
  name: 'review-changes',
  description: 'Reviews the current git diff with a Claude reviewer (Fable 5.2 medium) and a Codex reviewer (Astra 6.2 high), then has the other vendor, at medium, try to refute each finding.',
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

// The verifier answers by id; the findings themselves come from the reviewer, so nothing it leaves out is lost.
const verifySchema = {
  type: 'object',
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'verdict', 'reason'],
        properties: {
          id: { type: 'integer' },
          verdict: { enum: ['confirmed', 'refuted', 'uncertain'] },
          reason: { type: 'string' },
        },
      },
    },
  },
};

// Its result is a review a person reads, so the reviewers are the guide's final-review pair (review row, D98): Fable 5.2
// medium and Astra 6.2 high (the review row since the research run of 2026-11-18). Each one's findings are checked by the other vendor at verify's start, medium: Sol 6.2 (the
// built-in sol profile) on the Claude reviewer's, Opus 5.5 (opus) on the Codex reviewer's (D99). args.claudeProfile
// and args.codexProfile still replace a vendor's side, as its reviewer and as the verifier it gives the other.
const side = (profile, reviewer, verifier) => (profile ? { reviewer: { profile }, verifier: { profile } } : { reviewer, verifier });
const claude = side(args?.claudeProfile, { model: 'claude-fable-5-2', effort: 'medium' }, { profile: 'opus' });
const codex = side(args?.codexProfile, { model: 'gpt-6.2-astra', effort: 'high' }, { profile: 'sol' });
const reviewers = [
  { name: 'claude', opts: claude.reviewer, verifier: 'codex', verifierOpts: codex.verifier },
  { name: 'codex', opts: codex.reviewer, verifier: 'claude', verifierOpts: claude.verifier },
];

const reviewPrompt = `Review the current changes in this repository. See them with: ${showDiff}.
${focus}
Report bugs a user would hit: wrong behaviour, data loss, races, security holes, missing error handling that matters. Read the surrounding code before you report anything. Leave out style opinions. You can read files and run commands, but you cannot write. An empty list is a fine answer when the changes are sound.`;

const verifyPrompt = (reviewer, findings) => `A ${reviewer} reviewer reported the findings below on the current changes in this repository. See the changes with: ${showDiff}.

Try to prove each finding wrong. Read the code it names, trace the path it claims, and look for what would stop the failure. Give each finding a verdict: "confirmed" if you can show the failing case, "refuted" if you can show it cannot happen, "uncertain" if you could do neither. Answer with one entry per finding: its id, the verdict and the reason. You can read files and run commands, but you cannot write.

Findings:
${JSON.stringify(findings.map((f, i) => ({ id: i + 1, ...f })), null, 2)}`;

const reviews = await pipeline(
  reviewers,
  // readOnly: the agents work in the person's own checkout, which holds the uncommitted changes under review.
  (r) => agent(reviewPrompt, { label: `review:${r.name}`, phase: 'Review', kind: 'review', ...r.opts, schema: reviewSchema, readOnly: true }),
  async (review, r) => {
    if (review.findings.length === 0) return { reviewer: r.name, verifier: r.verifier, findings: [] };
    let verified = null;
    try {
      verified = await agent(verifyPrompt(r.name, review.findings), { label: `verify:${r.name}`, phase: 'Verify', kind: 'verify', ...r.verifierOpts, schema: verifySchema, readOnly: true });
    } catch (e) {
      log(`verify:${r.name} gave no valid answer: ${e.message}`);
    }
    // Every finding comes through. One the verifier fell over on, or left out of its answer, is marked unverified.
    const answers = new Map();
    for (const v of verified?.findings ?? []) if (!answers.has(v.id)) answers.set(v.id, v);
    const findings = review.findings.map((f, i) => {
      const v = answers.get(i + 1);
      if (v) return { ...f, verdict: v.verdict, reason: v.reason };
      return { ...f, verdict: 'unverified', reason: verified ? 'the verifier left it out of its answer' : 'the verifier gave no answer' };
    });
    return { reviewer: r.name, verifier: r.verifier, findings };
  },
);

const missing = reviewers.filter((_, i) => reviews[i] === null).map((r) => r.name);
if (missing.length) log(`no review from: ${missing.join(', ')}`);
return { diff: showDiff, reviews: reviews.filter(Boolean), missing };
