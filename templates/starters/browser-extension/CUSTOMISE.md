# Notes for customising (for the assistant)

- Keep permissions to the least needed; stores review each one. Prefer `activeTab` over host access.
- Logic in `lib.js` with tests; `popup.js` only talks to the browser.
- No remote code: everything the extension runs is in this folder (store rule).
