% Trusted facts for the demo workspace, in the format of Bhavik's engine
% (invariant-policy/policy/policy_engine.pl). INVENTED DATA, no real team member.
% Same people, scopes and protected files as demo.pl.
%
% Agents are the names members chose when joining (alice, bob...). To key facts on the host's
% member_key (mk_...) instead, start the service with INVARIANT_AGENT_FIELD=member_key and write the keys here.
% The workspace id is "<org_id>.<workspace_id>" as the host sends them: a request naming another
% organisation names an unknown workspace and is denied.
% In production this file lives in host-controlled storage, outside the synchronized folder.

policy_revision(1).

org('demo-org').
workspace('demo-org.demo-repo', 'demo-org', "/srv/synchack/demo-repo", case_insensitive).

member(admin, 'demo-org').
member(alice, 'demo-org').
member(bob,   'demo-org').
member(carol, 'demo-org').

agent_state(admin, active).
agent_state(alice, active).
agent_state(bob,   active).
agent_state(carol, revoked).

workspace_member(admin, 'demo-org.demo-repo', editor).
workspace_member(alice, 'demo-org.demo-repo', editor).
workspace_member(bob,   'demo-org.demo-repo', editor).
workspace_member(carol, 'demo-org.demo-repo', editor).

role_permits(editor, read).
role_permits(editor, write).
role_permits(editor, create).
role_permits(editor, delete).
role_permits(editor, rename).

scope(admin, 'demo-org.demo-repo', []).
scope(alice, 'demo-org.demo-repo', ["frontend"]).
scope(bob,   'demo-org.demo-repo', ["backend"]).
scope(carol, 'demo-org.demo-repo', ["docs", "public"]).

protected('demo-org.demo-repo', ["package.json"],           review).
protected('demo-org.demo-repo', ["frontend", "package.json"], review).
protected('demo-org.demo-repo', ["backend", "package.json"],  review).
protected('demo-org.demo-repo', ["makefile"],               review).
protected('demo-org.demo-repo', [".synchackignore"],        review).
protected('demo-org.demo-repo', [".claude"],                review).
protected('demo-org.demo-repo', [".github"],                review).
protected('demo-org.demo-repo', ["protected"],              review).

control_dir('demo-org.demo-repo', [".synchack"]).
control_dir('demo-org.demo-repo', [".invariant"]).
control_dir('demo-org.demo-repo', [".git"]).

secret_name(".env").
secret_name("id_rsa").
secret_name("id_ed25519").
secret_name("credentials.json").
secret_suffix(".pem").
secret_suffix(".key").
secret_suffix(".pfx").
