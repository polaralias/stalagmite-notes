# Contributing

Thanks for contributing to Stalagmite (`stalagmite-notes`).

## Branch workflow

- create a short-lived branch from `main`
- use `feat/`, `fix/`, `docs/`, `chore/`, `refactor/`, or `test/` prefixes
- do not commit directly to `main`
- open a pull request before merging to `main`
- prefer squash merge unless commit history shape matters
- delete the merged or closed feature branch when the work is finished
- never delete `main`

## Repo hygiene

- keep docs and automation changes in the same slice as the behaviour they govern
- avoid mixing unrelated changes into the same branch

## Releases

1. Update `VERSION` in a pull request to `main` using semantic versioning. CI runs the Node.js tests, production dependency audit, history secret scan, and Docker build and startup checks.
2. After the PR merges and `main` passes CI, review the GitHub release draft. Its name and tag come from `VERSION`.
3. Tag the tested `main` commit with the matching `vX.Y.Z` tag and push that tag. For example, for version `0.1.0`, run `git tag -a v0.1.0 <tested-main-commit> -m "v0.1.0"` and `git push origin v0.1.0`.
4. The release workflow verifies the tag and reruns CI on that commit before publishing the draft. GitHub supplies the tagged source archives. Never move a published tag.
