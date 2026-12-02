# Continuous integration (not active yet)

GitHub only runs a workflow placed in `.github/workflows/`, and adding one there needs a GitHub login with the `workflow` permission.

To turn the checks on, someone with that permission moves `github-actions-ci.yml` back to `.github/workflows/ci.yml` and pushes.
