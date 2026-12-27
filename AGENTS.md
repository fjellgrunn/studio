# Using fjell-studio 0.2.0 with an agent

An interactive comparison can expose where a change in representation alters an answer. Use it to choose a regression test.

**Read first.** Open [FJELL_AGENT.json](FJELL_AGENT.json) beside this file. Check `distribution` against the application before selecting `src/engine.ts`, `src/catalog.ts`. Use a checked source revision and its lockfile. A version label alone does not establish registry availability.

Trace one comparison through the TypeScript engine, then use the browser suite for user-visible behavior. The static browser application can be checked independently of any production database.

**Skip it when appropriate.** A single well-understood serializer may need only its existing fixture.

**First test.** Choose a current relationship when the query asks about a past event. Observe the incorrect attribution even if the score stays constant.

Choose the [API references](agent/api.md), [integration guide](agent/use.md), [verification steps](agent/verify.md) or [task instructions](agent/SKILL.md). Use the source instructions only in a matching checkout. This guidance grants no access or permission to change a service.

---

## Working in the source repository

The following project notes apply to the source checkout. Some commands and links refer to tests or tools omitted from installed packages. Check the cited revision before comparing results.

# Working on studio

Inspect an Item across stores and replay a change against a contract in a browser. This is a source release. Read the [README](README.md) and
[playbook](docs/playbooks.md). Use only local synthetic data for checks.
A projection is insufficient for a replacement. Preserve typed IDs, including
zero, immediate-parent-first containment and independent references. Never
silently fill in missing fields or treat an unsupported guarantee as available.

## Decisions

For the `decisions` source package follow [its verification guide](decisions/AGENTS.md). To check the Studio integration build at the root first, then run `python tests/decisions_browser.py --engine chromium --axe`. The PostgreSQL lab is separate. Keep the browser import limited to the shared core.

## Before opening a change

1. Add a failing example and describe the expected observable behavior.
2. For wire changes, update the [specification](https://github.com/fjellgrunn/specification)
   and the [shared conformance suite](https://github.com/fjellgrunn/conformance).
   Apply equivalent tests to each implementation. Keep prior fixtures versioned.
3. Run the commands below from a clean checkout. Record failures, skips and
   environment differences. Never publish as a side effect of testing.

```sh
npm ci
npm test
npm run example
python tests/browser.py --engine chromium --axe
```
