# listd shorthand (v0.1 — draft for feedback)

The quick-add line takes free text. Words that match the shorthand below become
fields; **everything else becomes the title**. Order doesn't matter.

```
gr Lamp complete wiring fri        → Task "complete wiring" · group Lamp · due Fri
pr Lamp complete wiring fri        → the same, in the project Lamp
complete wiring fri gr Lamp        → same
```

Recognised parts are highlighted as you type and shown as chips underneath.
Tap a chip's **×** to keep that word as plain title text (e.g. "sat exam prep" where
"sat" is not Saturday).

## Modes

Pick **Task / List / Event** with the buttons, or cycle with `Tab` / `Shift+Tab`,
or jump with `Alt+1/2/3`.

| Mode  | What it makes | Notes |
|-------|---------------|-------|
| Task  | One-line checkbox item | Date/time optional. A time with no date means today. |
| List  | A named list of simple lines | `Name: item, item, item`. If the list exists, items are appended. With no items, Enter opens the list (creating it if new) with the add-item box focused. Dates aren't parsed in list names. |
| Event | Something on a date, optionally with a time range | No date means today. No time means all-day. |

## Groups

| Type | Example | Result |
|------|---------|--------|
| Existing group | `gr Lamp` | Case-insensitive. |
| Multi-word existing group | `gr home reno paint` | Longest existing name wins, so `Home Reno` matches. |
| Subgroup by path | `gr Lamp/Wiring` | |
| Subgroup by name | `gr wiring` | Matches a subgroup's own name if there's no top-level match. |
| New group | `gr Garden` | Created on Enter (chip shows **NEW**). |
| New subgroup | `gr Lamp/Shade` | Created under the existing `Lamp`. |
| New name with spaces | `gr "Car Stuff"` | Quotes are needed only for new multi-word names. |

### Projects

Projects work exactly like groups, with `pr` instead of `gr`: `pr Website fix footer`,
`pr Website/Copy`, `pr "Spare Room"`. `pr` only finds projects and `gr` only finds groups,
so a group and a project can share a name. Type `pr` in lower case: `PR` in capitals stays
in the title ("review PR tomorrow"). Only one of `gr` and `pr` is read per line.

While the caret is after `gr` or `pr`, matching groups or projects are suggested; `Tab`
accepts the first one. When you add from inside a group's or project's page, it is used
unless you type a `gr` or `pr`.

In List mode, a dropdown of existing lists appears while you type the list name. It is
sorted by most recently edited and narrowed to the targeted group, whether typed with
`gr` or taken from the page you're on. Use `↑`/`↓` and `Enter` to pick one, or `Tab` for
the first match once you've typed something. Picking a list fills in `Name: `, ready for items.

## Dates

| Type | Examples |
|------|----------|
| Named | `today` `tod` `tonight` · `tomorrow` `tom` `tmr` |
| Weekday | `mon` … `sun`, `fri`, `friday`. Always the **next** one, so `tue` on a Tuesday means next week. |
| Next / this | `next fri` (a week after `fri`) · `this sat` · `next week` (Monday) · `next month` (the 1st) · `weekend` |
| Relative | `in 3 days` · `in 3d` · `in 2w` · `in 2 months` · `+5d` |
| Day-first numeric | `24/12` · `24/12/27` · `2027-01-10` |
| Month names | `24 dec` · `24th december` · `dec 24` · `24dec` |
| Connectors (optional) | `on fri` · `by 24/12` · `due tom`. The connector is dropped along with the date. |

A date without a year that has already passed this year rolls over to next year.

## Times

`9am` · `9:30` · `14:30` · `9.15pm` · `noon` · `at 3` (a bare `at 1`–`at 6` means pm).

Ranges (used by events): `3-4pm` · `3pm-4pm` · `9:00-10:30` · `2pm to 4pm` · `11-1pm` (11 am – 1 pm).

Durations (events only): `1h` · `45m` · `1h30m` · `90min` · `for 2 hours`.

## Priority

`!!!` / `!1` = P1 (highest) · `!!` / `!2` = P2 · `!` / `!3` = P3.

## Not yet (open for discussion)

- Labels or tags (`#tag` is free for this)
- Recurrence: `every mon`, `daily`, `every 2 weeks` (decided: not in the first backend version)
- Event location (`@ Cafe`), reminders (`remind 30m`)
- Moving an existing item with shorthand (e.g. retyping `gr` on a selected task)
- Typed mode prefixes (`t `, `l `, `e `) as an alternative to Tab
