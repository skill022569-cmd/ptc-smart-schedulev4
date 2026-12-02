# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- ฝ่ายวิชาการ (scheduler) and the admin: build and maintain the college timetable on a desktop computer in the office — import data, run auto-scheduling, move/compensate classes, approve leave and registrations.
- Teachers: check their own teaching timetable, request class moves, report problems / take leave — often on a phone.
- Students: check their group's timetable — mostly on a phone.
- Desktop and phone use are about equally important (confirmed by the user).

## Product Purpose
PTC Smart Schedule V4 builds the whole-college timetable for วิทยาลัยการอาชีพโพนทอง automatically (CSP + GA agent pipeline with hard/soft constraint checks), then keeps it correct week by week: one-week activities, removed classes, makeups, moves and approvals. Success: a timetable with zero hard-constraint violations that every role can read and act on quickly.

## Positioning
A college-owned scheduler that explains itself: every placement is checked against named constraints, the work is laid out as Input → Process → Output, and every role (admin, ฝ่ายวิชาการ, teacher, student) sees only what it needs.

## Operating Context
- Data comes in as 7 datasets (timeslot, student_group, register, subject, teacher, teach, room) via CSV or one Excel workbook; people lists (teachers, ฝ่ายวิชาการ, students) are kept separately; backups export as Excel or CSV zip.
- The site is also presented live at a vocational skills competition (แข่งขันทักษะวิชาชีพ) in front of judges, function by function, on a projector / large screen.
- Thai-language UI throughout; data is TiDB, deployed on Vercel.

## Capabilities and Constraints
- React 19 + Vite + Tailwind v4 (apps/web); Express API (apps/server). Login per role; admin can view as other roles.
- Sidebar grouped Input / Process / Output plus a standalone backup menu (confirmed earlier by the user).
- PDPA consent, activity log, encrypted private data.

## Brand Commitments
- College emblem (/college-logo.png) must appear.
- Maroon (เลือดหมู) and gold are the brand colours and must stay the main colours.
- The Thai system name "ระบบจัดตารางเรียนอัตโนมัติด้วยปัญญาประดิษฐ์" stays.
- Light and dark mode with a toggle stays.

## Evidence on Hand
Real college data in the live database (25 groups, 108 subjects, 63 teachers, 34 rooms, ~875 students); sample datasets in scenarios/ and the demo workbook at public/downloads/ptc-demo-college.xlsx. No testimonials, awards or usage statistics exist — do not invent them.

## Product Principles
1. Every screen answers one role's job; nothing a role cannot use is shown to it.
2. The flow reads Input → Process → Output, so a judge can follow it function by function.
3. Readable at a glance on a projector and on a phone.
4. The timetable is the product; chrome never competes with it.

## Accessibility & Inclusion
Thai text at comfortable sizes; usable on phones; legible when projected (contrast, size).
