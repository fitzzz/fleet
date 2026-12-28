export const faq = {
  title: 'Common questions.',
  questions: [
    {
      question: 'How does Fleet compare with Claude Code\'s ultracode?',
      answer: 'Both let your agent write a workflow that runs agents in parallel. With Fleet, Claude Code, Codex, Antigravity CLI and Muse Code can each lead the run or take a part in it. You can mix all four in one workflow.',
    },
    {
      question: 'Can agents edit the same repository?',
      answer: 'Yes. Give each agent a separate Git worktree so they can edit files in parallel. Then have another agent combine and test their changes.',
    },
    {
      question: 'What if a run stops?',
      answer: 'Resume the run and Fleet reuses the results of finished agents. If an agent hits a usage limit, it can wait for a reset or switch to another account you\'ve configured.',
    },
    {
      question: 'Can I run the same workflow again?',
      answer: 'Yes. Save the workflow by name and run it again. Your agent writes it in JavaScript, so you can also read it or change the steps yourself.',
    },
  ],
};
