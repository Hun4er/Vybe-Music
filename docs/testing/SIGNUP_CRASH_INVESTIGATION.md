# Signup browser closure investigation

Date: 2026-12-15

## Reported behavior

The owner reports that entering a display name on signup closes the entire Brave window. This investigation has not reproduced that closure, so its root cause remains unconfirmed. No application fix is claimed for the browser closure.

## Evidence

- Signup uses a native text input without an input/change handler. Typing does not submit registration or make a registration API request.
- No window-closing code was found in the client.
- Installed Brave executable version: 159.1.101.63.
- No Brave events were returned from Windows Application error/report events 1000/1001 for the preceding four hours. This does not rule out a browser crash.
- Chromium: name-entry regression and complete account/library/session workflow passed (2 tests).
- Installed Brave: the same tests passed (2 tests), using a temporary profile in headless mode. This does not reproduce the owner's extensions, profile, or normal graphics environment.
- Regression exercises character-by-character typing, punctuation, Unicode, emoji, editing, the 80-character limit, Enter with incomplete fields, and typing offline. No page errors, renderer crashes or registration submissions occurred during name-only entry.
- Lint passed; all 92 unit/integration tests passed; production build passed.

## Changes and next evidence needed

### Owner-provided Brave crash list

The subsequent screenshot confirms Brave recorded crashes on December 15 at 9:17:34 PM, 3:33:02 PM, and 3:32:49 PM. The latest 9:17:34 PM report is marked "Not uploaded". The displayed uploaded report ID belongs to the earlier 3:32:49 PM crash, not the latest incident. Older August entries also appear, but do not establish a shared cause.

This supplies evidence missing from Windows Application events: Brave did record a browser crash. The list contains no exception, faulting module or stack trace, so it cannot establish whether signup, autofill, an extension, graphics or another browser component triggered it. The latest crash's diagnostic stack or a reproducible failure in a normal interactive browser remains necessary to identify the root cause. No crash reports were uploaded by the assistant.

Added `tests/e2e/signup-input.spec.js` and optional `VYBE_E2E_BROWSER_PATH` support in the Phase 2 Playwright configuration. Existing signup UI and browser settings are unchanged. No real browser profile, cookies, history or credentials were accessed.

Inspect `brave://crashes` after the reported failure and provide the matching crash ID/time, if available. A passing isolated browser test cannot establish whether the owner's closure originates from extensions, profile state, graphics, browser internals or another process.

## Shutdown

## Local dump metadata follow-up

After another owner-reported crash, read only the exception and module metadata from the three latest local Brave minidumps. No memory strings, browser history, cookies or credentials were extracted, and no dump was uploaded or copied into the repository.

All three records share exception `0x80000003` (`STATUS_BREAKPOINT`) in `chrome.dll` at module offset `0xd32efef`. Their local timestamps (Asia/Calcutta) are December 15, 2026 at 9:25:26 PM, 9:17:34 PM and 3:33:02 PM. This establishes a repeatable native browser crash signature, but not the triggering subsystem or root cause. Symbolized stacks or an interactive reproduction are still needed; it does not prove that extensions, graphics or autofill are responsible, nor that website interaction cannot trigger the browser failure.

## Development shutdown status

Stopped the VYBE development runner and remaining API/frontend child processes. Temporary test services also exited. Confirmed no listeners on ports 5000, 5173, 5011 or 5178. The owner will restart development manually with `npm.cmd run dev` from the workspace root.
