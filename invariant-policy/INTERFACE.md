# Interface: canonicalizer (Sven) → policy engine (Bhavik)

The policy engine never sees a raw path string. Sven's canonicalizer turns the
agent's raw path into a `CanonicalTarget`, and the engine only checks that.

## What the canonicalizer must return

```json
{ "components": ["frontend", "src", "app.js"],
  "symlink": false,
  "ambiguous": false }
```

| Field | Meaning | Engine behaviour |
|---|---|---|
| `components` | Path relative to the workspace root, split on `/` and `\`, with `.` removed and `..` resolved **without leaving the root**. Unicode in NFC. Non-empty. | Validated again (see below). Matched component by component, never by string prefix. |
| `symlink` | `true` if **any** component on the path is a symlink, junction, or other reparse point. | Deny (`unsafe_symlink`) unless a human listed the exact path in `safe_symlink/2`. |
| `ambiguous` | `true` if the canonicalizer can't settle on one meaning: escapes the root, two files differing only by case, 8.3 short name, mixed or odd separators, can't resolve. | Deny (`ambiguous_path`). |

All three fields are required. Extra fields make the request malformed.

## Assumptions I made (please confirm, Sven)

1. The canonicalizer runs on the host side, not inside an agent, and its output is trusted for `symlink` and `ambiguous`.
2. `..` is resolved before the engine sees the path. A `..` that would leave the root sets `ambiguous: true` and is not silently clamped.
3. Strings are NFC-normalised before they're sent. On case-insensitive workspaces the engine lowercases ASCII only, and **denies** any non-ASCII component as ambiguous. That's strict on purpose, so tell me if the team needs non-ASCII filenames.
4. Symlink detection covers every component on the path, not just the last one.
5. For `rename`, both source and destination are canonicalised separately.

## Defence in depth (engine re-checks even if the canonicalizer is right)

The engine rejects a component as `malformed_request` if it:

- is empty, `.` or `..`
- contains `/ \ : * ? " < > |` or control characters (`:` also blocks NTFS alternate data streams)
- ends with `.` or a space, or starts with a space, because Windows silently strips these
- looks like an 8.3 short name (`FRONTE~1`)
- is a DOS device name (`con`, `nul`, `com1`, `lpt1`, also with an extension, like `con.txt`)
- is longer than 255 characters, or the path has more than 64 components

## Request and response (the only client-facing API)

One JSON object per line to the engine's stdin, one JSON object per line back.

```json
{"agent":"agent_frontend","workspace":"ws_acme","op":"write",
 "target":{"components":["frontend","app.js"],"symlink":false,"ambiguous":false}}
```

`op` is one of `read`, `write`, `create`, `delete`, `rename`. Only `rename` takes a `destination` (same shape as `target`).

```json
{"decision":"allow","reasons":[],"policy_revision":3}
{"decision":"deny","reasons":["out_of_scope"],"policy_revision":3}
{"decision":"review_required","reasons":["protected_file"],"policy_revision":3}
```
