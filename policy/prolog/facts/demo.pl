% Trusted facts for the demo workspace. INVENTED DATA, no real team member.
% In production this file belongs to host-controlled storage, outside the synchronized folder.
% Names and paths are lower case: rules compare them with path_key and the normalized member name.

workspace('demo-org', 'demo-repo').

% member(Org, Workspace, Name, Role): role admin or writer
member('demo-org', 'demo-repo', admin, admin).
member('demo-org', 'demo-repo', alice, writer).
member('demo-org', 'demo-repo', bob,   writer).
member('demo-org', 'demo-repo', carol, writer).

% scope(Org, Workspace, Name, Folder): '*' means every folder
scope('demo-org', 'demo-repo', admin, '*').
scope('demo-org', 'demo-repo', alice, frontend).
scope('demo-org', 'demo-repo', bob,   backend).
scope('demo-org', 'demo-repo', carol, 'docs/public').

% revoked(Org, Workspace, Name): still listed, can no longer write
revoked('demo-org', 'demo-repo', carol).

% Need a human review even inside the writer's scope
protected_file('package.json').
protected_file('package-lock.json').
protected_file('.synchackignore').
protected_file(makefile).
protected_dir('.claude').
protected_dir('.github').
protected_dir(protected).
