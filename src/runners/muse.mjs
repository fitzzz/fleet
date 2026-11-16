// muse's launch: the flags every agent gets, and its argv. Moved verbatim from agents.mjs (Astra council plan,
// step 1.4).

// muse, Meta's Muse Code (D71, all measured with muse 1.4.15 unless said). The folder is trusted for this run only
// (its .mcp.json servers start: stated by Fitz, 2026-11-10). Approvals go to a person, with muse's own LLM judge off,
// so a command that leaves its sandbox waits for the lead's swarm approve or deny (D56), as on the other vendors
// (stated by Fitz, 2026-11-11). Its own subagents, workflows, reminder agents and question tool are off: each would
// start agents or wait for a person. The run's env adds MUSE_EXPERIMENTAL_MEMORY=0 (its memory off, D69) and TMPDIR,
// which muse's sandbox lets the shell write, as the agent's own folder, so `swarm return` can deliver.
const MUSE_FLAGS = [
  '--trust-workspace', '--disable-request-user-input',
  '-c', 'run.reminder_roster=[]', '-c', 'run.subagent_delegation_mode="off"', '-c', 'run.workflow_trigger_mode="off"',
];

// muse's part of buildRunnerArgv (see runners/index.mjs).
export function museArgv({ start, resolved, bypass, resumeId, prompt }) {
  return [
    // A resume is `muse resume <id>` with every flag again, and no prompt: muse refuses one there (exit 2), so it is
    // typed once muse is ready (see #typeResumePrompt).
    ...(resumeId ? [start[0], 'resume', resumeId, ...start.slice(1)] : start),
    // The model and effort are -c settings, for this run only: muse saves --model's and --effort's values into the
    // person's ~/.config/muse/settings.json at each start, and never a -c value (D124). The effort is set for the model
    // by name, as the file's own entry for a model in model_reasoning_efforts beats a run's reasoning_effort.
    ...(resolved.model ? ['-c', `model=${JSON.stringify(resolved.model)}`] : []),
    ...(resolved.effort ? ['-c', resolved.model ? `model_reasoning_efforts=${JSON.stringify({ [resolved.model]: resolved.effort })}` : `reasoning_effort=${JSON.stringify(resolved.effort)}`] : []),
    ...(bypass ? ['--yolo'] : ['--approval-mode', 'on-request', '--approval-judge', 'off']),
    ...MUSE_FLAGS,
    ...(resumeId ? [] : [prompt]),
  ];
}
