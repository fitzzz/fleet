await agent('Start the nightly build and wait for its result.', {
  label: 'nightly',
  toolStallMs: 2 * 60 * 60 * 1000, // two hours
});
