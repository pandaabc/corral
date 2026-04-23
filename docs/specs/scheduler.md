# Scheduler Spec

## Overview

Corral supports scheduled jobs that fire automatically on a user-defined cadence. Schedules are persisted in SQLite and evaluated every 30 seconds by a background tokio task.

## Schema

```sql
CREATE TABLE schedules (
    id              TEXT    PRIMARY KEY,
    name            TEXT    NOT NULL,
    group_name      TEXT    NOT NULL,
    command         TEXT    NOT NULL,
    args            TEXT    NOT NULL,   -- JSON array
    cron_expression TEXT    NOT NULL,
    enabled         INTEGER NOT NULL DEFAULT 1,
    last_run        TEXT,               -- ISO-8601 UTC
    next_run        TEXT,               -- ISO-8601 UTC
    created_at      TEXT    NOT NULL
);
```

## Cron Expression Format

Supported formats (all times are local wall-clock, stored as UTC internally):

| Format | Example | Meaning |
|--------|---------|---------|
| `every Xm` | `every 15m` | Every X minutes |
| `every Xh` | `every 2h` | Every X hours |
| `daily HH:MM` | `daily 09:00` | Every day at HH:MM UTC |
| `weekly DAY HH:MM` | `weekly mon 08:30` | Every week on DAY at HH:MM UTC |

Day names: `mon/monday`, `tue/tuesday`, `wed/wednesday`, `thu/thursday`, `fri/friday`, `sat/saturday`, `sun/sunday`.

## Tauri Commands

| Command | Params | Returns |
|---------|--------|---------|
| `create_schedule` | `name, group, command_line, cron_expression` | `Schedule` |
| `list_schedules` | — | `Schedule[]` |
| `delete_schedule` | `id` | `()` |
| `toggle_schedule` | `id, enabled` | `Schedule` |

`command_line` is parsed by the `shlex` crate (handles quoted arguments with spaces).

## Background Runner

`scheduler::run_scheduler(db, manager, app_handle)` is a tokio task that:
1. Sleeps 30 seconds between checks.
2. Queries `schedules WHERE enabled=1 AND next_run <= now`.
3. For each due schedule, calls `SessionManager::start` and updates `last_run` / `next_run`.

`next_run` is computed by `cron::next_run` immediately after a schedule fires, so short intervals like `every 1m` will drift slightly (fire time + parse overhead) but never double-fire.
