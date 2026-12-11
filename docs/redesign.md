Redizajn headera i navigacije
- Ukloniti postojeće sekcije Tema, Moje obaveze i Administracija iz glavnog korisničkog interfejsa.
- Postojeću sekciju sa logotipom DADO – Plan it. Do it. transformisati u header aplikacije.
- Na levoj strani headera prikazati logotip i slogan aplikacije, a na desnoj strani ikonicu ključa.
- Klikom na ikonicu ključa otvoriti dropdown meni čiji sadržaj zavisi od statusa autentifikacije:
  - Neprijavljen korisnik:
    - Odabir teme
    - Login
  - Prijavljen administrator:
    - Odabir teme
    - Administracija
    - Logout
- Opciju Moje obaveze potpuno ukloniti, jer administrator nema lične obaveze.
- Zadržati postojeću funkcionalnost odabira teme i automatsko čuvanje izabrane teme.
- Dropdown meni automatski zatvoriti nakon odabira opcije ili klika izvan njega.
- Header i dropdown meni vizuelno uskladiti sa postojećim dizajnom aplikacije.
- Obezbediti pravilan prikaz na telefonima, tabletima i desktop uređajima.
Cilj: Pojednostaviti korisnički interfejs, maksimalno iskoristiti prostor za prikaz obaveza i centralizovati administraciju, podešavanja teme i autentifikaciju unutar jednog dropdown menija.


koristi manji font u  celoj aplikaciji 

kada je Status Kod Oca, to se gleda kao da je sve odradjeno
tj niz se ne prekida i u statistici se gleda kao uspesan dan
Uvek landscape da bude 
### Kod Oca — approved behavior

