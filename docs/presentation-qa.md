# Presentation QA — verify-presentation

**Result: not fully accepted.** Responsive presentation and confirmed-completion
checks passed in desktop Chrome emulation. Clock-skew defects remain in analytics
and correction history. The running disposable database also lacks migration 24.

Run: 2026-12-11, approximately 09:40–09:50 UTC. Repository:
`/Users/dusanmilenkovic/Desktop/private-projects/dado` (no Git metadata).
End-of-run file fingerprints are in `presentation-source-manifest.json`.
This report is test evidence, not a READY handoff packet or release approval.
The shutdown log subsequently showed CSS hot updates during the test window,
including after the responsive matrix. Measurements therefore describe the
rendered samples, **not a single frozen candidate**; repeat the matrix against
a frozen build before acceptance.

## Executed checks

| Area | Actual result |
|---|---|
| Static checks | `pnpm run lint` and `pnpm run build` passed, including type checking. |
| Header | Signed-out menu contains theme/login; authorized fixture contains theme/administration/logout, without personal obligations. Outside click, theme selection, Escape dismissal and focus restoration passed. Light, dark and system selections survived actual reloads. |
| Responsive layout | 120 component samples: header in both authorization states, daily, analytics, task editor and day status; two themes; five approved viewports and five half-size reflow viewports. No document overflow or enabled standalone targets below 48×48 CSS px. Checkbox labels were included in hit-area measurements. |
| Weekly view | Actual `/demo` route at all ten viewports: no document overflow or undersized enabled targets; table overflow stayed inside its scroll region. |
| Typography/readability | Sampled brand 24px, daily heading 17/20px, admin heading 20px, menu 13px, fields 16px; weekly role measurements retained in evidence. Body/message samples use 1.5× line height; long Serbian task/message stress checks wrapped without overlapping controls. Lowest sampled contrast: 6.35:1 light, 6.60:1 dark. |
| Analytics | Nonzero 100%, 33%, 0% and masked-credit points rendered. At all five default sizes, x-axis labels had no detected horizontal clipping or overlap. At 195px width, the chart was hidden and all seven dated list values remained available. Calendar/compact selector updated the shared dated detail. |
| Dated presentation | Daily label/icon used the cell version rather than the row version. Analytics drilldown displayed `🛏️ Stari naziv` on December 7 and `📚 Novi naziv` on December 8. |
| Completion | **30/30 assertions with normal motion; 30/30 with reduced motion.** Matching confirmed intent produced happy mascot, gold SVG star, 100% progress, confetti and “Bravo, Danilo! Ponosni smo na tebe! ❤️” together. Before confirmation there was no celebration. An authoritative reversal withdrew it. Masked, offline, pending, zero-due and future snapshots could not activate the celebration even when given a matching event. |
| Reduced motion | Normal preference enabled `mascot-hop` and `confetti-pop`; reduced preference removed both animations and hid confetti while preserving completion feedback. |
| Other mascot states | Ready, offline and empty/future states rendered without unsolicited celebration. Masked credited success can display a happy mascot/star/100%, but **no confetti or completion-event message**. Existing confirmed success also does not replay confetti. |
| Serbian copy | Sampled navigation, daily/weekly views, admin forms, analytics, dates and completion message use Serbian Latin. The tagline intentionally remains English. Synthetic task labels are test data, not production-copy acceptance. |

Default viewports: **390×844, 844×390, 768×1024, 1024×768, 1440×900**.
Reflow viewports: **195×422, 422×195, 384×512, 512×384, 720×450**.
These are CSS viewport tests, not actual browser-zoom or physical-device tests.

## Reproduced defects

1. **Clock-skew defaults still affect analytics and correction history.**
   - Server fixture today was `2026-12-11`; device clock was moved ±3 days.
   - Task scheduling and day-status defaults correctly resolved to server today.
   - Analytics instead defaulted to December 8 or December 14.
   - Correction history defaulted to December 7–8 or December 14 only, instead
     of December 7–11. Today's history can therefore be omitted.
   - Relevant initialization: `src/admin/AdminAnalytics.tsx:293–295` and
     `src/admin/AdminDates.tsx:127–134`. Both use client-derived dates as
     explicit selections before the server response.
   - Evidence: `presentation-browser-evidence.json` and
     `presentation-history-skew-evidence.json`.

2. **Disposable deployment is behind the approved Kod Oca behavior.**
   - `supabase_db_dado-accept-current` reports 24 migrations through
     `20261210000023`; `dado_private.progress_cells` is absent.
   - Running the current analytics suite against that baseline failed **13 of
     110** assertions, including masked totals, stars and streaks.
   - Migration `20261210000024_credit_kod_oca_in_reads.sql` was then inserted
     **inside each suite's transaction**, never committed. With it, analytics
     passed **110/110**, and notifications passed **100/100 + 31/31**.
   - Those checks cover 2/4 → 4/4 on masking and restoration to 2/4; derived
     stars/streaks/closed-week awards; retained true/false/absent completions;
     admin masked-write denial and stale-token rejection after clearing.
     Notifications preserve `masked_day`, create no status-change celebration
     or catch-up push, and resume evaluation against restored obligations.
   - Post-check query confirmed migration history still ends at 23 and
     `progress_cells` remains absent. No database upgrade was retained.

## Blocked or limited coverage

- `weekly.sql`, with migration 24 transactionally loaded, stopped at its initial
  “Server household today” assertion. It depends on the existing seeded device
  access; its remaining assertions were **not executed**. This is not counted
  as a passing suite. No fixture reset or repair was attempted.
- Browser admin/analytics/completion checks used actual components with synthetic
  read responses and controlled receipts, **not live authenticated completion
  or push transport**. The separate database suites used rollback-only fixtures.
- No physical phone/tablet, child participant, assistive-technology session,
  real 200% browser zoom, exhaustive localization audit, or live midnight soak.
  Child usability is supported only by layout/target/readability heuristics.
- Complete sign-in and notification-screen typography were not revalidated.
  The isolated Vite server lacked public Auth configuration and its real login
  route displayed “Prijava administratora nije podešena.”
- Context7 returned a monthly-quota error; current external library documentation
  was unavailable. No dependency or application implementation was changed.
- Initial harness setup produced a missing-query-provider error from duplicate
  versioned/unversioned dependency imports. The harness was corrected to reuse
  the exact imports from the served entry point, then reloaded and rerun.
  These setup errors are not classified as application defects.

## Artifacts and reproduction

- `supabase/checks/presentation_browser.js`: run as a function through
  DevTools `evaluate_script.sourcePath` on a **fresh, isolated** local Vite
  `/demo/daily` page. It mounts existing components, stubs admin reads in that
  page only, and runs the completion/menu assertions. Reload afterward to
  discard the in-memory stubs. Test failures reject or appear as `passed:false`.
- `presentation-completion-evidence.json`, `presentation-reduced-motion-evidence.json`:
  final 30-assertion normal/reduced-motion runs.
- `presentation-browser-evidence.json`, `presentation-weekly-evidence.json`:
  measurements, skew, chart, contrast, long-text and persistence evidence.
- `presentation-analytics-evidence.txt`, `presentation-notifications-evidence.txt`,
  `presentation-weekly-evidence.txt`: transactionally tested migration-24 outputs.
- `presentation-phone.png`, `presentation-tablet.png`: visually inspected
  synthetic daily-success and nonzero-analytics samples.

All database suites ran serially against the documented disposable target,
without resets, worker configuration or external notification delivery.
The QA-owned Vite process was deliberately stopped; exit 143 reflects that
termination, not a failed application build.
