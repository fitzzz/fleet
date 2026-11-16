export const meta = { name: "replay-cutoff", description: 'a test workflow', phases: [{ title: 'One' }, { title: 'Two' }] };

const first = await agent("SCENARIO<<[{\"status\":\"idle\"},{\"sleep\":30},{\"status\":\"working\"},{\"return\":\"first\"},{\"status\":\"done\"},{\"status\":\"idle\"}]>>", { label: 'first' });
const cut = agent("SCENARIO<<[{\"status\":\"idle\"},{\"sleep\":30},{\"status\":\"working\"},{\"waitFile\":\"gate\"},{\"return\":\"cut\"},{\"status\":\"done\"},{\"status\":\"idle\"}]>>", { label: 'cut' });
const later = await agent("SCENARIO<<[{\"status\":\"idle\"},{\"sleep\":30},{\"status\":\"working\"},{\"return\":\"later\"},{\"status\":\"done\"},{\"status\":\"idle\"}]>>", { label: 'later' });
return { first, cut: await cut, later };