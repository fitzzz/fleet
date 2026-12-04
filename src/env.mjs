// swarm is being renamed fleet (D146). Every setting swarm reads from the environment has two names for the whole
// shim period: FLEET_<NAME>, the new one, and SWARM_<NAME>, the one every run started before the rename, every agent
// already running and every person's shell profile still has. The new name wins when both are set, even when it is
// set to the empty string, so a FLEET_ setting can switch off a SWARM_ one (SWARM_NTFY='' turns pushes off).
export const NEW = 'FLEET_';
export const OLD = 'SWARM_';

// The value of one setting by its bare name ('RUN_DIR'), new name first.
export function env(name, from = process.env) {
  return from[`${NEW}${name}`] ?? from[`${OLD}${name}`];
}

// Both names of one setting, for lists of what to clear or keep.
export const bothNames = (name) => [`${NEW}${name}`, `${OLD}${name}`];

// `NAME=value` words for an agent's environment, under both names, so an agent whose terminal swarm or fleet started
// can call either bin/swarm or bin/fleet, from this version or the one before it (which reads only SWARM_).
export const envWords = (pairs) => [...pairs.map(([name, value]) => `${OLD}${name}=${value}`), ...pairs.map(([name, value]) => `${NEW}${name}=${value}`)];

// Sets one setting under both names, for a process this one starts.
export function setBoth(name, value, to = process.env) {
  to[`${NEW}${name}`] = value;
  to[`${OLD}${name}`] = value;
}

// The program name a person typed: fleet or swarm, so messages name the command that was run (D146). Anything else
// (node src/cli.mjs, a test's own path) is swarm, as before the rename.
export function invokedAs(argv1 = process.argv[1] ?? '') {
  const base = argv1.split('/').pop();
  return base === 'fleet' ? 'fleet' : 'swarm';
}
