# npx skills

Materializes external agent skills through [`npx skills`](https://skills.sh) into the repository's
skill roots.

## Requirements

- Node.js `>= 22.20` (the `npx` that ships with it).
- Network access when the skill source is a Git repository or URL.

`navori add npx-skills` registers the plugin and warns when `npx` is not on `PATH`; the manifest
points to the official Node download page for installation, and `navori doctor` reports the missing
binary on every run.

## Usage

```bash
npx skills add <owner>/<repo>
navori render --apply
```

The plugin itself ships no managed blocks: the skills it downloads live under
`.agents/skills/<id>/SKILL.md` and are picked up by the engines that read that root.
