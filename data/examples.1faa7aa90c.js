// "Give your agent a job": the five animated examples and the three prompts under them.
import { largeBuild } from './large-build.f6abef1c70.js';

export const examplesIntro = {
  kicker: 'Examples',
  title: 'Give your agent a job.',
  panelDescription: 'Example workflows',
  chooserDescription: 'Choose a job',
  timelineDescription: 'Build timeline grouped by wave',
  sliderDescription: 'Example build time in minutes',
};

// Each example but the Large build is a picture of `agents` handing work to one agent, which makes one result.
//   agents   name, then what is under it: the reasoning level, or the model and level
//   inputs   what every agent reads, when they all read the same things; `findings` is then what each one found
//   stages   the three headings, and `actions` the words under them
//   notes    the line under the picture: while they work, hand over, combine, and at the end
//   result   the pixel picture of the result (src/scripts/examples/results.mjs)
export const examples = [
  {
    tab: 'Research',
    title: 'Can we move to Postgres without downtime?',
    intro: 'Five models independently plan the move from MySQL. A separate Neon agent checks their evidence, ranks the options and writes one plan.',
    prompt: 'Plan a live MySQL to Postgres migration. Run Fable 5.2, Opus 5.6, Astra 6.3 and Gemini Neon at xhigh, plus Gemini Carbon at high. Have Neon xhigh review, rank and combine their plans.',
    agents: [
      ['Fable 5.2', 'xhigh'],
      ['Opus 5.6', 'xhigh'],
      ['Astra 6.3', 'xhigh'],
      ['Gemini Neon', 'xhigh'],
      ['Gemini Carbon', 'high'],
    ],
    stages: ['Five proposals', 'Neon · xhigh', 'Migration plan'],
    actions: ['Research in parallel', 'Rank and review', 'Combine findings'],
    notes: [
      'Five models weigh the options.',
      'The proposals go to Neon.',
      'Neon checks sources and ranks the options.',
      'One plan covers the switch and rollback.',
    ],
    result: 'plan',
  },
  {
    tab: 'Large build',
    title: largeBuild.request,
    intro: 'Your lead plans the feature. Four agents build it in parallel, then the next two waves combine the changes and test simultaneous edits.',
    prompt: `${largeBuild.request} Plan the work, then split the editor, conflict handling, networking and docs across agents. Integrate, review and fix the changes. Verify that two people can edit the same note without losing text.`,
    timeline: true,
  },
  {
    tab: 'Migration',
    title: 'Replace a date library across an app.',
    intro: 'Each agent updates one set of imports. A separate agent runs the old and new code against the same dates, including time changes.',
    prompt: 'Replace our date library module by module in separate worktrees. Compare both versions across time zones and daylight saving changes. Add tests for any mismatch.',
    agents: [
      ['Calendar', 'Opus 5.6 high'],
      ['Invoices', 'Astra 6.3 high'],
      ['Reminders', 'Neon high'],
      ['Exports', 'Wonder 1.0 high'],
    ],
    stages: ['Four modules', 'Test agent', 'Matching dates'],
    actions: ['Update imports', 'Compare outputs', 'Regression tests'],
    notes: [
      'Each agent updates one module.',
      'The patches go to a test agent.',
      'Both libraries format the same dates.',
      'The tests preserve the old behavior.',
    ],
    result: 'calendar',
  },
  {
    tab: 'Root cause',
    title: 'Why did one order trigger two receipts?',
    intro: 'Each model reads the app logs, queue retries and mail logs for the same order. A test agent replays all three findings together.',
    prompt: 'Find out why one order triggered two receipts. Give Astra 6.3, Neon and Fable 5.2 the same app logs, queue retries and mail logs. Run each at xhigh. Have a test agent combine their findings and reproduce the duplicate with a fake mailer.',
    agents: [
      ['Astra 6.3', 'xhigh'],
      ['Neon', 'xhigh'],
      ['Fable 5.2', 'xhigh'],
    ],
    inputs: ['App logs', 'Queue retries', 'Mail logs'],
    findings: ['One checkout', 'Worker timed out', 'Mail already sent'],
    stages: ['Each model reads all three', 'Test agent', 'Root cause'],
    actions: ['Independent checks', 'Replay timeout', 'Duplicate receipt'],
    notes: [
      'Each model checks all three sources.',
      'Three findings go to the test agent.',
      'The test agent forces a timeout just after delivery.',
      'The queue retries a delivered email and sends it twice.',
    ],
    result: 'letter',
  },
  {
    tab: 'Designs',
    title: 'Which signup flow is easiest on a phone?',
    intro: 'Four agents build from one brief. A single judge tries each design without seeing the author and picks the clearest path to signup.',
    prompt: 'Build four mobile signup flows in separate worktrees. Hide the authors. Have one judge compare taps, typing and error recovery on a phone. Return the best screen and explain the choice.',
    agents: [
      ['Design A', 'Opus 5.6 xhigh'],
      ['Design B', 'Opus 5.6 high'],
      ['Design C', 'Astra 6.3 xhigh'],
      ['Design D', 'Astra 6.3 high'],
    ],
    stages: ['Four screens', 'One judge', 'Chosen screen'],
    actions: ['Same brief', 'Test on mobile', 'With reasons'],
    notes: [
      'Four agents design the signup flow.',
      'The screens go to one judge.',
      'The judge compares typing, taps and errors.',
      'You get the chosen screen and the reasons.',
    ],
    result: 'screen',
  },
];

// The cards under the examples. `drawing` names one in src/drawings/cards.mjs.
export const moreJobs = [
  {
    drawing: 'review',
    title: 'Find the slow commit',
    prompt: 'Use Fleet to time startup across recent commits. Find the first slowdown and show me the line that caused it.',
  },
  {
    drawing: 'design',
    title: 'Catch layout bugs',
    prompt: 'Use Fleet to check each screen on a phone with large text. Send me a screenshot of every clipped button.',
  },
  {
    drawing: 'video',
    title: 'Turn a demo into tickets',
    prompt: 'Use Fleet to split my recording among agents. Turn each bug into a ticket with a timestamp and steps to reproduce it.',
  },
];

// The headings of the first and last column when every agent reads the same things.
export const handoffColumns = { agent: 'Model', finding: 'Finding' };

// The picture in words, for people who cannot see it.
export function describeHandoff({ agents, stages, actions, inputs, findings }) {
  const steps = [agents.map((agent) => agent.join(' ')).join(', '), stages.join(' to '), actions.join('. ')].join('. ');
  if (!inputs) return steps;
  return `${steps} Each reads ${inputs.join(', ')}. Findings in order: ${findings.join(', ')}.`;
}
