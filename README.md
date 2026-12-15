# SaaS Factory

A pipeline of **Claude Code agents** that goes from market research to a deployed niche SaaS
(website, mobile app or desktop app), with a local dashboard and two human checkpoints.
Agent prompts, standards and UI are in French for now ([README en français](README.fr.md)).

You step in **twice**:

1. **Pick the idea** from a short ranked list.
2. **Approve the preview.** Nothing reaches production without your click.

Everything else runs on its own, with pause/resume, and waits automatically around your
Claude usage limits.

## Pipeline

```
Ideation      market scout → ideator → devil's advocate → business analyst → judge
              → YOUR CHOICE
Framing       product manager (PRD) → architect (stack, milestones) → UX/UI designer → scaffold
Build         for each milestone: developer → independent reviewer → fixes
Quality       QA (e2e tests, screenshots, accessibility) → visual polish → security → legal drafts → launch kit
Release       DevOps (preview) → YOUR APPROVAL (or change requests) → production
```

- Each step is a `claude -p` call with a role (`factory/agents/`) and shared quality standards
  (`factory/standards/`).
- **Independent verification**: after each step the orchestrator itself checks that the expected
  files exist and that `npm run check` (lint, types, tests, build) passes, and sends errors back
  to the agent, up to 3 attempts.
- **One git commit per step** in `runs/<id>/workspace/`.
- **Usage limits**: the factory reads Claude Code's 5-hour and weekly limit events, pauses before
  your thresholds and resumes automatically when the window resets. It survives the Mac sleeping
  or restarting (resume in the same Claude session).
- Live dashboard on `http://localhost:4747`: activity feed, plan, produced documents, real quota.

## Quick start

Requirements: macOS, Node.js 18+, [Claude Code](https://code.claude.com/docs/en/setup) signed in.

```bash
git clone https://github.com/Yelbas9/saas-factory.git
cd saas-factory
npm run doctor        # checks Claude Code, Netlify, Supabase, EAS…
npm start             # opens the dashboard
npm test              # full end-to-end test with a fake Claude CLI (uses no quota)
```

Optional: copy `secrets.env.example` to `secrets.env` with **Stripe test keys only**, and fill in
your legal details in the dashboard settings (stored in `factory.config.json`, which is
git-ignored).

## Safety: read this before running it

- By default the agents run with `--permission-mode bypassPermissions`, so that they can work
  unattended. Rules forbid `git push`, production deploys, deleting remote resources and `sudo`,
  but they are a safety net, **not a sandbox**. Run it on a machine or user account where that
  risk is acceptable, and consider the `auto` permission mode if your plan offers it.
- Agents work inside `runs/<id>/workspace/`.
- The dashboard listens on `127.0.0.1` only, rejects requests whose `Host` header is not
  `localhost`/`127.0.0.1` (DNS rebinding protection), requires a custom header on every action,
  and cannot change the Claude binary or its arguments from the web UI.
- Payments stay in Stripe test mode. Generated legal pages are drafts to be reviewed by a
  professional.

## Honest limitations

- A full SaaS needs many model calls: expect days, not hours, on a Pro plan.
- Idea rankings rely on web research and reasoned estimates, not market data.
- App Store / Google Play publishing still goes through Apple's and Google's human review.

## Customize

- `factory.config.json`: quota thresholds, model per role, retries, legal details.
- `factory/agents/*.md`: each agent's job.
- `factory/standards/*.md`: UX/UI, engineering, security and stack rules.

## License

MIT. Independent project, not affiliated with or endorsed by Anthropic.