**Decision (2026-12-11, project owner in the workflow conversation):** “Kod oca- racunaju se kao zavrseni”. The approved option B is reflected in the [behavior contract](behavior-contract.md#counting-and-rewards).

| Behavior | Approved outcome |
|---|---|
| Display and totals | Keep the “Kod Oca” label and show scheduled occurrences through household today as credited and read-only. Count them as both done and due in daily, weekly and analytics totals. Zero scheduled tasks have no percentage. Future dates remain plans. |
| Rewards | A masked day with at least one due task earns one derived star, extends the streak and counts as a successful day toward the closed-week achievement. Zero-due days are neutral. Applying or clearing the status does not trigger confetti. |
| Writes and restoration | Reject completion writes, including admin corrections. Setting or clearing the status leaves stored completions intact. Clearing restores saved values and recomputes totals and rewards; stale queued edits remain invalid. |
| Notifications | Skip unfinished-task reminders with `masked_day`. Applying or clearing the status does not generate a completion event or send a celebration or catch-up push. Evaluate later reminders against the restored obligations. |

Acceptance example: Monday is 1/1 and Tuesday is 1/3. Masking Tuesday gives a week total of **4/4**; clearing it restores **2/4** without a completion write. See also [masked-day notification acceptance](notification-acceptance.md).

## Typography acceptance — proposal v1

**Decision: adopt v1.** The owner delegated the choice on 2026-12-11 in the workflow conversation: “Tipografija- odluci ti, posle mozemo promeniti”. The assistant selected the scale and checks below. See the [measured implementation](#measured-implementation) for local acceptance evidence.

### Baseline and proposed scale

Values are CSS pixels at 100% zoom with a 16px browser default. The baseline is calculated from `src/styles.css`, `src/admin/analytics.css` and the inherited base styles, not measured on devices. The viewport order is **390×844 / 844×390 / 768×1024 / 1024×768 / 1440×900**: the phone and tablet orientations from `acceptance-report.md`, plus a representative desktop. A single value applies at all five sizes. Page titles currently use viewport width; toolbar headings use the `.app-main` container width.

| Text role | Current | Proposed |
|---|---:|---:|
| Page title (`.page-content h1`) | 28 / 42.2 / 38.4 / 51.2 / 52 | 24 / 32 / 32 / 36 / 36 |
| Brand name | 28 | 24 |
| Admin section heading | 22.4 | 20 |
| Week toolbar heading | 18 / 24 / 24 / 24 / 24 | 17 / 20 / 20 / 20 / 20 |
| Other inherited subheadings (daily tasks, rewards, analytics cards) | 16 | 16 |
| Body, task names outside the week table, form labels, messages, ordinary action buttons | 16 | 15 |
| Editable fields and selects, including theme selector | 16 (theme: 14) | 16 |
| Tagline, menu links, theme label, sync/summary text, scroll hint, status and analytics badges | 14 | 13 |
| Weekly table headers and task names | 14 | 14 |
| Weekly badges, read-only and pending cell text | 12 | 12 |
| Provisional progress and analytics helper notes (`small`) | 12.8 at a 16px parent | 13 |
| Daily counts and reward totals | 20 | 18 |
| Analytics metric values | 18 | 16 |
| Week navigation arrows / checkbox checkmark / reward star | 24 / 20 / 18 respectively | 22 / 20 / 16 respectively |

Keep the browser root scalable. The proposal reduces headings and recurring UI copy while preserving dense task text, editable text and the 12px floor for short annotations. The scroll hint is only checked where visible.

### Acceptance checks

1. At each viewport above, compare computed font sizes with the proposed column (±0.5 CSS px). Sample the open key menu, daily and weekly views, rewards, sign-in, admin editors, notification screens and analytics. Check inherited roles as well as explicitly sized elements.
2. Require body paragraphs and multi-line messages to have line height ≥1.5 times their font size; multi-line headings and labels ≥1.2. Require text contrast ≥4.5:1 against its rendered background in light and dark themes, including muted hints and status badges.
3. At default size and 200% zoom, check long task names, Serbian date labels, validation messages and the open menu. All content and actions must remain reachable, with no clipped text, overlaps or document-level horizontal scrolling. The weekly grid may scroll inside its own container.
4. Measure the clickable area, including any label that activates its control. Each enabled standalone link, button, menu item and form control must be at least **48×48 CSS px**, with no overlapping hit areas. Check the header key, week arrows, task toggles and analytics calendar days individually. The calendar currently permits 40px-high buttons; on narrow screens its layout must accommodate the target or offer an equivalent day selector. Disabled masked cells and decorative glyphs are not targets.

### Owner decision record

| Proposal | Owner decision | Approver / date | Implementation |
|---|---|---|---|
| v1: role sizes and acceptance checks above | Adopt v1 as the initial baseline | Assistant, delegated by the project owner / 2026-12-11 | Implemented; see measured local browser evidence below |

### Measured implementation

Measured browser-computed styles and hit areas on 2026-12-11 in headless Chrome 157, at a 16px browser default, in light and dark themes. The run used the daily and weekly demo routes and the normal sign-in, admin task editor, notification tabs and analytics routes with synthetic read responses. Analytics included a nonzero trend and a week with six different day states. Pending, provisional and star samples used their existing markup in the demo.

Font sizes are CSS pixels. Values separated by slashes follow the viewport order above. All sampled role sizes matched v1 within 0.5 CSS px.

| Sampled role | Before | After |
|---|---:|---:|
| Page title | 28 / 42.2 / 38.4 / 51.2 / 52 | 24 / 32 / 32 / 36 / 36 |
| Weekly range and daily date headings | 18 / 24 / 24 / 24 / 24 | 17 / 20 / 20 / 20 / 20 |
| Brand name | 28 | 24 |
| Admin, notifications and analytics section headings | 22.4 | 20 |
| Daily tasks, rewards and analytics subheadings | 16 | 16 |
| Body, daily task names, sign-in/editor labels and ordinary actions | 16 | 15 |
| Sync refresh button | 14 | 15 |
| Editable fields; theme select | 16; 14 | 16; 16 |
| Tagline, menu and view navigation, theme label, sync/summary text, visible scroll hint and badges outside the weekly grid | 14 | 13 |
| Weekly headers and task names; weekly badges, read-only and pending text | 14; 12 | 14; 12 |
| Provisional and analytics helper notes | 12.8 | 13 |
| Daily counts and reward totals; analytics metric values | 20; 18 | 18; 16 |
| Week navigation arrows; checkmark; reward star | 24; 20; 18 | 22; 20; 16 |
| Analytics date and percent axis labels | 12 | 12 |

| Analytics calendar at default zoom | Before: first day button, width × height | After: first day button or date selector, width × height |
|---|---:|---:|
| 390×844 | 38.83×40 | 291×48 (selector) |
| 844×390 | 89.84×40 | 89.16×48 |
| 768×1024 | 80.94×40 | 80.25×48 |
| 1024×768 | 113.27×40 | 112.56×48 |
| 1440×900 | 131.55×40 | 130.84×48 |

- **Readability:** Page titles went from 1.08× to 1.2× line height. Toolbar headings measured 1.3×, multi-line labels and the sample validation message 1.5×, and body paragraphs 1.6×. The lowest measured text contrast was 6.35:1 in light and 6.60:1 in dark, including the sampled muted copy, badges and chart labels.
- **Reflow and targets:** Repeated the layout checks with half-width, half-height CSS viewports at 2× device scale to exercise 200% reflow. Long Serbian task names and a validation message wrapped; no document-level horizontal overflow or overlapping enabled controls were detected. The weekly grid retained internal scrolling. The expanded key menu gets its own row, and the shortest landscape layout can scroll vertically to reach its last action. The key, week arrows and daily toggles measured at least 48×48 CSS px, as did the other enabled targets in the sampled views.
- **Analytics:** The date buttons and compact selector both updated the shared day detail. At default zoom the chart rendered between 291 and 940 CSS px wide, with no detected horizontal tick-label clipping or overlap. At the tightest reflow width (195 CSS px), the trend values remain available as a date-by-date list.

`pnpm run lint` and the production build, including type checking, passed. This is desktop browser emulation with fixture data; physical-device checks and live-service acceptance were not run.
