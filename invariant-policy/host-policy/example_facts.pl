% INVARIANT trusted facts: EXAMPLE DATA for tests and the demo.
%
% This file is host-controlled. In a real deployment it lives OUTSIDE every
% synchronized workspace (the engine refuses to load it otherwise), is
% writable only by the host/human operator, and is never synced.
% It is read as data: only the fact shapes listed in policy_engine.pl are
% accepted. Directives or rules make the whole load fail.
%
% Paths are lists of components relative to the workspace root.
% The workspace roots below are placeholders; replace them with the real
% host paths of the SyncHack shared folders.

policy_revision(3).

org(acme).
org(globex).

% Windows/macOS shares are case-insensitive, so compare case-insensitively.
workspace(ws_acme,   acme,   "/srv/synchack/acme",   case_insensitive).
workspace(ws_globex, globex, "/srv/synchack/globex", case_insensitive).

% --- membership and state ---------------------------------------------------
member(agent_frontend, acme).
member(agent_docs,     acme).
member(agent_lead,     acme).
member(agent_viewer,   acme).
member(agent_old,      acme).
member(agent_halted,   acme).
member(agent_globex,   globex).

agent_state(agent_frontend, active).
agent_state(agent_docs,     active).
agent_state(agent_lead,     active).
agent_state(agent_viewer,   active).
agent_state(agent_old,      revoked).
agent_state(agent_halted,   active).
agent_state(agent_globex,   active).

workspace_member(agent_frontend, ws_acme,   editor).
workspace_member(agent_docs,     ws_acme,   editor).
workspace_member(agent_lead,     ws_acme,   editor).
workspace_member(agent_viewer,   ws_acme,   viewer).
workspace_member(agent_old,      ws_acme,   editor).
workspace_member(agent_halted,   ws_acme,   editor).
workspace_member(agent_globex,   ws_globex, editor).

% --- roles ------------------------------------------------------------------
role_permits(editor, read).
role_permits(editor, write).
role_permits(editor, create).
role_permits(editor, delete).
role_permits(editor, rename).
role_permits(viewer, read).

% --- directory scopes ([] = whole workspace) ---------------------------------
scope(agent_frontend, ws_acme,   ["frontend"]).
scope(agent_docs,     ws_acme,   ["docs"]).
scope(agent_docs,     ws_acme,   ["agents", "agent_docs"]).   % an agent may have several scopes
scope(agent_lead,     ws_acme,   []).
scope(agent_viewer,   ws_acme,   []).
scope(agent_old,      ws_acme,   ["frontend"]).
scope(agent_halted,   ws_acme,   ["docs"]).
scope(agent_globex,   ws_globex, []).

% --- protected files ----------------------------------------------------------
% review = an agent may change it only after a human approves.
% never  = no agent may change it, human review cannot override.
protected(ws_acme, ["frontend", "package.json"], review).
protected(ws_acme, ["docs", "LICENSE"],          review).
protected(ws_acme, ["deploy"],                   never).

% --- agent instruction files ----------------------------------------------------
% Another agent editing these is a hard deny; the owner needs review.
instruction_file(ws_acme, ["agents", "agent_docs", "AGENT.md"],     agent_docs).
instruction_file(ws_acme, ["agents", "agent_frontend", "AGENT.md"], agent_frontend).

% --- sync and policy control directories (always hard deny) --------------------
control_dir(ws_acme,   [".synchack"]).
control_dir(ws_acme,   [".invariant"]).
control_dir(ws_acme,   [".git"]).
control_dir(ws_globex, [".synchack"]).
control_dir(ws_globex, [".invariant"]).
control_dir(ws_globex, [".git"]).

% --- secrets (hard deny for any op, any directory) ----------------------------
secret_name(".env").
secret_name("id_rsa").
secret_name("id_ed25519").
secret_name("credentials.json").
secret_suffix(".pem").
secret_suffix(".key").
secret_suffix(".pfx").

% --- runtime state set by humans -------------------------------------------------
human_stop(ws_acme, agent_halted).

% --- symlinks a human has checked and marked safe -------------------------------
safe_symlink(ws_acme, ["docs", "latest"]).
