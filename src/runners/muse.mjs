// muse's launch: the flags every agent gets, and its argv. Moved verbatim from agents.mjs (Astra council plan,
// step 1.4).

// muse, Meta's Muse Code (D71, all measured with muse 1.4.15 unless said). The folder is trusted for this run only
// (its .mcp.json servers start: stated by Fitz, 2026-11-10). Approvals go to a person, with muse's own LLM judge off,
// so a command that leaves its sandbox waits for the lead's fleet approve or deny (D56), as on the other vendors
// (stated by Fitz, 2026-11-11). Its own subagents, workflows, reminder agents and question tool are off: each would
// start agents or wait for a person.
// The shell's network (D129, measured with muse 1.4.23 in ~/.local/share/agent-work/swarm-research-rows/muse-asks/):
// muse's default `proxy-only` lets a sandboxed command reach HTTP through its proxy only, so a local database read
// fails with "Connection refused" and the model asks to run it outside the sandbox, which reaches the lead every
// time (13 of 20 asks in run wf_9e7b7b1e68cb). `enabled` gives the shell the network, as Codex agents have it in
// Fitz's own config, and keeps writes outside the folder sandboxed. The narrower permission profile that opens only
// some local ports (`network.local_ports`) would be better, but in 1.4.23 it breaks every shell command ("local-port
// connect shim object is missing from the helper build"), so it is not used.
const MUSE_NETWORK = ['--sandbox-network', 'enabled'];

export function museWorkerEnv(agentDir) {
  return [
    'MUSE_EXPERIMENTAL_MEMORY=0',
    // On Muse Code 1.4.28, these suppress discovery from Claude/Codex and Muse's own user skill roots respectively.
    // Bundled, project and plugin skills still load. Do not change a user's settings or trust just to hide them.
    'MUSE_EXPERIMENTAL_FOREIGN_PERSONAL_CONTEXT_KILL=1',
    'TBH_USER_SKILLS_HOME=/dev/null',
    // Muse's shell sandbox lets it write here, so `fleet return` can deliver.
    `TMPDIR=${agentDir}`,
  ];
}

const MUSE_FLAGS = [
  '--trust-workspace', '--disable-request-user-input',
  '-c', 'run.reminder_roster=[]', '-c', 'run.subagent_delegation_mode="off"', '-c', 'run.workflow_trigger_mode="off"',
];

// muse's part of buildRunnerArgv (see runners/index.mjs).
// sandbox: 'danger-full-access' turns muse's sandbox off for this agent (D129): its commands reach any file and the
// network, and only what muse's classifier sees in a command still asks (measured: a visible write outside the folder
// asked, one inside `python3 -c` did not). muse refuses --permission-profile beside --approval-mode, --approval-judge
// or --sandbox-network, so a profile, if one is ever passed, has to carry those itself.
export function museArgv({ start, resolved, opts = {}, bypass, resumeId, prompt }) {
  return [
    // A resume is `muse resume <id>` with every flag again, and no prompt: muse refuses one there (exit 2), so it is
    // typed once muse is ready (see #typeResumePrompt).
    ...(resumeId ? [start[0], 'resume', resumeId, ...start.slice(1)] : start),
    // The model and effort are -c settings, for this run only: muse saves --model's and --effort's values into the
    // person's ~/.config/muse/settings.json at each start, and never a -c value (D124). The effort is set for the model
    // by name, as the file's own entry for a model in model_reasoning_efforts beats a run's reasoning_effort.
    ...(resolved.model ? ['-c', `model=${JSON.stringify(resolved.model)}`] : []),
    ...(resolved.effort ? ['-c', resolved.model ? `model_reasoning_efforts=${JSON.stringify({ [resolved.model]: resolved.effort })}` : `reasoning_effort=${JSON.stringify(resolved.effort)}`] : []),
    ...(bypass ? ['--yolo'] : ['--approval-mode', 'on-request', '--approval-judge', 'off', ...(opts.sandbox === 'danger-full-access' ? ['--disable-sandbox'] : MUSE_NETWORK)]),
    ...MUSE_FLAGS,
    ...(resumeId ? [] : [prompt]),
  ];
}
