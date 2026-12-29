const review = await agent('Review the last commit for bugs.', {
  label: 'review',
  runner: 'codex',
  readOnly: true,
});
