# Repository instructions

These instructions apply to the entire repository.

## No code comments

- Do not add code comments, including inline comments, block comments, documentation comments, or commented-out code.
- Use clear names and straightforward code to communicate intent.
- Put necessary explanations in Markdown documentation instead of source code comments.

## Promises

`docs/promises.md` lists the product's intents, the promises users rely on, and the assumptions those promises depend on. Read the entries for the area you change before changing it.

- Intents belong to the project owner. Do not add, change or remove an intent unless the owner asked for that change.
- Do not weaken or remove a promise, or mark one as a known gap, unless the owner asked for it. When a change would break a promise, stop and say which promise and why.
- Do not change a check so that it passes: a test, a spec property, an expected result in `spec/check.sh`, or a pin in the ledger. If a check is wrong, change it in its own commit and say in the pull request which promise or assumption it affects and why it was wrong.
- When you add behaviour users will rely on, add a promise with evidence, or mark it `unchecked` with a note.
- When a pinned value changes, check that the assumption still holds and update the pin in the same change.
- When you change how the bridge retries, hands over, waits for browsers or checks versions, update the TLA+ specs and run `npm run check:spec`. See `docs/formal-model.md`.
- Every pull request fills in the Promises section of `.github/pull_request_template.md`, including "None" when nothing changed.
