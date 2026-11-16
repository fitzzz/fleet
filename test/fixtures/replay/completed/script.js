export const meta = { name: "replay-completed", description: 'a test workflow', phases: [{ title: 'One' }, { title: 'Two' }] };

const a = await agent("SCENARIO<<[{\"status\":\"idle\"},{\"sleep\":30},{\"status\":\"working\"},{\"return\":\"A\"},{\"status\":\"done\"},{\"status\":\"idle\"}]>>", { label: 'a' });
const [b, c] = await parallel([
  () => agent("SCENARIO<<[{\"status\":\"idle\"},{\"sleep\":30},{\"status\":\"working\"},{\"return\":\"B\"},{\"status\":\"done\"},{\"status\":\"idle\"}]>>", { label: 'b' }),
  () => agent("SCENARIO<<[{\"status\":\"idle\"},{\"sleep\":30},{\"status\":\"working\"},{\"return\":{\"v\":1}},{\"status\":\"done\"},{\"status\":\"idle\"}]>>", { label: 'c', schema: { type: 'object' } }),
]);
const d = await pipeline([1], () => agent("SCENARIO<<[{\"status\":\"idle\"},{\"sleep\":30},{\"status\":\"working\"},{\"return\":\"D\"},{\"status\":\"done\"},{\"status\":\"idle\"}]>>", { label: 'd' }));
return { a, b, c, d };