# Documentation conventions

- Treat the repository `README.md` and the Home Assistant app's `cc_tools/README.md` as stable documents. Modify them only when the user explicitly requests a README change.
- Adding features, fixing bugs, preparing ZIPs, updating versions or publishing releases does not authorize README edits, even when documented behavior changes. Release scripts and automation must leave these files unchanged unless the user explicitly requests otherwise.
- Keep the repository `README.md` and the Home Assistant app's `cc_tools/README.md` in English.
- Organize these READMEs as current installation and feature documentation. Do not add version-by-version announcements, release summaries or "What's new" sections.
- Record version-specific changes in `cc_tools/CHANGELOG.md` and GitHub release notes instead.
