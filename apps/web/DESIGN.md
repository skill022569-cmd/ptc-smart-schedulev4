# Design

World: **the college's time as a station departure board.** Maroon-black board rail, gold lettering for what is live or selected, a quiet warm-grey work area. Operate mode: the timetable and the data are the product; chrome stays out of the way.

## Colour (src/index.css `@theme`)
- **Board** `board-900 #1c0608`, `board-800 #24080b`, `board-700 #3a0c10`: the sidebar rail (gradient 800→700), the dashboard plates, the header clock and the current-stage chip. Same in light and dark.
- **Maroon** (`indigo-*`, remapped): primary actions, links, headings accents. `indigo-700 #84181c` is the main button.
- **Gold** `gold-400 #ebbb5e` / `gold-500 #e0a43a`: only for what is live or selected: active menu row, lamp dot, the running clock and period, the current stage, dashboard figures, pending badge. Inside `.app-surface` in dark mode, gold-50…300 are swapped to dark tints, so on board plates use gold-400/500.
- **Neutral** (`slate-*`, remapped): warm grey, ground `#f3f3f1`; dark mode swaps the scale to board-black, ground `#0e0c0d`, cards `#171415`.
- Text on the rail: white at 75% (items), 60% (labels), never under 50%.

## Type
- **Bai Jamjuree** (`font-board`, Google Fonts 500–700): h1–h3, labels, every figure; figures `tabular-nums`.
- **Sarabun** (400–700): running text, 15px base.
- Letter-spacing only on Latin labels (INPUT / PROCESS / OUTPUT); never on Thai.

## Shape
- Radii: `rounded-xl` = 8px, `rounded-2xl` = 10px (token override), so every existing panel reads as a board plate.
- 1px rules (`border-slate-200`, `border-white/10` on the board); shadows minimal.

## Shell (src/App.tsx)
- **Rail** (md+, sticky, full height; the same component in the phone drawer): emblem + Thai system name, then INPUT / PROCESS / OUTPUT groups and the backup item; DB status lamp and account at the foot. Active item: `bg-white/10`, gold text and icon, gold lamp dot. No one-sided bars.
- **Header strip** (white, sticky): the flow INPUT → PROCESS → OUTPUT with the current stage lit as a board chip; the **BoardClock** (src/components/BoardClock.tsx: Thai date, time, "คาบที่ N" from the timetable's time slots, or "นอกคาบเรียน"); view-as select; theme, password and logout buttons (labels collapse to icons on smaller screens, with aria-labels).
- Phone: two header rows (menu, emblem, stage, actions / clock, view-as).

## Pages
- **Login**: board panel on the left (emblem, name, Thai system name, a "who uses it for what" board whose row lights for the picked role); card on the right; the role tab picked is a board chip.
- **Dashboard**: two board plates: completeness as a large gold figure with a 20-segment bar, and the data sizes as numbered board rows with right-aligned gold figures.
- Other pages keep their layouts and pick up the world through the tokens (neutral, radii, heading face, tabular figures).
