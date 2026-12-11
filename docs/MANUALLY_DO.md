# Manual follow-up

## TASK-095 — Royal Express connector

Blocked because implementation requires the official Royal Express API documentation and credentials, which are not present in the repository.

1. Obtain the current official API documentation from the Royal Express account owner or support.
2. Obtain sandbox credentials and the sandbox base URL; do not commit credentials.
3. Configure the credentials locally using the project's documented secret/environment mechanism.
4. Implement and contract-test the connector capabilities supported by the official documentation; explicitly disable unsupported capabilities.
5. Update the Royal Express limitations in `docs/API_SPEC.md` §8 and run the connector tests.

## TASK-140 — Full accessibility and UI-state audit

The source-level pass added live announcements for task/sync status, pressed states for filter controls, an accessible current-page marker for mobile navigation, and higher-contrast missing palette shades. Authenticated browser workflows are now available and have been exercised; the remaining blocker is the comprehensive human keyboard and screen-reader audit.

1. Use test accounts covering permitted and forbidden roles to visit every page at desktop and mobile widths; verify loading, empty, error, forbidden, and offline states.
2. Use keyboard-only navigation (Tab and Shift+Tab) through forms, dialogs, tables, tabs, and menus; confirm visible focus and logical order.
3. Repeat key flows with NVDA or another screen reader, checking page headings, field labels, live updates, status changes, and dialog focus/return behavior.
4. Run an accessibility checker (for example axe DevTools) on representative pages, fix any serious/critical findings, then rerun the frontend lint, typecheck, tests, and build.
