# a second and a third checkout, each on a new branch
git worktree add ../shop-api -b api
git worktree add ../shop-page -b page

# start an agent in each folder; when both have committed:
git merge api
git merge page

# clean up
git worktree remove ../shop-api
git worktree remove ../shop-page
git branch -d api page
