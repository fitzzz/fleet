// Read FLEET_ settings first, even when explicitly set to an empty value.
export const NEW = 'FLEET_';
export const OLD = 'SWARM_';

// The value of one setting by its bare name ('RUN_DIR'), new name first.
export function env(name, from = process.env) {
  return from[`${NEW}${name}`] ?? from[`${OLD}${name}`];
}

// Both names of one setting, for lists of what to clear or keep.
export const bothNames = (name) => [`${NEW}${name}`, `${OLD}${name}`];

// Pass both names to agents because older launchers and host permission rules still read SWARM_ settings.
export const envWords = (pairs) => [...pairs.map(([name, value]) => `${OLD}${name}=${value}`), ...pairs.map(([name, value]) => `${NEW}${name}=${value}`)];

// Sets one setting under both names, for a process this one starts.
export function setBoth(name, value, to = process.env) {
  to[`${NEW}${name}`] = value;
  to[`${OLD}${name}`] = value;
}
