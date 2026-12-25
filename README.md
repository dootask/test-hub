# Test Hub & QA (`test-hub`)

A lightweight Jira Xray / TestRail plugin built natively for **DooTask** (protocol v2), closing the loop between product requirements, test case management, release test runs, Bug tracking, and release quality reports.

## Key Features

- **Project-Linked Test Case Library**: Switch between real DooTask projects, organize test cases in multi-level module trees, edit structured steps & expected results, batch update/move/delete, quick duplicate, and import/export real `.xlsx` spreadsheets with a downloadable template.
- **Test Plans & Immersive Execution Workbench**: Snapshot cases by module or priority before every release (editing library cases never mutates historical runs). Execute step-by-step with one-click Pass / Fail / Block / Skip and auto-advance to the next untested case, accompanied by a live 5-color progress bar.
- **One-Click Bug Task & Bidirectional Tracking**: Trigger DooTask native `addTask` directly from any failed or blocked case with pre-filled reproduction steps and actual results, or bind existing DooTask tasks and sync their completion status in real time.
- **Release Quality Reports & Group Notifications**: Automatic release gate verdicts (`Pass` / `At Risk` / `Block Release` on unresolved P0 failures), module health breakdown, dual-sheet `.xlsx` report export, and one-click bot report push to DooTask project groups or members with `.open-micro-app` deep links.
