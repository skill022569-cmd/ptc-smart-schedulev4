---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: ["src/pages/LoginPage.tsx","src/pages/DashboardPage.tsx"]
---

Scope: whole web app (shell, login, dashboard, every page) — Operate mode. Audience: admin / ฝ่ายวิชาการ on desktop, teachers and students on phones, judges watching on a projector.
Constraints: college emblem, maroon + gold as main colours, Thai system name, light/dark toggle, Input / Process / Output sidebar. Keep every function and control.

## Direction contract
THESIS: The college's time as a station departure board: periods, groups and states read in a board's fixed column rhythm with gold tabular figures; it refuses the white-card admin template with a coloured header bar.
OWN-WORLD: Board rail in deep maroon-black (#24080b → #3a0c10) running the full height on the left; gold (#e0a43a) lettering reserved for what is live or selected; work area on a cool neutral (#f3f3f1 light / #0e0c0d dark) with plain white / near-black panels, 1px rules, 8px radii. Bai Jamjuree (signage Thai sans) for headings, labels and every figure (tabular); Sarabun for running text.
STORY: A visitor sees which part of the work (Input → Process → Output) they are in and what is happening now (date, current period), then reads data at a glance and acts with familiar controls.
FIRST VIEWPORT: Left: board rail — emblem + Thai system name, then INPUT / PROCESS / OUTPUT groups and the backup item, active item a lit row (gold text + gold lamp dot on a lighter maroon tint). Top of the work area: a slim board strip — page title left, live Thai date + clock + "คาบที่ N" in gold tabular figures right, then actions. Dashboard below as a departures-style board: completeness figure and the data-size rows set as board lines with right-aligned gold numerals.
FORM: departure-board signage, candidate 7 of 7 on the grounded list; seed: 7730dfc19a42f136. Raises — from the ticket wallet: nothing disappears, it cancels (removed classes stay visible, struck, marked งด). From the orienteering map: the live colour (gold) is reserved for the current period / selection only.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
