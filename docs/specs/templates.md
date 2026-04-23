# Agent Templates Spec

## Overview

Templates let users save a command configuration (name, group, command, args, description) and quickly re-launch it. They are stored in SQLite and surfaced in the New Job modal and the Detail Panel.

## Schema

```sql
CREATE TABLE templates (
    id          TEXT    PRIMARY KEY,
    name        TEXT    NOT NULL,
    group_name  TEXT    NOT NULL,
    command     TEXT    NOT NULL,
    args        TEXT    NOT NULL,   -- JSON array
    description TEXT    NOT NULL DEFAULT '',
    created_at  TEXT    NOT NULL
);
```

## Tauri Commands

| Command | Params | Returns |
|---------|--------|---------|
| `save_template` | `name, group, command_line, description` | `Template` |
| `list_templates` | — | `Template[]` |
| `delete_template` | `id` | `()` |
| `start_from_template` | `template_id, name?` | `AgentSession` |

`command_line` is parsed by `shlex` so quoted arguments with spaces are handled correctly.

## Frontend Integration

**New Job Modal** — `TemplateList` component renders saved templates above the form fields. Clicking a template pre-fills `name`, `group`, `command`, and `args`. The user can edit before submitting.

**Detail Panel** — A "Save as Template" button in the footer invokes `save_template` with the current agent's name, group, and command line. Description defaults to empty and can be edited later.

## Lifecycle

Templates are not linked to sessions. Deleting a template does not affect running or historical sessions. Templates are intended as reusable launch configurations, not historical records.
